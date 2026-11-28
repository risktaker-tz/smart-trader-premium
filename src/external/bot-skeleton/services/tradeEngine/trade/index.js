import { applyMiddleware, createStore } from 'redux';
import { thunk } from 'redux-thunk';
import { localize } from '@deriv-com/translations';
import { createError } from '../../../utils/error';
import { observer as globalObserver } from '../../../utils/observer';
import { api_base } from '../../api/api-base';
import { checkBlocksForProposalRequest, doUntilDone } from '../utils/helpers';
import { expectInitArg } from '../utils/sanitize';
import { clearProposals, proposalsReady, start } from './state/actions';
import * as constants from './state/constants';
import rootReducer from './state/reducers';
import { notify } from '../utils/broadcast';
import { getAdvancedMarketGroupSymbols } from '../utils/advanced-market-scanner';
import { normalizeAutoMarketGroups } from '../utils/auto-market-groups';
import {
    applyHedgeCompoundLegResult,
    applyManagedMoneyResult,
    createManagedMoneyState,
    normalizeManagedMoneyConfig,
    resolveBalancePercentageStake,
    roundStake,
} from '../utils/managed-money-management';
import { normalizePredictionHedgeConfig, syncPredictionHedgeContractTypes } from '../utils/prediction-hedge-runtime';
import {
    advanceDefaultBotStrategyAction,
    createDefaultBotStrategyMarketState,
    defaultBotStrategyHasActionablePaths,
    discardDefaultBotStrategySignal,
    evaluateDefaultBotStrategy,
    getDefaultBotStrategyCandleRequirements,
    getDefaultBotStrategyContracts,
    getDefaultBotStrategyTickHistory,
    ingestDefaultBotStrategyCachedTicks,
    ingestDefaultBotStrategyTick,
    markDefaultBotStrategyActionDispatched,
    normalizeDefaultBotStrategyConfig,
    seedDefaultBotStrategyCandles,
    seedDefaultBotStrategyTicks,
    shouldReplaceDefaultBotAutoMarketCandidate,
} from '../utils/default-bot-strategy';
import {
    acceptPredictionHedgeSignal,
    applyPredictionHedgeExecutionResult,
    beginPredictionHedgeExecution,
    createPredictionHedgeExecutionState,
    markPredictionHedgeExecutionWaiting,
    PREDICTION_HEDGE_EXECUTION_STATES,
    releasePredictionHedgeExecution,
    shouldBypassPredictionHedgeSignal,
    shouldEvaluatePredictionHedgeSignal,
    shouldDefaultExecutionOwnAutoMarketMonitor,
    shouldPreservePredictionHedgeExecutionController,
    shouldStopPredictionHedgeAutoMarketMonitor,
    stopPredictionHedgeExecution,
} from '../utils/prediction-hedge-recovery-state';
import { createDefaultBotSignal } from '../utils/default-bot-signal-lifecycle';
import Balance from './Balance';
import OpenContract from './OpenContract';
import Proposal from './Proposal';
import Purchase from './Purchase';
import Sell from './Sell';
import Ticks from './Ticks';
import Total from './Total';

const watchBefore = store =>
    watchScope({
        store,
        stopScope: constants.DURING_PURCHASE,
        passScope: constants.BEFORE_PURCHASE,
        passFlag: 'proposalsReady',
    });

const watchDuring = store =>
    watchScope({
        store,
        stopScope: constants.STOP,
        passScope: constants.DURING_PURCHASE,
        passFlag: 'openContract',
    });

/* The watchScope function is called randomly and resets the prevTick
 * which leads to the same problem we try to solve. So prevTick is isolated
 */
let prevTick;
let fastTickSignal = 0;
const AUTO_MARKET_CANDIDATE_TIMEOUT_MS = 3000;
const AUTO_MARKET_RESCAN_DELAY_MS = 5000;
const isDefaultBotRuntimeDebugEnabled = () => {
    if (typeof window === 'undefined') return false;
    if (window.BinaryBotDebugDefaultRuntime === true) return true;
    try {
        return window.localStorage?.getItem('binarybot:debug-default-runtime') === '1';
    } catch {
        return false;
    }
};
const debugPredictionHedgeAutoMarket = (event, details = {}) => {
    if (isDefaultBotRuntimeDebugEnabled() && typeof console !== 'undefined' && typeof console.debug === 'function') {
        console.debug('[PredictionHedgeAutoMarket]', event, details);
    }
};
const debugPredictionHedgeRecovery = (event, details = {}) => {
    if (isDefaultBotRuntimeDebugEnabled() && typeof console !== 'undefined' && typeof console.debug === 'function') {
        console.debug('[PredictionHedgeRecovery]', event, details);
    }
};
const debugDefaultBotRuntime = (event, details = {}) => {
    if (isDefaultBotRuntimeDebugEnabled() && typeof console !== 'undefined' && typeof console.debug === 'function') {
        console.debug('[DefaultBotRuntime]', event, details);
    }
};
const watchScope = ({ store, stopScope, passScope, passFlag }) => {
    const currentState = store.getState();
    // in case watch is called after stop is fired
    if (currentState.scope === stopScope) {
        return Promise.resolve(false);
    }
    if (currentState.scope === passScope && currentState[passFlag]) {
        return Promise.resolve(true);
    }
    return new Promise(resolve => {
        const unsubscribe = store.subscribe(() => {
            const newState = store.getState();

            if (newState.scope === stopScope) {
                unsubscribe();
                resolve(false);
                return;
            }

            if (newState.scope === passScope && newState[passFlag]) {
                unsubscribe();
                resolve(true);
                return;
            }

            if (newState.newTick === prevTick) return;
            prevTick = newState.newTick;
        });
    });
};

export const dispatchFastTickSignal = store => {
    fastTickSignal += 1;
    store.dispatch({ type: constants.NEW_TICK, payload: `fast-${Date.now()}-${fastTickSignal}` });
};

export default class TradeEngine extends Balance(Purchase(Sell(OpenContract(Proposal(Ticks(Total(class {}))))))) {
    constructor($scope) {
        super();
        this.observer = $scope.observer;
        this.$scope = $scope;
        this.observe();
        this.data = {
            contract: {},
            proposals: [],
        };
        this.subscription_id_for_accumulators = null;
        this.is_proposal_requested_for_accumulators = false;
        this.accumulatorRuntime = null;
        this.store = createStore(rootReducer, applyMiddleware(thunk));
        this.accountSwitchListenerRegistered = false;
        this.runtimeSessionId = 0;
        this.runtimeMonitorsStopped = true;
        this.runtimePlan = {
            synchronizedEntry: false,
            synchronizedSniperEntry: false,
            defaultStrategy: false,
            defaultAutoMarket: false,
        };
    }

    init(...args) {
        const [token, options] = expectInitArg(args);
        const { symbol } = options;

        this.beginRuntimeSession('trade-engine-init');
        this.stopPredictionHedgeAutoMarketMonitor();
        this.initArgs = args;
        this.options = options;
        this.moneyManagement = null;
        this.managedStakeModule = null;
        this.managedMoneyPolicy = null;
        this.predictionHedgeConfig = null;
        this.predictionHedgeOriginalContractTypes = null;
        this.predictionHedgeAutoMarketMonitor = null;
        this.predictionHedgeAutoMarketCandidate = null;
        this.predictionHedgeAutoMarketPurchaseContext = null;
        this.predictionHedgeRecoveryController = null;
        this.configuredHedgePurchasePending = false;
        this.configuredHedgeLegRecovery = null;
        this.universalEntryTriggerState = null;
        this.universalEntryTriggerStates = null;
        this.synchronizedEntryConfig = null;
        this.synchronizedEntryRuntimeSignature = '';
        this.defaultBotExecutionConfig = null;
        this.defaultBotExecutionRuntimeSignature = '';
        this.defaultBotStrategyConfig = null;
        this.defaultBotStrategyStates = new Map();
        this.defaultBotStrategyPendingExecution = null;
        this.defaultBotStrategyActiveContracts = new Map();
        this.defaultBotStrategyImmediateExecution = null;

        // CRITICAL: Always update to latest account info before any operation
        // This ensures we use the currently selected account, not the account from block generation
        this.updateAccountInfo();

        this.startPromise = this.loginAndGetBalance(this.token);

        // A ticks-history promise can belong to the previous market. Market cycling
        // must always bind analysis to the newly selected symbol before evaluating.
        if (this.symbol !== symbol || !this.checkTicksPromiseExists()) void this.watchTicks(symbol);
    }

    start(tradeOptions) {
        if (!this.options) {
            throw createError('NotInitialized', localize('Bot.init is not called'));
        }

        // The generated XML calls Bot.start for every trade cycle. Rotate the run
        // identity only after an actual stopped state; otherwise back-to-back locks,
        // recovery state, scanners, and current proposals must remain alive.
        const isNormalExecution =
            !this.defaultBotExecutionConfig?.enabled || this.defaultBotExecutionConfig.predictionMode === 'normal';
        if (this.runtimeMonitorsStopped) {
            this.beginRuntimeSession('bot-started', { preserveProposalState: isNormalExecution });
        } else {
            this.logDefaultBotRuntime('trade-cycle-started', { preservedRuntime: true });
        }
        this.enableRuntimeMonitors();

        // CRITICAL: Update accountInfo before EVERY trade to ensure we use the current active account
        // This prevents issues when user switches accounts between bot runs
        this.updateAccountInfo();

        globalObserver.emit('bot.running');

        const validated_trade_options = this.validateTradeOptions(tradeOptions);

        this.tradeOptions = { ...validated_trade_options, symbol: this.options.symbol };
        this.store.dispatch(start());
        const defaultExecutionOwnsAutoMarket = shouldDefaultExecutionOwnAutoMarketMonitor({
            autoMarketMonitor: this.defaultBotExecutionConfig?.autoMarketMonitor,
            predictionMode: this.defaultBotExecutionConfig?.predictionMode,
            customHedgeMonitorEnabled: this.predictionHedgeConfig?.mode === 'custom',
        });
        if (this.predictionHedgeConfig?.enabled || defaultExecutionOwnsAutoMarket) {
            // The generated trade options configure hedging before Bot.start. Re-run the
            // monitor gate now that trade options, currency, API state, and BEFORE_PURCHASE
            // are all available. An already-active monitor is preserved by signature.
            this.configurePredictionHedgeAutoMarketMonitor(
                defaultExecutionOwnsAutoMarket ? this.defaultBotExecutionConfig : this.predictionHedgeConfig,
                defaultExecutionOwnsAutoMarket ? 'default-bot' : 'prediction-hedge'
            );
        }
        this.checkLimits(validated_trade_options);

        if (this.options?.fastTickExecutionEnabled) {
            dispatchFastTickSignal(this.store);
        }

        this.makeDirectPurchaseDecision();
    }

    updateAccountInfo() {
        // ALWAYS get the latest account info and token from api_base
        // api_base.token and api_base.account_info are the single source of truth
        this.accountInfo = api_base.account_info;
        this.token = api_base.token;
    }

    isRuntimeMonitorStopped() {
        return Boolean(this.runtimeMonitorsStopped || this.$scope?.stopped || api_base.is_stopping);
    }

    getRuntimeSessionId() {
        return Number(this.runtimeSessionId) || 0;
    }

    logDefaultBotRuntime(event, details = {}) {
        debugDefaultBotRuntime(event, {
            runtimeSessionId: this.getRuntimeSessionId(),
            ...details,
        });
    }

    beginRuntimeSession(reason = 'runtime-change', { preserveProposalState = false } = {}) {
        this.runtimeSessionId = this.getRuntimeSessionId() + 1;
        this.runtimeSessionReason = reason;
        // The dedicated XML strategy owns its cycle independently of changes
        // to Builder entry settings. Starting or stopping a run still clears it.
        if (reason !== 'default-bot-execution-configuration' && reason !== 'synchronized-entry-configuration') {
            this.qualifiedDigitRuntime?.stop();
            this.qualifiedDigitRuntime = null;
            this.leastDigitRuntime?.stop();
            this.leastDigitRuntime = null;
        }
        this.volatilityRotationFeed?.stop();
        this.volatilityRotationFeed = null;
        this.clearSynchronizedSniperRuntime?.();
        this.clearCandleOpenRuntimeMonitors?.();
        this.universalEntryTriggerState = null;
        this.universalEntryTriggerStates = null;
        this.defaultBotStrategyStates?.clear?.();
        this.defaultBotStrategyPendingExecution = null;
        this.defaultBotStrategyActiveContracts?.clear?.();
        this.defaultBotStrategyImmediateExecution = null;
        this.configuredHedgePurchasePending = false;
        this.configuredHedgeBatchRetryCount = 0;
        if (this.predictionHedgeRecoveryController) {
            this.predictionHedgeRecoveryController.activeSymbol = '';
            this.predictionHedgeRecoveryController.postRecoveryRequalificationMarket = '';
            this.predictionHedgeRecoveryController.marketStates.clear();
            this.predictionHedgeRecoveryController.strategyExecutions?.clear?.();
        }
        this.pendingMultiMarketScanToken = `session:${this.runtimeSessionId}`;
        this.multiMarketSynchronizedEntryScanInProgress = false;
        if (!this.predictionHedgeAutoMarketMonitor?.purchasePending) {
            this.stopPredictionHedgeAutoMarketMonitor?.();
            this.predictionHedgeAutoMarketCandidate = null;
            this.predictionHedgeAutoMarketPurchaseContext = null;
        }
        if (!preserveProposalState) {
            if (this.data) this.data.proposals = [];
            this.store?.dispatch?.(clearProposals());
            this.regeneratePurchaseReference?.();
        }
        return this.runtimeSessionId;
    }

    resetRuntimeMonitors() {
        const monitorReplaceKey = this.activeCandleOpenMonitorCountdown?.replaceKey;
        const monitorBlockId = this.activeCandleOpenMonitorCountdown?.blockId;
        const tradeReplaceKey = this.activeCandleOpenTradeCountdown?.replaceKey;
        const tradeBlockId = this.activeCandleOpenTradeCountdown?.blockId;
        const stoppedScanToken = `stopped:${Date.now()}`;
        const hadCandleOpenMonitor = Boolean(monitorReplaceKey || monitorBlockId);
        const hadActiveTradeCountdown = Boolean(tradeReplaceKey || tradeBlockId);
        const hadMarketScan =
            this.multiMarketSynchronizedEntryScanInProgress ||
            Boolean(this.pendingMultiMarketScanToken && !`${this.pendingMultiMarketScanToken}`.startsWith('stopped:'));

        this.runtimeMonitorsStopped = true;
        // Stop must block every new purchase immediately, while an already
        // accepted contract remains subscribed until its final settlement.
        this.stopOpenContractStreamWhenIdle?.();
        // A pending hedge-pair settlement recovery retry is a background
        // worker; it must never survive a stop.
        clearTimeout(this.hedge_pair_settlement_recovery_timeout);
        this.hedge_pair_settlement_recovery_timeout = null;
        this.stopPredictionHedgeExecutionController();
        this.beginRuntimeSession('bot-stopped');
        this.stopPredictionHedgeAutoMarketMonitor();
        if (this.predictionHedgeRecoveryController) {
            this.predictionHedgeRecoveryController.activeSymbol = '';
            this.predictionHedgeRecoveryController.postRecoveryRequalificationMarket = '';
            this.predictionHedgeRecoveryController.marketStates.clear();
            this.predictionHedgeRecoveryController.strategyExecutions?.clear?.();
        }
        if (this.predictionHedgeConfig) this.predictionHedgeConfig.entryTriggerSatisfied = false;
        this.clearCandleOpenRuntimeMonitors?.();
        this.activeCandleOpenMonitorCountdown = null;
        this.activeCandleOpenTradeCountdown = null;
        this.pendingMultiMarketScanToken = stoppedScanToken;
        this.multiMarketSynchronizedEntryScanInProgress = false;
        this.candleOpenWaitingForEntry = false;

        if (hadCandleOpenMonitor) {
            notify('journal__text--info', 'Bot stopped: candle-open monitoring is off.', {
                block_id: monitorBlockId,
                replace_key: monitorReplaceKey || 'candle-open-monitor-stopped',
            });
        }

        if (hadActiveTradeCountdown) {
            notify('journal__text--info', 'Bot stopped: active candle countdown is off.', {
                block_id: tradeBlockId,
                replace_key: tradeReplaceKey,
            });
        }

        if (hadMarketScan) {
            notify('journal__text--info', 'Bot stopped: market evaluation is off.', {
                replace_key: 'multi-market-pre-entry-scan',
            });
        }

        api_base.toggleRunButton(false);
    }

    enableRuntimeMonitors() {
        this.runtimeMonitorsStopped = false;
        this.pendingMultiMarketScanToken = null;
        this.multiMarketSynchronizedEntryScanInProgress = false;
    }

    ensureManagedStakeState() {
        const currentAmount = Number(this.tradeOptions?.amount || 1);
        if (!this.moneyManagement) {
            this.moneyManagement = {
                baseStake: currentAmount,
                currentStake: currentAmount,
                maxStake: null,
            };
        }
        return this.moneyManagement;
    }

    applyManagedStake(amount) {
        // External MM guard: if external MM is active, skip Blockly-managed stake
        if (window.BinaryBotExternalMM && window.BinaryBotExternalMM.active) {
            const externalStake = roundStake(this.tradeOptions?.amount || amount);
            if (this.tradeOptions) {
                this.tradeOptions.amount = externalStake;
            }
            return externalStake;
        }
        const state = this.ensureManagedStakeState();
        const numericAmount = Number(amount);
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
            return this.getManagedStake();
        }
        const cappedAmount = state.maxStake ? Math.min(numericAmount, state.maxStake) : numericAmount;
        state.currentStake = roundStake(cappedAmount);
        if (this.tradeOptions) {
            this.tradeOptions.amount = state.currentStake;
        }
        return state.currentStake;
    }

    setManagedBaseStake(amount) {
        const state = this.ensureManagedStakeState();
        const numericAmount = Number(amount);
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
            return this.getManagedStake();
        }
        state.baseStake = roundStake(numericAmount);
        return this.applyManagedStake(state.baseStake);
    }

    applyManagedMartingale(factor = 2) {
        const state = this.ensureManagedStakeState();
        const numericFactor = Number(factor);
        const safeFactor = Number.isFinite(numericFactor) && numericFactor > 0 ? numericFactor : 2;
        return this.applyManagedStake(
            (state.currentStake || state.baseStake || Number(this.tradeOptions?.amount || 1)) * safeFactor
        );
    }

    setManagedStakeFromBalancePercent(percent = 10) {
        const numericPercent = Number(percent);
        const safePercent = Number.isFinite(numericPercent) && numericPercent > 0 ? numericPercent : 10;
        const balance = Number(this.getBalance('NUM') || 0);
        if (!balance) {
            return this.getManagedStake();
        }
        return this.applyManagedStake((balance * safePercent) / 100);
    }

    resetManagedStake() {
        const state = this.ensureManagedStakeState();
        return this.applyManagedStake(state.baseStake || Number(this.tradeOptions?.amount || 1));
    }

    limitManagedStake(maxStake) {
        const state = this.ensureManagedStakeState();
        const numericMaxStake = Number(maxStake);
        state.maxStake = Number.isFinite(numericMaxStake) && numericMaxStake > 0 ? numericMaxStake : null;
        return this.applyManagedStake(state.currentStake || state.baseStake || Number(this.tradeOptions?.amount || 1));
    }

    getManagedStake() {
        const state = this.ensureManagedStakeState();
        return roundStake(state.currentStake || this.tradeOptions?.amount || 1);
    }

    configureManagedStakeModule(mode = 'fixed', fixedStake = 1, percentage = 10) {
        const normalizedMode = mode === 'percentage' ? 'percentage' : 'fixed';
        const signature = `${normalizedMode}:${Number(fixedStake)}:${Number(percentage)}`;
        if (this.managedStakeModule?.signature === signature) return this.getManagedStake();

        const balance = Number(this.getBalance('NUM') || 0);
        const resolvedStake =
            normalizedMode === 'percentage'
                ? resolveBalancePercentageStake(balance, Number(percentage) || 10, Number(fixedStake) || 1)
                : Number(fixedStake) || 1;
        this.managedStakeModule = { signature, mode: normalizedMode, fixedStake, percentage };
        const currentStake = this.setManagedBaseStake(resolvedStake);
        if (this.managedMoneyPolicy) {
            this.managedMoneyPolicy.state = createManagedMoneyState(this.managedMoneyPolicy.state.config, currentStake);
        }
        window.BinaryBotManagedVariables = {
            ...(window.BinaryBotManagedVariables || {}),
            stakeMode: normalizedMode,
            baseStake: currentStake,
            balancePercentage: Number(percentage) || 10,
            currentStake,
        };
        return currentStake;
    }

    configureManagedMoneyManagement(config = {}) {
        const normalized = normalizeManagedMoneyConfig(config);
        const signature = JSON.stringify(normalized);
        if (this.managedMoneyPolicy?.signature === signature) return this.getManagedStake();

        const baseStake = this.ensureManagedStakeState().baseStake || this.getManagedStake();
        this.managedMoneyPolicy = {
            signature,
            state: createManagedMoneyState(normalized, baseStake),
        };
        const currentStake = this.applyManagedStake(this.managedMoneyPolicy.state.currentStake);
        window.BinaryBotManagedVariables = {
            ...(window.BinaryBotManagedVariables || {}),
            moneyManagement: normalized.system,
            trigger: normalized.trigger,
            triggerCount: normalized.count,
            parameter: normalized.parameter,
            currentStake,
        };
        return currentStake;
    }

    resolveManagedBaseStakeForReset() {
        const stakeModule = this.managedStakeModule;
        if (stakeModule?.mode === 'percentage') {
            return resolveBalancePercentageStake(
                Number(this.getBalance('NUM') || 0),
                Number(stakeModule.percentage) || 10,
                Number(stakeModule.fixedStake) || 1
            );
        }
        if (stakeModule?.mode === 'fixed') {
            return roundStake(Number(stakeModule.fixedStake) || 1);
        }
        return roundStake(this.managedMoneyPolicy?.state?.baseStake || this.ensureManagedStakeState().baseStake || 1);
    }

    hardResetManagedMoneyManagementAfterRecovery() {
        if (!this.managedMoneyPolicy) return this.getManagedStake();

        const baseStake = this.resolveManagedBaseStakeForReset();
        const managedStake = this.ensureManagedStakeState();
        managedStake.baseStake = baseStake;
        managedStake.currentStake = baseStake;
        this.managedMoneyPolicy.state = createManagedMoneyState(this.managedMoneyPolicy.state.config, baseStake);
        const currentStake = this.applyManagedStake(baseStake);
        window.BinaryBotManagedVariables = {
            ...(window.BinaryBotManagedVariables || {}),
            baseStake,
            currentStake,
            recoveryActive: false,
        };
        notify('journal__text--success', `Recovery completed. Next trade reset to base stake ${currentStake}.`, {
            replace_key: 'managed-money-recovery-reset',
        });
        return currentStake;
    }

    applyManagedMoneyManagementResult(profit, context = {}) {
        this.recordPredictionHedgeRecoveryResult?.(profit, context);
        if (!this.managedMoneyPolicy || this.managedMoneyPolicy.state.config.system === 'none') {
            return this.getManagedStake();
        }
        const balance = Number(this.getBalance('NUM') || 0);
        const nextState = applyManagedMoneyResult(this.managedMoneyPolicy.state, profit, balance);
        if (nextState.justRecovered) {
            return this.hardResetManagedMoneyManagementAfterRecovery();
        }
        this.managedMoneyPolicy.state = nextState;
        const currentStake = this.applyManagedStake(nextState.currentStake);
        window.BinaryBotManagedVariables = {
            ...(window.BinaryBotManagedVariables || {}),
            currentStake,
        };
        return currentStake;
    }

    prepareManagedStakeForPurchase() {
        const external = window.BinaryBotExternalMM;
        if (external?.active && external.mode !== 'default') {
            this.lastExternalMoneyManagementActive = true;
            this._applyExternalMoneyManagement();
            return roundStake(this.tradeOptions?.amount || this.getManagedStake());
        }

        if (this.lastExternalMoneyManagementActive) {
            this.lastExternalMoneyManagementActive = false;
            return this.resetManagedStake();
        }

        const policyState = this.managedMoneyPolicy?.state;
        const canRefreshPercentageBase = !policyState || policyState.config.system === 'none';
        if (this.managedStakeModule?.mode === 'percentage' && canRefreshPercentageBase) {
            const baseStake = this.resolveManagedBaseStakeForReset();
            const managedStake = this.ensureManagedStakeState();
            managedStake.baseStake = baseStake;
            managedStake.currentStake = baseStake;
            if (policyState) {
                this.managedMoneyPolicy.state = createManagedMoneyState(policyState.config, baseStake);
            }
            return this.applyManagedStake(baseStake);
        }

        return this.getManagedStake();
    }

    /**
     * Apply external money management from the UI controls.
     * Called on EVERY trade when external MM is active.
     *
     * Compounding model:
     *   - martingale: previous_stake * X  (compounds each trade)
     *   - add_stake:  previous_stake + X  (compounds each trade)
     *   - percentage: always X% of current balance
     *
     * Percentage edge cases (Deriv minimum tradeable is ~0.35 USD):
     *   - balance < 0.35  → stake = 0.35 (hard minimum)
     *   - balance < 0.70  → stake = balance (all-in, can't split further)
     *   - balance >= 0.70 → stake = balance * (pct / 100)
     */
    _applyExternalMoneyManagement() {
        const ext = window.BinaryBotExternalMM;
        if (!ext || !ext.active || !this.tradeOptions) return;

        const baseAmount = Number(this.tradeOptions.amount || 1);

        // First trade after activation: seed currentStake from the Blockly base
        if (ext.currentStake == null) {
            ext.currentStake = baseAmount;
        }

        const x = Number(ext.value) || 1;
        let newStake;

        switch (ext.mode) {
            case 'martingale': {
                newStake = ext.currentStake * x;
                break;
            }
            case 'add_stake': {
                newStake = ext.currentStake + x;
                break;
            }
            case 'percentage': {
                // Percentage mode: completely ignore configured stake, always use X% of account balance
                const balance = Number(this.getBalance('NUM') || 0);
                if (!balance) return; // can't calculate % without balance — skip, let base amount pass
                if (balance < 0.35) {
                    newStake = 0.35; // balance too low — use hard minimum
                } else if (balance < 0.7) {
                    newStake = balance; // all-in, can't split further
                } else {
                    newStake = (balance * x) / 100; // x is already validated 0.01–100
                }
                // Percentage doesn't compound — always recalculated from balance
                ext.currentStake = Number(newStake.toFixed(2));
                this.tradeOptions.amount = ext.currentStake;
                return;
            }
            default:
                return;
        }

        // For martingale/add_stake: store compounded stake for next trade
        ext.currentStake = Number(newStake.toFixed(2));
        this.tradeOptions.amount = ext.currentStake;
    }

    normalizeConfiguredHedgeLegKey(contractType, index = 0, symbol = '') {
        const type = String(contractType || '').toUpperCase();
        if (symbol) {
            return `${symbol}:${type || 'LEG'}:${index}`;
        }
        if (type === 'CALL') return 'rise';
        if (type === 'PUT') return 'fall';
        return `${type || 'LEG'}_${index}`;
    }

    normalizeIndependentPositionKey(contractType, index = 0, symbol = '') {
        const type = String(contractType || '').toUpperCase() || 'LEG';
        const position = Math.max(0, Math.floor(Number(index) || 0)) + 1;
        const market = String(symbol || 'MARKET')
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '');
        return `${market || 'MARKET'}:position-${position}:${type}`;
    }

    configureIndependentPositionRecovery(config = {}) {
        const enabled = Boolean(config.enabled);
        const baseStakeValue = Number(config.baseStake);
        const fallbackStake = Number(this.tradeOptions?.amount || this.getManagedStake() || 1);
        const baseStake = roundStake(
            Number.isFinite(baseStakeValue) && baseStakeValue > 0 ? baseStakeValue : fallbackStake
        );
        const factorValue = Number(config.factor);
        const factor = Number.isFinite(factorValue) && factorValue > 0 ? factorValue : 2;
        const cycleTargetValue = Number(config.cycleTarget);
        const cycleTarget =
            Number.isFinite(cycleTargetValue) && cycleTargetValue > 0 ? Math.floor(cycleTargetValue) : 1;

        this.independentPositionRecovery = {
            enabled,
            baseStake,
            factor,
            cycleTarget,
            profitCycles: enabled ? this.independentPositionRecovery?.profitCycles || 0 : 0,
            lastCountedCycleId: enabled ? this.independentPositionRecovery?.lastCountedCycleId || '' : '',
            positionStakes: enabled ? this.independentPositionRecovery?.positionStakes || {} : {},
            positionResults: enabled ? this.independentPositionRecovery?.positionResults || {} : {},
            positionFactors: enabled ? this.independentPositionRecovery?.positionFactors || {} : {},
            martingaleSteps: enabled ? this.independentPositionRecovery?.martingaleSteps || {} : {},
            lockedMarkets: enabled ? this.independentPositionRecovery?.lockedMarkets || {} : {},
        };

        return this.independentPositionRecovery;
    }

    getIndependentPositionStake(contractType, index = 0, symbol = '') {
        const recovery = this.independentPositionRecovery;
        if (!recovery?.enabled) {
            return roundStake(this.tradeOptions?.amount || this.getManagedStake() || 1);
        }

        const key = this.normalizeIndependentPositionKey(contractType, index, symbol);
        recovery.positionStakes = recovery.positionStakes || {};
        recovery.positionResults = recovery.positionResults || {};
        recovery.positionFactors = recovery.positionFactors || {};
        recovery.martingaleSteps = recovery.martingaleSteps || {};
        recovery.lockedMarkets = recovery.lockedMarkets || {};
        if (!Number.isFinite(Number(recovery.positionStakes[key])) || Number(recovery.positionStakes[key]) <= 0) {
            recovery.positionStakes[key] = recovery.baseStake;
        }
        if (!Number.isFinite(Number(recovery.martingaleSteps[key])) || Number(recovery.martingaleSteps[key]) < 0) {
            recovery.martingaleSteps[key] = 0;
        }

        return roundStake(recovery.positionStakes[key]);
    }

    updateIndependentPositionRecovery(hedgeResult) {
        const recovery = this.independentPositionRecovery;
        if (!recovery?.enabled || !hedgeResult?.completed) {
            return recovery;
        }

        const baseStake = roundStake(recovery.baseStake || this.tradeOptions?.amount || 1);
        const legs = hedgeResult.legs || {};
        const recoveryMessages = [];

        recovery.positionStakes = recovery.positionStakes || {};
        recovery.positionResults = recovery.positionResults || {};
        recovery.positionFactors = recovery.positionFactors || {};
        recovery.martingaleSteps = recovery.martingaleSteps || {};
        recovery.lockedMarkets = recovery.lockedMarkets || {};

        Object.entries(legs).forEach(([key, leg]) => {
            const legResult = leg?.result || '';
            const label = leg?.label || key;
            const positionMatch = String(key).match(/position-(\d+)/i);
            const positionLabel = `position ${positionMatch?.[1] || Math.max(1, recoveryMessages.length + 1)}`;

            if (legResult === 'loss') {
                const currentStake = Number(recovery.positionStakes[key] || leg.stake || baseStake);
                const configuredFactor = Number(recovery.positionFactors[key]);
                const factor =
                    Number.isFinite(configuredFactor) && configuredFactor > 0
                        ? configuredFactor
                        : Number(recovery.factor || 2);
                const nextStake = roundStake(currentStake * factor);
                const nextStep = Math.max(0, Number(recovery.martingaleSteps[key]) || 0) + 1;
                recovery.positionStakes[key] = nextStake;
                recovery.positionResults[key] = 'loss';
                recovery.martingaleSteps[key] = nextStep;
                if (leg?.symbol) {
                    recovery.lockedMarkets[key] = {
                        symbol: leg.symbol,
                        displayName: leg.displayName || label,
                        label,
                        contractType: leg.contractType,
                        stake: nextStake,
                        martingaleStep: nextStep,
                        result: 'loss',
                    };
                }
                recoveryMessages.push(`${positionLabel} stake increased to ${nextStake}`);
                return;
            }

            if (legResult === 'win') {
                recovery.positionStakes[key] = baseStake;
                recovery.positionResults[key] = 'win';
                recovery.martingaleSteps[key] = 0;
                if (recovery.lockedMarkets?.[key]) {
                    delete recovery.lockedMarkets[key];
                }
                recoveryMessages.push(`${positionLabel} recovered; stake reset to base`);
                return;
            }

            if (!Number.isFinite(Number(recovery.positionStakes[key])) || Number(recovery.positionStakes[key]) <= 0) {
                recovery.positionStakes[key] = baseStake;
            }
            if (!Number.isFinite(Number(recovery.martingaleSteps[key])) || Number(recovery.martingaleSteps[key]) < 0) {
                recovery.martingaleSteps[key] = 0;
            }
            recovery.positionResults[key] = legResult || 'settled';
            recoveryMessages.push(`${positionLabel} ${legResult || 'settled'}; stake unchanged`);
        });

        const cycleId = Array.isArray(hedgeResult.contractIds)
            ? hedgeResult.contractIds
                  .map(contractId => String(contractId))
                  .sort()
                  .join('|')
            : `${Date.now()}`;
        const cycleIsPositive = hedgeResult.result === 'win' || Number(hedgeResult.profit || 0) > 0;
        const sessionProfit = Number(this.sessionProfit || 0);
        const sessionIsPositive = Number.isFinite(sessionProfit) && sessionProfit > 0;
        const shouldCountCycle = cycleIsPositive && sessionIsPositive && recovery.lastCountedCycleId !== cycleId;

        if (shouldCountCycle) {
            recovery.profitCycles = Math.max(0, Number(recovery.profitCycles) || 0) + 1;
            recovery.lastCountedCycleId = cycleId;
        }

        const cycleTarget = Math.max(1, Number(recovery.cycleTarget) || 1);
        const cycleText = `Profit cycles ${Number(recovery.profitCycles) || 0}/${cycleTarget}.`;

        if (recoveryMessages.length) {
            notify(
                hedgeResult.result === 'loss' ? 'journal__text--warn' : 'journal__text--info',
                `Independent recovery update: ${recoveryMessages.join(' | ')}. ${cycleText}`,
                {
                    replace_key: 'independent-recovery-update',
                }
            );
        }

        if (shouldCountCycle) {
            const cycleMessage =
                recovery.profitCycles >= cycleTarget
                    ? `Profit cycle ${recovery.profitCycles}/${cycleTarget} completed. Bot stopping cleanly.`
                    : `Profit cycle ${recovery.profitCycles}/${cycleTarget} completed. Continuing analysis.`;
            notify(
                recovery.profitCycles >= cycleTarget ? 'journal__text--success' : 'journal__text--info',
                cycleMessage,
                {
                    replace_key: 'profit-cycle-status',
                }
            );
        } else if (cycleIsPositive && !sessionIsPositive) {
            notify(
                'journal__text--info',
                `Recovery trade closed positive, but total session P/L is still ${sessionProfit.toFixed(
                    2
                )}. Cycle remains open until total P/L is positive.`,
                {
                    replace_key: 'profit-cycle-status',
                }
            );
        }

        if (sessionIsPositive && recovery.profitCycles >= cycleTarget) {
            this.hedgeStrategyStopRequested = true;
            globalObserver.emit('bot.trade_again', false);
            setTimeout(() => globalObserver.emit('bot.click_stop'), 0);
            this.setHedgePairEvent({
                status: 'cycle_target_reached',
                title: 'Profit cycle target reached',
                details: `Profit cycle ${recovery.profitCycles}/${cycleTarget} completed. Bot stopping cleanly.`,
            });
            return recovery;
        }

        this.setHedgePairEvent({
            status: `position_recovery_${hedgeResult.result || 'settled'}`,
            title: 'Independent position recovery updated',
            details: `${recoveryMessages.join(' | ')}. ${cycleText}`,
        });

        return recovery;
    }

    configureMultiMarketSynchronizedEntry(config = {}) {
        const maxMarketCount = Math.min(Math.max(1, Math.floor(Number(config.maxMarketCount) || 20)), 30);
        const marketCount = Math.min(Math.max(1, Math.floor(Number(config.marketCount) || 2)), maxMarketCount);
        const groups = Array.isArray(config.groups)
            ? config.groups.map(group => {
                  if (typeof group === 'string') {
                      return { enabled: true, group };
                  }
                  return {
                      enabled: Boolean(group?.enabled),
                      group: group?.group || 'continuous_indices',
                  };
              })
            : [];

        this.multiMarketSynchronizedEntry = {
            enabled: Boolean(config.enabled),
            bollingerFilterEnabled: Boolean(config.bollingerFilterEnabled),
            maxMarketCount,
            marketCount,
            groups,
            bollingerLockedSide: '',
        };

        return this.multiMarketSynchronizedEntry;
    }

    configureScannerLockedExecution(config = {}) {
        const maxMarketCount = Math.min(Math.max(1, Math.floor(Number(config.maxMarketCount) || 30)), 200);
        const sourceKey = config.sourceKey || 'smart-traders-candle-master-scanner';
        let handoff = {};

        try {
            const rawHandoff = typeof window !== 'undefined' ? window.sessionStorage?.getItem(sourceKey) : '';
            handoff = rawHandoff ? JSON.parse(rawHandoff) : {};
        } catch (error) {
            handoff = {};
        }

        const handoffCandidates = Array.isArray(handoff.locked_candidates) ? handoff.locked_candidates : [];
        const allowMixedDirections = Boolean(handoff.allow_mixed_directions);
        const requestedFromHandoff = Number(handoff.market_count);
        const requestedFromBlock = Number(config.marketCount);
        const marketCount = Math.min(
            Math.max(
                1,
                Math.floor(
                    Number.isFinite(requestedFromHandoff) && requestedFromHandoff > 0
                        ? requestedFromHandoff
                        : requestedFromBlock || 2
                )
            ),
            maxMarketCount
        );
        const side = allowMixedDirections
            ? 'mixed'
            : ['rise', 'fall'].includes(handoff.selected_side)
              ? handoff.selected_side
              : ['rise', 'fall'].includes(handoff.direction)
                ? handoff.direction
                : handoffCandidates.find(candidate => ['rise', 'fall'].includes(candidate?.side))?.side || 'rise';
        const groups = Array.isArray(handoff.selected_groups)
            ? handoff.selected_groups.map(group => ({ enabled: true, group }))
            : [];
        const candidates = handoffCandidates
            .filter(candidate => candidate?.symbol)
            .filter(candidate => allowMixedDirections || !candidate.side || candidate.side === side)
            .slice(0, marketCount)
            .map(candidate => ({
                symbol: candidate.symbol,
                displayName: candidate.display_name || candidate.displayName || candidate.symbol,
                display_name: candidate.display_name || candidate.displayName || candidate.symbol,
                submarket: candidate.submarket || '',
                market: candidate.market || '',
                side: ['rise', 'fall'].includes(candidate.side) ? candidate.side : side === 'fall' ? 'fall' : 'rise',
                scannerScore: Number(candidate.score) || 0,
                scannerReasons: Array.isArray(candidate.reasons) ? candidate.reasons : [],
            }));

        this.multiMarketSynchronizedEntry = {
            enabled: Boolean(config.enabled),
            bollingerFilterEnabled: false,
            scannerLockedExecution: Boolean(config.enabled),
            maxMarketCount,
            marketCount,
            groups,
            bollingerLockedSide: '',
            lastEffectiveSide: side === 'mixed' ? candidates[0]?.side || 'rise' : side,
            sourceKey,
        };

        this.multiMarketSynchronizedEntryLocked = {
            timestamp: Date.now(),
            side,
            allowMixedDirections,
            candidates,
            source: 'analysis_tool_scanner',
        };

        return this.multiMarketSynchronizedEntry;
    }

    configureBollingerSideFilter(config = {}) {
        const customSecondsValue = Math.max(1, Math.floor(Number(config.customSeconds) || 60));
        const timeframe = config.timeframe === 'custom' ? customSecondsValue : config.timeframe || 'default';

        this.bollingerSideFilter = {
            enabled: Boolean(config.enabled),
            topDownEnabled: Boolean(config.topDownEnabled),
            mode: ['auto', 'rise', 'fall'].includes(config.mode) ? config.mode : 'auto',
            applyTo: ['open', 'high', 'low', 'close'].includes(config.applyTo) ? config.applyTo : 'close',
            period: Math.max(1, Math.floor(Number(config.period) || 10)),
            deviation: Number.isFinite(Number(config.deviation)) ? Number(config.deviation) : 0.9,
            shift: Math.max(0, Math.floor(Number(config.shift) || 0)),
            timeframe,
        };

        return this.bollingerSideFilter;
    }

    getBollingerSideFilterConfig() {
        return (
            this.bollingerSideFilter || {
                enabled: false,
                topDownEnabled: false,
                mode: 'auto',
                applyTo: 'close',
                period: 10,
                deviation: 0.9,
                shift: 0,
                timeframe: 'default',
            }
        );
    }

    getMultiMarketSynchronizedEntryConfig() {
        return (
            this.multiMarketSynchronizedEntry || {
                enabled: false,
                bollingerFilterEnabled: false,
                scannerLockedExecution: false,
                maxMarketCount: 20,
                marketCount: 2,
                groups: [],
                bollingerLockedSide: '',
            }
        );
    }

    isMultiMarketSynchronizedEntryEnabled() {
        return Boolean(this.getMultiMarketSynchronizedEntryConfig()?.enabled);
    }

    getPredictionHedgeRecoveryMarketKey(symbol = '') {
        return String(
            symbol || this.tradeOptions?.symbol || this.options?.symbol || this.symbol || '__single_market__'
        );
    }

    configurePredictionHedgeRecoveryController(config = {}, owner = 'prediction-hedge') {
        const checkEachTrade = config.checkConditionsEachTrade !== false;
        const recoverFirst = config.recoverFirstBeforeRecheckingEntry === true;
        const enabled = config.controllerEnabled === true || config.enabled === true || recoverFirst || !checkEachTrade;
        const signature = JSON.stringify({
            enabled,
            checkEachTrade,
            recoverFirst,
            entryTrigger: config.entryTrigger || {},
        });
        if (this.predictionHedgeRecoveryController?.signature === signature) {
            return this.predictionHedgeRecoveryController;
        }

        this.predictionHedgeRecoveryController = {
            enabled,
            checkEachTrade,
            recoverFirst,
            owner,
            signature,
            activeSymbol: '',
            postRecoveryRequalificationMarket: '',
            executionSequence: 0,
            marketStates: new Map(),
            strategyExecutions: new Map(),
        };
        return this.predictionHedgeRecoveryController;
    }

    getPredictionHedgeRecoveryState(symbol = '') {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller?.enabled) return null;
        const key = this.getPredictionHedgeRecoveryMarketKey(symbol);
        if (!controller.marketStates.has(key)) {
            controller.marketStates.set(
                key,
                createPredictionHedgeExecutionState({
                    enabled: controller.enabled,
                    checkEachTrade: controller.checkEachTrade,
                    recoverFirst: controller.recoverFirst,
                })
            );
        }
        return controller.marketStates.get(key);
    }

    canEvaluatePredictionHedgeSignal(symbol = '') {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller?.enabled) return true;
        const key = this.getPredictionHedgeRecoveryMarketKey(symbol);
        if (
            controller.postRecoveryRequalificationMarket &&
            this.predictionHedgeAutoMarketMonitor?.active &&
            controller.postRecoveryRequalificationMarket !== key
        ) {
            // A completed recovery must requalify on its own market before the
            // monitor may consider any other market.
            return false;
        }
        if (controller.activeSymbol && controller.activeSymbol !== this.getPredictionHedgeRecoveryMarketKey(symbol)) {
            const activeState = this.getPredictionHedgeRecoveryState(controller.activeSymbol);
            if (shouldBypassPredictionHedgeSignal(activeState)) return false;
        }
        return shouldEvaluatePredictionHedgeSignal(this.getPredictionHedgeRecoveryState(symbol));
    }

    shouldBypassPredictionHedgeEntry(symbol = '') {
        return shouldBypassPredictionHedgeSignal(this.getPredictionHedgeRecoveryState(symbol));
    }

    beginPredictionHedgeExecutionAttempt(symbol = '') {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller?.enabled) return { accepted: true, controlled: false, symbol: '', token: '' };
        const key = this.getPredictionHedgeRecoveryMarketKey(symbol || controller.activeSymbol);
        const token = `${this.getRuntimeSessionId()}:${key}:${++controller.executionSequence}`;
        const transition = beginPredictionHedgeExecution(this.getPredictionHedgeRecoveryState(key), token);
        if (transition.accepted) {
            controller.marketStates.set(key, transition.state);
            controller.activeSymbol = key;
        }
        this.logDefaultBotRuntime(transition.accepted ? 'execution-started' : 'duplicate-purchase-blocked', {
            reason: transition.reason,
            state: transition.state.phase,
            symbol: key,
        });
        return { accepted: transition.accepted, controlled: true, symbol: key, token };
    }

    markPredictionHedgeExecutionAwaitingSettlement(attempt = {}) {
        const controller = this.predictionHedgeRecoveryController;
        if (!attempt?.controlled || !controller?.enabled) return true;
        const key = this.getPredictionHedgeRecoveryMarketKey(attempt.symbol || controller.activeSymbol);
        const transition = markPredictionHedgeExecutionWaiting(
            this.getPredictionHedgeRecoveryState(key),
            attempt.token
        );
        if (transition.accepted) controller.marketStates.set(key, transition.state);
        this.logDefaultBotRuntime(transition.accepted ? 'waiting-for-settlement' : 'settlement-state-rejected', {
            reason: transition.reason,
            state: transition.state.phase,
            symbol: key,
        });
        return transition.accepted;
    }

    releasePredictionHedgeExecutionAttempt(attempt = {}, reason = 'purchase-failed') {
        const controller = this.predictionHedgeRecoveryController;
        if (!attempt?.controlled || !controller?.enabled) return;
        const key = this.getPredictionHedgeRecoveryMarketKey(attempt.symbol || controller.activeSymbol);
        const nextState = releasePredictionHedgeExecution(this.getPredictionHedgeRecoveryState(key), attempt.token);
        controller.marketStates.set(key, nextState);
        this.logDefaultBotRuntime('execution-released', { reason, state: nextState.phase, symbol: key });
    }

    stopPredictionHedgeExecutionController() {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller) return;
        controller.marketStates.forEach((state, key) => {
            controller.marketStates.set(key, stopPredictionHedgeExecution(state));
        });
        controller.activeSymbol = '';
        controller.postRecoveryRequalificationMarket = '';
        controller.strategyExecutions?.clear?.();
        this.logDefaultBotRuntime('execution-stopped', { reason: 'stop-request' });
    }

    isPredictionHedgeRecoveryActive(symbol = '') {
        return this.getPredictionHedgeRecoveryState(symbol)?.phase === PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY;
    }

    isPredictionHedgeExecutionMarketLocked() {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller?.enabled || !controller.activeSymbol) return false;
        return shouldBypassPredictionHedgeSignal(this.getPredictionHedgeRecoveryState(controller.activeSymbol));
    }

    acceptPredictionHedgeEntrySignal(symbol = '') {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller?.enabled) return;
        const key = this.getPredictionHedgeRecoveryMarketKey(symbol);
        const previousState = this.getPredictionHedgeRecoveryState(key);
        const nextState = acceptPredictionHedgeSignal(previousState);
        controller.marketStates.set(key, nextState);
        controller.activeSymbol = key;
        if (controller.postRecoveryRequalificationMarket === key) {
            // The post-recovery sequence requalified on its own market; the
            // monitor may look for another market only after this sequence ends.
            controller.postRecoveryRequalificationMarket = '';
        }
        const strategyExecution = this.defaultBotStrategyPendingExecution;
        if (Array.isArray(strategyExecution?.actions) && strategyExecution.actions.length) {
            controller.strategyExecutions.set(key, {
                ...strategyExecution,
                actions: strategyExecution.actions.map(action => ({ ...action })),
                symbol: strategyExecution.symbol || key,
            });
        }
        debugPredictionHedgeRecovery('signal-accepted', { symbol: key, state: nextState.phase });
        notify('journal__text--info', `${key}: current entry signal accepted. The configured trade is locked.`, {
            replace_key: `prediction-hedge-recovery-${key}`,
        });
    }

    stagePredictionHedgeRecoveryAutoMarketPurchase() {
        const controller = this.predictionHedgeRecoveryController;
        const monitor = this.predictionHedgeAutoMarketMonitor;
        const symbol = controller?.activeSymbol;
        if (!controller?.enabled || !monitor?.active || !symbol || monitor.purchasePending) return false;
        const marketState = monitor.marketStatesBySymbol?.get(symbol);
        if (!marketState) return false;

        this.predictionHedgeAutoMarketPurchaseContext = {
            symbol,
            displayName: marketState.displayName,
            tickKey: marketState.lastTickKey,
            digits: [...marketState.digits],
            recoveryContinuation: true,
        };
        return true;
    }

    stagePredictionHedgeRecoveryStrategyExecution(symbol = '') {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller?.enabled) return false;
        const key = this.getPredictionHedgeRecoveryMarketKey(symbol || controller.activeSymbol);
        const execution = controller.strategyExecutions.get(key);
        if (!Array.isArray(execution?.actions) || !execution.actions.length) return false;
        this.defaultBotStrategyPendingExecution = {
            ...execution,
            actions: execution.actions.map(action => ({ ...action })),
            symbol: execution.symbol || key,
        };
        return true;
    }

    recordPredictionHedgeRecoveryResult(profit, context = {}) {
        const controller = this.predictionHedgeRecoveryController;
        if (!controller?.enabled) return null;
        const key = this.getPredictionHedgeRecoveryMarketKey(context.symbol || controller.activeSymbol);
        const previousState = this.getPredictionHedgeRecoveryState(key);
        const transition = applyPredictionHedgeExecutionResult(previousState, profit);
        controller.marketStates.set(key, transition.state);

        if (
            transition.state.phase === PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY ||
            transition.state.phase === PREDICTION_HEDGE_EXECUTION_STATES.LOCKED
        ) {
            controller.activeSymbol = key;
        } else if (transition.state.phase === PREDICTION_HEDGE_EXECUTION_STATES.SCANNING) {
            controller.activeSymbol = '';
        }
        if (transition.state.phase === PREDICTION_HEDGE_EXECUTION_STATES.SCANNING) {
            controller.strategyExecutions.delete(key);
        }
        // With per-trade checking disabled and the monitor active, a completed
        // recovery requalifies on the recovery market before the monitor may
        // consider any other market; see canEvaluatePredictionHedgeSignal.
        if (
            transition.recovered &&
            !controller.checkEachTrade &&
            this.predictionHedgeAutoMarketMonitor?.marketStatesBySymbol?.has?.(key)
        ) {
            controller.postRecoveryRequalificationMarket = key;
        }

        if (transition.recovered && !controller.checkEachTrade && this.predictionHedgeConfig) {
            this.predictionHedgeConfig.entryTriggerSatisfied = false;
        }
        if (transition.recovered) {
            this.predictionHedgeAutoMarketCandidate = null;
            this.predictionHedgeAutoMarketPurchaseContext = null;
            if (this.configuredHedgeLegRecovery?.enabled) {
                this.configuredHedgeLegRecovery.legStakes = {};
                this.configuredHedgeLegRecovery.lossCounts = {};
                this.configuredHedgeLegRecovery.accumulatedLosses = {};
            }
        }

        const transitionChanged = transition.previousPhase !== transition.state.phase;
        debugPredictionHedgeRecovery('pnl-updated', {
            symbol: key,
            profit: Number(profit) || 0,
            cyclePnl: transition.state.cyclePnl,
            from: transition.previousPhase,
            to: transition.state.phase,
            hedge: context.hedge === true,
        });
        notify(
            transition.state.phase === PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY
                ? 'journal__text--warn'
                : 'journal__text--info',
            `${key}: execution state is ${transition.state.phase.replace(/_/g, ' ')}; recovery P/L is ${transition.state.cyclePnl.toFixed(2)}.`,
            { replace_key: `prediction-hedge-recovery-${key}` }
        );
        if (transitionChanged) {
            debugPredictionHedgeRecovery('state-transition', {
                symbol: key,
                from: transition.previousPhase,
                to: transition.state.phase,
            });
        }
        return transition;
    }

    configurePredictionHedge(config = {}) {
        const normalizedConfig = normalizePredictionHedgeConfig(config);
        const { contracts, predictions, predictionSources, legConfigs, legTradeOptions, enabled, entryTrigger } =
            normalizedConfig;
        const entryTriggerSignature = JSON.stringify({
            contracts,
            predictions,
            predictionSources,
            legTradeOptions,
            entryTrigger,
        });
        const entryTriggerSatisfied = Boolean(
            enabled &&
                config.checkConditionsEachTrade === false &&
                this.predictionHedgeConfig?.entryTriggerSatisfied &&
                this.predictionHedgeConfig?.entryTriggerSignature === entryTriggerSignature
        );
        syncPredictionHedgeContractTypes(this, contracts, enabled);

        this.predictionHedgeConfig = {
            ...normalizedConfig,
            entryTriggerSignature,
            entryTriggerSatisfied,
        };

        if (
            !shouldPreservePredictionHedgeExecutionController({
                currentOwner: this.predictionHedgeRecoveryController?.owner,
                requestedOwner: 'prediction-hedge',
                requestedEnabled: enabled,
            })
        ) {
            this.configurePredictionHedgeRecoveryController(this.predictionHedgeConfig, 'prediction-hedge');
        }

        this.configureConfiguredHedgeLegRecovery({
            enabled,
            // The per-leg recovery progression must survive the per-cycle
            // reconfiguration, so the base stake is the stable configured base
            // rather than the money-management-mutated current stake.
            baseStake: this.ensureManagedStakeState?.().baseStake || this.getManagedStake(),
            factor: 2,
            recoverWinningLeg: false,
            legConfigs,
        });
        this.configurePredictionHedgeAutoMarketMonitor(this.predictionHedgeConfig, 'prediction-hedge');

        window.BinaryBotManagedVariables = {
            ...(window.BinaryBotManagedVariables || {}),
            hedgeEnabled: enabled,
            hedgeLegAContract: contracts[0] || '',
            hedgeLegBContract: contracts[1] || '',
            hedgeLegAMoneyManagement: legConfigs[0]?.system || 'martingale',
            hedgeLegBMoneyManagement: legConfigs[1]?.system || 'martingale',
        };

        return this.predictionHedgeConfig;
    }

    configureDefaultBotExecution(rawConfig = {}) {
        const strategy = normalizeDefaultBotStrategyConfig(rawConfig.strategy || {});
        const config = {
            ...rawConfig,
            enabled: Boolean(rawConfig.enabled),
            autoMarketMonitor: Boolean(rawConfig.autoMarketMonitor),
            predictionMode: String(rawConfig.predictionMode || 'normal'),
            contracts: Array.from(
                new Set(
                    (strategy.enabled ? getDefaultBotStrategyContracts(strategy) : rawConfig.contracts || [])
                        .map(contract => String(contract || '').toUpperCase())
                        .filter(Boolean)
                )
            ),
            strategy,
        };
        const signature = String(rawConfig.signature || JSON.stringify(config));
        const changed = Boolean(
            this.defaultBotExecutionRuntimeSignature && this.defaultBotExecutionRuntimeSignature !== signature
        );
        if (changed) this.beginRuntimeSession('default-bot-execution-configuration');

        this.defaultBotExecutionRuntimeSignature = signature;
        this.defaultBotExecutionConfig = config;
        this.defaultBotStrategyConfig = strategy;
        const entryTrigger = config.entryTrigger || {};
        const supportsConditionalExecution =
            ['hedging', 'synchronized', 'strategy_builder', 'advanced_synchronized'].includes(config.predictionMode) ||
            (config.predictionMode === 'normal' && String(entryTrigger.mode || 'none') !== 'none');
        this.configurePredictionHedgeRecoveryController(
            {
                checkConditionsEachTrade: supportsConditionalExecution ? entryTrigger.checkEachTrade !== false : true,
                controllerEnabled: supportsConditionalExecution,
                recoverFirstBeforeRecheckingEntry:
                    supportsConditionalExecution && entryTrigger.recoverFirstBeforeRecheckingEntry === true,
                entryTrigger: supportsConditionalExecution ? entryTrigger : {},
            },
            'default-execution'
        );
        this.runtimePlan = {
            ...(this.runtimePlan || {}),
            defaultStrategy: Boolean(strategy.enabled),
            defaultAutoMarket: Boolean(config.autoMarketMonitor),
        };

        if (!strategy.enabled) {
            this.defaultBotStrategyStates?.clear?.();
            this.defaultBotStrategyPendingExecution = null;
        }
        if (this.predictionHedgeAutoMarketMonitor?.owner === 'default-bot' && !config.autoMarketMonitor) {
            this.stopPredictionHedgeAutoMarketMonitor();
        }
        if (
            shouldDefaultExecutionOwnAutoMarketMonitor({
                autoMarketMonitor: config.autoMarketMonitor,
                predictionMode: config.predictionMode,
                customHedgeMonitorEnabled: this.predictionHedgeConfig?.mode === 'custom',
            }) &&
            api_base.api
        ) {
            this.configurePredictionHedgeAutoMarketMonitor(config, 'default-bot');
        }
        debugDefaultBotRuntime('configured', {
            autoMarketMonitor: config.autoMarketMonitor,
            contracts: config.contracts,
            mode: config.predictionMode,
            strategyEnabled: strategy.enabled,
        });
        return config;
    }

    getDefaultBotStrategyMarketState(symbol, displayName = symbol, decimalPlaces = 2) {
        this.defaultBotStrategyStates = this.defaultBotStrategyStates || new Map();
        if (!this.defaultBotStrategyStates.has(symbol)) {
            this.defaultBotStrategyStates.set(
                symbol,
                createDefaultBotStrategyMarketState({ symbol, displayName, decimalPlaces })
            );
        }
        return this.defaultBotStrategyStates.get(symbol);
    }

    ensureDefaultBotStrategyCandles(state, strategy) {
        const requirements = getDefaultBotStrategyCandleRequirements(strategy);
        if (!requirements.length || !api_base.api) return true;
        state.candleLoads = state.candleLoads || new Map();
        const runtimeSessionId = this.getRuntimeSessionId();
        let ready = true;
        requirements.forEach(({ granularity, count }) => {
            if (state.candlesByGranularity.has(granularity)) return;
            ready = false;
            if (state.candleLoads.has(granularity)) return;
            const request = api_base.api
                .send({
                    ticks_history: state.symbol,
                    end: 'latest',
                    style: 'candles',
                    granularity,
                    count,
                    adjust_start_time: 1,
                })
                .then(response => {
                    if (runtimeSessionId !== this.getRuntimeSessionId() || response?.error) return;
                    seedDefaultBotStrategyCandles(state, granularity, response?.candles || []);
                    debugDefaultBotRuntime('candle-history-ready', {
                        symbol: state.symbol,
                        granularity,
                        candles: response?.candles?.length || 0,
                    });
                })
                .catch(error => {
                    debugDefaultBotRuntime('candle-history-failed', {
                        symbol: state.symbol,
                        granularity,
                        reason: error?.message || 'request-failed',
                    });
                })
                .finally(() => state.candleLoads.delete(granularity));
            state.candleLoads.set(granularity, request);
        });
        return ready;
    }

    evaluateDefaultBotStrategyEntry(rawConfig = {}, runtime = {}) {
        const strategy = normalizeDefaultBotStrategyConfig(rawConfig);
        if (!strategy.enabled || this.isRuntimeMonitorStopped()) return false;
        const symbol = runtime.symbol || this.tradeOptions?.symbol || this.options?.symbol || this.symbol;
        if (!symbol) return false;
        const pipSize = this.getPipSize?.();
        const decimalPlaces = Number(runtime.decimalPlaces ?? pipSize ?? 2);
        const state =
            runtime.state ||
            this.getDefaultBotStrategyMarketState(symbol, runtime.displayName || symbol, decimalPlaces);
        // A state created before the symbol's pip size loaded persists the
        // default (2) and every digit condition for this symbol would then
        // evaluate on the wrong precision for the whole session. Re-sync only
        // from a genuinely loaded pip size — never from the fallback itself,
        // which must not overwrite a monitor-provided precision.
        if (
            !runtime.state &&
            Number.isInteger(Number(pipSize)) &&
            Number(state.decimalPlaces) !== Number(pipSize)
        ) {
            state.decimalPlaces = Number(pipSize);
        }

        if (!runtime.state) {
            const cachedTicks = this.$scope?.ticksService?.ticks?.get?.(symbol) || [];
            if (!state.quotes.length && cachedTicks.length) {
                seedDefaultBotStrategyTicks(
                    state,
                    cachedTicks.map(tick => tick?.quote),
                    cachedTicks.map(tick => tick?.epoch),
                    getDefaultBotStrategyTickHistory(strategy)
                );
            } else if (cachedTicks.length) {
                // Replays every tick missed while a contract was open so movement
                // and lookback conditions stay continuous across settlements.
                ingestDefaultBotStrategyCachedTicks(state, cachedTicks, getDefaultBotStrategyTickHistory(strategy));
            }
        }
        if (!this.ensureDefaultBotStrategyCandles(state, strategy)) return false;

        const result = evaluateDefaultBotStrategy(strategy, state);
        if (!result.matched) return false;
        this.defaultBotStrategyPendingExecution = {
            actionIndex: result.actionIndex,
            actions: result.actions,
            pathId: result.pathId,
            signalKey: result.signalKey,
            symbol,
        };
        debugDefaultBotRuntime('signal-confirmed', {
            actions: result.actions.map(action => action.contract),
            pathId: result.pathId,
            signalKey: result.signalKey,
            symbol,
        });
        if (!runtime.silent) {
            notify(
                'journal__text--success',
                `${runtime.displayName || symbol}: strategy path confirmed. Trade action is ready for execution.`,
                { replace_key: 'default-bot-strategy-signal' }
            );
        }
        return true;
    }

    stageDefaultBotStrategyImmediateExecution() {
        const pending = this.defaultBotStrategyImmediateExecution;
        if (!pending?.symbol || !pending?.pathId) return false;
        const state = this.defaultBotStrategyStates?.get?.(pending.symbol);
        if (!state) {
            this.defaultBotStrategyImmediateExecution = null;
            return false;
        }
        const result = evaluateDefaultBotStrategy(this.defaultBotStrategyConfig, state);
        if (!result.matched) return false;
        // The evaluator returns the earliest ready signal for this market. When a
        // different path became ready first, adopting it keeps the back-to-back
        // chain alive instead of stranding both paths on a path-id mismatch.
        if (this.predictionHedgeAutoMarketCandidate && !this.predictionHedgeAutoMarketMonitor?.purchasePending) {
            this.completePredictionHedgeAutoMarketPurchase?.('strategy-chain-priority');
        }
        this.defaultBotStrategyPendingExecution = {
            actions: result.actions,
            actionIndex: result.actionIndex,
            pathId: result.pathId,
            signalKey: result.signalKey,
            symbol: pending.symbol,
        };
        return true;
    }

    registerDefaultBotStrategyContract(contractId, execution = {}) {
        if (!contractId || !execution?.pathId || !execution?.symbol) return false;
        const state = this.defaultBotStrategyStates?.get?.(execution.symbol);
        if (!state) return false;
        const marked = markDefaultBotStrategyActionDispatched(state, execution.pathId, execution.actionIndex || 0);
        if (!marked) return false;
        this.defaultBotStrategyActiveContracts = this.defaultBotStrategyActiveContracts || new Map();
        this.defaultBotStrategyActiveContracts.set(String(contractId), {
            actionIndex: execution.actionIndex || 0,
            pathId: execution.pathId,
            symbol: execution.symbol,
        });
        if (
            this.defaultBotStrategyImmediateExecution?.pathId === execution.pathId &&
            this.defaultBotStrategyImmediateExecution?.symbol === execution.symbol
        ) {
            this.defaultBotStrategyImmediateExecution = null;
        }
        this.logDefaultBotRuntime('strategy-action-purchased', {
            actionIndex: execution.actionIndex || 0,
            contractId,
            pathId: execution.pathId,
            symbol: execution.symbol,
        });
        return true;
    }

    recordDefaultBotStrategyActionResult(contract = {}) {
        const contractId = String(contract.contract_id || '');
        const execution = this.defaultBotStrategyActiveContracts?.get?.(contractId);
        if (!execution) return null;
        this.defaultBotStrategyActiveContracts.delete(contractId);
        const state = this.defaultBotStrategyStates?.get?.(execution.symbol);
        if (!state) return null;
        const profit = Number(contract.sell_price || 0) - Number(contract.buy_price || 0);
        const executionState = this.getPredictionHedgeRecoveryState(execution.symbol);
        const checkEntryConditions =
            this.isRuntimeMonitorStopped() || shouldEvaluatePredictionHedgeSignal(executionState);
        const transition = advanceDefaultBotStrategyAction(
            this.defaultBotStrategyConfig,
            state,
            execution.pathId,
            execution.actionIndex,
            profit > 0,
            { checkEntryConditions }
        );
        if (transition?.immediate) {
            this.defaultBotStrategyImmediateExecution = {
                actionIndex: transition.actionIndex,
                pathId: execution.pathId,
                symbol: execution.symbol,
            };
        }
        this.logDefaultBotRuntime('strategy-action-settled', {
            fromActionIndex: execution.actionIndex,
            immediate: Boolean(transition?.immediate),
            entryDecision: checkEntryConditions ? 'recheck-entry' : 'continue-locked-plan',
            pathId: execution.pathId,
            profit,
            requiresConditionCheck: Boolean(transition?.requiresConditionCheck),
            symbol: execution.symbol,
            toActionIndex: transition?.actionIndex ?? 0,
        });
        return transition;
    }

    stopPredictionHedgeAutoMarketMonitor() {
        const monitor = this.predictionHedgeAutoMarketMonitor;
        if (!monitor) {
            this.predictionHedgeAutoMarketCandidate = null;
            this.predictionHedgeAutoMarketPurchaseContext = null;
            return;
        }

        monitor.active = false;
        if (monitor.rescanTimer) {
            clearTimeout(monitor.rescanTimer);
            monitor.rescanTimer = null;
        }
        if (monitor.candidateWakeTimer) {
            clearTimeout(monitor.candidateWakeTimer);
            monitor.candidateWakeTimer = null;
        }
        monitor.pendingSymbols?.clear?.();
        monitor.messageSubscription?.unsubscribe?.();
        monitor.messageSubscription = null;
        (monitor.marketStates || []).forEach(state => {
            if (state.subscriptionId && api_base.api) {
                Promise.resolve(api_base.api.send({ forget: state.subscriptionId })).catch(() => {});
            }
            state.digits = [];
            state.runtime = { state: null };
        });
        monitor.marketStates = [];
        monitor.marketStatesBySymbol?.clear?.();
        this.predictionHedgeAutoMarketMonitor = null;
        this.predictionHedgeAutoMarketCandidate = null;
        this.predictionHedgeAutoMarketPurchaseContext = null;
    }

    beginPredictionHedgeAutoMarketPurchase() {
        const monitor = this.predictionHedgeAutoMarketMonitor;
        const context = this.predictionHedgeAutoMarketPurchaseContext;
        if (!monitor?.active || !context?.symbol) return null;

        monitor.purchasePending = true;
        monitor.purchaseSymbol = context.symbol;
        debugPredictionHedgeAutoMarket('purchase-started', {
            symbol: context.symbol,
            tickKey: context.tickKey,
            recoveryLocked: this.isPredictionHedgeExecutionMarketLocked(),
        });
        return { ...context, digits: Array.isArray(context.digits) ? [...context.digits] : [] };
    }

    completePredictionHedgeAutoMarketPurchase(outcome = 'completed') {
        const monitor = this.predictionHedgeAutoMarketMonitor;
        const context = this.predictionHedgeAutoMarketPurchaseContext;
        const candidate = context || this.predictionHedgeAutoMarketCandidate;
        if (monitor) {
            monitor.purchasePending = false;
            monitor.purchaseSymbol = '';
            const selectedState = monitor.marketStates?.find(state => state.symbol === context?.symbol);
            if (selectedState) selectedState.runtime = { state: null };
        }
        if (candidate?.pathId) {
            const strategyState = this.defaultBotStrategyStates?.get?.(candidate.symbol);
            discardDefaultBotStrategySignal(strategyState, candidate.pathId);
        }
        debugPredictionHedgeAutoMarket('purchase-released', {
            outcome,
            symbol: context?.symbol || this.predictionHedgeAutoMarketCandidate?.symbol || '',
        });
        this.predictionHedgeAutoMarketCandidate = null;
        this.predictionHedgeAutoMarketPurchaseContext = null;
    }

    configurePredictionHedgeAutoMarketMonitor(config = {}, requestedOwner = 'prediction-hedge') {
        const entryTrigger = config.entryTrigger || { mode: 'none' };
        const strategy = normalizeDefaultBotStrategyConfig(config.strategy || {});
        const defaultBotMonitorEnabled = Boolean(config.autoMarketMonitor);
        const legacyHedgeMonitorEnabled = Boolean(
            config.enabled && config.mode === 'custom' && entryTrigger.autoMarketMonitor
        );
        const enabled = defaultBotMonitorEnabled || legacyHedgeMonitorEnabled;
        if (this.isRuntimeMonitorStopped()) {
            this.stopPredictionHedgeAutoMarketMonitor();
            return;
        }
        if (!enabled || !api_base.api) {
            if (
                shouldStopPredictionHedgeAutoMarketMonitor({
                    currentOwner: this.predictionHedgeAutoMarketMonitor?.owner,
                    requestedOwner,
                })
            ) {
                this.stopPredictionHedgeAutoMarketMonitor();
            }
            return;
        }

        const signature = JSON.stringify({
            autoMarketGroups: normalizeAutoMarketGroups(config.autoMarketGroups || entryTrigger.autoMarketGroups),
            contracts: config.contracts,
            entryTrigger,
            predictionMode: config.predictionMode,
            strategy: strategy.signature,
            synchronizedEntry: config.synchronizedEntry,
        });
        const existing = this.predictionHedgeAutoMarketMonitor;
        if (existing?.signature === signature && existing.active) {
            return;
        }

        this.stopPredictionHedgeAutoMarketMonitor();
        const monitor = {
            active: true,
            owner: requestedOwner,
            signature,
            runtimeSessionId: this.getRuntimeSessionId(),
            marketStates: [],
            marketStatesBySymbol: new Map(),
            messageSubscription: null,
            purchasePending: false,
            purchaseSymbol: '',
            failedMarkets: [],
            incompatibleSymbols: new Set(),
            pendingSymbols: new Set(),
            rescanTimer: null,
            scanInFlight: false,
            candidateSequence: 0,
            candidateWakeTimer: null,
        };
        this.predictionHedgeAutoMarketMonitor = monitor;
        const isMonitorCurrent = () => monitor.active && monitor.runtimeSessionId === this.getRuntimeSessionId();

        const condition = entryTrigger.condition || {};
        const historyCount = Math.max(
            10,
            Math.min(
                20000,
                Math.max(
                    Number(entryTrigger.lookback) || 0,
                    Number(condition.count) + 2 || 0,
                    Number(condition.matchLookback) || 0,
                    Number(condition.percentageLookback) || 0,
                    Number(condition.breakoutLanding?.lookback) || 0,
                    Number(condition.reappearanceLanding?.lookback) || 0,
                    strategy.enabled ? getDefaultBotStrategyTickHistory(strategy) : 1000
                )
            )
        );
        const requiredContracts = new Set(
            (strategy.enabled ? getDefaultBotStrategyContracts(strategy) : config.contracts || [])
                .map(contract => String(contract).toUpperCase())
                .filter(contract => contract && contract !== 'BOTH')
        );
        const autoMarketGroups = normalizeAutoMarketGroups(config.autoMarketGroups || entryTrigger.autoMarketGroups);
        debugPredictionHedgeAutoMarket('monitor-started', {
            groups: autoMarketGroups,
            historyCount,
            owner: requestedOwner,
            requiredContracts: [...requiredContracts],
        });

        const evaluateMarket = state => {
            const candidate = this.predictionHedgeAutoMarketCandidate;
            if (
                candidate?.consumed &&
                !monitor.purchasePending &&
                Date.now() - Number(candidate.consumedAt || 0) >= AUTO_MARKET_CANDIDATE_TIMEOUT_MS
            ) {
                debugPredictionHedgeAutoMarket('candidate-expired-before-purchase', {
                    symbol: candidate.symbol,
                    tickKey: candidate.tickKey,
                });
                this.completePredictionHedgeAutoMarketPurchase('expired-before-purchase');
                return;
            }
            if (
                !isMonitorCurrent() ||
                monitor.purchasePending ||
                this.predictionHedgeAutoMarketCandidate?.consumed ||
                this.store.getState().scope !== constants.BEFORE_PURCHASE ||
                this.isRuntimeMonitorStopped() ||
                this.canEvaluatePredictionHedgeSignal(state.symbol) === false
            ) {
                return;
            }

            const strategyResult = strategy.enabled ? evaluateDefaultBotStrategy(strategy, state) : null;
            const matched = strategy.enabled
                ? strategyResult.matched || !defaultBotStrategyHasActionablePaths(strategy)
                : this.isUniversalEntryTrigger(
                      { ...entryTrigger, autoMarketMonitor: false },
                      {
                          digits: state.digits,
                          internalEvaluation: true,
                          quotes: state.quotes,
                          remember: false,
                          stateContainer: state.runtime,
                          symbol: state.symbol,
                          tickKey: state.lastTickKey,
                      }
                  );
            const synchronizedConfig = config.synchronizedEntry || this.synchronizedEntryConfig;
            const synchronizedMode =
                ['synchronized', 'advanced_synchronized'].includes(config.predictionMode) &&
                synchronizedConfig?.enabled;
            const autoMarketSynchronizedConfig =
                synchronizedMode && !synchronizedConfig?.sniperWindow?.enabled
                    ? {
                          ...synchronizedConfig,
                          sniperWindow: { enabled: true, timing: 'beginning', value: 1 },
                      }
                    : synchronizedConfig;
            const synchronizedEntryReady = synchronizedMode
                ? this.isSynchronizedSniperEntry(
                      autoMarketSynchronizedConfig,
                      entryTrigger,
                      matched,
                      {
                          currentConditionEvaluated: true,
                          epoch: Number(String(state.lastTickKey || '').split(':')[0]),
                          monitorState: state,
                          symbol: state.symbol,
                          tickEpochs: state.tickEpochs,
                          tickKey: state.lastTickKey,
                      },
                      true
                  )
                : matched;
            if (
                !synchronizedEntryReady ||
                monitor.purchasePending ||
                this.predictionHedgeAutoMarketCandidate?.consumed
            ) {
                return;
            }

            const previousCandidate = this.predictionHedgeAutoMarketCandidate;
            const nextCandidate = { tickKey: state.lastTickKey };
            if (!shouldReplaceDefaultBotAutoMarketCandidate(previousCandidate, nextCandidate)) {
                if (strategyResult?.pathId) {
                    discardDefaultBotStrategySignal(state, strategyResult.pathId);
                }
                debugPredictionHedgeAutoMarket('older-signal-ignored', {
                    candidateSymbol: previousCandidate.symbol,
                    candidateTickKey: previousCandidate.tickKey,
                    ignoredSymbol: state.symbol,
                    ignoredTickKey: state.lastTickKey,
                });
                return;
            }
            const preservesSameStrategySignal = Boolean(
                previousCandidate?.pathId &&
                    previousCandidate.symbol === state.symbol &&
                    previousCandidate.pathId === strategyResult?.pathId &&
                    previousCandidate.signalKey === strategyResult?.signalKey
            );
            if (previousCandidate?.pathId && !preservesSameStrategySignal) {
                const previousState = this.defaultBotStrategyStates?.get?.(previousCandidate.symbol);
                discardDefaultBotStrategySignal(previousState, previousCandidate.pathId);
            }
            monitor.candidateSequence += 1;
            const candidateSequence = monitor.candidateSequence;
            this.predictionHedgeAutoMarketCandidate = {
                ...createDefaultBotSignal({
                    runtimeSessionId: monitor.runtimeSessionId,
                    signalKey: strategyResult?.signalKey || state.lastTickKey,
                    symbol: state.symbol,
                    tickKey: state.lastTickKey,
                    ttlMs: AUTO_MARKET_CANDIDATE_TIMEOUT_MS,
                }),
                symbol: state.symbol,
                displayName: state.displayName,
                tickKey: state.lastTickKey,
                digits: [...state.digits],
                actions: strategyResult?.actions || [],
                actionIndex: strategyResult?.actionIndex || 0,
                pathId: strategyResult?.pathId || '',
                signalKey: strategyResult?.signalKey || '',
                sequence: candidateSequence,
            };
            if (previousCandidate) {
                debugPredictionHedgeAutoMarket('signal-replaced-by-newer-market', {
                    previousSymbol: previousCandidate.symbol,
                    symbol: state.symbol,
                    tickKey: state.lastTickKey,
                });
            }
            debugPredictionHedgeAutoMarket('signal-armed', {
                symbol: state.symbol,
                tickKey: state.lastTickKey,
                bufferedDigits: state.digits.length,
            });
            notify(
                'journal__text--info',
                `${state.displayName}: ${strategy.enabled ? 'strategy path' : 'entry conditions'} confirmed. Entry is armed on this market.`,
                { replace_key: 'prediction-hedge-auto-market-signal' }
            );
            if (monitor.candidateWakeTimer) clearTimeout(monitor.candidateWakeTimer);
            monitor.candidateWakeTimer = setTimeout(() => {
                monitor.candidateWakeTimer = null;
                const activeCandidate = this.predictionHedgeAutoMarketCandidate;
                if (
                    !isMonitorCurrent() ||
                    activeCandidate?.sequence !== candidateSequence ||
                    activeCandidate.consumed
                ) {
                    return;
                }
                const signalEpoch = Number(String(activeCandidate.tickKey || '').split(':')[0]);
                this.store.dispatch({
                    type: constants.NEW_TICK,
                    payload: `auto-market:${Number.isFinite(signalEpoch) ? signalEpoch : Date.now()}:${candidateSequence}`,
                });
                this.observer?.emit?.('CONTINUE');
                debugPredictionHedgeAutoMarket('signal-ready-for-purchase', {
                    sequence: candidateSequence,
                    symbol: activeCandidate.symbol,
                    tickKey: activeCandidate.tickKey,
                });
            }, 0);
        };

        // One routed listener handles every market subscription. Each market still
        // owns an isolated digit buffer and confirmation state, but live messages
        // are not reprocessed by one browser listener per subscribed market.
        monitor.messageSubscription = api_base.api.onMessage?.()?.subscribe(({ data }) => {
            if (
                !isMonitorCurrent() ||
                this.isRuntimeMonitorStopped() ||
                data?.msg_type !== 'tick' ||
                !data?.tick?.symbol
            ) {
                return;
            }
            const state = monitor.marketStatesBySymbol.get(data.tick.symbol);
            if (!state || (state.subscriptionId && data?.subscription?.id !== state.subscriptionId)) {
                return;
            }
            if (state.ingestTick?.(data.tick)) evaluateMarket(state);
        });

        const subscribeMarket = async market => {
            if (
                !isMonitorCurrent() ||
                monitor.marketStatesBySymbol.has(market.symbol) ||
                monitor.incompatibleSymbols.has(market.symbol)
            ) {
                return;
            }
            if (monitor.pendingSymbols.has(market.symbol)) return;
            monitor.pendingSymbols.add(market.symbol);
            try {
                const contractsResponse = await api_base.api.send({
                    contracts_for: market.symbol,
                });
                if (!isMonitorCurrent()) return;
                if (contractsResponse?.error) {
                    monitor.failedMarkets.push({ symbol: market.symbol, reason: 'contracts-for-failed' });
                    debugPredictionHedgeAutoMarket('market-skipped', {
                        symbol: market.symbol,
                        reason: contractsResponse?.error?.message || 'contracts-for-failed',
                    });
                    return;
                }
                const availableContracts = new Set(
                    (contractsResponse?.contracts_for?.available || []).map(item =>
                        String(item.contract_type || '').toUpperCase()
                    )
                );
                const missingContracts = [...requiredContracts].filter(contract => !availableContracts.has(contract));
                if (missingContracts.length) {
                    monitor.incompatibleSymbols.add(market.symbol);
                    debugPredictionHedgeAutoMarket('market-incompatible', {
                        symbol: market.symbol,
                        missingContracts,
                    });
                    return;
                }

                const historyResponse = await api_base.api.send({
                    ticks_history: market.symbol,
                    end: 'latest',
                    style: 'ticks',
                    count: historyCount,
                    adjust_start_time: 1,
                });
                if (!isMonitorCurrent()) return;
                if (historyResponse?.error) {
                    monitor.failedMarkets.push({ symbol: market.symbol, reason: 'history-failed' });
                    debugPredictionHedgeAutoMarket('market-skipped', {
                        symbol: market.symbol,
                        reason: historyResponse?.error?.message || 'history-failed',
                    });
                    return;
                }

                const pipSize = Number(
                    historyResponse?.pip_size ?? historyResponse?.history?.pip_size ?? market.pipSize ?? 2
                );
                const decimalPlaces = Number.isInteger(pipSize) && pipSize >= 0 ? pipSize : 2;
                const prices = historyResponse?.history?.prices || [];
                const times = historyResponse?.history?.times || [];
                // Reuse the live executor state for this symbol instead of
                // replacing it: a replacement dropped latched/awaiting
                // settlement path runtimes and the executor then lost its
                // armed signal mid-sequence. The reseed below still refreshes
                // the market data on the same object.
                const state =
                    (strategy.enabled && this.defaultBotStrategyStates?.get?.(market.symbol)) ||
                    createDefaultBotStrategyMarketState({
                        symbol: market.symbol,
                        displayName: market.displayName || market.symbol,
                        decimalPlaces,
                    });
                state.decimalPlaces = decimalPlaces;
                if (strategy.enabled) {
                    this.defaultBotStrategyStates = this.defaultBotStrategyStates || new Map();
                    this.defaultBotStrategyStates.set(market.symbol, state);
                }
                seedDefaultBotStrategyTicks(state, prices, times, historyCount);
                state.digits = prices
                    .map(price => String(Number(price).toFixed(decimalPlaces)).slice(-1))
                    .slice(-historyCount);
                state.tickEpochs = times.map(Number).filter(Number.isFinite).slice(-historyCount);
                state.runtime = { state: null };
                state.subscriptionId = null;
                state.ingestTick = null;

                if (strategy.enabled) {
                    const candleRequirements = getDefaultBotStrategyCandleRequirements(strategy);
                    for (const requirement of candleRequirements) {
                        const candleResponse = await api_base.api.send({
                            ticks_history: market.symbol,
                            end: 'latest',
                            style: 'candles',
                            granularity: requirement.granularity,
                            count: requirement.count,
                            adjust_start_time: 1,
                        });
                        if (!isMonitorCurrent()) return;
                        if (candleResponse?.error) {
                            throw new Error(
                                candleResponse.error.message ||
                                    `Unable to load ${requirement.granularity}s candle history.`
                            );
                        }
                        seedDefaultBotStrategyCandles(state, requirement.granularity, candleResponse?.candles || []);
                    }
                }
                const ingestTick = tick => {
                    const quote = tick?.quote;
                    const tickKey = `${tick?.epoch || ''}:${quote ?? ''}`;
                    if (quote === undefined || tickKey === state.lastTickKey) return false;
                    ingestDefaultBotStrategyTick(state, tick, historyCount);
                    state.digits.push(String(Number(quote).toFixed(state.decimalPlaces)).slice(-1));
                    state.tickEpochs.push(Number(tick?.epoch || 0));
                    if (state.digits.length > historyCount) {
                        state.digits.splice(0, state.digits.length - historyCount);
                    }
                    if (state.tickEpochs.length > historyCount) {
                        state.tickEpochs.splice(0, state.tickEpochs.length - historyCount);
                    }
                    return true;
                };
                state.ingestTick = ingestTick;

                const subscriptionResponse = await api_base.api.send({ ticks: market.symbol, subscribe: 1 });
                if (!isMonitorCurrent() || subscriptionResponse?.error) {
                    if (subscriptionResponse?.subscription?.id) {
                        Promise.resolve(api_base.api.send({ forget: subscriptionResponse.subscription.id })).catch(
                            () => {}
                        );
                    }
                    monitor.failedMarkets.push({ symbol: market.symbol, reason: 'subscription-failed' });
                    debugPredictionHedgeAutoMarket('market-skipped', {
                        symbol: market.symbol,
                        reason: subscriptionResponse?.error?.message || 'subscription-failed',
                    });
                    return;
                }
                state.subscriptionId = subscriptionResponse?.subscription?.id || null;
                monitor.marketStates.push(state);
                monitor.marketStatesBySymbol.set(state.symbol, state);
                if (ingestTick(subscriptionResponse?.tick)) evaluateMarket(state);
                debugPredictionHedgeAutoMarket('market-subscribed', {
                    symbol: state.symbol,
                    bufferedDigits: state.digits.length,
                });
                evaluateMarket(state);
            } catch (error) {
                if (!isMonitorCurrent()) return;
                monitor.failedMarkets.push({ symbol: market.symbol, reason: error?.message || 'subscription-error' });
                debugPredictionHedgeAutoMarket('market-error', {
                    symbol: market.symbol,
                    reason: error?.message || 'subscription-error',
                });
            } finally {
                monitor.pendingSymbols.delete(market.symbol);
            }
        };

        const scheduleRescan = () => {
            if (!isMonitorCurrent() || this.isRuntimeMonitorStopped()) return;
            if (monitor.rescanTimer) clearTimeout(monitor.rescanTimer);
            monitor.rescanTimer = setTimeout(runWorkerScan, AUTO_MARKET_RESCAN_DELAY_MS);
        };
        const runWorkerScan = async () => {
            if (!isMonitorCurrent() || this.isRuntimeMonitorStopped() || monitor.scanInFlight) return;
            monitor.scanInFlight = true;
            monitor.failedMarkets = [];
            try {
                const discoveredMarkets = await getAdvancedMarketGroupSymbols('all', autoMarketGroups);
                if (!isMonitorCurrent()) return;
                const markets = Array.from(
                    new Map(
                        discoveredMarkets.filter(market => market?.symbol).map(market => [market.symbol, market])
                    ).values()
                );
                const concurrency = 4;
                for (let index = 0; index < markets.length && isMonitorCurrent(); index += concurrency) {
                    await Promise.all(markets.slice(index, index + concurrency).map(subscribeMarket));
                }
                if (isMonitorCurrent() && !this.isRuntimeMonitorStopped()) {
                    const compatibleMarketCount = monitor.marketStates.length;
                    notify(
                        'journal__text--info',
                        compatibleMarketCount
                            ? `Auto-Market Monitor active on ${compatibleMarketCount} compatible market(s). Each market has isolated digit, confirmation, and purchase state.`
                            : 'Auto-Market Monitor is scanning supported markets. No eligible market is available in this scan cycle; monitoring continues.',
                        { replace_key: 'prediction-hedge-auto-market-status' }
                    );
                    debugPredictionHedgeAutoMarket('monitor-scan-complete', {
                        compatibleMarkets: compatibleMarketCount,
                        failedMarkets: monitor.failedMarkets.length,
                        requestedMarkets: markets.length,
                        selectedGroups: autoMarketGroups,
                    });
                }
            } catch (error) {
                if (isMonitorCurrent()) {
                    debugPredictionHedgeAutoMarket('monitor-scan-error', {
                        reason: error?.message || 'discovery-error',
                    });
                    notify(
                        'journal__text--info',
                        'Auto-Market Monitor is waiting for market data and will continue scanning.',
                        {
                            replace_key: 'prediction-hedge-auto-market-status',
                        }
                    );
                }
            } finally {
                monitor.scanInFlight = false;
                scheduleRescan();
            }
        };
        void runWorkerScan();
    }

    configureConfiguredHedgeLegRecovery(config = {}) {
        const enabled = Boolean(config.enabled);
        const baseStakeValue = Number(config.baseStake);
        const fallbackStake = Number(this.tradeOptions?.amount || this.getManagedStake() || 1);
        const baseStake = roundStake(
            Number.isFinite(baseStakeValue) && baseStakeValue > 0 ? baseStakeValue : fallbackStake
        );
        const factorValue = Number(config.factor);
        const factor = Number.isFinite(factorValue) && factorValue > 0 ? factorValue : 2;
        const legConfigs = Array.isArray(config.legConfigs)
            ? config.legConfigs.map(item => ({
                  system: item?.system || 'martingale',
                  parameter: ['compound_win', 'compound_loss'].includes(item?.system)
                      ? 1
                      : Math.max(0.01, Number(item?.parameter) || 2),
                  recoveryMode: ['martingale', 'add', 'percentage'].includes(item?.recoveryMode)
                      ? item.recoveryMode
                      : 'martingale',
              }))
            : this.configuredHedgeLegRecovery?.legConfigs || [];
        const signature = JSON.stringify({
            enabled,
            baseStake,
            factor,
            recoverWinningLeg: Boolean(config.recoverWinningLeg),
            legConfigs,
        });
        const preserveProgress = enabled && this.configuredHedgeLegRecovery?.signature === signature;

        this.configuredHedgeLegRecovery = {
            enabled,
            signature,
            baseStake,
            factor,
            recoverWinningLeg: Boolean(config.recoverWinningLeg),
            legStakes: preserveProgress ? this.configuredHedgeLegRecovery.legStakes || {} : {},
            legConfigs,
            lossCounts: preserveProgress ? this.configuredHedgeLegRecovery.lossCounts || {} : {},
            accumulatedLosses: preserveProgress ? this.configuredHedgeLegRecovery.accumulatedLosses || {} : {},
        };

        return this.configuredHedgeLegRecovery;
    }

    getConfiguredHedgeLegStake(contractType, index = 0) {
        const recovery = this.configuredHedgeLegRecovery;
        if (!recovery?.enabled) {
            return Number(this.tradeOptions?.amount || this.getManagedStake() || 1);
        }

        const key = this.normalizeConfiguredHedgeLegKey(contractType, index);
        if (!Number.isFinite(Number(recovery.legStakes[key])) || Number(recovery.legStakes[key]) <= 0) {
            recovery.legStakes[key] = recovery.baseStake;
        }

        return roundStake(recovery.legStakes[key]);
    }

    updateConfiguredHedgeLegRecovery(hedgeResult) {
        const recovery = this.configuredHedgeLegRecovery;
        if (!recovery?.enabled || !hedgeResult?.completed) {
            return recovery;
        }

        const baseStake = roundStake(recovery.baseStake || this.tradeOptions?.amount || 1);
        const factor = Number(recovery.factor || 2);
        const legs = hedgeResult.legs || {};
        const legEntries = Object.entries(legs);
        const compoundLegKeys = new Set();

        legEntries.forEach(([key, leg], legIndex) => {
            const policy = recovery.legConfigs?.[legIndex] || {};
            const compoundResult = applyHedgeCompoundLegResult({
                system: policy.system,
                baseStake,
                currentStake: recovery.legStakes[key],
                accumulatedLoss: recovery.accumulatedLosses[key],
                profit: leg?.profit,
            });

            if (!compoundResult) {
                return;
            }

            compoundLegKeys.add(key);
            recovery.legStakes[key] = compoundResult.currentStake;
            recovery.accumulatedLosses[key] = compoundResult.accumulatedLoss;
            recovery.lossCounts[key] =
                policy.system === 'compound_loss' && Number(leg?.profit) < 0
                    ? Math.max(0, Number(recovery.lossCounts[key]) || 0) + 1
                    : compoundResult.lossCount;
        });

        if (hedgeResult.result === 'win') {
            Object.keys(legs).forEach(key => {
                if (compoundLegKeys.has(key)) {
                    return;
                }
                recovery.legStakes[key] = baseStake;
                recovery.lossCounts[key] = 0;
                recovery.accumulatedLosses[key] = 0;
            });
            this.setHedgePairEvent({
                status: 'completed_win',
                title: 'Hedge recovery completed',
                details: 'Combined hedge returned to profit. Leg stakes reset to base stake.',
            });
            return recovery;
        }

        if (hedgeResult.result !== 'loss') {
            return recovery;
        }

        Object.entries(legs).forEach(([key, leg]) => {
            if (compoundLegKeys.has(key)) {
                return;
            }
            const legResult = leg?.result || '';
            const shouldRecover = recovery.recoverWinningLeg ? legResult === 'win' : legResult === 'loss';

            if (shouldRecover) {
                const legIndex = Object.keys(legs).indexOf(key);
                const policy = recovery.legConfigs?.[legIndex] || {
                    system: 'martingale',
                    parameter: factor,
                };
                const parameter = Math.max(0.01, Number(policy.parameter) || factor);
                const lossCount = Math.max(0, Number(recovery.lossCounts[key]) || 0) + 1;
                const accumulatedLoss =
                    Math.max(0, Number(recovery.accumulatedLosses[key]) || 0) + Math.abs(Number(leg.profit) || 0);
                recovery.lossCounts[key] = lossCount;
                recovery.accumulatedLosses[key] = accumulatedLoss;

                switch (policy.system) {
                    case 'percentage':
                        recovery.legStakes[key] = resolveBalancePercentageStake(
                            Number(this.getBalance('NUM') || 0),
                            parameter,
                            baseStake
                        );
                        break;
                    case 'add':
                        recovery.legStakes[key] = roundStake(baseStake + parameter * lossCount);
                        break;
                    case 'compound_loss':
                        recovery.legStakes[key] = roundStake(baseStake + accumulatedLoss);
                        break;
                    case 'compound_win':
                        recovery.legStakes[key] = baseStake;
                        break;
                    case 'cwr':
                        if (policy.recoveryMode === 'percentage') {
                            recovery.legStakes[key] = resolveBalancePercentageStake(
                                Number(this.getBalance('NUM') || 0),
                                parameter,
                                baseStake
                            );
                        } else if (policy.recoveryMode === 'add') {
                            recovery.legStakes[key] = roundStake(baseStake + parameter * lossCount);
                        } else {
                            recovery.legStakes[key] = roundStake(
                                baseStake * Math.pow(Math.max(1, parameter), lossCount)
                            );
                        }
                        break;
                    case 'martingale':
                    default:
                        recovery.legStakes[key] = roundStake(baseStake * Math.pow(Math.max(1, parameter), lossCount));
                        break;
                }
            } else if (!Number.isFinite(Number(recovery.legStakes[key])) || Number(recovery.legStakes[key]) <= 0) {
                recovery.legStakes[key] = baseStake;
            }
        });

        const recoverySummary = Object.entries(legs)
            .filter(([, leg]) => (recovery.recoverWinningLeg ? leg?.result === 'win' : leg?.result === 'loss'))
            .map(([key], index) => {
                const policy = recovery.legConfigs?.[Object.keys(legs).indexOf(key)] || {
                    system: 'martingale',
                    parameter: factor,
                };
                return `leg ${index + 1}: ${policy.system} ${policy.parameter}`;
            })
            .join(', ');
        this.setHedgePairEvent({
            status: 'completed_loss',
            title: recovery.recoverWinningLeg ? 'Winning-leg recovery applied' : 'Losing-leg recovery applied',
            details: `${recoverySummary || `Martingale factor ${factor}`} applied to the ${
                recovery.recoverWinningLeg ? 'winning' : 'losing'
            } hedge leg. Recovery continues until the combined hedge is positive.`,
        });

        return recovery;
    }

    isSessionProfitTargetReached(mode, amount) {
        const threshold = Math.abs(Number(amount) || 0);
        if (!threshold) return false;
        const profit = Number(this.sessionProfit || 0);
        return mode === 'stop_loss' ? profit <= -threshold : profit >= threshold;
    }

    isLastContractResult(result) {
        return this.lastContractResult === result;
    }

    ensureAccumulatorRuntime() {
        if (!this.accumulatorRuntime) {
            this.accumulatorRuntime = {
                currentContractId: null,
                currentTickCount: 0,
                history: [],
                lastResult: '',
                lastProfit: 0,
                liveProfit: 0,
                marketStats: [],
                marketStatsHistory: [],
                latestStatsProposal: null,
                knockedOut: false,
                lastSoldAtTicksKey: '',
                lastSoldAtProfitKey: '',
                lastNotifyKey: '',
                liveProposal: null,
                growthRate: Number(this.tradeOptions?.growth_rate || 1),
            };
        }
        return this.accumulatorRuntime;
    }

    normalizeAccumulatorGrowthRate(growthRate) {
        const numericGrowthRate = Number(growthRate);
        if (!Number.isFinite(numericGrowthRate) || numericGrowthRate <= 0) {
            return 0.01;
        }
        const decimalGrowthRate = numericGrowthRate >= 1 ? numericGrowthRate / 100 : numericGrowthRate;
        return Math.min(0.05, Math.max(0.01, decimalGrowthRate));
    }

    normalizeAccumulatorTickTarget(count, fallback = 20) {
        const numericCount = Number(count);
        if (!Number.isFinite(numericCount) || numericCount <= 0) {
            return fallback;
        }
        return Math.max(1, Math.floor(numericCount));
    }

    extractAccumulatorTickCount(contract = {}) {
        const directCount = Number(contract.tick_count ?? contract.ticks_stayed_in ?? contract.current_tick_count);
        if (Number.isFinite(directCount) && directCount >= 0) {
            return directCount;
        }

        const tickStreams = [
            contract.tick_stream,
            contract.audit_details?.all_ticks,
            contract.audit_details?.ticks,
            contract.contract_details?.ticks_stayed_in,
        ];
        const tickList = tickStreams.find(item => Array.isArray(item) && item.length > 0);
        if (tickList) {
            return tickList.flat().length;
        }

        return this.ensureAccumulatorRuntime().currentTickCount || 0;
    }

    recordAccumulatorContract(contract = {}) {
        if (contract.contract_type && contract.contract_type !== 'ACCU') {
            return;
        }

        const state = this.ensureAccumulatorRuntime();
        const contractId = contract.contract_id || this.contractId || state.currentContractId;
        const tickCount = this.extractAccumulatorTickCount(contract);

        if (contractId && state.currentContractId !== contractId) {
            state.currentContractId = contractId;
            state.currentTickCount = 0;
            state.lastSoldAtTicksKey = '';
            state.lastSoldAtProfitKey = '';
            state.liveProfit = 0;
            state.knockedOut = false;
        }

        state.currentTickCount = Math.max(Number(state.currentTickCount || 0), Number(tickCount || 0));
        state.liveProfit = Number(contract.bid_price || 0) - Number(contract.buy_price || 0);

        const isClosed = Boolean(contract.is_sold || contract.is_expired || contract.status === 'sold');
        if (!isClosed || !contractId) {
            return;
        }

        const hasRecordedContract = state.history.some(item => item.contractId === contractId);
        if (!hasRecordedContract) {
            const profit = Number(contract.sell_price || 0) - Number(contract.buy_price || 0);
            const result = profit > 0 ? 'profit' : profit < 0 ? 'loss' : 'breakeven';
            state.history.push({
                contractId,
                ticks: state.currentTickCount,
                profit,
                result,
            });
            state.history = state.history.slice(-100);
            state.lastProfit = profit;
            state.lastResult = result;
            state.knockedOut = result === 'loss' || Number(contract.sell_price || 0) <= 0;
        }
    }

    async prepareAccumulatorLiveRange(config = {}) {
        const state = this.ensureAccumulatorRuntime();
        const growthRate = this.normalizeAccumulatorGrowthRate(config.growthRate ?? this.tradeOptions?.growth_rate);
        const stake = roundStake(config.stake || this.tradeOptions?.amount || 1);
        const symbol = config.symbol || this.tradeOptions?.symbol || this.options?.symbol;
        const currency =
            this.tradeOptions?.currency || this.accountInfo?.currency || api_base.account_info?.currency || 'USD';

        state.growthRate = growthRate;

        if (!api_base.api || !symbol || !Number.isFinite(stake) || stake <= 0) {
            return false;
        }

        const request = {
            amount: stake,
            basis: 'stake',
            contract_type: 'ACCU',
            currency,
            growth_rate: growthRate,
            proposal: 1,
            subscribe: 1,
            symbol,
        };

        try {
            const response = await api_base.api.send(request);
            const proposal = response?.proposal;
            if (proposal) {
                state.liveProposal = proposal;
            }
            return true;
        } catch (error) {
            try {
                const fallbackResponse = await api_base.api.send({ ...request, subscribe: undefined });
                if (fallbackResponse?.proposal) {
                    state.liveProposal = fallbackResponse.proposal;
                    return true;
                }
            } catch (fallbackError) {
                notify(
                    'journal__text--warn',
                    `Accumulator range unavailable: ${fallbackError?.error?.message || fallbackError?.message || 'proposal failed'}`
                );
            }
            return false;
        }
    }

    getAccumulatorCurrentTickCount() {
        return Number(this.ensureAccumulatorRuntime().currentTickCount || 0);
    }

    getAccumulatorLastHistoryTickCount() {
        const state = this.ensureAccumulatorRuntime();
        if (state.marketStats.length) {
            return Number(state.marketStats[0] || 0);
        }
        const history = state.history;
        return history.length ? Number(history[history.length - 1].ticks || 0) : -1;
    }

    getAccumulatorLiveProfit() {
        return Number(this.ensureAccumulatorRuntime().liveProfit || 0);
    }

    getAccumulatorLastProfit() {
        return Number(this.ensureAccumulatorRuntime().lastProfit || 0);
    }

    getAccumulatorTickHistoryChain(count = 10) {
        const state = this.ensureAccumulatorRuntime();
        const chainCount = this.normalizeAccumulatorTickTarget(count, 20);
        const marketStats = state.marketStats.slice(0, chainCount);
        if (marketStats.length) {
            const liveStat = marketStats[0];
            const previousStats = marketStats
                .slice(1)
                .reverse()
                .map(item => String(item));
            return [...previousStats, `LIVE ${liveStat}`].join(' > ');
        }
        const completed = state.history.slice(-(chainCount - 1)).map(item => String(item.ticks));
        const liveLabel = state.currentContractId ? `LIVE ${state.currentTickCount || 0}` : '';
        const chain = liveLabel
            ? [...completed, liveLabel]
            : state.history.slice(-chainCount).map(item => String(item.ticks));

        return chain.length ? chain.join(' > ') : 'Waiting for accumulator history';
    }

    formatAccumulatorValue(value, fallback = 'pending') {
        if (value === null || value === undefined || value === '') {
            return fallback;
        }

        if (typeof value === 'number') {
            return Number.isFinite(value) ? String(value) : fallback;
        }

        return String(value);
    }

    getAccumulatorBarrierSnapshot() {
        const state = this.ensureAccumulatorRuntime();
        const proposal = state.latestStatsProposal || state.liveProposal || {};
        const details = proposal.contract_details || {};
        const displayValue = proposal.display_value || details.display_value;
        const lowBarrier =
            details.low_barrier ??
            details.lower_barrier ??
            details.barrier_low ??
            proposal.low_barrier ??
            proposal.lower_barrier;
        const highBarrier =
            details.high_barrier ??
            details.upper_barrier ??
            details.barrier_high ??
            proposal.high_barrier ??
            proposal.upper_barrier;
        const barrier = details.barrier ?? proposal.barrier;
        const spot = details.spot ?? proposal.spot ?? proposal.current_spot ?? displayValue;
        const growthRate = proposal.growth_rate ?? details.growth_rate ?? state.growthRate;
        const symbol =
            proposal.underlying_symbol ||
            details.underlying_symbol ||
            this.tradeOptions?.symbol ||
            this.symbol ||
            this.options?.symbol;
        const growthLabel = Number.isFinite(Number(growthRate))
            ? `${Number(growthRate) > 1 ? Number(growthRate) : Number(growthRate) * 100}%`
            : this.formatAccumulatorValue(growthRate);

        if (lowBarrier !== undefined || highBarrier !== undefined) {
            return `Market ${this.formatAccumulatorValue(symbol)} | growth ${growthLabel} | barrier now: lower ${this.formatAccumulatorValue(
                lowBarrier
            )} / upper ${this.formatAccumulatorValue(highBarrier)} | spot ${this.formatAccumulatorValue(spot)}`;
        }

        return `Market ${this.formatAccumulatorValue(symbol)} | growth ${growthLabel} | barrier now: ${this.formatAccumulatorValue(
            barrier
        )} | spot ${this.formatAccumulatorValue(spot)}`;
    }

    async refreshAccumulatorMarketStats(count = 10) {
        const state = this.ensureAccumulatorRuntime();
        const chainCount = this.normalizeAccumulatorTickTarget(count, 20);

        try {
            const stats = await Promise.race([
                this.fetchStatsForAccumulators(chainCount),
                new Promise(resolve => setTimeout(() => resolve(null), 6000)),
            ]);
            state.marketStats = Array.isArray(stats) ? stats.slice(0, chainCount).map(item => Number(item || 0)) : [];
            if (state.marketStats.length) {
                state.marketStatsHistory = state.marketStats.slice();
            }
            return state.marketStats;
        } catch (error) {
            notify(
                'journal__text--warn',
                `Accumulator stats unavailable: ${error?.message || 'waiting for proposal stats'}`
            );
            return state.marketStats;
        }
    }

    async isAccumulatorLastMarketStat(countValue = 0, historyCount = 20) {
        await this.refreshAccumulatorMarketStats(historyCount);
        return this.getAccumulatorLastHistoryTickCount() === Number(countValue);
    }

    async notifyAccumulatorTickHistory(title = 'Accumulator tick history', count = 10, blockId = '') {
        const state = this.ensureAccumulatorRuntime();
        const displayCount = Math.min(this.normalizeAccumulatorTickTarget(count, 10), 10);
        await this.refreshAccumulatorMarketStats(displayCount);
        const chain = this.getAccumulatorTickHistoryChain(displayCount);
        const message = `${String(title || 'Accumulator tick history')}: ${chain} | ${this.getAccumulatorBarrierSnapshot()}`;
        const notifyKey = `${blockId}:${message}`;

        if (state.lastNotifyKey === notifyKey) {
            return message;
        }

        state.lastNotifyKey = notifyKey;
        notify('journal__text--info', message, {
            block_id: blockId,
            replace_key: `accumulator-history:${blockId || 'default'}`,
        });
        return message;
    }

    isAccumulatorSurvivedAtLeastTicks(count = 20) {
        return this.getAccumulatorCurrentTickCount() >= this.normalizeAccumulatorTickTarget(count, 20);
    }

    async sellAccumulatorAtTicks(count = 20) {
        const state = this.ensureAccumulatorRuntime();
        const target = this.normalizeAccumulatorTickTarget(count, 20);
        const contractId = state.currentContractId || this.contractId;
        const sellKey = `${contractId}:${target}`;

        if (!contractId || state.lastSoldAtTicksKey === sellKey || !this.isAccumulatorSurvivedAtLeastTicks(target)) {
            return false;
        }

        state.lastSoldAtTicksKey = sellKey;
        notify('journal__text--success', `Accumulator tick target reached: selling at ${target} ticks.`);
        await this.sellAtMarket();
        return true;
    }

    async sellAccumulatorAtProfit(targetProfit = 0) {
        const state = this.ensureAccumulatorRuntime();
        const target = Number(targetProfit);
        const contractId = state.currentContractId || this.contractId;
        const sellKey = `${contractId}:profit:${target}`;

        if (!contractId || state.lastSoldAtProfitKey === sellKey || !Number.isFinite(target) || target <= 0) {
            return false;
        }

        if (this.getAccumulatorLiveProfit() < target || !this.isSellAtMarketAvailable()) {
            return false;
        }

        state.lastSoldAtProfitKey = sellKey;
        notify('journal__text--success', `Accumulator profit target reached: selling at ${target.toFixed(2)}.`);
        await this.sellAtMarket();
        return true;
    }

    isAccumulatorKnockedOut() {
        return Boolean(this.ensureAccumulatorRuntime().knockedOut);
    }

    isAccumulatorClosedResult(result = 'profit') {
        return this.ensureAccumulatorRuntime().lastResult === result;
    }

    loginAndGetBalance(token) {
        if (this.token === token) {
            return Promise.resolve();
        }
        // for strategies using total runs, GetTotalRuns function is trying to get loginid and it gets called before Proposals calls.
        // the below required loginid to be set in Proposal calls where loginAndGetBalance gets resolved.
        // Earlier this used to happen as soon as we get ticks_history response and by the time GetTotalRuns gets called we have required info.
        this.updateAccountInfo();
        return new Promise(resolve => {
            // Try to recover from a situation where API doesn't give us a correct response on
            // "proposal_open_contract" which would make the bot run forever. When there's a "sell"
            // event, wait a couple seconds for the API to give us the correct "proposal_open_contract"
            // response, if there's none after x seconds. Send an explicit request, which _should_
            // solve the issue. This is a backup!
            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data.msg_type === 'transaction' && data.transaction.action === 'sell') {
                    this.transaction_recovery_timeout = setTimeout(() => {
                        const { contract } = this.data;
                        const is_same_contract = contract.contract_id === data.transaction.contract_id;
                        const is_open_contract = contract.status === 'open';
                        if (is_same_contract && is_open_contract) {
                            api_base.api
                                .send({ proposal_open_contract: 1, contract_id: contract.contract_id })
                                .then(response => {
                                    const openContract = response?.proposal_open_contract;
                                    if (openContract?.contract_id) {
                                        this.handleOpenContract?.(openContract);
                                    }
                                })
                                .catch(() => null);
                        }
                    }, 1500);
                }
                resolve();
            });
            api_base.pushSubscription(subscription);
        });
    }

    observe() {
        this.observeOpenContract();
        this.observeBalance();
        this.observeProposals();
    }

    watch(watchName) {
        if (watchName === 'before') {
            return watchBefore(this.store);
        }
        return watchDuring(this.store);
    }

    prepareFastTickNextPurchase() {
        if (!this.options?.fastTickExecutionEnabled) {
            return false;
        }

        this.store.dispatch({ type: constants.START });
        this.makeDirectPurchaseDecision();
        return true;
    }

    makeDirectPurchaseDecision() {
        const { has_payout_block, is_basis_payout } = checkBlocksForProposalRequest();
        this.is_proposal_subscription_required = has_payout_block || is_basis_payout;

        if (this.is_proposal_subscription_required) {
            this.makeProposals({ ...this.options, ...this.tradeOptions });
            this.checkProposalReady();
        } else {
            this.store.dispatch(proposalsReady());
        }
    }
}

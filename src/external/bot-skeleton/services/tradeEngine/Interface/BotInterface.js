import { observer as globalObserver } from '../../../utils/observer';
import { api_base } from '../../api/api-base';
import ApiHelpers from '../../api/api-helpers';
import { V2GetActiveClientId, V2GetActiveToken } from '../../api/appId';
import {
    bollingerBreakoutRecoverySignal,
    bollingerMaRunsHedgeSignal,
    consumeBollingerBreakoutRecoveryEvent,
    consumeBollingerMaRunsHedgeEvent,
    getBollingerMaRunsHedgeEventTitle,
    getBollingerMaRunsHedgeLatestTicks,
    getBollingerBreakoutRecoveryEventTitle,
    getBollingerBreakoutRecoveryLatestTicks,
    resetBollingerMaRunsHedge,
    resetBollingerBreakoutRecovery,
} from '../utils/bollinger-strategy';
import {
    advancedScanMarket,
    advancedScanBollingerFallMarkets,
    advancedScanBollingerRiseMarkets,
    advancedScanDigitZoneHedgeMarkets,
    advancedScanDigitOverUnderDistributionMarkets,
    advancedScanIndependentDualHedgeMarkets,
    advancedScanOuterZoneHedgeMarkets,
    advancedScanMarketGroupQuality,
    advancedScanMarkets,
    getAdvancedMarketGroupSymbols,
    getAdvancedBestMarketFound,
    getAdvancedBestMarketName,
    getAdvancedBestMarketReason,
    getAdvancedBestMarketScore,
    getAdvancedBestMarketSymbol,
    getAdvancedBestMarketStrategy,
    getAdvancedBestMarketTrend,
    getAdvancedLatestDigits,
    getAdvancedLatestRfTicks,
    getAdvancedQualityScanDetails,
    getAdvancedScanSummary,
    getAdvancedDigitOverUnderSide,
    resetAdvancedDigitZoneHedgeSignals,
    isAdvancedDigitOverUnderSide,
    switchToAdvancedMarket,
    switchToAdvancedBestMarket,
} from '../utils/advanced-market-scanner';
import { createQualifiedDigitRuntime, validateQualifiedDigitSettings } from '../utils/qualified-digit-runtime';
import { createLeastDigitRuntime, validateLeastDigitSettings } from '../utils/least-digit-runtime';
import { createDetails } from '../utils/helpers';
import { createVolatilityRotationFeed } from '../utils/volatility-rotation-feed';

const getBotInterface = tradeEngine => {
    const getDetail = i => createDetails(tradeEngine.data.contract)[i];

    return {
        init: (...args) => {
            const result = tradeEngine.init(...args);
            // Notify UI (e.g. price tag) when symbol changes during bot execution
            const [, options] = args;
            if (options?.symbol) {
                globalObserver.emit('market.cycled', { symbol: options.symbol });
            }
            return result;
        },
        start: (...args) => tradeEngine.start(...args),
        stop: (...args) => tradeEngine.stop(...args),
        purchase: contract_type => tradeEngine.purchase(contract_type),
        purchaseConfiguredContracts: fallback_contract_type =>
            tradeEngine.purchaseConfiguredContracts(fallback_contract_type),
        purchaseDefaultStrategyActions: fallback_contract_type =>
            tradeEngine.purchaseDefaultStrategyActions(fallback_contract_type),
        purchaseMultiMarketSynchronizedEntry: fallback_contract_type =>
            tradeEngine.purchaseMultiMarketSynchronizedEntry(fallback_contract_type),
        purchaseBulk: (contract_type, count) => tradeEngine.purchaseBulk(contract_type, count),
        prepareFastTickNextPurchase: () => tradeEngine.prepareFastTickNextPurchase(),
        purchaseOverUnderHedge: config => tradeEngine.purchaseOverUnderHedge(config),
        purchaseDigitOverUnder: config => tradeEngine.purchaseDigitOverUnder(config),
        purchaseOnlyRunsHedge: config => tradeEngine.purchaseOnlyRunsHedge(config),
        purchaseDualContractHedge: config => tradeEngine.purchaseDualContractHedge(config),
        purchaseIndependentRiseFallHedge: config => tradeEngine.purchaseIndependentRiseFallHedge(config),
        purchaseIndependentEvenOddHedge: config => tradeEngine.purchaseIndependentEvenOddHedge(config),
        purchaseIndependentOverEvenHedge: config => tradeEngine.purchaseIndependentOverEvenHedge(config),
        purchaseDigitMatchHedge: config => tradeEngine.purchaseDigitMatchHedge(config),
        requestHedgeStrategyStop: () => {
            tradeEngine.hedgeStrategyStopRequested = true;
            globalObserver.emit('bot.trade_again', false);
            setTimeout(() => globalObserver.emit('bot.click_stop'), 0);
            return true;
        },
        resetHedgeStrategyStop: () => {
            tradeEngine.hedgeStrategyStopRequested = false;
            return true;
        },
        isHedgeStrategyStopped: () => Boolean(tradeEngine.hedgeStrategyStopRequested),
        consumeHedgePairEvent: () => tradeEngine.consumeHedgePairEvent(),
        getHedgePairEventTitle: () => tradeEngine.getHedgePairEvent().title,
        getHedgePairEventDetails: () => tradeEngine.getHedgePairEvent().details,
        getHedgePairEventStatus: () => tradeEngine.getHedgePairEvent().status,
        getHedgePairDefaultStake: () => Number(tradeEngine.tradeOptions?.amount || 1),
        getIndependentPositionStake: (contractType, index, symbol) =>
            tradeEngine.getIndependentPositionStake(contractType, index, symbol),
        applyManagedStake: amount => tradeEngine.applyManagedStake(amount),
        setManagedBaseStake: amount => tradeEngine.setManagedBaseStake(amount),
        applyManagedMartingale: factor => tradeEngine.applyManagedMartingale(factor),
        setManagedStakeFromBalancePercent: percent => tradeEngine.setManagedStakeFromBalancePercent(percent),
        resetManagedStake: () => tradeEngine.resetManagedStake(),
        limitManagedStake: maxStake => tradeEngine.limitManagedStake(maxStake),
        getManagedStake: () => tradeEngine.getManagedStake(),
        configureManagedStakeModule: (mode, fixedStake, percentage) =>
            tradeEngine.configureManagedStakeModule(mode, fixedStake, percentage),
        configureManagedMoneyManagement: config => tradeEngine.configureManagedMoneyManagement(config),
        configurePredictionHedge: config => tradeEngine.configurePredictionHedge(config),
        configureSynchronizedEntry: config => tradeEngine.configureSynchronizedEntry(config),
        configureDefaultBotExecution: config => tradeEngine.configureDefaultBotExecution(config),
        isUniversalEntryTrigger: config => tradeEngine.isUniversalEntryTrigger(config),
        isPredictionHedgeExecutionMarketLocked: () => tradeEngine.isPredictionHedgeExecutionMarketLocked(),
        isSynchronizedEntry: (config, selectedContract, entryConfig, entryConditionMatched) =>
            tradeEngine.isSynchronizedEntry(config, selectedContract, entryConfig, entryConditionMatched),
        configureConfiguredHedgeLegRecovery: config => tradeEngine.configureConfiguredHedgeLegRecovery(config),
        configureIndependentPositionRecovery: config => tradeEngine.configureIndependentPositionRecovery(config),
        configureMultiMarketSynchronizedEntry: config => tradeEngine.configureMultiMarketSynchronizedEntry(config),
        configureScannerLockedExecution: config => tradeEngine.configureScannerLockedExecution(config),
        configureBollingerSideFilter: config => tradeEngine.configureBollingerSideFilter(config),
        getBollingerSideFilterConfig: () => tradeEngine.getBollingerSideFilterConfig(),
        getMultiMarketSynchronizedEntryConfig: () => tradeEngine.getMultiMarketSynchronizedEntryConfig(),
        isMultiMarketSynchronizedEntryEnabled: () => tradeEngine.isMultiMarketSynchronizedEntryEnabled(),
        isSessionProfitTargetReached: (mode, amount) => tradeEngine.isSessionProfitTargetReached(mode, amount),
        isLastContractResult: result => tradeEngine.isLastContractResult(result),
        consumeDigitZoneEvent: () => tradeEngine.consumeDigitZoneEvent(),
        getDigitZoneEventTitle: () => tradeEngine.getDigitZoneEventTitle(),
        getDigitZoneEventDetails: () => tradeEngine.getDigitZoneEventDetails(),
        getDigitZoneSetupDigits: () => tradeEngine.getDigitZoneSetupDigits(),
        getDigitZoneLatestDigits: () => tradeEngine.getDigitZoneLatestDigits(),
        getDigitZoneWatchedDigits: () => tradeEngine.getDigitZoneWatchedDigits(),
        getDigitZoneBreakoutDigit: () => tradeEngine.getDigitZoneBreakoutDigit(),
        getDigitZoneAllowedBreakoutDigits: () => tradeEngine.getDigitZoneAllowedBreakoutDigits(),
        getLatestDigitChain: count => tradeEngine.getLatestDigitChain(count),
        getLatestRfTicks: count => tradeEngine.getLatestRfTicks(count),
        areLatestRfTicks: (direction, count) => tradeEngine.areLatestRfTicks(direction, count),
        isEvenOddStreakBreakout: count => tradeEngine.isEvenOddStreakBreakout(count),
        isCandleOpenEntry: config => tradeEngine.isCandleOpenEntry(config),
        isStrictCandleOpenEntry: config => tradeEngine.isStrictCandleOpenEntry(config),
        getStrictCandleOpenResolvedDirection: direction => tradeEngine.getStrictCandleOpenResolvedDirection(direction),
        isPersistentCandleOpenEntry: config => tradeEngine.isPersistentCandleOpenEntry(config),
        getPersistentCandleOpenResolvedDirection: direction =>
            tradeEngine.getPersistentCandleOpenResolvedDirection(direction),
        isCandleOpenWaitingForEntry: () => tradeEngine.isCandleOpenWaitingForEntry(),
        consumeEvenOddStreakEvent: () => tradeEngine.consumeEvenOddStreakEvent(),
        getEvenOddStreakEventTitle: () => tradeEngine.getEvenOddStreakEventTitle(),
        getEvenOddStreakEventDetails: () => tradeEngine.getEvenOddStreakEventDetails(),
        getEvenOddLatestDigits: () => tradeEngine.getEvenOddLatestDigits(),
        getEvenOddLatestParityChain: () => tradeEngine.getEvenOddLatestParityChain(),
        isHedgeResult: result => tradeEngine.isHedgeResult(result),
        getHedgeResult: () => tradeEngine.getHedgeResult(),
        getHedgeProfit: () => tradeEngine.getHedgeProfit(),
        getHedgeLegProfit: side => tradeEngine.getHedgeLegProfit(side),
        getHedgeLegResult: side => tradeEngine.getHedgeLegResult(side),
        isHedgeLegResult: (side, result) => tradeEngine.isHedgeLegResult(side, result),
        isHedgeCompleted: () => tradeEngine.isHedgeCompleted(),
        isHedgePartiallyPlaced: () => tradeEngine.isHedgePartiallyPlaced(),
        resetHedgeResult: () => tradeEngine.resetHedgeResult(),
        getAskPrice: contract_type => Number(getProposal(contract_type, tradeEngine).ask_price),
        getPayout: contract_type => Number(getProposal(contract_type, tradeEngine).payout),
        getPurchaseReference: () => tradeEngine.getPurchaseReference(),
        isSellAvailable: () => tradeEngine.isSellAtMarketAvailable(),
        sellAtMarket: () => tradeEngine.sellAtMarket(),
        getSellPrice: () => getSellPrice(tradeEngine),
        prepareAccumulatorLiveRange: config => tradeEngine.prepareAccumulatorLiveRange(config),
        getAccumulatorCurrentTickCount: () => tradeEngine.getAccumulatorCurrentTickCount(),
        getAccumulatorLastHistoryTickCount: () => tradeEngine.getAccumulatorLastHistoryTickCount(),
        getAccumulatorLiveProfit: () => tradeEngine.getAccumulatorLiveProfit(),
        getAccumulatorLastProfit: () => tradeEngine.getAccumulatorLastProfit(),
        refreshAccumulatorMarketStats: count => tradeEngine.refreshAccumulatorMarketStats(count),
        isAccumulatorLastMarketStat: (countValue, historyCount) =>
            tradeEngine.isAccumulatorLastMarketStat(countValue, historyCount),
        getAccumulatorTickHistoryChain: count => tradeEngine.getAccumulatorTickHistoryChain(count),
        notifyAccumulatorTickHistory: (title, count, blockId) =>
            tradeEngine.notifyAccumulatorTickHistory(title, count, blockId),
        isAccumulatorSurvivedAtLeastTicks: count => tradeEngine.isAccumulatorSurvivedAtLeastTicks(count),
        sellAccumulatorAtTicks: count => tradeEngine.sellAccumulatorAtTicks(count),
        sellAccumulatorAtProfit: targetProfit => tradeEngine.sellAccumulatorAtProfit(targetProfit),
        isAccumulatorKnockedOut: () => tradeEngine.isAccumulatorKnockedOut(),
        isAccumulatorClosedResult: result => tradeEngine.isAccumulatorClosedResult(result),
        isResult: result => getDetail(10) === result,
        isTradeAgain: result => globalObserver.emit('bot.trade_again', result),
        readDetails: i => getDetail(i - 1),
        bollingerBreakoutRecoverySignal: config => bollingerBreakoutRecoverySignal(tradeEngine, config),
        consumeBollingerBreakoutRecoveryEvent: () => consumeBollingerBreakoutRecoveryEvent(tradeEngine),
        getBollingerBreakoutRecoveryEventTitle: () => getBollingerBreakoutRecoveryEventTitle(tradeEngine),
        getBollingerBreakoutRecoveryLatestTicks: () => getBollingerBreakoutRecoveryLatestTicks(tradeEngine),
        resetBollingerBreakoutRecovery: () => resetBollingerBreakoutRecovery(tradeEngine),
        bollingerMaRunsHedgeSignal: config => bollingerMaRunsHedgeSignal(tradeEngine, config),
        consumeBollingerMaRunsHedgeEvent: () => consumeBollingerMaRunsHedgeEvent(tradeEngine),
        getBollingerMaRunsHedgeEventTitle: () => getBollingerMaRunsHedgeEventTitle(tradeEngine),
        getBollingerMaRunsHedgeLatestTicks: () => getBollingerMaRunsHedgeLatestTicks(tradeEngine),
        resetBollingerMaRunsHedge: () => resetBollingerMaRunsHedge(tradeEngine),
        advancedScanMarket: config => advancedScanMarket(tradeEngine, config),
        advancedScanBollingerFallMarkets: config => advancedScanBollingerFallMarkets(tradeEngine, config),
        advancedScanBollingerRiseMarkets: config => advancedScanBollingerRiseMarkets(tradeEngine, config),
        advancedScanDigitZoneHedgeMarkets: config => advancedScanDigitZoneHedgeMarkets(tradeEngine, config),
        advancedScanDigitOverUnderDistributionMarkets: config =>
            advancedScanDigitOverUnderDistributionMarkets(tradeEngine, config),
        advancedScanIndependentDualHedgeMarkets: config => advancedScanIndependentDualHedgeMarkets(tradeEngine, config),
        advancedScanOuterZoneHedgeMarkets: config => advancedScanOuterZoneHedgeMarkets(tradeEngine, config),
        advancedScanMarketGroupQuality: config => advancedScanMarketGroupQuality(tradeEngine, config),
        advancedScanMarkets: config => advancedScanMarkets(tradeEngine, config),
        getAdvancedBestMarketFound: () => getAdvancedBestMarketFound(tradeEngine),
        getAdvancedBestMarketSymbol: () => getAdvancedBestMarketSymbol(tradeEngine),
        getAdvancedBestMarketName: () => getAdvancedBestMarketName(tradeEngine),
        getAdvancedBestMarketReason: () => getAdvancedBestMarketReason(tradeEngine),
        getAdvancedBestMarketScore: () => getAdvancedBestMarketScore(tradeEngine),
        getAdvancedBestMarketStrategy: () => getAdvancedBestMarketStrategy(tradeEngine),
        getAdvancedBestMarketTrend: () => getAdvancedBestMarketTrend(tradeEngine),
        getAdvancedDigitOverUnderSide: () => getAdvancedDigitOverUnderSide(tradeEngine),
        isAdvancedDigitOverUnderSide: side => isAdvancedDigitOverUnderSide(tradeEngine, side),
        getAdvancedScanSummary: () => getAdvancedScanSummary(tradeEngine),
        getAdvancedQualityScanDetails: () => getAdvancedQualityScanDetails(tradeEngine),
        getAdvancedLatestRfTicks: (count, symbol) => getAdvancedLatestRfTicks(tradeEngine, count, symbol),
        getAdvancedLatestDigits: (count, symbol) => getAdvancedLatestDigits(tradeEngine, count, symbol),
        getVolatilityRotationSymbols: async () => {
            const available = new Set(
                (await getAdvancedMarketGroupSymbols('digit_supported_indices')).map(market => market.symbol)
            );
            const options = ApiHelpers.instance?.active_symbols?.getSymbolDropdownOptions('random_index') ?? [];
            return JSON.stringify(options.map(([, symbol]) => symbol).filter(symbol => available.has(symbol)));
        },
        switchVolatilityRotationMarket: async symbol => {
            if (!/^(?:R_\d+|1HZ\d+V)$/i.test(symbol)) return false;
            const api = api_base.api;
            if (api?.connection?.readyState !== 1 || tradeEngine.isRuntimeMonitorStopped()) return false;
            tradeEngine.volatilityRotationFeed?.stop();
            const session = tradeEngine.getRuntimeSessionId();
            const feed = createVolatilityRotationFeed(
                api,
                symbol,
                () => api_base.pip_sizes?.[symbol],
                () =>
                    tradeEngine.volatilityRotationFeed === feed &&
                    tradeEngine.getRuntimeSessionId() === session &&
                    !tradeEngine.isRuntimeMonitorStopped() &&
                    api_base.api === api
            );
            tradeEngine.volatilityRotationFeed = feed;
            if (!(await feed.start()) || tradeEngine.volatilityRotationFeed !== feed) return false;

            tradeEngine.options = { ...tradeEngine.options, symbol };
            tradeEngine.tradeOptions = { ...tradeEngine.tradeOptions, symbol };
            globalObserver.emit('market.cycled', { symbol });
            return true;
        },
        getVolatilityRotationTick: () => JSON.stringify(tradeEngine.volatilityRotationFeed?.read() ?? {}),
        waitForVolatilityRotationTick: epoch => tradeEngine.volatilityRotationFeed?.wait(epoch) ?? false,
        startLeastDigitMonitor: async (config, selectedSymbols, initialSymbol) => {
            const settings = validateLeastDigitSettings(config);
            const account = V2GetActiveClientId();
            const session = tradeEngine.getRuntimeSessionId();
            const supported = new Set(
                (await getAdvancedMarketGroupSymbols('digit_supported_indices')).map(market => market.symbol)
            );
            if (tradeEngine.getRuntimeSessionId() !== session || V2GetActiveClientId() !== account) return false;
            const symbols = [...new Set(selectedSymbols)].filter(symbol => supported.has(symbol));
            if (!account || !symbols.length || tradeEngine.isRuntimeMonitorStopped()) return false;
            const isCurrent = () => {
                const selectedAccount = V2GetActiveClientId();
                return !tradeEngine.isRuntimeMonitorStopped() && (!selectedAccount || selectedAccount === account);
            };
            const getApi = () => {
                const api = api_base.api;
                const token = V2GetActiveToken();
                return token && V2GetActiveClientId() === account && api_base.account_info?.loginid === account &&
                    api_base.token === token && api?.connection?.readyState === 1 ? api : null;
            };
            const notify = message => globalObserver.emit('ui.log.notify', { message, sound: 'silent' });
            tradeEngine.leastDigitRuntime?.stop();
            const runtime = createLeastDigitRuntime({
                symbols, initialSymbol, settings, getApi, isCurrent, notify,
                getPrecision: symbol => api_base.pip_sizes?.[symbol],
            });
            tradeEngine.leastDigitRuntime = runtime;
            notify('Scanning | Analyzing ' + settings.ticks + ' ticks per market');
            void runtime.start();
            return true;
        },
        purchaseLeastDigit: async () => {
            const runtime = tradeEngine.leastDigitRuntime;
            if (!runtime?.isCurrent()) throw new Error('The Least Digit bot run ended or the account changed.');
            if (!(await runtime.next()) || !runtime.isCurrent()) return false;

            tradeEngine.checkLimits(tradeEngine.tradeOptions);
            const stake = tradeEngine.getManagedStake();
            if (!Number.isFinite(stake) || stake <= 0) throw new Error('Invalid managed stake.');
            const order = runtime.reserve();
            if (!order) return false;
            const { symbol, contractType, barrier, id } = order;
            tradeEngine.options = { ...tradeEngine.options, symbol };
            tradeEngine.tradeOptions = { ...tradeEngine.tradeOptions, symbol };

            globalObserver.emit('ui.log.notify', {
                message: symbol + ' | Purchasing ' + { DIGITDIFF: 'Differs', DIGITUNDER: 'Under', DIGITOVER: 'Over' }[contractType] + ' ' + barrier,
                sound: 'silent',
            });
            const result = await tradeEngine.purchaseSingleDigitContract(contractType, { barrier, stake }, () => {
                if (!runtime.canSubmit(order)) {
                    throw Object.assign(new Error('The Least Digit order changed before submission.'), {
                        code: 'LeastDigitOrderStale',
                    });
                }
            });
            if (result?.code === 'LeastDigitOrderStale') {
                runtime.releaseUnsubmitted(id);
                return false;
            }
            if (result?.status !== 'success' || !runtime.confirm(id, tradeEngine.contractId)) {
                throw new Error(result?.details || 'Purchase was not confirmed. Check Transactions before restarting.');
            }
            globalObserver.emit('market.cycled', { symbol });
            return true;
        },
        settleLeastDigit: () => tradeEngine.leastDigitRuntime?.settle(tradeEngine.data.contract) ?? false,
        startQualifiedDigitMonitor: async (config, selectedSymbols) => {
            const settings = validateQualifiedDigitSettings(config);
            const session = tradeEngine.getRuntimeSessionId();
            const account = V2GetActiveClientId();
            let startupTimeout;
            const available = new Set((await Promise.race([
                getAdvancedMarketGroupSymbols('digit_supported_indices'),
                new Promise((_, reject) => {
                    startupTimeout = setTimeout(() => reject(new Error('Over/Under market discovery timed out.')), 12000);
                }),
            ]).finally(() => clearTimeout(startupTimeout))).map(item => item.symbol));
            const symbols = [...new Set(selectedSymbols)].filter(symbol => available.has(symbol));
            const getInactiveReason = () => {
                if (tradeEngine.runtimeMonitorsStopped) return 'monitor stopped';
                if (tradeEngine.$scope?.stopped) return 'interpreter stopped';
                if (api_base.is_stopping) return 'stop in progress';
                const selectedAccount = V2GetActiveClientId();
                return selectedAccount && selectedAccount !== account ? 'account selection changed' : null;
            };
            const isCurrent = () => !getInactiveReason();
            const getApi = () => {
                const api = api_base.api;
                const token = V2GetActiveToken();
                return token && V2GetActiveClientId() === account && api_base.account_info?.loginid === account && api_base.token === token &&
                    api?.connection?.readyState === 1 ? api : null;
            };
            if (!account || !isCurrent() || tradeEngine.getRuntimeSessionId() !== session || symbols.length < 2) return false;

            tradeEngine.qualifiedDigitRuntime?.stop();
            const runtime = createQualifiedDigitRuntime({
                getApi, symbols, size: settings.ticksToAnalyze, threshold: settings.threshold,
                getPrecision: symbol => api_base.pip_sizes?.[symbol], isCurrent,
                notify: (message, replace_key) => globalObserver.emit('ui.log.notify', {
                    message, sound: 'silent', replace_key,
                }),
            });
            runtime.getInactiveReason = getInactiveReason;
            tradeEngine.qualifiedDigitRuntime = runtime;
            void runtime.start();
            return true;
        },
        isQualifiedDigitMonitorCurrent: () => tradeEngine.qualifiedDigitRuntime?.isCurrent() ?? false,
        nextQualifiedDigitSignal: async () => JSON.stringify(await tradeEngine.qualifiedDigitRuntime?.next() ?? null),
        purchaseQualifiedDigit: async (cycle, candidate) => {
            const runtime = tradeEngine.qualifiedDigitRuntime;
            if (!runtime?.isCurrent()) {
                const reason = runtime?.getInactiveReason() || tradeEngine.runtimeSessionReason || 'monitor inactive';
                console.warn('Qualified Over/Under run ended:', reason);
                const diagnostic = new URLSearchParams(window.location.search).has('qualified_digit_diagnostics');
                throw new Error(diagnostic
                    ? 'Over/Under trading ended (' + reason + ').'
                    : 'Over/Under trading ended because the account or bot run changed.');
            }
            if (!runtime.isConnected()) {
                await new Promise(resolve => setTimeout(resolve, 250));
                return false;
            }
            tradeEngine.checkLimits(tradeEngine.tradeOptions);
            const { symbol, side } = cycle;
            const stake = tradeEngine.getManagedStake();
            if (!Number.isFinite(stake) || stake <= 0) throw new Error('Invalid Over/Under stake.');
            if (candidate) {
                if (candidate.symbol !== symbol || candidate.side !== side || !runtime.consume(candidate)) return false;
                tradeEngine.options = { ...tradeEngine.options, symbol };
                tradeEngine.tradeOptions = { ...tradeEngine.tradeOptions, symbol };
            } else if (!runtime.canContinueCycle(cycle) || tradeEngine.tradeOptions?.symbol !== symbol) {
                throw new Error('Over/Under continuation requires a confirmed trade on the same market and contract.');
            }

            const over = side === 'over';
            const result = await tradeEngine.purchaseDigitOverUnder({
                contractType: over ? 'DIGITOVER' : 'DIGITUNDER',
                barrier: over ? 3 : 6,
                stake,
            });
            if (!result) return false;
            if (candidate && result.status === 'success') {
                runtime.confirmCycle(cycle);
                globalObserver.emit('market.cycled', { symbol });
            }
            return true;
        },
        reportQualifiedDigitEvent: message => tradeEngine.qualifiedDigitRuntime?.reportEvent(message),
        completeQualifiedDigitCycle: symbol => tradeEngine.qualifiedDigitRuntime?.complete(symbol),
        switchToAdvancedMarket: symbol => switchToAdvancedMarket(tradeEngine, symbol),
        switchToAdvancedBestMarket: () => switchToAdvancedBestMarket(tradeEngine),
        resetAdvancedDigitZoneHedgeSignals: () => resetAdvancedDigitZoneHedgeSignals(tradeEngine),
        // CRITICAL: Dynamic token getter that always returns the current active account's token
        // This ensures Bot.init() uses the correct token even after account switches
        getCurrentToken: () => {
            // api_base.token is the single source of truth for the active account token
            return api_base.token;
        },
    };
};

const getProposal = (contract_type, tradeEngine) => {
    return tradeEngine.data.proposals.find(
        proposal =>
            proposal.contract_type === contract_type &&
            proposal.purchase_reference === tradeEngine.getPurchaseReference()
    );
};

const getSellPrice = tradeEngine => {
    return tradeEngine.getSellPrice();
};

export default getBotInterface;

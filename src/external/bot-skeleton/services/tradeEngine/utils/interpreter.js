import { isMultiplierContract } from '@/components/shared';
import cloneThorough from '@/utils/clone';
import JSInterpreter from '@deriv/js-interpreter/lib/js-interpreter.js';
import { unrecoverable_errors } from '../../../constants/messages';
import { observer as globalObserver } from '../../../utils/observer';
import { api_base } from '../../api/api-base';
import Interface from '../Interface';
import { createScope } from './cliTools';

JSInterpreter.prototype.takeStateSnapshot = function () {
    const newStateStack = cloneThorough(this.stateStack, undefined, undefined, undefined, true);
    return newStateStack;
};

JSInterpreter.prototype.restoreStateSnapshot = function (snapshot) {
    this.stateStack = cloneThorough(snapshot, undefined, undefined, undefined, true);
    this.global = this.stateStack[0].scope.object || this.stateStack[0].scope;
    this.initFunc_(this, this.global);
};

const botInitialized = bot => bot && bot.tradeEngine.options;
const botStarted = bot => botInitialized(bot) && bot.tradeEngine.tradeOptions;
const shouldRestartOnError = (bot, errorName = '') =>
    !unrecoverable_errors.includes(errorName) && botInitialized(bot) && bot.tradeEngine.options.shouldRestartOnError;

const shouldStopOnError = (bot, errorName = '') => {
    const stopErrors = ['SellNotAvailableCustom', 'ContractCreationFailure', 'InvalidtoBuy'];
    if (stopErrors.includes(errorName) && botInitialized(bot)) {
        return true;
    }
    return false;
};

const timeMachineEnabled = bot => botInitialized(bot) && bot.tradeEngine.options.timeMachineEnabled;

// TODO chek beforState & duringState & startState
const Interpreter = () => {
    let $scope = createScope();
    let bot = Interface($scope);
    let interpreter = {};
    let onFinish;
    const preparedApi = api_base.api;
    const preparedConnection = preparedApi?.connection;
    const preparedToken = api_base.token;
    const preparedAccountId = api_base.account_id;

    function canReuseForRun(symbol) {
        const { tradeEngine } = bot;
        if (
            onFinish ||
            $scope.stopped ||
            !symbol ||
            tradeEngine.symbol !== symbol ||
            !tradeEngine.checkTicksPromiseExists() ||
            !api_base.is_authorized ||
            !preparedAccountId ||
            !preparedToken ||
            preparedAccountId !== api_base.account_id ||
            preparedToken !== api_base.token ||
            preparedApi !== api_base.api ||
            preparedConnection !== api_base.api?.connection ||
            preparedConnection?.readyState !== 1
        ) {
            return false;
        }
        const tick = tradeEngine.getCachedLastTickRaw();
        const tickAge = Date.now() - Number(tick?.epoch) * 1000;
        return Number.isFinite(tick?.quote) && tickAge >= -1000 && tickAge <= 5000;
    }

    $scope.observer.register('REVERT', watchName =>
        revert(watchName === 'before' ? $scope.beforeState : $scope.duringState)
    );

    function init() {
        $scope = createScope();
        bot = Interface($scope);
        interpreter = {};
        onFinish = () => {};
    }

    function revert(state) {
        interpreter.restoreStateSnapshot(state);
        interpreter.paused_ = false;
        loop();
    }

    function loop() {
        if ($scope.stopped || !interpreter.run()) {
            onFinish(interpreter.pseudoToNative(interpreter.value));
        }
    }

    function createAsync(js_interpreter, func) {
        const asyncFunc = (...args) => {
            const callback = args.pop();

            // Workaround for unknown number of args
            const reversed_args = args.slice().reverse();
            const first_defined_arg_idx = reversed_args.findIndex(arg => arg !== undefined);

            // Remove extra undefined args from end of the args
            const function_args = first_defined_arg_idx < 0 ? [] : reversed_args.slice(first_defined_arg_idx).reverse();
            // End of workaround

            Promise.resolve(func(...function_args.map(arg => js_interpreter.pseudoToNative(arg))))
                .then(rv => {
                    callback(js_interpreter.nativeToPseudo(rv));
                    loop();
                })
                .catch(e => {
                    // e.error for errors get from API, e for code errors
                    $scope.observer.emit('Error', e.error || e);
                });
        };

        // TODO: This is a workaround, create issue on original repo, once fixed
        // remove this. We don't know how many args are going to be passed, so we
        // assume a max of 100.
        const MAX_ACCEPTABLE_FUNC_ARGS = 100;
        Object.defineProperty(asyncFunc, 'length', { value: MAX_ACCEPTABLE_FUNC_ARGS + 1 });
        return js_interpreter.createAsyncFunction(asyncFunc);
    }

    function initFunc(js_interpreter, scope) {
        const bot_interface = bot.getInterface();
        const { getTicksInterface, alert, prompt, sleep, console: custom_console } = bot_interface;
        const ticks_interface = getTicksInterface;

        for (const name of ['getVolatilityRotationSymbols', 'switchVolatilityRotationMarket', 'waitForVolatilityRotationTick', 'startQualifiedDigitMonitor', 'nextQualifiedDigitSignal', 'purchaseQualifiedDigit', 'startLeastDigitMonitor', 'purchaseLeastDigit']) {
            ticks_interface[name] = bot_interface[name];
        }

        js_interpreter.setProperty(scope, 'console', js_interpreter.nativeToPseudo(custom_console));
        js_interpreter.setProperty(scope, 'alert', js_interpreter.nativeToPseudo(alert));
        js_interpreter.setProperty(scope, 'prompt', js_interpreter.nativeToPseudo(prompt));
        js_interpreter.setProperty(
            scope,
            'getPurchaseReference',
            js_interpreter.nativeToPseudo(bot_interface.getPurchaseReference)
        );

        const pseudo_bot_interface = js_interpreter.nativeToPseudo(bot_interface);

        Object.entries(ticks_interface).forEach(([name, f]) =>
            js_interpreter.setProperty(pseudo_bot_interface, name, createAsync(js_interpreter, f))
        );

        js_interpreter.setProperty(
            pseudo_bot_interface,
            'start',
            js_interpreter.nativeToPseudo((...args) => {
                const { start } = bot_interface;
                if (shouldRestartOnError(bot)) {
                    $scope.startState = js_interpreter.takeStateSnapshot();
                }
                start(...args);
            })
        );

        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchase',
            createAsync(js_interpreter, bot_interface.purchase)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseBulk',
            createAsync(js_interpreter, bot_interface.purchaseBulk)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'prepareFastTickNextPurchase',
            js_interpreter.nativeToPseudo(bot_interface.prepareFastTickNextPurchase)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseConfiguredContracts',
            createAsync(js_interpreter, bot_interface.purchaseConfiguredContracts)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseDefaultStrategyActions',
            createAsync(js_interpreter, bot_interface.purchaseDefaultStrategyActions)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseMultiMarketSynchronizedEntry',
            createAsync(js_interpreter, bot_interface.purchaseMultiMarketSynchronizedEntry)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseOverUnderHedge',
            createAsync(js_interpreter, bot_interface.purchaseOverUnderHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseDigitOverUnder',
            createAsync(js_interpreter, bot_interface.purchaseDigitOverUnder)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseOnlyRunsHedge',
            createAsync(js_interpreter, bot_interface.purchaseOnlyRunsHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseDualContractHedge',
            createAsync(js_interpreter, bot_interface.purchaseDualContractHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseIndependentRiseFallHedge',
            createAsync(js_interpreter, bot_interface.purchaseIndependentRiseFallHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseIndependentEvenOddHedge',
            createAsync(js_interpreter, bot_interface.purchaseIndependentEvenOddHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseIndependentOverEvenHedge',
            createAsync(js_interpreter, bot_interface.purchaseIndependentOverEvenHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'purchaseDigitMatchHedge',
            createAsync(js_interpreter, bot_interface.purchaseDigitMatchHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getIndependentPositionStake',
            js_interpreter.createNativeFunction(bot_interface.getIndependentPositionStake)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'consumeHedgePairEvent',
            js_interpreter.nativeToPseudo(bot_interface.consumeHedgePairEvent)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgePairEventTitle',
            js_interpreter.nativeToPseudo(bot_interface.getHedgePairEventTitle)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgePairEventDetails',
            js_interpreter.nativeToPseudo(bot_interface.getHedgePairEventDetails)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgePairEventStatus',
            js_interpreter.nativeToPseudo(bot_interface.getHedgePairEventStatus)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgePairDefaultStake',
            js_interpreter.nativeToPseudo(bot_interface.getHedgePairDefaultStake)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'applyManagedStake',
            js_interpreter.nativeToPseudo(bot_interface.applyManagedStake)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'setManagedBaseStake',
            js_interpreter.nativeToPseudo(bot_interface.setManagedBaseStake)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'applyManagedMartingale',
            js_interpreter.nativeToPseudo(bot_interface.applyManagedMartingale)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'setManagedStakeFromBalancePercent',
            js_interpreter.nativeToPseudo(bot_interface.setManagedStakeFromBalancePercent)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'resetManagedStake',
            js_interpreter.nativeToPseudo(bot_interface.resetManagedStake)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'limitManagedStake',
            js_interpreter.nativeToPseudo(bot_interface.limitManagedStake)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getManagedStake',
            js_interpreter.nativeToPseudo(bot_interface.getManagedStake)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureManagedStakeModule',
            js_interpreter.nativeToPseudo(bot_interface.configureManagedStakeModule)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureManagedMoneyManagement',
            js_interpreter.nativeToPseudo(bot_interface.configureManagedMoneyManagement)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configurePredictionHedge',
            js_interpreter.nativeToPseudo(bot_interface.configurePredictionHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureSynchronizedEntry',
            js_interpreter.nativeToPseudo(bot_interface.configureSynchronizedEntry)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureDefaultBotExecution',
            js_interpreter.nativeToPseudo(bot_interface.configureDefaultBotExecution)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isUniversalEntryTrigger',
            js_interpreter.nativeToPseudo(bot_interface.isUniversalEntryTrigger)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isPredictionHedgeExecutionMarketLocked',
            js_interpreter.nativeToPseudo(bot_interface.isPredictionHedgeExecutionMarketLocked)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isSynchronizedEntry',
            js_interpreter.nativeToPseudo(bot_interface.isSynchronizedEntry)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureConfiguredHedgeLegRecovery',
            js_interpreter.nativeToPseudo(bot_interface.configureConfiguredHedgeLegRecovery)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureIndependentPositionRecovery',
            js_interpreter.nativeToPseudo(bot_interface.configureIndependentPositionRecovery)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureMultiMarketSynchronizedEntry',
            js_interpreter.nativeToPseudo(bot_interface.configureMultiMarketSynchronizedEntry)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureScannerLockedExecution',
            js_interpreter.nativeToPseudo(bot_interface.configureScannerLockedExecution)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'configureBollingerSideFilter',
            js_interpreter.nativeToPseudo(bot_interface.configureBollingerSideFilter)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getBollingerSideFilterConfig',
            js_interpreter.nativeToPseudo(bot_interface.getBollingerSideFilterConfig)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getMultiMarketSynchronizedEntryConfig',
            js_interpreter.nativeToPseudo(bot_interface.getMultiMarketSynchronizedEntryConfig)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isMultiMarketSynchronizedEntryEnabled',
            js_interpreter.nativeToPseudo(bot_interface.isMultiMarketSynchronizedEntryEnabled)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isCandleOpenWaitingForEntry',
            js_interpreter.nativeToPseudo(bot_interface.isCandleOpenWaitingForEntry)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isSessionProfitTargetReached',
            js_interpreter.nativeToPseudo(bot_interface.isSessionProfitTargetReached)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isLastContractResult',
            js_interpreter.nativeToPseudo(bot_interface.isLastContractResult)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'consumeDigitZoneEvent',
            js_interpreter.nativeToPseudo(bot_interface.consumeDigitZoneEvent)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getDigitZoneEventTitle',
            js_interpreter.nativeToPseudo(bot_interface.getDigitZoneEventTitle)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getDigitZoneEventDetails',
            js_interpreter.nativeToPseudo(bot_interface.getDigitZoneEventDetails)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getDigitZoneSetupDigits',
            js_interpreter.nativeToPseudo(bot_interface.getDigitZoneSetupDigits)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getDigitZoneLatestDigits',
            js_interpreter.nativeToPseudo(bot_interface.getDigitZoneLatestDigits)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getDigitZoneWatchedDigits',
            js_interpreter.nativeToPseudo(bot_interface.getDigitZoneWatchedDigits)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getDigitZoneBreakoutDigit',
            js_interpreter.nativeToPseudo(bot_interface.getDigitZoneBreakoutDigit)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getDigitZoneAllowedBreakoutDigits',
            js_interpreter.nativeToPseudo(bot_interface.getDigitZoneAllowedBreakoutDigits)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getLatestDigitChain',
            js_interpreter.nativeToPseudo(bot_interface.getLatestDigitChain)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getLatestRfTicks',
            js_interpreter.nativeToPseudo(bot_interface.getLatestRfTicks)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'areLatestRfTicks',
            js_interpreter.nativeToPseudo(bot_interface.areLatestRfTicks)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isEvenOddStreakBreakout',
            js_interpreter.nativeToPseudo(bot_interface.isEvenOddStreakBreakout)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'consumeEvenOddStreakEvent',
            js_interpreter.nativeToPseudo(bot_interface.consumeEvenOddStreakEvent)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getEvenOddStreakEventTitle',
            js_interpreter.nativeToPseudo(bot_interface.getEvenOddStreakEventTitle)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getEvenOddStreakEventDetails',
            js_interpreter.nativeToPseudo(bot_interface.getEvenOddStreakEventDetails)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getEvenOddLatestDigits',
            js_interpreter.nativeToPseudo(bot_interface.getEvenOddLatestDigits)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getEvenOddLatestParityChain',
            js_interpreter.nativeToPseudo(bot_interface.getEvenOddLatestParityChain)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isHedgeResult',
            js_interpreter.nativeToPseudo(bot_interface.isHedgeResult)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgeResult',
            js_interpreter.nativeToPseudo(bot_interface.getHedgeResult)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgeProfit',
            js_interpreter.nativeToPseudo(bot_interface.getHedgeProfit)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgeLegProfit',
            js_interpreter.nativeToPseudo(bot_interface.getHedgeLegProfit)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getHedgeLegResult',
            js_interpreter.nativeToPseudo(bot_interface.getHedgeLegResult)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isHedgeLegResult',
            js_interpreter.nativeToPseudo(bot_interface.isHedgeLegResult)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isHedgeCompleted',
            js_interpreter.nativeToPseudo(bot_interface.isHedgeCompleted)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isHedgePartiallyPlaced',
            js_interpreter.nativeToPseudo(bot_interface.isHedgePartiallyPlaced)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'resetHedgeResult',
            js_interpreter.nativeToPseudo(bot_interface.resetHedgeResult)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'requestHedgeStrategyStop',
            js_interpreter.nativeToPseudo(bot_interface.requestHedgeStrategyStop)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'resetHedgeStrategyStop',
            js_interpreter.nativeToPseudo(bot_interface.resetHedgeStrategyStop)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isHedgeStrategyStopped',
            js_interpreter.nativeToPseudo(bot_interface.isHedgeStrategyStopped)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAskPrice',
            js_interpreter.nativeToPseudo(bot_interface.getAskPrice)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getPayout',
            js_interpreter.nativeToPseudo(bot_interface.getPayout)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'sellAtMarket',
            createAsync(js_interpreter, bot_interface.sellAtMarket)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'prepareAccumulatorLiveRange',
            createAsync(js_interpreter, bot_interface.prepareAccumulatorLiveRange)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAccumulatorCurrentTickCount',
            js_interpreter.nativeToPseudo(bot_interface.getAccumulatorCurrentTickCount)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAccumulatorLastHistoryTickCount',
            js_interpreter.nativeToPseudo(bot_interface.getAccumulatorLastHistoryTickCount)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAccumulatorLiveProfit',
            js_interpreter.nativeToPseudo(bot_interface.getAccumulatorLiveProfit)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAccumulatorLastProfit',
            js_interpreter.nativeToPseudo(bot_interface.getAccumulatorLastProfit)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'refreshAccumulatorMarketStats',
            createAsync(js_interpreter, bot_interface.refreshAccumulatorMarketStats)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isAccumulatorLastMarketStat',
            createAsync(js_interpreter, bot_interface.isAccumulatorLastMarketStat)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAccumulatorTickHistoryChain',
            js_interpreter.nativeToPseudo(bot_interface.getAccumulatorTickHistoryChain)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'notifyAccumulatorTickHistory',
            createAsync(js_interpreter, bot_interface.notifyAccumulatorTickHistory)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isAccumulatorSurvivedAtLeastTicks',
            js_interpreter.nativeToPseudo(bot_interface.isAccumulatorSurvivedAtLeastTicks)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'sellAccumulatorAtTicks',
            createAsync(js_interpreter, bot_interface.sellAccumulatorAtTicks)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'sellAccumulatorAtProfit',
            createAsync(js_interpreter, bot_interface.sellAccumulatorAtProfit)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isAccumulatorKnockedOut',
            js_interpreter.nativeToPseudo(bot_interface.isAccumulatorKnockedOut)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isAccumulatorClosedResult',
            js_interpreter.nativeToPseudo(bot_interface.isAccumulatorClosedResult)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'bollingerBreakoutRecoverySignal',
            createAsync(js_interpreter, bot_interface.bollingerBreakoutRecoverySignal)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'consumeBollingerBreakoutRecoveryEvent',
            js_interpreter.nativeToPseudo(bot_interface.consumeBollingerBreakoutRecoveryEvent)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getBollingerBreakoutRecoveryEventTitle',
            js_interpreter.nativeToPseudo(bot_interface.getBollingerBreakoutRecoveryEventTitle)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getBollingerBreakoutRecoveryLatestTicks',
            js_interpreter.nativeToPseudo(bot_interface.getBollingerBreakoutRecoveryLatestTicks)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'resetBollingerBreakoutRecovery',
            js_interpreter.nativeToPseudo(bot_interface.resetBollingerBreakoutRecovery)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'bollingerMaRunsHedgeSignal',
            createAsync(js_interpreter, bot_interface.bollingerMaRunsHedgeSignal)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'consumeBollingerMaRunsHedgeEvent',
            js_interpreter.nativeToPseudo(bot_interface.consumeBollingerMaRunsHedgeEvent)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getBollingerMaRunsHedgeEventTitle',
            js_interpreter.nativeToPseudo(bot_interface.getBollingerMaRunsHedgeEventTitle)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getBollingerMaRunsHedgeLatestTicks',
            js_interpreter.nativeToPseudo(bot_interface.getBollingerMaRunsHedgeLatestTicks)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'resetBollingerMaRunsHedge',
            js_interpreter.nativeToPseudo(bot_interface.resetBollingerMaRunsHedge)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanMarket',
            createAsync(js_interpreter, bot_interface.advancedScanMarket)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanMarkets',
            createAsync(js_interpreter, bot_interface.advancedScanMarkets)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanBollingerRiseMarkets',
            createAsync(js_interpreter, bot_interface.advancedScanBollingerRiseMarkets)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanBollingerFallMarkets',
            createAsync(js_interpreter, bot_interface.advancedScanBollingerFallMarkets)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanDigitZoneHedgeMarkets',
            createAsync(js_interpreter, bot_interface.advancedScanDigitZoneHedgeMarkets)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanDigitOverUnderDistributionMarkets',
            createAsync(js_interpreter, bot_interface.advancedScanDigitOverUnderDistributionMarkets)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanIndependentDualHedgeMarkets',
            createAsync(js_interpreter, bot_interface.advancedScanIndependentDualHedgeMarkets)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanOuterZoneHedgeMarkets',
            createAsync(js_interpreter, bot_interface.advancedScanOuterZoneHedgeMarkets)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'advancedScanMarketGroupQuality',
            createAsync(js_interpreter, bot_interface.advancedScanMarketGroupQuality)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedBestMarketFound',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedBestMarketFound)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedBestMarketSymbol',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedBestMarketSymbol)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedBestMarketName',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedBestMarketName)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedBestMarketReason',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedBestMarketReason)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedBestMarketScore',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedBestMarketScore)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedBestMarketStrategy',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedBestMarketStrategy)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedBestMarketTrend',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedBestMarketTrend)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedDigitOverUnderSide',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedDigitOverUnderSide)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'isAdvancedDigitOverUnderSide',
            js_interpreter.nativeToPseudo(bot_interface.isAdvancedDigitOverUnderSide)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedScanSummary',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedScanSummary)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedQualityScanDetails',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedQualityScanDetails)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedLatestRfTicks',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedLatestRfTicks)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'getAdvancedLatestDigits',
            js_interpreter.nativeToPseudo(bot_interface.getAdvancedLatestDigits)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'switchToAdvancedMarket',
            js_interpreter.nativeToPseudo(bot_interface.switchToAdvancedMarket)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'switchToAdvancedBestMarket',
            js_interpreter.nativeToPseudo(bot_interface.switchToAdvancedBestMarket)
        );
        js_interpreter.setProperty(
            pseudo_bot_interface,
            'resetAdvancedDigitZoneHedgeSignals',
            js_interpreter.nativeToPseudo(bot_interface.resetAdvancedDigitZoneHedgeSignals)
        );
        js_interpreter.setProperty(scope, 'Bot', pseudo_bot_interface);
        js_interpreter.setProperty(
            scope,
            'watch',
            createAsync(js_interpreter, watchName => {
                const { watch } = bot.getInterface();

                if (timeMachineEnabled(bot)) {
                    const snapshot = interpreter.takeStateSnapshot();
                    if (watchName === 'before') {
                        $scope.beforeState = snapshot;
                    } else {
                        $scope.duringState = snapshot;
                    }
                }

                return watch(watchName);
            })
        );

        js_interpreter.setProperty(scope, 'sleep', createAsync(js_interpreter, sleep));
    }

    async function stop() {
        return new Promise((resolve, reject) => {
            try {
                const global_timeouts = globalObserver.getState('global_timeouts') ?? [];
                const is_timeouts_cancellable = Object.keys(global_timeouts).every(
                    timeout => global_timeouts[timeout].is_cancellable
                );

                if (!bot.tradeEngine.contractId && is_timeouts_cancellable) {
                    api_base.is_stopping = true;
                    // When user is rate limited, allow them to stop the bot immediately
                    // granted there is no active contract.
                    // global_timeouts is keyed by the raw timeout handle and each
                    // record carries timeout_id; clear every live handle and drop
                    // the consumed entries so a later stop sees a clean state.
                    Object.keys(global_timeouts).forEach(timeout => {
                        clearTimeout(global_timeouts[timeout]?.timeout_id ?? Number(timeout));
                        delete global_timeouts[timeout];
                    });
                    globalObserver.setState({ global_timeouts });
                    terminateSession().then(() => {
                        api_base.is_stopping = false;
                        resolve();
                    });
                } else if (
                    bot.tradeEngine.isSold === false &&
                    !$scope.is_error_triggered &&
                    isMultiplierContract(bot?.tradeEngine?.data?.contract?.contract_type ?? '')
                ) {
                    // One-shot session killer: the listener must unregister
                    // itself once the contract sells, otherwise a stale
                    // registration survives into the NEXT run and its
                    // terminateSession would tear down the new session's
                    // streams the first time any contract is sold.
                    const stopWhenContractSold = contractStatus => {
                        if (contractStatus?.id !== 'contract.sold') return;
                        globalObserver.unregister('contract.status', stopWhenContractSold);
                        terminateSession().then(() => resolve());
                    };
                    globalObserver.register('contract.status', stopWhenContractSold);
                } else {
                    api_base.is_stopping = true;
                    terminateSession().then(() => {
                        api_base.is_stopping = false;
                        resolve();
                    });
                }
            } catch (e) {
                reject(e);
            }
        });
    }

    // terminateSession/stop logic ported from protrades (official source)
    async function terminateSession() {
        return new Promise((resolve, reject) => {
            try {
                bot.tradeEngine.resetRuntimeMonitors?.();
                $scope.stopped = true;
                $scope.is_error_triggered = false;
                globalObserver.emit('bot.stop');
                const { ticksService } = $scope;
                // Unsubscribe previous ticks_history subscription
                // Unsubscribe the subscriptions from Proposal, Balance and OpenContract
                api_base.clearSubscriptions();

                ticksService.unsubscribeFromTicksService().then(() => {
                    resolve();
                });
            } catch (error) {
                reject(error);
            }
        });
    }

    async function unsubscribeFromTicksService() {
        const { ticksService } = $scope;
        return new Promise((resolve, reject) => {
            try {
                ticksService.unsubscribeFromTicksService().then(() => {
                    resolve();
                });
            } catch (e) {
                reject(e);
            }
        });
    }

    function run(code) {
        return new Promise((resolve, reject) => {
            const onError = e => {
                if ($scope.stopped) {
                    return;
                }
                // DBot handles 'InvalidToken' internally
                if (e.code === 'InvalidToken') {
                    globalObserver.emit('client.invalid_token');
                    return;
                }
                if (shouldStopOnError(bot, e?.code)) {
                    globalObserver.emit('ui.log.error', e.message);
                    globalObserver.emit('bot.click_stop');
                    return;
                }

                $scope.is_error_triggered = true;
                if (!shouldRestartOnError(bot, e.code) || !botStarted(bot)) {
                    reject(e);
                    return;
                }

                globalObserver.emit('Error', e);
                const { initArgs, tradeOptions } = bot.tradeEngine;
                terminateSession();
                init();
                $scope.observer.register('Error', onError);
                bot.tradeEngine.init(...initArgs);
                bot.tradeEngine.start(tradeOptions);
                const canRestoreState = $scope.startState && interpreter?.restoreStateSnapshot instanceof Function;
                if (canRestoreState) {
                    revert($scope.startState);
                }
            };

            $scope.observer.register('Error', onError);

            interpreter = new JSInterpreter(code, initFunc);
            onFinish = resolve;

            loop();
        });
    }

    return { stop, run, terminateSession, bot, unsubscribeFromTicksService, canReuseForRun };
};
export default Interpreter;

export const createInterpreter = () => new Interpreter();

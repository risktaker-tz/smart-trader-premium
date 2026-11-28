import TradeEngine from '../index';
import { PREDICTION_HEDGE_EXECUTION_STATES } from '../../utils/prediction-hedge-recovery-state';
import {
    shouldDefaultExecutionOwnAutoMarketMonitor,
    shouldPreservePredictionHedgeExecutionController,
} from '../../utils/prediction-hedge-recovery-state';
import { PROPOSALS_READY } from '../state/constants';
import { api_base } from '../../../api/api-base';

jest.mock('../../utils/broadcast', () => ({
    contract: jest.fn(),
    contractStatus: jest.fn(),
    info: jest.fn(),
    log: jest.fn(),
    notify: jest.fn(),
}));

const createEngine = () => {
    const engine = Object.create(TradeEngine.prototype);
    engine.observer = { emit: jest.fn() };
    engine.$scope = { stopped: false };
    engine.store = {
        dispatch: jest.fn(),
        getState: jest.fn(() => ({ scope: 'before_purchase' })),
    };
    engine.options = { symbol: 'R_10' };
    engine.symbol = 'R_10';
    engine.tradeOptions = { amount: 1, symbol: 'R_10' };
    engine.runtimeSessionId = 1;
    engine.runtimeMonitorsStopped = false;
    engine.runtimePlan = {};
    engine.data = { contract: {}, proposals: [] };
    engine.defaultBotStrategyStates = new Map();
    engine.logDefaultBotRuntime = jest.fn();
    return engine;
};

describe('default bot execution configuration per trading mode', () => {
    it('keeps Normal Trade without entry triggers outside the execution controller', () => {
        const engine = createEngine();

        engine.configureDefaultBotExecution({
            enabled: false,
            predictionMode: 'normal',
            entryTrigger: { mode: 'none' },
            strategy: {},
        });

        expect(engine.defaultBotExecutionConfig.predictionMode).toBe('normal');
        expect(engine.predictionHedgeRecoveryController.enabled).toBe(false);
        expect(engine.getPredictionHedgeRecoveryState('R_10')).toBeNull();
    });

    it('enables the controller for the four target modes with preserved defaults', () => {
        const cases = [
            { predictionMode: 'hedging', checkEachTrade: true, recoverFirst: false },
            { predictionMode: 'synchronized', checkEachTrade: true, recoverFirst: false },
            { predictionMode: 'strategy_builder', checkEachTrade: false, recoverFirst: true },
            { predictionMode: 'advanced_synchronized', checkEachTrade: false, recoverFirst: false },
        ];

        cases.forEach(({ predictionMode, checkEachTrade, recoverFirst }) => {
            const engine = createEngine();
            engine.configureDefaultBotExecution({
                enabled: true,
                predictionMode,
                entryTrigger: {
                    mode: predictionMode === 'hedging' ? 'last_digit_equals' : 'default_strategy',
                    checkEachTrade,
                    recoverFirstBeforeRecheckingEntry: recoverFirst,
                },
                strategy: { enabled: predictionMode === 'strategy_builder' },
            });

            expect(engine.predictionHedgeRecoveryController.enabled).toBe(true);
            expect(engine.predictionHedgeRecoveryController.checkEachTrade).toBe(checkEachTrade);
            expect(engine.predictionHedgeRecoveryController.recoverFirst).toBe(recoverFirst);
        });
    });

    it('does not enable recovery-first when the user left the option disabled', () => {
        const engine = createEngine();
        engine.configureDefaultBotExecution({
            enabled: true,
            predictionMode: 'strategy_builder',
            entryTrigger: { mode: 'default_strategy', checkEachTrade: true },
            strategy: { enabled: true },
        });

        expect(engine.predictionHedgeRecoveryController.recoverFirst).toBe(false);
    });

    it('collects strategy contracts and keeps the auto-market plan mode aware', () => {
        const engine = createEngine();
        engine.configureDefaultBotExecution({
            enabled: true,
            predictionMode: 'strategy_builder',
            autoMarketMonitor: true,
            entryTrigger: { mode: 'default_strategy', checkEachTrade: true },
            strategy: {
                enabled: true,
                paths: [
                    {
                        id: 'path-1',
                        chainMode: 'sequential',
                        conditions: [{ id: 'c1', source: 'moves', confirmation: { mode: 'none' } }],
                        actions: [{ id: 'a1', contract: 'DIGITODD' }],
                    },
                ],
            },
        });

        expect(engine.defaultBotExecutionConfig.contracts).toEqual(['DIGITODD']);
        expect(engine.runtimePlan.defaultStrategy).toBe(true);
        expect(engine.runtimePlan.defaultAutoMarket).toBe(true);
    });
});

describe('normal trade latch protection', () => {
    const prepareTriggerEngine = (checkEachTrade, enabledHedge) => {
        const engine = createEngine();
        engine.predictionHedgeRecoveryController = {
            enabled: true,
            checkEachTrade,
            recoverFirst: false,
            activeSymbol: '',
            postRecoveryRequalificationMarket: '',
            executionSequence: 0,
            marketStates: new Map(),
            strategyExecutions: new Map(),
        };
        engine.predictionHedgeConfig = { enabled: enabledHedge, entryTriggerSatisfied: false };
        engine.getCachedLastDigitList = jest.fn(() => ['4', '7']);
        engine.getPipSize = jest.fn(() => 2);
        return engine;
    };

    it('does not latch the entry trigger when per-trade checking stays enabled', () => {
        const engine = prepareTriggerEngine(true, true);

        expect(engine.isUniversalEntryTrigger({ mode: 'last_digit_equals', digit: 7, checkEachTrade: true })).toBe(
            true
        );
        expect(engine.predictionHedgeConfig.entryTriggerSatisfied).toBe(false);
    });

    it('latches the satisfied trigger only when per-trade checking is disabled', () => {
        const engine = prepareTriggerEngine(false, true);

        expect(engine.isUniversalEntryTrigger({ mode: 'last_digit_equals', digit: 7, checkEachTrade: false })).toBe(
            true
        );
        expect(engine.predictionHedgeConfig.entryTriggerSatisfied).toBe(true);
    });

    it('never latches outside hedging even when the per-trade option is disabled', () => {
        const engine = prepareTriggerEngine(false, false);

        expect(engine.isUniversalEntryTrigger({ mode: 'last_digit_equals', digit: 7, checkEachTrade: false })).toBe(
            true
        );
        expect(engine.predictionHedgeConfig.entryTriggerSatisfied).toBe(false);
    });

    it('uses the inspected market quotes for rise/fall streak evaluation during monitor scans', () => {
        const engine = prepareTriggerEngine(true, false);
        engine.getCachedTickQuotes = jest.fn(() => [9, 9, 9]);

        // The workspace market falls, but the scanned market rose three times.
        expect(
            engine.isUniversalEntryTrigger(
                { mode: 'rise_fall_streak', riseFallDirection: 'rise', riseFallCount: 3 },
                { quotes: [1, 2, 3, 4], remember: false }
            )
        ).toBe(true);
        expect(engine.getCachedTickQuotes).not.toHaveBeenCalled();
        expect(
            engine.isUniversalEntryTrigger(
                { mode: 'rise_fall_streak', riseFallDirection: 'fall', riseFallCount: 3 },
                {
                    quotes: [1, 2, 3, 4],
                    remember: false,
                }
            )
        ).toBe(false);
    });

    it('reports no-condition triggers without locking during internal monitor evaluation', () => {
        const engine = prepareTriggerEngine(true, false);
        engine.acceptPredictionHedgeEntrySignal = jest.fn();

        expect(engine.isUniversalEntryTrigger({ mode: 'none' }, { remember: false })).toBe(true);
        expect(engine.acceptPredictionHedgeEntrySignal).not.toHaveBeenCalled();

        expect(engine.isUniversalEntryTrigger({ mode: 'none' }, {})).toBe(true);
        expect(engine.acceptPredictionHedgeEntrySignal).toHaveBeenCalledTimes(1);
    });

    it('resolves enabled strategies without actionable paths as no-condition entries', () => {
        const engine = prepareTriggerEngine(true, false);
        engine.acceptPredictionHedgeEntrySignal = jest.fn();
        engine.evaluateDefaultBotStrategyEntry = jest.fn();

        expect(
            engine.isUniversalEntryTrigger(
                {
                    mode: 'default_strategy',
                    strategyConfig: { enabled: true, paths: [{ id: 'p1', conditions: [], actions: [] }] },
                },
                {}
            )
        ).toBe(true);
        expect(engine.evaluateDefaultBotStrategyEntry).not.toHaveBeenCalled();
        expect(engine.acceptPredictionHedgeEntrySignal).toHaveBeenCalledTimes(1);
    });
});

describe('auto-market monitor market locking', () => {
    const prepareController = (engine, { checkEachTrade = true, recoverFirst = true } = {}) => {
        engine.predictionHedgeRecoveryController = {
            enabled: true,
            checkEachTrade,
            recoverFirst,
            activeSymbol: '',
            postRecoveryRequalificationMarket: '',
            executionSequence: 0,
            marketStates: new Map(),
            strategyExecutions: new Map(),
        };
        return engine.predictionHedgeRecoveryController;
    };

    it('blocks evaluation on every market while a recovery sequence is active', () => {
        const engine = createEngine();
        const controller = prepareController(engine);
        engine.predictionHedgeConfig = null;

        engine.getPredictionHedgeRecoveryState('R_10');
        controller.activeSymbol = 'R_10';
        controller.marketStates.set('R_10', {
            enabled: true,
            checkEachTrade: true,
            recoverFirst: true,
            phase: PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY,
            cyclePnl: -5,
            executionToken: '',
            resumePhase: '',
        });

        expect(engine.canEvaluatePredictionHedgeSignal('R_25')).toBe(false);
        expect(engine.canEvaluatePredictionHedgeSignal('R_10')).toBe(false);
        expect(engine.shouldBypassPredictionHedgeEntry('R_10')).toBe(true);
    });

    it('keeps the monitor on the recovery market until it requalifies after recovery', () => {
        const engine = createEngine();
        const controller = prepareController(engine, { checkEachTrade: false, recoverFirst: true });
        engine.predictionHedgeConfig = null;
        engine.predictionHedgeAutoMarketMonitor = {
            active: true,
            marketStatesBySymbol: new Map([
                ['R_10', {}],
                ['R_25', {}],
            ]),
        };

        engine.getPredictionHedgeRecoveryState('R_10');
        controller.activeSymbol = 'R_10';
        controller.marketStates.set('R_10', {
            enabled: true,
            checkEachTrade: false,
            recoverFirst: true,
            phase: PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY,
            cyclePnl: -5,
            executionToken: '',
            resumePhase: '',
        });

        // The winning recovery trade completes the cycle.
        const transition = engine.recordPredictionHedgeRecoveryResult(10, { symbol: 'R_10' });
        expect(transition.recovered).toBe(true);
        expect(controller.activeSymbol).toBe('');
        expect(controller.postRecoveryRequalificationMarket).toBe('R_10');

        // Other markets may not be scanned; the locked market may requalify.
        expect(engine.canEvaluatePredictionHedgeSignal('R_25')).toBe(false);
        expect(engine.canEvaluatePredictionHedgeSignal('R_10')).toBe(true);

        // Requalifying on the locked market releases the post-recovery gate and
        // locks the sequence on that market (other markets stay blocked by the
        // active sequence itself).
        engine.acceptPredictionHedgeEntrySignal('R_10');
        expect(controller.postRecoveryRequalificationMarket).toBe('');
        expect(engine.shouldBypassPredictionHedgeEntry('R_10')).toBe(true);
    });

    it('does not retain a post-recovery lock when the monitor is inactive or per-trade checking is on', () => {
        const engine = createEngine();
        const controller = prepareController(engine, { checkEachTrade: true, recoverFirst: true });
        engine.predictionHedgeConfig = null;
        engine.predictionHedgeAutoMarketMonitor = {
            active: true,
            marketStatesBySymbol: new Map([['R_10', {}]]),
        };
        engine.getPredictionHedgeRecoveryState('R_10');
        controller.marketStates.set('R_10', {
            enabled: true,
            checkEachTrade: true,
            recoverFirst: true,
            phase: PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY,
            cyclePnl: -5,
            executionToken: '',
            resumePhase: '',
        });

        const perTradeTransition = engine.recordPredictionHedgeRecoveryResult(10, { symbol: 'R_10' });
        expect(perTradeTransition.recovered).toBe(true);
        expect(controller.postRecoveryRequalificationMarket).toBe('');

        const manualEngine = createEngine();
        const manualController = prepareController(manualEngine, { checkEachTrade: false, recoverFirst: true });
        manualEngine.predictionHedgeConfig = null;
        manualEngine.predictionHedgeAutoMarketMonitor = null;
        manualEngine.getPredictionHedgeRecoveryState('R_10');
        manualController.marketStates.set('R_10', {
            enabled: true,
            checkEachTrade: false,
            recoverFirst: true,
            phase: PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY,
            cyclePnl: -5,
            executionToken: '',
            resumePhase: '',
        });
        const manualTransition = manualEngine.recordPredictionHedgeRecoveryResult(10, { symbol: 'R_10' });
        expect(manualTransition.recovered).toBe(true);
        expect(manualController.postRecoveryRequalificationMarket).toBe('');
    });

    it('clears the post-recovery lock when the runtime session restarts', () => {
        const engine = createEngine();
        const controller = prepareController(engine, { checkEachTrade: false, recoverFirst: true });
        controller.postRecoveryRequalificationMarket = 'R_10';

        engine.beginRuntimeSession('test-restart');

        expect(controller.postRecoveryRequalificationMarket).toBe('');
    });
});

describe('strategy chain continuation', () => {
    it('adopts the earliest ready signal when staging an immediate continuation', () => {
        const engine = createEngine();
        engine.defaultBotExecutionRuntimeSignature = '';
        engine.configureDefaultBotExecution({
            enabled: true,
            predictionMode: 'strategy_builder',
            entryTrigger: { mode: 'default_strategy', checkEachTrade: false },
            strategy: {
                enabled: true,
                paths: [
                    {
                        id: 'path-early',
                        chainMode: 'sequential',
                        conditions: [{ id: 'c1', source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' }],
                        actions: [{ id: 'a1', contract: 'CALL' }],
                    },
                    {
                        id: 'path-late',
                        chainMode: 'sequential',
                        conditions: [{ id: 'c2', source: 'moves', lookback: 2, countMode: 'exact', movement: 'fall' }],
                        actions: [{ id: 'a2', contract: 'PUT' }],
                    },
                ],
            },
        });
        const { createDefaultBotStrategyMarketState, seedDefaultBotStrategyTicks } = jest.requireActual(
            '../../utils/default-bot-strategy'
        );
        const state = createDefaultBotStrategyMarketState({ symbol: 'R_10', decimalPlaces: 2 });
        seedDefaultBotStrategyTicks(state, [3, 2, 1], [100, 101, 102]);
        engine.defaultBotStrategyStates.set('R_10', state);
        // A stranded immediate stage for the rise path must not block the ready
        // fall path: the stage adopts the earliest ready signal instead of
        // rejecting it over a path-id mismatch.
        engine.defaultBotStrategyImmediateExecution = { pathId: 'path-early', symbol: 'R_10', actionIndex: 0 };

        expect(engine.stageDefaultBotStrategyImmediateExecution()).toBe(true);
        expect(engine.defaultBotStrategyPendingExecution).toMatchObject({
            pathId: 'path-late',
            symbol: 'R_10',
        });
    });
});

describe('hedging leg recovery progression', () => {
    const legConfigs = [
        { system: 'martingale', parameter: 2, recoveryMode: 'martingale' },
        { system: 'martingale', parameter: 2, recoveryMode: 'martingale' },
    ];

    it('survives per-cycle reconfiguration while the managed stake moves', () => {
        const engine = createEngine();
        engine.configureConfiguredHedgeLegRecovery({
            enabled: true,
            baseStake: 1,
            factor: 2,
            recoverWinningLeg: false,
            legConfigs,
        });

        engine.updateConfiguredHedgeLegRecovery({
            completed: true,
            result: 'loss',
            legs: {
                rise: { profit: -1, result: 'loss' },
                fall: { profit: -1, result: 'loss' },
            },
        });
        expect(engine.configuredHedgeLegRecovery.legStakes.rise).toBe(2);

        // The engine reconfigures the leg recovery every cycle with the stable
        // configured base; the in-flight progression must survive it.
        engine.configureConfiguredHedgeLegRecovery({
            enabled: true,
            baseStake: 1,
            factor: 2,
            recoverWinningLeg: false,
            legConfigs,
        });
        expect(engine.configuredHedgeLegRecovery.legStakes.rise).toBe(2);
        expect(engine.configuredHedgeLegRecovery.lossCounts.rise).toBe(1);

        // A genuine configuration change still resets the progression.
        engine.configureConfiguredHedgeLegRecovery({
            enabled: true,
            baseStake: 1,
            factor: 3,
            recoverWinningLeg: false,
            legConfigs,
        });
        expect(engine.configuredHedgeLegRecovery.legStakes.rise).toBeUndefined();
    });
});

describe('auto-market monitor toggle obedience', () => {
    const originalApi = api_base.api;

    afterEach(() => {
        api_base.api = originalApi;
    });

    it('lets the default-bot monitor own standard and mirror hedging when the toggle is enabled', () => {
        api_base.api = {};
        const engine = createEngine();
        engine.configurePredictionHedgeAutoMarketMonitor = jest.fn();

        engine.configureDefaultBotExecution({
            enabled: true,
            predictionMode: 'hedging',
            autoMarketMonitor: true,
            contracts: ['CALL', 'PUT'],
            entryTrigger: {
                mode: 'strategy_condition',
                checkEachTrade: false,
                recoverFirstBeforeRecheckingEntry: true,
            },
            strategy: {},
        });

        expect(engine.configurePredictionHedgeAutoMarketMonitor).toHaveBeenCalledWith(
            expect.objectContaining({ predictionMode: 'hedging', autoMarketMonitor: true }),
            'default-bot'
        );
    });

    it('keeps the dedicated custom-hedge monitor ownership untouched', () => {
        api_base.api = {};
        const engine = createEngine();
        engine.configurePredictionHedgeAutoMarketMonitor = jest.fn();
        engine.predictionHedgeConfig = { enabled: true, mode: 'custom' };

        engine.configureDefaultBotExecution({
            enabled: true,
            predictionMode: 'hedging',
            autoMarketMonitor: true,
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            entryTrigger: { mode: 'strategy_condition', checkEachTrade: true },
            strategy: {},
        });

        expect(engine.configurePredictionHedgeAutoMarketMonitor).not.toHaveBeenCalled();
    });

    it('configures no monitor when the user left the toggle disabled', () => {
        api_base.api = {};
        const engine = createEngine();
        engine.configurePredictionHedgeAutoMarketMonitor = jest.fn();

        engine.configureDefaultBotExecution({
            enabled: true,
            predictionMode: 'strategy_builder',
            autoMarketMonitor: false,
            entryTrigger: { mode: 'default_strategy', checkEachTrade: true },
            strategy: {},
        });

        expect(engine.configurePredictionHedgeAutoMarketMonitor).not.toHaveBeenCalled();
    });

    it('keeps monitor ownership for the other supported modes', () => {
        expect(
            shouldDefaultExecutionOwnAutoMarketMonitor({
                autoMarketMonitor: true,
                predictionMode: 'synchronized',
            })
        ).toBe(true);
        expect(
            shouldDefaultExecutionOwnAutoMarketMonitor({
                autoMarketMonitor: true,
                predictionMode: 'strategy_builder',
            })
        ).toBe(true);
        expect(
            shouldDefaultExecutionOwnAutoMarketMonitor({
                autoMarketMonitor: true,
                predictionMode: 'advanced_synchronized',
            })
        ).toBe(true);
        expect(
            shouldDefaultExecutionOwnAutoMarketMonitor({
                autoMarketMonitor: true,
                predictionMode: 'hedging',
                customHedgeMonitorEnabled: false,
            })
        ).toBe(true);
        expect(
            shouldDefaultExecutionOwnAutoMarketMonitor({
                autoMarketMonitor: true,
                predictionMode: 'hedging',
                customHedgeMonitorEnabled: true,
            })
        ).toBe(false);
        expect(
            shouldDefaultExecutionOwnAutoMarketMonitor({
                autoMarketMonitor: false,
                predictionMode: 'strategy_builder',
            })
        ).toBe(false);
        expect(shouldPreservePredictionHedgeExecutionController({})).toBe(false);
    });
});

describe('recovery-first toggle matrix', () => {
    const buildController = ({ checkEachTrade, recoverFirst }, predictionMode = 'hedging') => {
        const engine = createEngine();
        engine.getCachedLastDigitList = jest.fn(() => ['4', '7']);
        engine.predictionHedgeConfig = { enabled: true, entryTriggerSatisfied: false };
        engine.configureDefaultBotExecution({
            enabled: true,
            predictionMode,
            contracts: ['CALL', 'PUT'],
            entryTrigger: {
                mode: 'last_digit_equals',
                digit: 7,
                checkEachTrade,
                recoverFirstBeforeRecheckingEntry: recoverFirst,
            },
            strategy: {},
        });
        expect(engine.predictionHedgeRecoveryController.enabled).toBe(true);
        return engine;
    };

    const acceptQualifiedEntry = (engine, symbol = 'R_10') => {
        expect(
            engine.isUniversalEntryTrigger({ mode: 'last_digit_equals', digit: 7, checkEachTrade: false }, { symbol })
        ).toBe(true);
        const state = engine.getPredictionHedgeRecoveryState(symbol);
        expect(state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);
        return state;
    };

    it('runs recovery before requalification, then resumes back to back only after conditions qualify again', () => {
        const engine = buildController({ checkEachTrade: false, recoverFirst: true });

        // 1. Qualification locks the sequence.
        acceptQualifiedEntry(engine);
        expect(engine.canEvaluatePredictionHedgeSignal('R_10')).toBe(false);

        // 2. The first trade loses; recovery becomes pending.
        const attempt = engine.beginPredictionHedgeExecutionAttempt('R_10');
        expect(attempt.accepted).toBe(true);
        engine.markPredictionHedgeExecutionAwaitingSettlement(attempt);
        const lossTransition = engine.recordPredictionHedgeRecoveryResult(-1, { symbol: 'R_10' });
        expect(lossTransition.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY);

        // 3. Recovery trades bypass the entry conditions entirely.
        expect(engine.shouldBypassPredictionHedgeEntry('R_10')).toBe(true);
        expect(engine.canEvaluatePredictionHedgeSignal('R_10')).toBe(false);

        // 4. The per-trade latch stays armed while recovery owns the cycle.
        expect(engine.predictionHedgeConfig.entryTriggerSatisfied).toBe(true);

        // 5. A winning recovery trade completes the cycle.
        const recoveryAttempt = engine.beginPredictionHedgeExecutionAttempt('R_10');
        engine.markPredictionHedgeExecutionAwaitingSettlement(recoveryAttempt);
        const recoveredTransition = engine.recordPredictionHedgeRecoveryResult(2, { symbol: 'R_10' });
        expect(recoveredTransition.recovered).toBe(true);
        expect(recoveredTransition.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);

        // 5b. Completing the recovery resets the qualification state so the
        // post-recovery evaluation is a real one.
        expect(engine.predictionHedgeConfig.entryTriggerSatisfied).toBe(false);

        // 6. Entry conditions are re-evaluated: unsatisfied conditions wait.
        expect(
            engine.isUniversalEntryTrigger(
                { mode: 'last_digit_equals', digit: 3, checkEachTrade: false },
                { symbol: 'R_10' }
            )
        ).toBe(false);
        expect(engine.getPredictionHedgeRecoveryState('R_10').phase).toBe(
            PREDICTION_HEDGE_EXECUTION_STATES.SCANNING
        );

        // 7. Once conditions qualify, the back-to-back sequence restarts locked.
        acceptQualifiedEntry(engine);
        expect(engine.canEvaluatePredictionHedgeSignal('R_10')).toBe(false);
    });

    it('resolves the post-recovery evaluation immediately when no entry conditions are configured', () => {
        const engine = buildController({ checkEachTrade: false, recoverFirst: true });

        engine.isUniversalEntryTrigger({ mode: 'none', checkEachTrade: false }, { symbol: 'R_10' });
        expect(engine.getPredictionHedgeRecoveryState('R_10').phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);

        const attempt = engine.beginPredictionHedgeExecutionAttempt('R_10');
        engine.markPredictionHedgeExecutionAwaitingSettlement(attempt);
        const lossTransition = engine.recordPredictionHedgeRecoveryResult(-1, { symbol: 'R_10' });
        expect(lossTransition.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY);

        const recoveryAttempt = engine.beginPredictionHedgeExecutionAttempt('R_10');
        engine.markPredictionHedgeExecutionAwaitingSettlement(recoveryAttempt);
        const recoveredTransition = engine.recordPredictionHedgeRecoveryResult(2, { symbol: 'R_10' });
        expect(recoveredTransition.recovered).toBe(true);

        // No conditions exist, so the post-recovery evaluation must resolve at
        // once instead of blocking the bot after recovery.
        expect(engine.isUniversalEntryTrigger({ mode: 'none', checkEachTrade: false }, { symbol: 'R_10' })).toBe(true);
        expect(engine.getPredictionHedgeRecoveryState('R_10').phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);
    });

    it('requires a fresh qualification after recovery when per-trade checking stays enabled', () => {
        const engine = buildController({ checkEachTrade: true, recoverFirst: true });

        acceptQualifiedEntry(engine, 'R_10');

        const attempt = engine.beginPredictionHedgeExecutionAttempt('R_10');
        engine.markPredictionHedgeExecutionAwaitingSettlement(attempt);
        const lossTransition = engine.recordPredictionHedgeRecoveryResult(-1, { symbol: 'R_10' });
        expect(lossTransition.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY);

        const recoveryAttempt = engine.beginPredictionHedgeExecutionAttempt('R_10');
        engine.markPredictionHedgeExecutionAwaitingSettlement(recoveryAttempt);
        const recoveredTransition = engine.recordPredictionHedgeRecoveryResult(2, { symbol: 'R_10' });
        expect(recoveredTransition.recovered).toBe(true);
        expect(recoveredTransition.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);

        // Per-trade checking: the next ordinary trade waits for a fresh match.
        expect(
            engine.isUniversalEntryTrigger(
                { mode: 'last_digit_equals', digit: 3, checkEachTrade: true },
                { symbol: 'R_10' }
            )
        ).toBe(false);
        expect(
            engine.isUniversalEntryTrigger(
                { mode: 'last_digit_equals', digit: 7, checkEachTrade: true },
                { symbol: 'R_10' }
            )
        ).toBe(true);
        expect(engine.getPredictionHedgeRecoveryState('R_10').phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);
    });

    it('keeps ordinary wins back to back without re-checking while per-trade checking is disabled', () => {
        const engine = buildController({ checkEachTrade: false, recoverFirst: true });

        acceptQualifiedEntry(engine);

        const attempt = engine.beginPredictionHedgeExecutionAttempt('R_10');
        engine.markPredictionHedgeExecutionAwaitingSettlement(attempt);
        const winTransition = engine.recordPredictionHedgeRecoveryResult(1, { symbol: 'R_10' });
        expect(winTransition.recovered).toBe(false);
        expect(winTransition.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);

        // The locked sequence continues without demanding a new qualification,
        // and no condition re-evaluation is required for the next trade.
        expect(engine.canEvaluatePredictionHedgeSignal('R_10')).toBe(false);
        expect(engine.shouldBypassPredictionHedgeEntry('R_10')).toBe(true);
    });
});

describe('zero-delay back-to-back re-arm in normal speed', () => {
    it('dispatches proposals-ready synchronously so the next trade starts without artificial delay', () => {
        const engine = createEngine();
        engine.makeProposals = jest.fn();
        engine.checkProposalReady = jest.fn();
        window.Blockly = { derivWorkspace: { getAllBlocks: () => [] } };

        engine.makeDirectPurchaseDecision();

        // No payout block in the workspace: the re-arm must not wait for any
        // proposal round trip before the next back-to-back purchase.
        expect(engine.is_proposal_subscription_required).toBe(false);
        const dispatchedTypes = engine.store.dispatch.mock.calls.map(([action]) => action.type);
        expect(dispatchedTypes).toContain(PROPOSALS_READY);
        expect(engine.makeProposals).not.toHaveBeenCalled();
    });

    it('does not insert any sleep into a qualification that is already satisfied', () => {
        const engine = createEngine();
        engine.predictionHedgeRecoveryController = {
            enabled: true,
            checkEachTrade: false,
            recoverFirst: false,
            activeSymbol: '',
            postRecoveryRequalificationMarket: '',
            executionSequence: 0,
            marketStates: new Map(),
            strategyExecutions: new Map(),
        };
        engine.predictionHedgeConfig = { enabled: true, entryTriggerSatisfied: true };
        engine.acceptPredictionHedgeEntrySignal = jest.fn();

        // A latched trigger with per-trade checking disabled returns instantly:
        // the purchase block only sleeps when this returns false.
        expect(
            engine.isUniversalEntryTrigger(
                { mode: 'last_digit_equals', digit: 7, checkEachTrade: false },
                { symbol: 'R_10' }
            )
        ).toBe(true);
    });
});

it('keeps the dedicated XML cycle when strategy settings refresh after a market switch and clears it on stop', () => {
    const engine = createEngine();
    engine.configureDefaultBotExecution({ predictionMode: 'normal', signature: 'before' });
    engine.watchTicks = jest.fn(async () => {});
    engine.configureSynchronizedEntry({ enabled: false });
    const runtime = { stop: jest.fn() };
    engine.qualifiedDigitRuntime = runtime;

    engine.configureDefaultBotExecution({ predictionMode: 'normal', signature: 'after' });
    expect(engine.getRuntimeSessionId()).toBe(2);
    expect(engine.qualifiedDigitRuntime).toBe(runtime);
    expect(runtime.stop).not.toHaveBeenCalled();

    engine.options.symbol = 'R_25';
    engine.configureSynchronizedEntry({ enabled: false });
    expect(engine.runtimeSessionReason).toBe('synchronized-entry-configuration');
    expect(engine.qualifiedDigitRuntime).toBe(runtime);
    expect(runtime.stop).not.toHaveBeenCalled();

    engine.beginRuntimeSession('bot-stopped');
    expect(engine.qualifiedDigitRuntime).toBeNull();
    expect(runtime.stop).toHaveBeenCalledTimes(1);
});

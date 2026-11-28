import {
    advanceDefaultBotStrategyAction,
    createDefaultBotStrategyMarketState,
    defaultBotStrategyHasActionablePaths,
    discardDefaultBotStrategySignal,
    evaluateDefaultBotStrategy,
    ingestDefaultBotStrategyCachedTicks,
    ingestDefaultBotStrategyTick,
    markDefaultBotStrategyActionDispatched,
    normalizeDefaultBotStrategyConfig,
    seedDefaultBotStrategyTicks,
} from '../default-bot-strategy';
import {
    PREDICTION_HEDGE_EXECUTION_STATES,
    acceptPredictionHedgeSignal,
    applyPredictionHedgeExecutionResult,
    beginPredictionHedgeExecution,
    createPredictionHedgeExecutionState,
    markPredictionHedgeExecutionWaiting,
    releasePredictionHedgeExecution,
    shouldBypassPredictionHedgeSignal,
    shouldEvaluatePredictionHedgeSignal,
} from '../prediction-hedge-recovery-state';

const createStrategy = (condition, overrides = {}) => ({
    enabled: true,
    mode: 'strategy_builder',
    paths: [
        {
            id: 'path-1',
            chainMode: 'sequential',
            conditions: [{ id: 'condition-1', confirmation: { mode: 'none' }, ...condition }],
            actions: [{ id: 'action-1', contract: 'CALL' }],
        },
    ],
    ...overrides,
});

const createState = (symbol, quotes, epochs = quotes.map((_, index) => 100 + index)) => {
    const state = createDefaultBotStrategyMarketState({ symbol, decimalPlaces: 2 });
    seedDefaultBotStrategyTicks(state, quotes, epochs);
    return state;
};

describe('default bot entry-condition lifecycle (check entry condition for each trade)', () => {
    it('keeps requiring fresh qualification before every ordinary trade when enabled', () => {
        const strategy = createStrategy({ source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' });
        const state = createState('R_10', [1, 2, 3]);

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true });
        expect(markDefaultBotStrategyActionDispatched(state, 'path-1', 0)).toBe(true);

        const transition = advanceDefaultBotStrategyAction(strategy, state, 'path-1', 0, true, {
            checkEntryConditions: true,
        });
        expect(transition.requiresConditionCheck).toBe(true);
        expect(transition.immediate).toBe(false);

        // The next ordinary trade must wait for a fresh tick and re-qualification.
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        // A flat tick followed by two new rises re-forms an exact two-rise setup.
        ingestDefaultBotStrategyTick(state, { epoch: 104, quote: 3 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 105, quote: 4 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 106, quote: 5 });
        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true });
    });

    it('authorizes a back-to-back sequence without re-evaluating entry conditions when disabled', () => {
        const strategy = createStrategy({ source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' });
        const state = createState('R_10', [1, 2, 3]);

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true });
        expect(markDefaultBotStrategyActionDispatched(state, 'path-1', 0)).toBe(true);

        const transition = advanceDefaultBotStrategyAction(strategy, state, 'path-1', 0, true, {
            checkEntryConditions: false,
        });
        expect(transition.requiresConditionCheck).toBe(false);
        expect(transition.immediate).toBe(true);

        // Back-to-back continuation does not require a fresh tick or re-check.
        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({
            matched: true,
            pathId: 'path-1',
        });
    });

    it('does not deadlock when no entry conditions and no confirmations are configured', () => {
        const strategy = {
            enabled: true,
            mode: 'strategy_builder',
            paths: [
                {
                    id: 'path-1',
                    chainMode: 'sequential',
                    conditions: [],
                    actions: [{ id: 'action-1', contract: 'CALL' }],
                },
            ],
        };
        const state = createState('R_10', [1, 2]);

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({
            matched: true,
            pathId: 'path-1',
            actionIndex: 0,
        });
        expect(markDefaultBotStrategyActionDispatched(state, 'path-1', 0)).toBe(true);
        const transition = advanceDefaultBotStrategyAction(strategy, state, 'path-1', 0, false, {
            checkEntryConditions: false,
        });
        expect(transition.immediate).toBe(true);
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(true);
    });

    it('reports enabled strategies without actionable paths so the engine can apply no-condition behavior', () => {
        expect(defaultBotStrategyHasActionablePaths({ enabled: true, paths: [] })).toBe(false);
        expect(
            defaultBotStrategyHasActionablePaths({
                enabled: true,
                paths: [{ id: 'p1', chainMode: 'sequential', conditions: [], actions: [] }],
            })
        ).toBe(false);
        expect(
            defaultBotStrategyHasActionablePaths({
                enabled: true,
                paths: [
                    { id: 'p1', chainMode: 'sequential', conditions: [], actions: [] },
                    {
                        id: 'p2',
                        chainMode: 'sequential',
                        conditions: [{ id: 'c1', confirmation: { mode: 'none' }, source: 'moves' }],
                        actions: [{ id: 'a1', contract: 'CALL' }],
                    },
                ],
            })
        ).toBe(true);
    });

    it('keeps a pending dispatch consumable when the setup still holds', () => {
        const strategy = createStrategy({ source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' });
        const state = createState('R_10', [1, 2, 3]);

        const first = evaluateDefaultBotStrategy(strategy, state);
        expect(first.matched).toBe(true);
        // No dispatch happened yet (blocked purchase or a deferred window): the
        // same armed signal stays available instead of deadlocking.
        const second = evaluateDefaultBotStrategy(strategy, state);
        expect(second.matched).toBe(true);
        expect(second.signalKey).toBe(first.signalKey);
        // Once the setup breaks, the stale signal is released for re-arming.
        ingestDefaultBotStrategyTick(state, { epoch: 104, quote: 2 });
        ingestDefaultBotStrategyTick(state, { epoch: 105, quote: 1 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
    });

    it('never returns a second signal while a contract is awaiting settlement', () => {
        const strategy = createStrategy({ source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' });
        const state = createState('R_10', [1, 2, 3]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(true);
        expect(markDefaultBotStrategyActionDispatched(state, 'path-1', 0)).toBe(true);
        ingestDefaultBotStrategyTick(state, { epoch: 104, quote: 4 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
    });

    it('requires post-recovery requalification regardless of the per-trade option', () => {
        const strategy = createStrategy({ source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' });

        [true, false].forEach(() => {
            const freshState = createState('R_10', [1, 2, 3]);
            expect(evaluateDefaultBotStrategy(strategy, freshState).matched).toBe(true);
            markDefaultBotStrategyActionDispatched(freshState, 'path-1', 0);

            // The losing ordinary trade puts the execution state in RECOVERY, so
            // the engine reports no entry re-check for the recovery trade.
            const losingCycle = advanceDefaultBotStrategyAction(strategy, freshState, 'path-1', 0, false, {
                checkEntryConditions: false,
            });
            expect(losingCycle.requiresConditionCheck).toBe(false);
            expect(evaluateDefaultBotStrategy(strategy, freshState).matched).toBe(true);
            markDefaultBotStrategyActionDispatched(freshState, 'path-1', 0);

            // The winning recovery trade completes the cycle, so the engine
            // reports SCANNING and demands fresh qualification either way.
            const recoveringCycle = advanceDefaultBotStrategyAction(strategy, freshState, 'path-1', 0, true, {
                checkEntryConditions: true,
            });
            expect(recoveringCycle.requiresConditionCheck).toBe(true);
            expect(evaluateDefaultBotStrategy(strategy, freshState).matched).toBe(false);
        });
    });

    it('keeps discard semantics: a discarded signal waits for a fresh tick', () => {
        const strategy = createStrategy({ source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' });
        const state = createState('R_10', [1, 2, 3]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(true);
        expect(discardDefaultBotStrategySignal(state, 'path-1')).toBe(true);
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
    });
});

describe('default bot cached tick continuity', () => {
    it('replays only the ticks the market state has not seen yet', () => {
        const state = createState('R_10', [1, 2, 3]);
        const cachedTicks = [
            { epoch: 100, quote: 1 },
            { epoch: 101, quote: 2 },
            { epoch: 102, quote: 3 },
            { epoch: 103, quote: 4 },
            { epoch: 104, quote: 5 },
        ];

        const ingested = ingestDefaultBotStrategyCachedTicks(state, cachedTicks);
        expect(ingested).toBe(2);
        expect(state.quotes).toEqual([1, 2, 3, 4, 5]);
        expect(state.revision).toBe(5);
    });

    it('ingests the whole cache after seeding and nothing when already current', () => {
        const state = createState('R_10', [1, 2, 3]);
        const cachedTicks = [
            { epoch: 100, quote: 1 },
            { epoch: 101, quote: 2 },
            { epoch: 102, quote: 3 },
        ];
        expect(ingestDefaultBotStrategyCachedTicks(state, cachedTicks)).toBe(0);
        expect(ingestDefaultBotStrategyCachedTicks(state, [])).toBe(0);
    });

    it('handles a cache trimmed from the front without duplicating state ticks', () => {
        const state = createState('R_10', [1, 2, 3, 4, 5], [100, 101, 102, 103, 104]);
        const trimmedCache = [
            { epoch: 103, quote: 4 },
            { epoch: 104, quote: 5 },
            { epoch: 105, quote: 6 },
        ];
        expect(ingestDefaultBotStrategyCachedTicks(state, trimmedCache)).toBe(1);
        expect(state.quotes).toEqual([1, 2, 3, 4, 5, 6]);
    });
});

describe('recovery-first execution state machine (all toggle combinations)', () => {
    const baseState = ({ checkEachTrade, recoverFirst }) =>
        createPredictionHedgeExecutionState({ enabled: true, checkEachTrade, recoverFirst });

    it('check each trade enabled, recovery first disabled: settlement always returns to scanning', () => {
        let state = baseState({ checkEachTrade: true, recoverFirst: false });
        state = acceptPredictionHedgeSignal(state);
        const win = applyPredictionHedgeExecutionResult(state, 5);
        expect(win.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
        expect(shouldEvaluatePredictionHedgeSignal(win.state)).toBe(true);

        const loss = applyPredictionHedgeExecutionResult(state, -5);
        expect(loss.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
        expect(loss.recovered).toBe(false);
    });

    it('check each trade disabled, recovery first disabled: settlement stays locked back-to-back', () => {
        let state = baseState({ checkEachTrade: false, recoverFirst: false });
        state = acceptPredictionHedgeSignal(state);
        const win = applyPredictionHedgeExecutionResult(state, 5);
        expect(win.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);
        expect(shouldBypassPredictionHedgeSignal(win.state)).toBe(true);
        expect(shouldEvaluatePredictionHedgeSignal(win.state)).toBe(false);
    });

    it('recovery first enabled: a loss starts recovery, bypasses checks, and requalifies after recovery', () => {
        [true, false].forEach(checkEachTrade => {
            let state = baseState({ checkEachTrade, recoverFirst: true });
            state = acceptPredictionHedgeSignal(state);
            expect(shouldBypassPredictionHedgeSignal(state)).toBe(true);

            const loss = applyPredictionHedgeExecutionResult(state, -10);
            expect(loss.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY);
            expect(loss.state.cyclePnl).toBe(-10);
            expect(shouldBypassPredictionHedgeSignal(loss.state)).toBe(true);

            // Recovery trades bypass entry checks and accumulate on the same cycle.
            const attempt = beginPredictionHedgeExecution(loss.state, 'token-1');
            expect(attempt.accepted).toBe(true);
            const waiting = markPredictionHedgeExecutionWaiting(attempt.state, 'token-1');
            expect(waiting.accepted).toBe(true);
            const recoveredPartial = applyPredictionHedgeExecutionResult(waiting.state, 4);
            expect(recoveredPartial.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY);
            expect(recoveredPartial.state.cyclePnl).toBe(-6);

            const attemptTwo = beginPredictionHedgeExecution(recoveredPartial.state, 'token-2');
            expect(attemptTwo.accepted).toBe(true);
            const settled = applyPredictionHedgeExecutionResult(attemptTwo.state, 10);
            expect(settled.recovered).toBe(true);
            expect(settled.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
            expect(settled.state.cyclePnl).toBe(0);
            expect(shouldEvaluatePredictionHedgeSignal(settled.state)).toBe(true);
        });
    });

    it('a positive or break-even result never enters recovery when recovery first is disabled', () => {
        let state = baseState({ checkEachTrade: true, recoverFirst: false });
        state = acceptPredictionHedgeSignal(state);
        const loss = applyPredictionHedgeExecutionResult(state, -10);
        expect(loss.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
        expect(loss.recovered).toBe(false);
    });

    it('blocks duplicate execution attempts and rejected tokens', () => {
        let state = baseState({ checkEachTrade: true, recoverFirst: false });
        state = acceptPredictionHedgeSignal(state);
        const first = beginPredictionHedgeExecution(state, 'token-1');
        expect(first.accepted).toBe(true);
        const duplicate = beginPredictionHedgeExecution(first.state, 'token-2');
        expect(duplicate.accepted).toBe(false);
        const waiting = markPredictionHedgeExecutionWaiting(first.state, 'token-1');
        expect(waiting.accepted).toBe(true);
        const mismatched = markPredictionHedgeExecutionWaiting(waiting.state, 'wrong-token');
        expect(mismatched.accepted).toBe(false);
        const released = releasePredictionHedgeExecution(waiting.state, 'token-1');
        expect(released.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);
    });

    it('normalizes the stored configuration without changing defaults', () => {
        const config = normalizeDefaultBotStrategyConfig({});
        expect(config.enabled).toBe(false);
        expect(config.mode).toBe('strategy_builder');
        expect(config.autoMarketMonitor).toBe(false);
    });
});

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
    shouldPreservePredictionHedgeExecutionController,
    shouldStopPredictionHedgeAutoMarketMonitor,
    stopPredictionHedgeExecution,
} from '../prediction-hedge-recovery-state';

describe('prediction hedge recover-first execution state', () => {
    it('keeps the existing normal behavior when the feature is disabled', () => {
        const state = createPredictionHedgeExecutionState({ enabled: false, checkEachTrade: false });

        expect(state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
        expect(shouldEvaluatePredictionHedgeSignal(state)).toBe(true);
        expect(shouldBypassPredictionHedgeSignal(state)).toBe(false);
    });

    it('checks every normal trade, bypasses conditions during recovery, then resumes checking', () => {
        let state = createPredictionHedgeExecutionState({ enabled: true, checkEachTrade: true, recoverFirst: true });
        expect(shouldEvaluatePredictionHedgeSignal(state)).toBe(true);

        state = acceptPredictionHedgeSignal(state);
        state = beginPredictionHedgeExecution(state, 'attempt-1').state;
        state = markPredictionHedgeExecutionWaiting(state, 'attempt-1').state;
        state = applyPredictionHedgeExecutionResult(state, -1).state;
        expect(state).toMatchObject({ phase: PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY, cyclePnl: -1 });
        expect(shouldBypassPredictionHedgeSignal(state)).toBe(true);

        state = beginPredictionHedgeExecution(state, 'attempt-2').state;
        state = markPredictionHedgeExecutionWaiting(state, 'attempt-2').state;
        state = applyPredictionHedgeExecutionResult(state, 0.4).state;
        expect(state).toMatchObject({ phase: PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY, cyclePnl: -0.6 });

        state = beginPredictionHedgeExecution(state, 'attempt-3').state;
        state = markPredictionHedgeExecutionWaiting(state, 'attempt-3').state;
        const recovered = applyPredictionHedgeExecutionResult(state, 0.7);
        expect(recovered.recovered).toBe(true);
        expect(recovered.state).toMatchObject({ phase: PREDICTION_HEDGE_EXECUTION_STATES.SCANNING, cyclePnl: 0 });
        expect(shouldEvaluatePredictionHedgeSignal(recovered.state)).toBe(true);
    });

    it('waits for a first signal, runs back-to-back, and waits again after recovery', () => {
        let state = createPredictionHedgeExecutionState({
            enabled: true,
            checkEachTrade: false,
            recoverFirst: true,
        });
        expect(state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
        expect(shouldEvaluatePredictionHedgeSignal(state)).toBe(true);

        state = acceptPredictionHedgeSignal(state);
        expect(shouldBypassPredictionHedgeSignal(state)).toBe(true);

        state = beginPredictionHedgeExecution(state, 'attempt-1').state;
        state = markPredictionHedgeExecutionWaiting(state, 'attempt-1').state;
        state = applyPredictionHedgeExecutionResult(state, -0.8).state;
        state = beginPredictionHedgeExecution(state, 'attempt-2').state;
        state = markPredictionHedgeExecutionWaiting(state, 'attempt-2').state;
        const recovered = applyPredictionHedgeExecutionResult(state, 0.81);
        expect(recovered.recovered).toBe(true);
        expect(recovered.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
        expect(shouldBypassPredictionHedgeSignal(recovered.state)).toBe(false);
    });

    it('keeps back-to-back execution active when condition rechecks are off but recover-first is off', () => {
        let state = createPredictionHedgeExecutionState({
            enabled: true,
            checkEachTrade: false,
            recoverFirst: false,
        });

        expect(state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.SCANNING);
        state = acceptPredictionHedgeSignal(state);
        state = beginPredictionHedgeExecution(state, 'attempt-1').state;
        state = markPredictionHedgeExecutionWaiting(state, 'attempt-1').state;
        state = applyPredictionHedgeExecutionResult(state, -1).state;

        expect(state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);
        expect(shouldBypassPredictionHedgeSignal(state)).toBe(true);
    });

    it('does not enter recovery for a positive or break-even net hedge result', () => {
        let state = createPredictionHedgeExecutionState({ enabled: true, checkEachTrade: true, recoverFirst: true });
        state = acceptPredictionHedgeSignal(state);

        expect(applyPredictionHedgeExecutionResult(state, 0.25).state.phase).toBe(
            PREDICTION_HEDGE_EXECUTION_STATES.SCANNING
        );
        expect(applyPredictionHedgeExecutionResult(state, 0).state.phase).toBe(
            PREDICTION_HEDGE_EXECUTION_STATES.SCANNING
        );
    });

    it('blocks a duplicate attempt until settlement and restores the lock after a failed purchase', () => {
        let state = acceptPredictionHedgeSignal(
            createPredictionHedgeExecutionState({ enabled: true, checkEachTrade: false })
        );
        const first = beginPredictionHedgeExecution(state, 'attempt-1');
        expect(first.accepted).toBe(true);
        expect(first.state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.EXECUTING);

        const duplicate = beginPredictionHedgeExecution(first.state, 'attempt-2');
        expect(duplicate.accepted).toBe(false);

        state = releasePredictionHedgeExecution(first.state, 'attempt-1');
        expect(state.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.LOCKED);
        expect(beginPredictionHedgeExecution(state, 'attempt-3').accepted).toBe(true);
    });

    it('makes stop absolute across entry, execution, and recovery paths', () => {
        const locked = acceptPredictionHedgeSignal(
            createPredictionHedgeExecutionState({ enabled: true, checkEachTrade: false, recoverFirst: true })
        );
        const stopped = stopPredictionHedgeExecution(locked);

        expect(stopped.phase).toBe(PREDICTION_HEDGE_EXECUTION_STATES.STOPPED);
        expect(shouldEvaluatePredictionHedgeSignal(stopped)).toBe(false);
        expect(shouldBypassPredictionHedgeSignal(stopped)).toBe(false);
        expect(beginPredictionHedgeExecution(stopped, 'late-attempt').accepted).toBe(false);
        expect(applyPredictionHedgeExecutionResult(stopped, -1).state.phase).toBe(
            PREDICTION_HEDGE_EXECUTION_STATES.STOPPED
        );
    });

    it('preserves a conditional-mode controller while the inactive hedge config is generated first', () => {
        expect(
            shouldPreservePredictionHedgeExecutionController({
                currentOwner: 'default-execution',
                requestedOwner: 'prediction-hedge',
                requestedEnabled: false,
            })
        ).toBe(true);
        expect(
            shouldPreservePredictionHedgeExecutionController({
                currentOwner: 'default-execution',
                requestedOwner: 'prediction-hedge',
                requestedEnabled: true,
            })
        ).toBe(false);
    });

    it('allows only the owning configuration to stop an Auto-Market monitor', () => {
        expect(
            shouldStopPredictionHedgeAutoMarketMonitor({
                currentOwner: 'default-bot',
                requestedOwner: 'prediction-hedge',
            })
        ).toBe(false);
        expect(
            shouldStopPredictionHedgeAutoMarketMonitor({
                currentOwner: 'default-bot',
                requestedOwner: 'default-bot',
            })
        ).toBe(true);
    });
});

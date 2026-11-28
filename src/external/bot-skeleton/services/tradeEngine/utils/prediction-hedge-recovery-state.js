export const PREDICTION_HEDGE_EXECUTION_STATES = Object.freeze({
    SCANNING: 'scanning_for_entry',
    LOCKED: 'contract_locked',
    EXECUTING: 'executing',
    SETTLING: 'waiting_for_settlement',
    RECOVERY: 'recovery_executing',
    STOPPED: 'stopped',
});

export const createPredictionHedgeExecutionState = ({
    enabled = false,
    checkEachTrade = true,
    recoverFirst = false,
} = {}) => ({
    enabled: enabled === true,
    checkEachTrade: checkEachTrade !== false,
    recoverFirst: recoverFirst === true,
    phase: PREDICTION_HEDGE_EXECUTION_STATES.SCANNING,
    cyclePnl: 0,
    executionToken: '',
    resumePhase: '',
});

export const acceptPredictionHedgeSignal = state => {
    if (state?.phase === PREDICTION_HEDGE_EXECUTION_STATES.STOPPED) return state;
    return {
        ...state,
        phase: PREDICTION_HEDGE_EXECUTION_STATES.LOCKED,
        cyclePnl: 0,
        executionToken: '',
        resumePhase: '',
    };
};

export const shouldEvaluatePredictionHedgeSignal = state =>
    !state?.enabled || state.phase === PREDICTION_HEDGE_EXECUTION_STATES.SCANNING;

export const shouldBypassPredictionHedgeSignal = state =>
    Boolean(
        state?.enabled &&
            (state.phase === PREDICTION_HEDGE_EXECUTION_STATES.LOCKED ||
                state.phase === PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY)
    );

export const beginPredictionHedgeExecution = (previousState, executionToken) => {
    const state = { ...previousState };
    if (!state.enabled) return { accepted: true, state, reason: 'uncontrolled' };
    if (state.phase === PREDICTION_HEDGE_EXECUTION_STATES.STOPPED) {
        return { accepted: false, state, reason: 'stopped' };
    }
    if (
        state.phase !== PREDICTION_HEDGE_EXECUTION_STATES.LOCKED &&
        state.phase !== PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY
    ) {
        return { accepted: false, state, reason: `state-${state.phase}` };
    }

    state.resumePhase = state.phase;
    state.phase = PREDICTION_HEDGE_EXECUTION_STATES.EXECUTING;
    state.executionToken = String(executionToken || '');
    return { accepted: true, state, reason: 'accepted' };
};

export const markPredictionHedgeExecutionWaiting = (previousState, executionToken) => {
    const state = { ...previousState };
    if (!state.enabled) return { accepted: true, state, reason: 'uncontrolled' };
    if (
        state.phase !== PREDICTION_HEDGE_EXECUTION_STATES.EXECUTING ||
        !state.executionToken ||
        state.executionToken !== String(executionToken || '')
    ) {
        return { accepted: false, state, reason: 'execution-token-mismatch' };
    }
    state.phase = PREDICTION_HEDGE_EXECUTION_STATES.SETTLING;
    return { accepted: true, state, reason: 'accepted' };
};

export const releasePredictionHedgeExecution = (previousState, executionToken) => {
    const state = { ...previousState };
    if (!state.enabled) return state;
    if (!state.executionToken || state.executionToken !== String(executionToken || '')) return state;
    state.phase =
        state.resumePhase === PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY
            ? PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY
            : PREDICTION_HEDGE_EXECUTION_STATES.LOCKED;
    state.executionToken = '';
    state.resumePhase = '';
    return state;
};

export const stopPredictionHedgeExecution = previousState => ({
    ...previousState,
    phase: PREDICTION_HEDGE_EXECUTION_STATES.STOPPED,
    cyclePnl: 0,
    executionToken: '',
    resumePhase: '',
});

export const shouldPreservePredictionHedgeExecutionController = ({
    currentOwner = '',
    requestedOwner = '',
    requestedEnabled = false,
} = {}) => requestedEnabled !== true && requestedOwner === 'prediction-hedge' && currentOwner === 'default-execution';

export const shouldStopPredictionHedgeAutoMarketMonitor = ({ currentOwner = '', requestedOwner = '' } = {}) =>
    !currentOwner || currentOwner === requestedOwner;

// Auto-Market Monitor must obey the user's toggle in every supported mode.
// Custom hedging keeps its dedicated prediction-hedge monitor; standard and
// mirror hedging run the shared default-bot monitor instead of leaving the
// toggle inert.
export const shouldDefaultExecutionOwnAutoMarketMonitor = ({
    autoMarketMonitor = false,
    predictionMode = '',
    customHedgeMonitorEnabled = false,
} = {}) => Boolean(autoMarketMonitor) && !(predictionMode === 'hedging' && customHedgeMonitorEnabled === true);

export const applyPredictionHedgeExecutionResult = (previousState, profit) => {
    const state = { ...previousState };
    const numericProfit = Number(profit) || 0;
    const previousPhase = state.phase;
    const settledPhase = state.resumePhase || state.phase;
    let recovered = false;

    if (!state.enabled || state.phase === PREDICTION_HEDGE_EXECUTION_STATES.STOPPED) {
        return { state, previousPhase, recovered };
    }

    state.executionToken = '';
    state.resumePhase = '';

    if (state.recoverFirst && settledPhase === PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY) {
        state.cyclePnl = Number((Number(state.cyclePnl || 0) + numericProfit).toFixed(2));
        if (state.cyclePnl > 0) {
            recovered = true;
            state.phase = PREDICTION_HEDGE_EXECUTION_STATES.SCANNING;
            state.cyclePnl = 0;
        } else {
            state.phase = PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY;
        }
        return { state, previousPhase, recovered };
    }

    if (state.recoverFirst && numericProfit < 0) {
        state.phase = PREDICTION_HEDGE_EXECUTION_STATES.RECOVERY;
        state.cyclePnl = Number(numericProfit.toFixed(2));
        return { state, previousPhase, recovered };
    }

    state.cyclePnl = 0;
    state.phase = state.checkEachTrade
        ? PREDICTION_HEDGE_EXECUTION_STATES.SCANNING
        : PREDICTION_HEDGE_EXECUTION_STATES.LOCKED;
    return { state, previousPhase, recovered };
};

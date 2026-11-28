export const roundStake = value => Number(Math.max(0.35, Number(value) || 0.35).toFixed(2));

export const normalizeManagedMoneyConfig = config => ({
    system: String(config?.system || 'none'),
    trigger: String(config?.trigger || 'loss'),
    count: Math.max(1, Math.floor(Number(config?.count) || 1)),
    parameter: Math.max(0.01, Number(config?.parameter) || 2),
    recoveryMode: String(config?.recoveryMode || 'martingale'),
    recoveryParameter: Math.max(0.01, Number(config?.recoveryParameter) || 2),
});

export const createManagedMoneyState = (config, baseStake) => ({
    config: normalizeManagedMoneyConfig(config),
    baseStake: roundStake(baseStake),
    currentStake: roundStake(baseStake),
    consecutiveWins: 0,
    consecutiveLosses: 0,
    recoveryWins: 0,
    hasLoss: false,
    activationLevel: 0,
    accumulatedLoss: 0,
    inRecovery: false,
    recoveryCyclePnl: 0,
    recoveryActive: false,
    justRecovered: false,
});

export const resolveBalancePercentageStake = (balance, percentage, fallback = 0.35) => {
    const numericBalance = Number(balance);
    if (!Number.isFinite(numericBalance) || numericBalance <= 0) return roundStake(fallback);
    const calculatedStake = (numericBalance * Math.min(100, Math.max(0.01, percentage))) / 100;
    if (calculatedStake >= 0.35) return roundStake(calculatedStake);
    if (numericBalance >= 0.35 && numericBalance < 0.7) {
        return Math.max(0.35, Math.floor(numericBalance * 100) / 100);
    }
    return 0.35;
};

export const applyHedgeCompoundLegResult = ({ system, baseStake, currentStake, accumulatedLoss, profit }) => {
    const normalizedBaseStake = roundStake(baseStake);
    const numericProfit = Number(profit) || 0;

    if (system === 'compound_win') {
        return {
            currentStake:
                numericProfit > 0
                    ? roundStake((Number(currentStake) || normalizedBaseStake) + numericProfit)
                    : normalizedBaseStake,
            accumulatedLoss: 0,
            lossCount: 0,
        };
    }

    if (system === 'compound_loss') {
        const nextAccumulatedLoss =
            numericProfit < 0 ? Math.max(0, Number(accumulatedLoss) || 0) + Math.abs(numericProfit) : 0;
        return {
            currentStake:
                numericProfit < 0 ? roundStake(normalizedBaseStake + nextAccumulatedLoss) : normalizedBaseStake,
            accumulatedLoss: nextAccumulatedLoss,
            lossCount: numericProfit < 0 ? 1 : 0,
        };
    }

    return null;
};

const recoveryStake = (state, balance) => {
    const level = Math.max(1, state.activationLevel);
    const parameter = state.config.recoveryParameter;
    switch (state.config.recoveryMode) {
        case 'add':
            return roundStake(state.baseStake + parameter * level);
        case 'percentage':
            return resolveBalancePercentageStake(balance, parameter, state.baseStake);
        default:
            return roundStake(state.baseStake * Math.pow(Math.max(1, parameter), level));
    }
};

export const applyManagedMoneyResult = (previousState, profit, balance) => {
    const state = {
        ...previousState,
        config: normalizeManagedMoneyConfig(previousState?.config),
        justRecovered: false,
    };
    const numericProfit = Number(profit) || 0;
    const isWin = numericProfit > 0;
    const isLoss = numericProfit < 0;

    // Break-even is a neutral settlement. It must not advance win/loss
    // triggers, arm recovery, or change the stake.
    if (!isWin && !isLoss) return state;

    const wasRecoveringFromLoss = Boolean(state.hasLoss || state.accumulatedLoss > 0 || state.inRecovery);
    if (isLoss) {
        state.recoveryActive = true;
        state.recoveryCyclePnl = Number((Number(state.recoveryCyclePnl || 0) + numericProfit).toFixed(2));
    } else if (state.recoveryActive && numericProfit > 0) {
        state.recoveryCyclePnl = Number((Number(state.recoveryCyclePnl || 0) + numericProfit).toFixed(2));
        if (state.config.trigger === 'recovery_win' && state.recoveryCyclePnl > 0) {
            return {
                ...createManagedMoneyState(state.config, state.baseStake),
                justRecovered: true,
            };
        }
    }
    state.consecutiveWins = isWin ? state.consecutiveWins + 1 : 0;
    state.consecutiveLosses = isWin ? 0 : state.consecutiveLosses + 1;
    state.recoveryWins = isWin && wasRecoveringFromLoss ? (state.recoveryWins || 0) + 1 : 0;
    if (isLoss) {
        state.accumulatedLoss += Math.abs(numericProfit);
        state.hasLoss = true;
    }

    if (state.config.system === 'none') {
        state.currentStake = state.baseStake;
        return state;
    }

    if (state.config.system === 'cwr') {
        if (state.inRecovery && isWin) {
            return createManagedMoneyState(state.config, state.baseStake);
        }
        if (!state.inRecovery && isWin) {
            state.currentStake = roundStake(state.currentStake + numericProfit);
            return state;
        }
    }

    const qualifyingCount =
        state.config.trigger === 'win'
            ? state.consecutiveWins
            : state.config.trigger === 'recovery_win'
              ? state.recoveryWins
              : state.consecutiveLosses;
    if (qualifyingCount < state.config.count) {
        const triggerMatched =
            state.config.trigger === (isWin ? 'win' : 'loss') ||
            (state.config.trigger === 'recovery_win' && isWin && wasRecoveringFromLoss);
        if (!triggerMatched && !state.inRecovery) {
            state.currentStake = state.baseStake;
            state.activationLevel = 0;
            if (isWin) state.accumulatedLoss = 0;
        }
        return state;
    }

    state.activationLevel = qualifyingCount - state.config.count + 1;
    switch (state.config.system) {
        case 'martingale':
            state.currentStake = roundStake(
                state.baseStake * Math.pow(Math.max(1, state.config.parameter), state.activationLevel)
            );
            break;
        case 'percentage':
            state.currentStake = resolveBalancePercentageStake(balance, state.config.parameter, state.baseStake);
            break;
        case 'add':
            state.currentStake = roundStake(state.baseStake + state.config.parameter * state.activationLevel);
            break;
        case 'compound_win':
            if (isWin) state.currentStake = roundStake(state.currentStake + numericProfit);
            break;
        case 'compound_loss':
            if (!isWin) state.currentStake = roundStake(state.baseStake + state.accumulatedLoss);
            break;
        case 'cwr':
            state.inRecovery = true;
            state.currentStake = recoveryStake(state, balance);
            break;
        default:
            state.currentStake = state.baseStake;
            break;
    }

    return state;
};

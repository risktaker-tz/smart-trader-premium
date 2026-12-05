import type { ActivationTrigger, ContractTypeConfig, MmType, SessionState } from './digit-trading-engine';

export type TradingLabStakeConfig = Pick<ContractTypeConfig,
    'baseStake' | 'stakeMode' | 'percentageStake' | 'takeProfit' | 'stopLoss' | 'tradeLimit' | 'mmType' | 'mmParam' | 'stakeList' | 'cwrRecoveryMode' | 'cwrRecoveryMultiplier' | 'activationTrigger' | 'activationCount' | 'resetStakeEnabled' | 'resetStakeTrigger' | 'resetStakeCount' | 'resetStakeProfitMode' | 'resetStakeProfitThreshold'
>;


/**
 * Parse a Stake List field into usable stake values.
 *
 * Applies the existing stake validation rules: entries must be finite
 * numbers and at least the 0.35 platform minimum stake (the same floor
 * every other money-management output is clamped to). Invalid entries —
 * non-numeric tokens, empty tokens, and values below the minimum — are
 * ignored, never silently turned into a different stake. The returned
 * list preserves the user's order (the sequence is the feature) and may
 * be empty, in which case Stake List falls back to the basis stake.
 */
export function parseStakeList(raw: string | null | undefined): number[] {
    if (typeof raw !== 'string') return [];
    const values: number[] = [];
    raw.split(',').forEach(entry => {
        const value = Math.round((Number(entry.trim()) + Number.EPSILON) * 100) / 100;
        if (Number.isFinite(value) && value >= 0.35) values.push(value);
    });
    return values;
}


// ───────────── Core: Calculate next stake ─────────────
/**
 * The effective monetary stake of a configuration — THE ONE calculation the
 * execution pipeline uses (percentage mode: balance × clamped %, floored at
 * 0.35). Exported for Bubble Lab's Trade Area effective-stake DISPLAY so the
 * shown amount can never drift from what a purchase would actually use (the
 * display reuses this function; percentages are never computed twice).
 */
export function getEffectiveBaseStake(config: TradingLabStakeConfig, currentBalance: number): number {
    return config.stakeMode === 'percentage'
        ? Math.max(0.35, (currentBalance * Math.min(100, Math.max(0.01, config.percentageStake))) / 100)
        : config.baseStake;
}


export type CwrStakeEvent = 'compound_win' | 'enter_recovery' | 'escalate_recovery' | 'reset';


export function calculateCwrNextStake(
    config: TradingLabStakeConfig,
    session: SessionState,
    event: CwrStakeEvent,
    currentBalance = 0
): number {
    const effectiveBase = getEffectiveBaseStake(config, currentBalance);
    const recoveryParam = config.cwrRecoveryMultiplier;
    const recoveryLevel = Math.max(1, session.cwrRecoveryLevel || 1);
    let nextStake = effectiveBase;

    switch (event) {
        case 'compound_win':
            nextStake =
                (session.cwrCompoundedStake || session.currentStake || effectiveBase) + Math.max(0, session.lastProfit);
            break;
        case 'enter_recovery':
        case 'escalate_recovery':
            switch (config.cwrRecoveryMode) {
                case 'martingale':
                    nextStake = effectiveBase * Math.pow(Math.max(1.01, recoveryParam), recoveryLevel);
                    break;
                case 'add_fixed':
                    nextStake = effectiveBase + Math.max(0.01, recoveryParam) * recoveryLevel;
                    break;
                case 'percentage_balance':
                    nextStake = (currentBalance * Math.min(100, Math.max(0.01, recoveryParam))) / 100;
                    break;
                default:
                    nextStake = effectiveBase;
                    break;
            }
            break;
        case 'reset':
            nextStake = effectiveBase;
            break;
    }

    return roundStake(Math.max(0.35, nextStake));
}


export function getResetStakeProfitThreshold(config: TradingLabStakeConfig, currentBalance = 0): number {
    return config.resetStakeProfitMode === 'custom'
        ? Math.max(0.01, Math.abs(config.resetStakeProfitThreshold || 0.35))
        : Math.max(0.01, getEffectiveBaseStake(config, currentBalance));
}


export function getCyclePnl(session: SessionState): number {
    return Math.round((session.sessionPnl - (session.mmCycleStartPnl ?? 0)) * 100) / 100;
}


function isCwrRecoveryActivationReached(config: TradingLabStakeConfig, session: SessionState): boolean {
    const trigger = config.activationTrigger || 'loss';
    const count = Math.max(1, Math.floor(config.activationCount || 1));
    const cyclePnl = getCyclePnl(session);
    const cycleTrades = session.totalTrades - (session.mmCycleStartTrades ?? 0);

    switch (trigger) {
        case 'loss':
            return session.consecutiveLosses >= count;
        case 'win':
            return session.consecutiveWins >= count;
        case 'recovery_win':
            return session.lossStreakAccumulatedLoss > 0 && session.consecutiveWins >= count;
        case 'drawdown':
            return cyclePnl <= -Math.max(0.01, Math.abs(config.activationCount || 1));
        case 'profit_target':
            return cyclePnl >= Math.max(0.01, Math.abs(config.activationCount || 1));
        case 'total_trades':
            return cycleTrades >= count;
        default:
            return false;
    }
}


export function calculateNextStake(config: TradingLabStakeConfig, session: SessionState, currentBalance: number): number {
    const { mmType, mmParam, activationTrigger, activationCount } = config;
    const {
        consecutiveLosses,
        consecutiveWins,
        consecutiveWinProfit,
        isRecoveryMode,
        recoveryWins,
        lossStreakAccumulatedLoss,
    } = session;

    // Compute the effective base stake (before MM)
    const effectiveBase = getEffectiveBaseStake(config, currentBalance);

    if (mmType === 'cwr') {
        return session.totalTrades === 0 ? roundStake(effectiveBase) : roundStake(Math.max(0.35, session.currentStake));
    }

    // Check activation: only apply MM if activation condition is met
    const activationLevel = getActivationLevel(
        activationTrigger,
        activationCount,
        consecutiveLosses,
        consecutiveWins,
        isRecoveryMode,
        recoveryWins,
        session.sessionPnl - (session.mmCycleStartPnl ?? 0),
        session.totalTrades - (session.mmCycleStartTrades ?? 0),
        session.mmActiveTrades
    );

    if (activationLevel === 0 || mmType === 'none') return roundStake(effectiveBase);

    // Stake List — the configured list supplies each activated trade's
    // stake in sequence. `stakeListPosition` counts consumed values since
    // the last money-management reset, so the next activated trade reads
    // values[position % length]: the sequence advances one value per
    // activated trade, recycles to the first value after the final one,
    // and restarts at the first value whenever the existing reset rules
    // run (resetMoneyManagementCycle zeroes the position). While the
    // activation condition does not hold, the basis stake is used — the
    // list never replaces the user's Stake Model basis.
    if (mmType === 'stake_list') {
        const listValues = parseStakeList(config.stakeList);
        if (!listValues.length) return roundStake(effectiveBase);
        const position = Math.max(0, Math.floor(session.stakeListPosition || 0));
        return roundStake(Math.max(0.35, listValues[position % listValues.length]));
    }

    // In recovery mode, apply MM formula using effectiveBase as the starting point
    // and scale up by recovery level (how many recovery trades have passed)
    const nextStake = isRecoveryMode
        ? applyMmFromBase(
              mmType,
              mmParam,
              effectiveBase,
              currentBalance,
              consecutiveWinProfit,
              lossStreakAccumulatedLoss,
              activationLevel
          )
        : applyMmFormula(
              mmType,
              mmParam,
              effectiveBase,
              currentBalance,
              consecutiveWinProfit,
              lossStreakAccumulatedLoss,
              activationLevel
          );

    return roundStake(Math.max(0.35, nextStake));
}


function getActivationLevel(
    trigger: ActivationTrigger | null,
    count: number,
    consecutiveLosses: number,
    consecutiveWins: number,
    isRecoveryMode: boolean,
    recoveryWins: number,
    sessionPnl: number,
    totalTrades: number,
    mmActiveTrades: number
): number {
    if (!trigger) return 0;

    switch (trigger) {
        case 'drawdown': {
            const threshold = Math.max(0.01, Math.abs(count || 1));
            return sessionPnl <= -threshold ? mmActiveTrades : 0;
        }
        case 'profit_target': {
            const threshold = Math.max(0.01, Math.abs(count || 1));
            return sessionPnl >= threshold ? mmActiveTrades : 0;
        }
        case 'total_trades': {
            const threshold = Math.max(1, Math.floor(count || 1));
            return totalTrades < threshold ? 0 : totalTrades - threshold + 1;
        }
        default: {
            const threshold = Math.max(1, Math.floor(count || 1));
            const qualifyingRuns =
                trigger === 'loss'
                    ? consecutiveLosses
                    : trigger === 'win'
                      ? consecutiveWins
                      : isRecoveryMode
                        ? recoveryWins
                        : 0;
            return qualifyingRuns < threshold ? 0 : qualifyingRuns - threshold + 1;
        }
    }
}


/**
 * Apply MM formula starting from baseStake, leveling up step-by-step
 * for each recovery win that has occurred. This ensures no stake jumping —
 * each step builds on the previous one from base.
 */
function applyMmFromBase(
    mmType: MmType,
    mmParam: number,
    baseStake: number,
    currentBalance: number,
    lastProfit: number,
    accumulatedLoss: number,
    recoveryLevel: number
): number {
    // recoveryLevel is the number of completed recovery wins.
    // The NEXT stake is computed by applying MM (recoveryLevel) times from base.
    // This gives a clean progression: base → base*M → base*M*M → ...
    return applyMmFormula(mmType, mmParam, baseStake, currentBalance, lastProfit, accumulatedLoss, recoveryLevel);
}


function applyMmFormula(
    mmType: MmType,
    mmParam: number,
    currentStake: number,
    currentBalance: number,
    lastProfit: number,
    accumulatedLoss: number,
    activationLevel: number
): number {
    switch (mmType) {
        case 'martingale':
            return currentStake * Math.pow(Math.max(1, mmParam), activationLevel);
        case 'add':
            return currentStake + Math.max(0, mmParam) * activationLevel;
        case 'percentage':
            return (currentBalance * Math.min(100, Math.max(0.01, mmParam))) / 100;
        case 'compound_win':
            return Math.max(currentStake + lastProfit, 0.35);
        case 'compound_loss':
            return Math.max(currentStake + accumulatedLoss, 0.35);
        default:
            return currentStake;
    }
}


// ───────────── Core: Process trade result → update session ─────────────
export interface TradeResultUpdate {
    session: SessionState;
    shouldStop: boolean;
    stopReason: string | null;
    nextStake: number;
    mmCycleJustReset: boolean;
}


export interface SessionRiskStopEvaluation {
    shouldStop: boolean;
    stopReason: string | null;
}


/**
 * Take Profit / Stop Loss / trade-limit evaluation for a session — the
 * single source of truth shared by the single-trade path and the hedge
 * settlement paths. Hedge cycles MUST call this ONCE on the COMBINED
 * settled P&L (after every leg's result has been applied to the
 * session), never leg-by-leg with an early exit: otherwise a winning
 * leg that settles first (or sits at the first leg) can trip Take
 * Profit on a partial total and mask the other leg's loss behind a
 * "win" — and mirrored, a losing leg first can trip Stop Loss and mask
 * the winner. The hedge is a win only when the total settled P&L of
 * BOTH legs is positive, regardless of leg order or settlement order.
 */
export function evaluateSessionRiskStops(config: TradingLabStakeConfig, session: SessionState): SessionRiskStopEvaluation {
    if (config.takeProfit > 0 && session.sessionPnl >= config.takeProfit) {
        return { shouldStop: true, stopReason: 'Take Profit reached' };
    }
    if (config.stopLoss > 0 && session.sessionPnl <= -config.stopLoss) {
        return { shouldStop: true, stopReason: 'Stop Loss reached' };
    }
    if (config.tradeLimit > 0 && session.totalTrades >= config.tradeLimit) {
        return { shouldStop: true, stopReason: 'Trade limit reached' };
    }
    return { shouldStop: false, stopReason: null };
}


export function resetMoneyManagementCycle(session: SessionState, config: TradingLabStakeConfig, currentBalance: number): void {
    session.consecutiveLosses = 0;
    session.consecutiveWins = 0;
    session.consecutiveWinProfit = 0;
    session.isRecoveryMode = false;
    session.recoveryWins = 0;
    session.recoveryCompleted = false;
    session.lossStreakAccumulatedLoss = 0;
    session.mmActiveTrades = 0;
    session.mmResetWins = 0;
    session.mmResetLosses = 0;
    session.mmCycleStartPnl = session.sessionPnl;
    session.mmCycleStartTrades = session.totalTrades;
    session.cwrCompoundedStake = 0;
    session.cwrRecoveryLevel = 0;
    // Stake List — a reset returns the user to the basis stake and
    // restarts the list, so the next Stake List activation begins from
    // the first value. The list does not need to be completed first.
    session.stakeListPosition = 0;
    session.currentStake = roundStake(getEffectiveBaseStake(config, currentBalance));
}


function processCwrTradeResult(
    profit: number,
    config: TradingLabStakeConfig,
    session: SessionState,
    currentBalance: number
): TradeResultUpdate {
    const newSession = { ...session };
    const isWin = profit > 0;
    const wasRecoveryMode = session.isRecoveryMode;
    let mmCycleJustReset = false;

    newSession.totalTrades += 1;
    newSession.sessionPnl = Math.round((newSession.sessionPnl + profit) * 100) / 100;
    newSession.lastProfit = profit;
    newSession.isWaitingForSettlement = false;

    if (isWin) {
        newSession.wins += 1;
        newSession.grossWin = Math.round((newSession.grossWin + profit) * 100) / 100;
        newSession.consecutiveWins += 1;
        newSession.consecutiveLosses = 0;
        newSession.consecutiveWinProfit = roundStake(newSession.consecutiveWinProfit + profit);

        if (wasRecoveryMode) newSession.recoveryWins += 1;
    } else {
        newSession.losses += 1;
        newSession.grossLoss = Math.round((newSession.grossLoss + Math.abs(profit)) * 100) / 100;
        newSession.consecutiveLosses += 1;
        newSession.consecutiveWins = 0;
        newSession.consecutiveWinProfit = 0;
        newSession.lossStreakAccumulatedLoss = roundStake(newSession.lossStreakAccumulatedLoss + Math.abs(profit));
        newSession.recoveryWins = 0;

        if (wasRecoveryMode) {
            newSession.cwrRecoveryLevel = Math.max(1, Math.floor(session.cwrRecoveryLevel || 1)) + 1;
        }
    }

    const enteredRecovery = !wasRecoveryMode && isCwrRecoveryActivationReached(config, newSession);
    if (enteredRecovery) {
        newSession.isRecoveryMode = true;
        newSession.recoveryWins = 0;
        newSession.cwrRecoveryLevel = 1;
    }

    const riskStops = evaluateSessionRiskStops(config, newSession);
    if (riskStops.shouldStop) {
        return {
            session: newSession,
            shouldStop: true,
            stopReason: riskStops.stopReason,
            nextStake: config.baseStake,
            mmCycleJustReset,
        };
    }

    if (config.resetStakeEnabled) {
        let reachedReset = false;
        if (config.resetStakeTrigger === 'profit_gte') {
            reachedReset = getCyclePnl(newSession) >= getResetStakeProfitThreshold(config, currentBalance);
        } else if (wasRecoveryMode) {
            if (isWin) {
                newSession.mmResetWins += 1;
                newSession.mmResetLosses = 0;
            } else {
                newSession.mmResetLosses += 1;
                newSession.mmResetWins = 0;
            }
            const resetCount = Math.max(1, Math.floor(config.resetStakeCount || 1));
            reachedReset =
                config.resetStakeTrigger === 'loss'
                    ? newSession.mmResetLosses >= resetCount
                    : newSession.mmResetWins >= resetCount;
        }

        if (reachedReset) {
            resetMoneyManagementCycle(newSession, config, currentBalance);
            mmCycleJustReset = true;
        }
    }

    if (!mmCycleJustReset) {
        if (enteredRecovery) {
            newSession.currentStake = calculateCwrNextStake(config, newSession, 'enter_recovery', currentBalance);
        } else if (wasRecoveryMode) {
            newSession.currentStake = calculateCwrNextStake(config, newSession, 'escalate_recovery', currentBalance);
        } else if (isWin) {
            newSession.currentStake = calculateCwrNextStake(config, newSession, 'compound_win', currentBalance);
            newSession.cwrCompoundedStake = newSession.currentStake;
        } else {
            newSession.currentStake =
                newSession.cwrCompoundedStake || session.currentStake || getEffectiveBaseStake(config, currentBalance);
        }
    }

    return {
        session: newSession,
        shouldStop: false,
        stopReason: null,
        nextStake: newSession.currentStake,
        mmCycleJustReset,
    };
}


export function processTradeResult(
    profit: number,
    config: TradingLabStakeConfig,
    session: SessionState,
    currentBalance = 0
): TradeResultUpdate {
    if (config.mmType === 'cwr') {
        return processCwrTradeResult(profit, config, session, currentBalance);
    }

    const newSession = { ...session };
    const isWin = profit > 0;
    let mmCycleJustReset = false;
    const wasMoneyManagementActive =
        config.mmType !== 'none' &&
        getActivationLevel(
            config.activationTrigger,
            config.activationCount,
            session.consecutiveLosses,
            session.consecutiveWins,
            session.isRecoveryMode,
            session.recoveryWins,
            session.sessionPnl - (session.mmCycleStartPnl ?? 0),
            session.totalTrades - (session.mmCycleStartTrades ?? 0),
            session.mmActiveTrades
        ) > 0;

    newSession.totalTrades += 1;
    newSession.sessionPnl = Math.round((newSession.sessionPnl + profit) * 100) / 100;
    newSession.lastProfit = profit;
    newSession.isWaitingForSettlement = false;

    if (isWin) {
        newSession.wins += 1;
        newSession.grossWin = Math.round((newSession.grossWin + profit) * 100) / 100;
        newSession.consecutiveWins += 1;
        newSession.consecutiveWinProfit = roundStake(newSession.consecutiveWinProfit + profit);
        newSession.consecutiveLosses = 0;

        let justEnteredRecovery = false;
        if (newSession.isRecoveryMode) newSession.recoveryWins += 1;
        if (
            !newSession.isRecoveryMode &&
            !newSession.recoveryCompleted &&
            config.activationTrigger === 'recovery_win' &&
            newSession.consecutiveLosses === 0 &&
            newSession.losses > 0
        ) {
            newSession.isRecoveryMode = true;
            newSession.recoveryWins = 1;
            justEnteredRecovery = true;
        }

        const recoveryActivationCount = Math.max(1, Math.floor(config.activationCount || 1));
        const recoveryMmWasActive = session.isRecoveryMode && session.recoveryWins >= recoveryActivationCount;
        if (newSession.isRecoveryMode && !justEnteredRecovery && recoveryMmWasActive && newSession.sessionPnl > 0) {
            newSession.isRecoveryMode = false;
            newSession.recoveryWins = 0;
            newSession.recoveryCompleted = true;
            newSession.lossStreakAccumulatedLoss = 0;
            newSession.consecutiveLosses = 0;
            newSession.consecutiveWins = 0;
            newSession.consecutiveWinProfit = 0;
        }
        if (config.mmType === 'compound_loss' && config.activationTrigger !== 'recovery_win') {
            newSession.lossStreakAccumulatedLoss = 0;
        }
    } else {
        newSession.losses += 1;
        newSession.grossLoss = Math.round((newSession.grossLoss + Math.abs(profit)) * 100) / 100;
        newSession.consecutiveLosses += 1;
        newSession.consecutiveWins = 0;
        newSession.consecutiveWinProfit = 0;
        newSession.lossStreakAccumulatedLoss =
            Math.round((newSession.lossStreakAccumulatedLoss + Math.abs(profit)) * 100) / 100;
        if (newSession.recoveryCompleted) newSession.recoveryCompleted = false;
        if (newSession.isRecoveryMode) newSession.recoveryWins = 0;
    }

    // Stake List — a trade purchased while the activation condition held
    // consumed one list value (wasMoneyManagementActive mirrors the exact
    // activation state calculateNextStake saw at purchase time). Advance
    // BEFORE the reset block so resetMoneyManagementCycle still wins and
    // zeroes the position whenever the reset rule fires at this settlement.
    if (config.mmType === 'stake_list' && wasMoneyManagementActive && parseStakeList(config.stakeList).length > 0) {
        newSession.stakeListPosition = (session.stakeListPosition || 0) + 1;
    }

    const riskStops = evaluateSessionRiskStops(config, newSession);
    if (riskStops.shouldStop) {
        return {
            session: newSession,
            shouldStop: true,
            stopReason: riskStops.stopReason,
            nextStake: config.baseStake,
            mmCycleJustReset,
        };
    }

    const cyclePnl = getCyclePnl(newSession);
    if (config.activationTrigger === 'drawdown') {
        const threshold = Math.max(0.01, Math.abs(config.activationCount || 1));
        newSession.mmActiveTrades = cyclePnl <= -threshold ? newSession.mmActiveTrades + 1 : 0;
    } else if (config.activationTrigger === 'profit_target') {
        const threshold = Math.max(0.01, Math.abs(config.activationCount || 1));
        newSession.mmActiveTrades = cyclePnl >= threshold ? newSession.mmActiveTrades + 1 : 0;
    } else {
        newSession.mmActiveTrades = 0;
    }

    const profitResetReached =
        config.resetStakeEnabled &&
        config.resetStakeTrigger === 'profit_gte' &&
        !newSession.isRecoveryMode &&
        cyclePnl >= getResetStakeProfitThreshold(config, currentBalance);
    if (config.resetStakeEnabled && config.resetStakeTrigger !== 'profit_gte' && wasMoneyManagementActive) {
        if (isWin) {
            newSession.mmResetWins = (newSession.mmResetWins ?? 0) + 1;
            newSession.mmResetLosses = 0;
        } else {
            newSession.mmResetLosses = (newSession.mmResetLosses ?? 0) + 1;
            newSession.mmResetWins = 0;
        }
        const resetCount = Math.max(1, Math.floor(config.resetStakeCount || 1));
        const reachedReset =
            config.resetStakeTrigger === 'loss'
                ? newSession.mmResetLosses >= resetCount
                : newSession.mmResetWins >= resetCount;
        if (reachedReset) {
            resetMoneyManagementCycle(newSession, config, currentBalance);
            mmCycleJustReset = true;
        }
    } else if (config.resetStakeTrigger !== 'profit_gte' && !wasMoneyManagementActive) {
        newSession.mmResetWins = 0;
        newSession.mmResetLosses = 0;
    }

    if (profitResetReached && !mmCycleJustReset) {
        resetMoneyManagementCycle(newSession, config, currentBalance);
        mmCycleJustReset = true;
    }

    const nextStake = calculateNextStake(config, newSession, 0);
    newSession.currentStake = nextStake;

    return { session: newSession, shouldStop: false, stopReason: null, nextStake, mmCycleJustReset };
}


export const roundStake = (stake: number): number => Math.round((stake + Number.EPSILON) * 100) / 100;
export const createTradingLabSession = (baseStake: number): SessionState => ({
    isRunning: false,
    currentStake: baseStake,
    sessionPnl: 0,
    consecutiveLosses: 0,
    consecutiveWins: 0,
    consecutiveWinProfit: 0,
    isRecoveryMode: false,
    recoveryWins: 0,
    recoveryCompleted: false,
    lossStreakAccumulatedLoss: 0,
    totalTrades: 0,
    wins: 0,
    losses: 0,
    grossWin: 0,
    grossLoss: 0,
    lastProfit: 0,
    isWaitingForSettlement: false,
    mmActiveTrades: 0,
    mmResetWins: 0,
    mmResetLosses: 0,
    mmCycleStartPnl: 0,
    mmCycleStartTrades: 0,
    cwrCompoundedStake: 0,
    cwrRecoveryLevel: 0,
    stakeListPosition: 0,
});

import {
    calculateNextStake,
    type ContractTypeConfig,
    DEFAULT_CONFIG as TRADING_LAB_DEFAULT_CONFIG,
    DEFAULT_SESSION,
    processTradeResult,
    type SessionState,
} from '../../digit-trading-lab/digit-trading-engine';
import { getEffectiveAPDBaseStake } from '../configuration';
import type { APDConfig, APDPredictionTarget, APDRecoveryLedger, APDResolvedTarget } from '../types';

export const makeRecoveryKey = (market: string, target: APDResolvedTarget): string =>
    `${market}|${target.targetId}|${target.barrier ?? '-'}`;

const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const isLossRecoveryActivationReached = (prediction: APDPredictionTarget, session: SessionState): boolean => {
    const trigger = prediction.moneyManagement.activationTrigger;
    const count = Math.max(1, Math.floor(prediction.moneyManagement.activationCount || 1));
    const cyclePnl = session.sessionPnl - (session.mmCycleStartPnl ?? 0);
    const cycleTrades = session.totalTrades - (session.mmCycleStartTrades ?? 0);

    switch (trigger) {
        case 'loss':
            return session.consecutiveLosses >= count;
        case 'drawdown':
            return cyclePnl <= -Math.max(0.01, Math.abs(prediction.moneyManagement.activationCount || 1));
        case 'total_trades':
            return cycleTrades >= count;
        default:
            return false;
    }
};

const makeTradingLabConfig = (config: APDConfig, target: APDPredictionTarget): ContractTypeConfig => ({
    ...TRADING_LAB_DEFAULT_CONFIG,
    baseStake: config.baseStake,
    stakeMode: config.stakeMode,
    percentageStake: config.percentageStake,
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
    purchaseDuration: config.duration,
    durationUnit: 't',
    mmType: target.moneyManagement.enabled ? target.moneyManagement.type : 'none',
    mmParam: target.moneyManagement.parameter,
    activationTrigger: target.moneyManagement.activationTrigger,
    activationCount: target.moneyManagement.activationCount,
    cwrRecoveryMode: target.moneyManagement.cwrRecoveryMode,
    cwrRecoveryMultiplier: target.moneyManagement.cwrRecoveryParameter,
});

const resetCycleState = (session: SessionState, baseStake: number): SessionState => ({
    ...session,
    currentStake: baseStake,
    consecutiveWins: 0,
    consecutiveLosses: 0,
    consecutiveWinProfit: 0,
    lossStreakAccumulatedLoss: 0,
    isRecoveryMode: false,
    recoveryWins: 0,
    recoveryCompleted: true,
    mmCycleStartPnl: session.sessionPnl,
    mmCycleStartTrades: session.totalTrades,
    mmActiveTrades: 0,
    mmResetWins: 0,
    mmResetLosses: 0,
});

export type RecoverySettlementResult = {
    ledger: APDRecoveryLedger;
    activated: boolean;
    completed: boolean;
    nextStake: number;
};

export class APDRecoveryLedgerStore {
    private readonly ledgers = new Map<string, APDRecoveryLedger>();

    clear(): void {
        this.ledgers.clear();
    }

    get(key: string): APDRecoveryLedger | null {
        return this.ledgers.get(key) || null;
    }

    getActive(): APDRecoveryLedger[] {
        return Array.from(this.ledgers.values()).filter(ledger => ledger.active);
    }

    reset(key: string, config: APDConfig, balance: number): APDRecoveryLedger | null {
        const ledger = this.ledgers.get(key);
        if (!ledger) return null;
        const baseStake = getEffectiveAPDBaseStake(config, balance);
        ledger.active = false;
        ledger.cyclePnl = 0;
        ledger.recoveryTrades = 0;
        ledger.session = resetCycleState(ledger.session, baseStake);
        ledger.lastUpdatedAt = Date.now();
        this.ledgers.set(key, ledger);
        return { ...ledger, session: { ...ledger.session }, target: { ...ledger.target } };
    }

    resetAll(config: APDConfig, balance: number): void {
        Array.from(this.ledgers.keys()).forEach(key => this.reset(key, config, balance));
    }

    getOrCreate(
        market: string,
        target: APDResolvedTarget,
        prediction: APDPredictionTarget,
        config: APDConfig,
        balance: number
    ): APDRecoveryLedger {
        const key = makeRecoveryKey(market, target);
        const existing = this.ledgers.get(key);
        if (existing) return existing;
        const labConfig = makeTradingLabConfig(config, prediction);
        const baseSession = { ...DEFAULT_SESSION };
        baseSession.currentStake = calculateNextStake(labConfig, baseSession, balance);
        const ledger: APDRecoveryLedger = {
            key,
            market,
            target,
            active: false,
            cyclePnl: 0,
            recoveryTrades: 0,
            session: baseSession,
            lastUpdatedAt: Date.now(),
        };
        this.ledgers.set(key, ledger);
        return ledger;
    }

    getStakeForExecution(
        market: string,
        target: APDResolvedTarget,
        prediction: APDPredictionTarget,
        config: APDConfig,
        balance: number
    ): number {
        const ledger = this.getOrCreate(market, target, prediction, config, balance);
        const labConfig = makeTradingLabConfig(config, prediction);
        const currentStake = calculateNextStake(labConfig, ledger.session, balance);
        ledger.session.currentStake = currentStake;
        ledger.lastUpdatedAt = Date.now();
        this.ledgers.set(ledger.key, ledger);
        return currentStake;
    }

    recordSettlement(
        market: string,
        target: APDResolvedTarget,
        prediction: APDPredictionTarget,
        config: APDConfig,
        profit: number,
        balance: number
    ): RecoverySettlementResult {
        const ledger = this.getOrCreate(market, target, prediction, config, balance);
        const labConfig = makeTradingLabConfig(config, prediction);
        const wasActive = ledger.active;
        const processed = processTradeResult(profit, labConfig, ledger.session, balance);
        ledger.session = processed.session;
        ledger.session.currentStake = calculateNextStake(labConfig, ledger.session, balance);
        ledger.cyclePnl = roundMoney(ledger.cyclePnl + profit);
        ledger.lastUpdatedAt = Date.now();

        const activated =
            !wasActive &&
            profit < 0 &&
            config.recoveryEnabled !== false &&
            prediction.moneyManagement.enabled &&
            prediction.moneyManagement.type !== 'none' &&
            isLossRecoveryActivationReached(prediction, ledger.session);
        if (activated) {
            ledger.active = true;
            ledger.recoveryTrades = 0;
        } else if (wasActive) {
            ledger.recoveryTrades += 1;
        }

        const completed = ledger.active && ledger.recoveryTrades > 0 && ledger.cyclePnl >= 0;
        if (completed) {
            const baseStake = getEffectiveAPDBaseStake(config, balance);
            ledger.active = false;
            ledger.cyclePnl = 0;
            ledger.recoveryTrades = 0;
            ledger.session = resetCycleState(ledger.session, baseStake);
        }
        this.ledgers.set(ledger.key, ledger);

        return {
            ledger: { ...ledger, session: { ...ledger.session }, target: { ...ledger.target } },
            activated,
            completed,
            nextStake: ledger.session.currentStake,
        };
    }
}

export const calculateSystematicRecoveryStake = (
    config: APDConfig,
    prediction: APDPredictionTarget,
    balance: number,
    lossCount: number,
    unresolvedLoss: number
): number => {
    const labConfig = makeTradingLabConfig(config, prediction);
    const baseStake = getEffectiveAPDBaseStake(config, balance);
    const normalizedLossCount = Math.max(1, Math.floor(lossCount || 1));
    const lossPerStep = -Math.max(0.01, Math.abs(unresolvedLoss || baseStake) / normalizedLossCount);
    let session: SessionState = {
        ...DEFAULT_SESSION,
        currentStake: baseStake,
        mmCycleStartPnl: 0,
        mmCycleStartTrades: 0,
    };

    for (let index = 0; index < normalizedLossCount; index += 1) {
        session = processTradeResult(lossPerStep, labConfig, session, balance).session;
    }
    const nextStake = calculateNextStake(labConfig, session, balance);
    return roundMoney(Math.max(0.35, nextStake));
};

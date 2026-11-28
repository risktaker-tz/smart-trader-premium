import type {
    ActivationTrigger,
    CwrRecoveryMode,
    MmType,
    SessionState,
    StakeMode,
} from '../digit-trading-lab/digit-trading-engine';
import type { AnyDigitTrendState } from './trend/types';

export type APDPredictionKind = 'over' | 'under' | 'differs' | 'even' | 'odd';
export type APDOperatingMode = 'manual' | 'auto';
export type APDAutoRiskPreference = 'low' | 'medium' | 'high';
export type APDDiffersRank = `least_${number}` | `most_${number}`;
export type APDRecoveryMode = 'immediate' | 'matching_signal' | 'systematic';
export type APDMarketGroup =
    | 'continuous_indices'
    | 'daily_reset_indices'
    | 'crash_boom'
    | 'jump_indices'
    | 'range_break_indices'
    | 'step_indices'
    | 'forex_basket'
    | 'commodity_basket'
    | 'include_1s_indices';
export type APDPatternState = 'discovering' | 'candidate' | 'validated' | 'armed' | 'weakening' | 'expired';
export type APDRunState = 'stopped' | 'starting' | 'warming_up' | 'scanning' | 'executing' | 'stopping';

export interface APDMoneyManagementConfig {
    enabled: boolean;
    type: MmType;
    parameter: number;
    activationTrigger: ActivationTrigger;
    activationCount: number;
    cwrRecoveryMode: CwrRecoveryMode;
    cwrRecoveryParameter: number;
}

export interface APDPredictionTarget {
    id: string;
    enabled: boolean;
    kind: APDPredictionKind;
    barrier?: number;
    rank?: APDDiffersRank;
    signalQualificationDigit?: number;
    signalQualificationKind?: 'over' | 'under';
    moneyManagement: APDMoneyManagementConfig;
}

export interface APDDetectorConfig {
    minimumObservations: number;
    confidenceThreshold: number;
    minimumEdge: number;
    maximumContextDepth: number;
    maximumPatternAgeTicks: number;
    regimeChangeThreshold: number;
}

export interface APDConfig {
    historySize: number;
    duration: number;
    baseStake: number;
    stakeMode: StakeMode;
    percentageStake: number;
    takeProfit: number;
    stopLoss: number;
    tradeLimit: number;
    maximumActiveTrades: number;
    maximumNormalRounds: number;
    maximumImmediateRecoveryAttempts: number;
    recoveryMode: APDRecoveryMode;
    trendFilterEnabled: boolean;
    signalQualityFilterEnabled: boolean;
    signalQualityMinimumPercent: number;
    signalQualityMaximumPercent: number;
    marketGroups: Record<APDMarketGroup, boolean>;
    dryRun: boolean;
    predictions: APDPredictionTarget[];
    detector: APDDetectorConfig;
    /** Runtime-only orchestration metadata. Manual storage remains authoritative. */
    runtimeMode?: APDOperatingMode;
    autoRiskPreference?: APDAutoRiskPreference;
    autoPolicyVersion?: string;
    recoveryEnabled?: boolean;
}

export interface APDTick {
    epoch: number;
    price: number;
    digit: number;
}

export interface APDResolvedTarget {
    targetId: string;
    kind: APDPredictionKind;
    barrier?: number;
    label: string;
}

export interface APDPatternObservation {
    tickIndex: number;
    rounds: boolean[];
}

export interface APDPattern {
    id: string;
    market: string;
    targetId: string;
    target: APDResolvedTarget;
    context: number[];
    trigger: number;
    sampleSize: number;
    hitRate: number;
    recentHitRate: number;
    baselineRate: number;
    confidence: number;
    lowerConfidenceBound: number;
    expectedRunLength: number;
    allowedRounds: number;
    state: APDPatternState;
    createdAtTick: number;
    lastValidatedAtTick: number;
    version: number;
    distribution: number[];
}

export interface APDSignal {
    id: string;
    activationId: string;
    sessionId: string;
    market: string;
    marketName: string;
    patternId: string;
    patternVersion: number;
    target: APDResolvedTarget;
    /** Strict pattern target when execution intentionally uses a safer barrier. */
    qualificationTarget?: APDResolvedTarget;
    trigger: number;
    context: number[];
    confidence: number;
    hitRate: number;
    sampleSize: number;
    allowedRounds: number;
    tickIndex: number;
    epoch: number;
    createdAt: number;
    /** Added only by the live APD queue after a canonical trend review. */
    trendPolicyVersion?: string;
    trendSequence?: number;
    trendAlignment?: 'aligned' | 'countertrend';
    recoveryKey?: string;
    isRecovery?: boolean;
    systematicRecoveryCycleId?: number;
}

export type APDEventName =
    | 'APD_MARKET_WARMED'
    | 'APD_PATTERN_DISCOVERED'
    | 'APD_PATTERN_VALIDATED'
    | 'APD_PATTERN_ARMED'
    | 'APD_PATTERN_WEAKENED'
    | 'APD_PATTERN_EXPIRED'
    | 'APD_TRIGGER_HIT'
    | 'APD_EXECUTION_REQUESTED'
    | 'APD_EXECUTION_REJECTED'
    | 'APD_EXECUTION_PURCHASED'
    | 'APD_TRADE_SETTLED'
    | 'APD_RECOVERY_ACTIVATED'
    | 'APD_RECOVERY_CLEARED'
    | 'APD_TREND_FILTER_CHANGED'
    | 'APD_SESSION_STOPPED';

export interface APDEvent {
    name: APDEventName;
    timestamp: number;
    sessionId?: string;
    market?: string;
    targetId?: string;
    patternId?: string;
    patternVersion?: number;
    activationId?: string;
    message: string;
    details?: Record<string, unknown>;
}

export interface APDMarketSnapshot {
    symbol: string;
    displayName: string;
    tickCount: number;
    latestDigit: number | null;
    state: 'warming_up' | 'scanning' | 'armed' | 'executing' | 'recovery' | 'disconnected';
    patterns: APDPattern[];
    trend: AnyDigitTrendState | null;
    lastUpdatedAt: number;
}

export interface APDSessionSummary {
    runState: APDRunState;
    sessionId: string | null;
    startedAt: number | null;
    stoppedAt: number | null;
    stopReason: string | null;
    markets: APDMarketSnapshot[];
    activeTrades: number;
    totalTrades: number;
    wins: number;
    losses: number;
    sessionPnl: number;
}

export interface APDRecoveryLedger {
    key: string;
    market: string;
    target: APDResolvedTarget;
    active: boolean;
    cyclePnl: number;
    recoveryTrades: number;
    session: SessionState;
    lastUpdatedAt: number;
}

export interface APDExecutionReservation {
    signal: APDSignal;
    release: () => void;
}

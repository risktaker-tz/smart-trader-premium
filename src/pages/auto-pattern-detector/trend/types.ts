export type DigitTrendFamily = 'over_under' | 'differs' | 'parity';
export type DigitTrendDirection = 'over' | 'under' | 'differs' | 'even' | 'odd' | 'consolidation' | 'insufficient';
export type DigitTrendStrength = 'strong' | 'medium' | 'weak' | 'consolidation' | 'insufficient';
export type DigitTrendPhase =
    | 'strengthening'
    | 'stable'
    | 'weakening'
    | 'transitioning'
    | 'consolidating'
    | 'reversing'
    | 'building';
export type DigitRateDirection = 'declining' | 'flat' | 'gaining';
export type ParityBias = 'even' | 'odd' | 'balanced';
export type DigitTrendNeutralReason =
    | 'insufficient-history'
    | 'balanced-major-regime'
    | 'broad-horizon-conflict'
    | 'entry-pattern-pending'
    | null;

export interface DigitTrendHierarchy {
    /** User-configured N-tick bird's-eye regime horizon. */
    regimeWindow: number;
    /** N/2 persistence and strength horizon. */
    strengthWindow: number;
    /** N/4 pattern-structure horizon. */
    patternWindow: number;
    /** N/4 scope used for the final pattern and entry decision. */
    entryScopeWindow: number;
    /** N/4 entry-pattern horizon. */
    entryWindow: number;
    /** N/4 confirmation horizon. */
    confirmationWindow: number;
    regimeDirection: DigitTrendDirection;
    strengthDirection: DigitTrendDirection;
    patternDirection: DigitTrendDirection;
    entryDirection: DigitTrendDirection;
    entryConfidence: number;
    entryAgreement: number;
    entryReady: boolean;
    neutralReason: DigitTrendNeutralReason;
    /** N/4 scope from which the final confirmation is taken. */
    confirmationScopeWindow: number;
}

export interface OverUnderTrendEvidence {
    upperZoneRun: number;
    lowerZoneRun: number;
    recentInterruptionLength: number;
    upperResidenceRatio: number;
    lowerResidenceRatio: number;
    transitionRate: number;
    stability: number;
}

export interface DiffersTrendEvidence {
    targetDigit: number;
    targetDigitRate: number;
    priorTargetDigitRate: number;
    targetDigitRateDirection: DigitRateDirection;
    targetDigitRecurrenceGap: number;
    rollingRecurrenceGapAverage: number;
    distributionRank: number;
    stability: number;
}

export interface ParityTrendEvidence {
    parityBias: ParityBias;
    evenRun: number;
    oddRun: number;
    recentInterruptionLength: number;
    evenResidenceRatio: number;
    oddResidenceRatio: number;
    transitionRate: number;
    stability: number;
}

export interface DigitTrendState<T> {
    family: DigitTrendFamily;
    direction: DigitTrendDirection;
    strength: DigitTrendStrength;
    confidence: number;
    phase: DigitTrendPhase;
    sampleSize: number;
    /** Evidence horizon selected by the adaptive classifier. */
    analysisWindow: number;
    /** All mature horizons evaluated for this state, shortest first. */
    evaluatedWindows: number[];
    /** Share of evaluated horizons agreeing with the latest horizon. */
    horizonAgreement: number;
    /** Ordered major-regime to entry-confirmation evidence used by execution. */
    hierarchy: DigitTrendHierarchy;
    trendStateVersion: string;
    trendChangedAt: number;
    evidence: T;
}

export type OverUnderTrendState = DigitTrendState<OverUnderTrendEvidence>;
export type DiffersTrendState = DigitTrendState<DiffersTrendEvidence>;
export type ParityTrendState = DigitTrendState<ParityTrendEvidence>;
export type AnyDigitTrendState = OverUnderTrendState | DiffersTrendState | ParityTrendState;

export interface DigitTrendSnapshot {
    policyVersion: string;
    sequence: number;
    sampleSize: number;
    generatedAt: number;
    primary: AnyDigitTrendState;
    overUnder: OverUnderTrendState;
    differsByDigit: Record<number, DiffersTrendState>;
    parity: ParityTrendState;
}

export interface DigitTrendTransition {
    family: DigitTrendFamily;
    targetDigit: number | null;
    previousDirection: DigitTrendDirection;
    previousStrength: DigitTrendStrength;
    direction: DigitTrendDirection;
    strength: DigitTrendStrength;
    confidence: number;
    changedAt: number;
}

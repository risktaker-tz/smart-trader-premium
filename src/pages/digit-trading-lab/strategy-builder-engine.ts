import { BarrierMode, DurationUnit, PredictionSide } from './digit-trading-engine';
import {
    AppliedPrice,
    CandlePattern,
    IndicatorComparison,
    IndicatorOperand,
    LiveCandleDirection,
    LiveCandleSegment,
    MarketStructureState,
    MovingAverageMethod,
    StrategyMarketCandle,
} from './strategy-market-analysis';

export type StrategyConditionSource = 'digits' | 'moves' | 'candles' | 'percentage' | 'live_candle' | 'indicator' | 'market_structure' | 'time' | 'streak';
export type EntryPointSource = StrategyConditionSource | 'strike';
export type EntryPointMode = 'manual' | 'smart';
export type SetupChainMode = 'sequential' | 'custom';
export type SetupChainRouteEvent = 'confirmed' | 'expired' | 'failed';
export type SetupChainRouteTarget = 'next' | 'execute' | 'reset' | string;
export type StrategyLogic = 'all' | 'any';
export type ConditionCountMode = 'exact' | 'at_least' | 'at_most' | 'consecutive';
export type ComparisonTargetMode = 'fixed' | 'ranked';
export type DigitConditionOperator =
    | 'even'
    | 'odd'
    | 'over'
    | 'under'
    | 'equal'
    | 'match'
    | 'differs'
    | 'above_barrier'
    | 'below_barrier'
    | 'less_or_equal'
    | 'greater_or_equal'
    | 'within_group'
    | 'range';
export type MovementConditionOperator = 'rise' | 'fall' | 'only_ups' | 'only_downs';
export type CandleDirection = 'bullish' | 'bearish';
export type CandleTimeframeUnit = 's' | 'm' | 'h' | 'd';
export type DigitGroupPreset = 'low_0_4' | 'mid_3_6' | 'high_5_9' | 'custom';
export type PercentageRank =
    | `most_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`
    | `least_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`
    | `top_${2 | 3 | 4 | 5}`
    | `bottom_${2 | 3 | 4 | 5}`;
export type RankedDigitTest = 'even' | 'odd' | 'above' | 'below' | 'exact' | 'exact_even' | 'exact_odd' | 'within_group';
export type RankedGroupScope = 'any' | 'all';
export type LandingRuleType = 'any_odd' | 'any_even' | 'above' | 'below' | 'exact' | 'group' | 'ranked';
export type ConfirmationMode =
    | 'none'
    | 'exact_same'
    | 'at_least_same'
    | 'exact_opposite'
    | 'at_least_opposite'
    | 'sequence_breakout'
    | 'digit_sequence_breakout'
    | 'breakout_reappearance'
    | 'breakout_reappearance_second_breakout'
    | 'candle_pattern'
    | 'candle_timing';
export type ReferenceDirection = 'rise' | 'fall';
export type StrategyRuntimePhase =
    | 'setup'
    | 'breakout'
    | 'confirmation'
    | 'confirmation_breakout'
    | 'confirmation_reappearance'
    | 'confirmation_second_breakout';

export type ConditionMarker = 'AND' | 'AND IF';

export interface StrategyCondition {
    id: string;
    marker?: ConditionMarker;
    negate?: boolean;
    source: StrategyConditionSource;
    lookback: number;
    countMode: ConditionCountMode;
    digitOperator: DigitConditionOperator;
    digitValue: number;
    digitValueMax?: number;
    digitValues?: string;
    digitTargetMode: ComparisonTargetMode;
    digitTargetRank: PercentageRank;
    digitTargetLookback: number;
    groupPreset: DigitGroupPreset;
    customGroup: string;
    movementOperator: MovementConditionOperator;
    candleCount: number;
    candleTimeframe: number;
    candleTimeframeUnit: CandleTimeframeUnit;
    candleDirection: CandleDirection;
    percentageLookback: number;
    percentageRank: PercentageRank;
    percentageTest: RankedDigitTest;
    percentageScope: RankedGroupScope;
    percentageValue: number;
    percentageTargetMode: ComparisonTargetMode;
    percentageTargetRank: PercentageRank;
    percentageGroupPreset: DigitGroupPreset;
    percentageCustomGroup: string;
    liveCandleSegment: LiveCandleSegment;
    liveCandleSeconds: number;
    liveCandleDirection: LiveCandleDirection;
    liveCandleOncePerCandle: boolean;
    liveCandleNeutralBodyPercent: number;
    analysisTimeframe: number;
    analysisTimeframeUnit: CandleTimeframeUnit;
    indicatorLeft: IndicatorOperand;
    indicatorComparison: IndicatorComparison;
    indicatorRight: IndicatorOperand;
    indicatorPriceApplied: AppliedPrice;
    bollingerPeriod: number;
    bollingerDeviation: number;
    bollingerShift: number;
    bollingerAppliedPrice: AppliedPrice;
    movingAveragePeriod: number;
    movingAverageShift: number;
    movingAverageMethod: MovingAverageMethod;
    movingAverageAppliedPrice: AppliedPrice;
    marketStructureState: MarketStructureState;
    marketStructureLookback: number;
    marketStructureSwingRadius: number;
    marketStructureMinimumTouches: number;
    marketStructureZoneAtrMultiplier: number;
    marketStructureMinimumStrength: number;
    marketStructureMaximumRetests: number;
    marketStructureImpulseAtrMultiplier: number;
    timeCondition?: 'second_in_minute' | 'second_in_hour';
    timeStart?: number;
    timeEnd?: number;
    streakType?: 'win' | 'loss' | 'trade';
    streakCount?: number;
    breakout?: StrategyBreakout;
    confirmation?: StrategyConfirmation;
}

export interface LandingRule {
    type: LandingRuleType;
    value: number;
    groupPreset: DigitGroupPreset;
    customGroup: string;
    rank: PercentageRank;
    percentageLookback: number;
}

export interface StrategyBreakout {
    enabled: boolean;
    landing: LandingRule;
}

export interface StrategyConfirmation {
    mode: ConfirmationMode;
    referenceDirection: ReferenceDirection;
    count: number;
    timeoutTicks: number;
    reappearanceTimeoutTicks: number;
    secondBreakoutTimeoutTicks: number;
    landingEnabled: boolean;
    landing: LandingRule;
    reappearanceLandingEnabled: boolean;
    reappearanceLanding: LandingRule;
    candlePattern: CandlePattern;
    candleTimeframe: number;
    candleTimeframeUnit: CandleTimeframeUnit;
    minimumBodyPercent: number;
    wickToBodyRatio: number;
    maximumNeutralBodyPercent: number;
    timingSegment: Exclude<LiveCandleSegment, 'full'>;
    timingWindow: number;
    timingWindowUnit: CandleTimeframeUnit;
    timingTimeframe: number;
    timingTimeframeUnit: CandleTimeframeUnit;
    timingOncePerCandle: boolean;
}

export interface ConditionGroup {
    id: string;
    conditions: StrategyCondition[];
    setupChain?: SetupChain;
    entryPoint?: StrategyEntryPoint;
    tradeActions?: StrategyTradeAction[];
    actionOverride?: {
        action: PredictionSide;
        actionValue?: number;
        actionBarrierMode?: BarrierMode;
        actionBarrierRank?: PercentageRank;
        actionBarrierLookback?: number;
        actionDuration?: number;
        actionDurationUnit?: DurationUnit;
    };
}

export interface SetupChainRoute {
    id: string;
    fromBlockId: string;
    event: SetupChainRouteEvent;
    to: SetupChainRouteTarget;
}

export interface SetupChain {
    mode: SetupChainMode;
    startBlockId: string;
    routes: SetupChainRoute[];
}

export interface StrategyEntryPoint {
    enabled: boolean;
    mode: EntryPointMode;
    source: EntryPointSource;
    condition: StrategyCondition;
    strikeOperator: 'above' | 'below' | 'equal';
    strikeValue: number;
    analysisWindowSeconds: number;
    breakout: StrategyBreakout;
    confirmation: StrategyConfirmation;
}

// ── Chained Trade Actions ──

export type ChainedActionRoute = 'return_to_primary' | 'stay_here' | { goto: number };

export type ChainedActionExecutionMode = 'immediate' | 'conditional';

export const CHAINED_EXECUTION_MODE_OPTIONS: { value: ChainedActionExecutionMode; label: string }[] = [
    { value: 'immediate', label: 'Immediately' },
    { value: 'conditional', label: 'When conditions met' },
];

export interface ChainedAction {
    id: string;
    activateAfterAction: number;   // which action card triggers this one (0=primary, 1+=chain)
    activateOnResult: 'win' | 'loss' | 'any';
    activateOnCount: number;       // consecutive wins/losses needed (0=immediate)
    executionMode: ChainedActionExecutionMode; // 'immediate'=skip conditions, 'conditional'=re-evaluate
    action: PredictionSide;
    actionValue: number;
    actionBarrierMode?: BarrierMode;
    actionBarrierRank?: PercentageRank;
    actionBarrierLookback?: number;
    actionDuration: number;
    actionDurationUnit: DurationUnit;
    onWinRoute: ChainedActionRoute;  // after this card wins, go where?
    onLossRoute: ChainedActionRoute; // after this card loses, go where?
}

export interface StrategyRule {
    id: string;
    enabled: boolean;
    logic: StrategyLogic;
    conditions: StrategyCondition[];
    conditionGroups: ConditionGroup[];
    breakout: StrategyBreakout;
    confirmation: StrategyConfirmation;
    setupChain: SetupChain;
    entryPoint: StrategyEntryPoint;
    action: PredictionSide;
    actionValue: number;
    actionBarrierMode?: BarrierMode;
    actionBarrierRank?: PercentageRank;
    actionBarrierLookback?: number;
    actionDuration: number;
    actionDurationUnit: DurationUnit;
    cooldownValue?: number;
    cooldownUnit?: 'ticks' | 'seconds' | 'minutes';
    chainedActions?: ChainedAction[];
}

export type StrategyDraft = Omit<StrategyRule, 'id' | 'enabled'>;

interface LegacyStrategyFields {
    source?: StrategyConditionSource | 'digits_moves';
    lookback?: number;
    condition?: string;
    conditionValue?: number;
    candleCount?: number;
    candleTimeframe?: number;
    candleTimeframeUnit?: CandleTimeframeUnit;
    candleDirection?: CandleDirection;
}

export type StrategyRuleInput = Partial<StrategyRule> & LegacyStrategyFields;

export type StrategyCandle = StrategyMarketCandle;

export interface StrategySignal {
    matched: boolean;
    signalKey: string;
}

export interface StrategySignalCandidate {
    strategy: StrategyRule;
    signal: StrategySignal;
}

export interface StrategyRuntimeState {
    phase: StrategyRuntimePhase;
    armedRevision: number;
    lastRevision: number;
    previousQuote: number | null;
    sequenceCount: number;
    capturedDigits: number[];
}

export interface StrategyRuntimeResult {
    state: StrategyRuntimeState;
    signal: StrategySignal;
}

export interface StrategyChainGroupRuntimeState {
    activeBlockId: string;
    blockRuntime: StrategyRuntimeState;
}

export interface StrategySmartWindowState {
    startedAt: number;
    quotes: number[];
    sawConfiguredSignal: boolean;
    armedTriggerDigit: number | null;
}

export interface StrategyChainRuntimeState {
    phase: 'blocks' | 'entry';
    groups: Record<string, StrategyChainGroupRuntimeState>;
    pendingGroupIndex: number;
    pendingSignalKey: string;
    entryRuntime: StrategyRuntimeState;
    smartWindow: StrategySmartWindowState;
}

export interface StrategyChainRuntimeResult {
    state: StrategyChainRuntimeState;
    signal: StrategySignal;
    triggeredGroupIndex: number;
}

export const DEFAULT_PERCENTAGE_LOOKBACK = 1000;
export const MIN_PERCENTAGE_LOOKBACK = 10;
export const MAX_PERCENTAGE_LOOKBACK = 20000;

export const DIGIT_CONDITION_OPTIONS: { value: DigitConditionOperator; label: string }[] = [
    { value: 'even', label: 'Even' },
    { value: 'odd', label: 'Odd' },
    { value: 'over', label: 'Over' },
    { value: 'under', label: 'Under' },
    { value: 'equal', label: 'Equal To' },
    { value: 'match', label: 'Match' },
    { value: 'differs', label: 'Differs' },
    { value: 'above_barrier', label: 'Above Barrier' },
    { value: 'below_barrier', label: 'Below Barrier' },
    { value: 'less_or_equal', label: 'Less Than or Equal To X' },
    { value: 'greater_or_equal', label: 'Greater Than or Equal To X' },
    { value: 'within_group', label: 'Within Group' },
    { value: 'range', label: 'Between' },
];

export const MOVE_CONDITION_OPTIONS: { value: MovementConditionOperator; label: string }[] = [
    { value: 'rise', label: 'Rise' },
    { value: 'fall', label: 'Fall' },
    { value: 'only_ups', label: 'Only Ups' },
    { value: 'only_downs', label: 'Only Downs' },
];

export const DIGIT_GROUP_OPTIONS: { value: DigitGroupPreset; label: string }[] = [
    { value: 'low_0_4', label: 'Low 0-4' },
    { value: 'mid_3_6', label: 'Mid 3-6' },
    { value: 'high_5_9', label: 'High 5-9' },
    { value: 'custom', label: 'Custom Group' },
];

export const PERCENTAGE_RANK_OPTIONS: { value: PercentageRank; label: string }[] = [
    ...Array.from({ length: 10 }, (_, index) => ({
        value: `most_${index + 1}` as PercentageRank,
        label: `${index + 1}${index === 0 ? 'st' : index === 1 ? 'nd' : index === 2 ? 'rd' : 'th'} Most Appearing`,
    })),
    ...Array.from({ length: 10 }, (_, index) => ({
        value: `least_${index + 1}` as PercentageRank,
        label: `${index + 1}${index === 0 ? 'st' : index === 1 ? 'nd' : index === 2 ? 'rd' : 'th'} Least Appearing`,
    })),
    ...([2, 3, 4, 5] as const).map(size => ({ value: `top_${size}` as PercentageRank, label: `Top ${size}` })),
    ...([2, 3, 4, 5] as const).map(size => ({ value: `bottom_${size}` as PercentageRank, label: `Bottom ${size}` })),
];

export const RANKED_DIGIT_TEST_OPTIONS: { value: RankedDigitTest; label: string }[] = [
    { value: 'even', label: 'Even' },
    { value: 'odd', label: 'Odd' },
    { value: 'above', label: 'Above' },
    { value: 'below', label: 'Below' },
    { value: 'exact', label: 'Exact Digit' },
    { value: 'exact_even', label: 'Exact (X) Even' },
    { value: 'exact_odd', label: 'Exact (X) Odd' },
    { value: 'within_group', label: 'Within Group' },
];

export const LANDING_RULE_OPTIONS: { value: LandingRuleType; label: string }[] = [
    { value: 'any_odd', label: 'Any Odd' },
    { value: 'any_even', label: 'Any Even' },
    { value: 'above', label: 'Above Barrier' },
    { value: 'below', label: 'Below Barrier' },
    { value: 'exact', label: 'Exact Digit' },
    { value: 'group', label: 'Digit Group' },
    { value: 'ranked', label: 'Ranked Digit' },
];

export const CONFIRMATION_MODE_OPTIONS: { value: ConfirmationMode; label: string }[] = [
    { value: 'none', label: 'No Confirmation' },
    { value: 'exact_same', label: 'Exact Same-Direction Ticks' },
    { value: 'at_least_same', label: 'At Least Same-Direction Ticks' },
    { value: 'exact_opposite', label: 'Exact Opposite-Direction Ticks' },
    { value: 'at_least_opposite', label: 'At Least Opposite-Direction Ticks' },
    { value: 'sequence_breakout', label: 'Breakout After Movement Sequence' },
    { value: 'digit_sequence_breakout', label: 'Breakout After Digit Sequence' },
    { value: 'breakout_reappearance', label: 'Breakout and Digit Reappearance' },
    { value: 'breakout_reappearance_second_breakout', label: 'Breakout, Reappearance and Second Breakout' },
    { value: 'candle_pattern', label: 'Candle Pattern' },
    { value: 'candle_timing', label: 'Live Candle Entry Timing' },
];

export const APPLIED_PRICE_OPTIONS: { value: AppliedPrice; label: string }[] = [
    { value: 'open', label: 'Open' },
    { value: 'high', label: 'High' },
    { value: 'low', label: 'Low' },
    { value: 'close', label: 'Close' },
    { value: 'median', label: 'Median (H+L)/2' },
    { value: 'typical', label: 'Typical (H+L+C)/3' },
    { value: 'weighted', label: 'Weighted (H+L+2C)/4' },
];

export const INDICATOR_OPERAND_OPTIONS: { value: IndicatorOperand; label: string }[] = [
    { value: 'price', label: 'Price' },
    { value: 'moving_average', label: 'Moving Average' },
    { value: 'bollinger_upper', label: 'Upper Bollinger Band' },
    { value: 'bollinger_middle', label: 'Middle Bollinger Band' },
    { value: 'bollinger_lower', label: 'Lower Bollinger Band' },
];

export const MARKET_STRUCTURE_OPTIONS: { value: MarketStructureState; label: string }[] = [
    { value: 'price_in_support', label: 'Price In Support' },
    { value: 'price_in_strong_support', label: 'Price In Strong Support' },
    { value: 'price_in_resistance', label: 'Price In Resistance' },
    { value: 'broke_resistance', label: 'Price Broke Resistance' },
    { value: 'retest_resistance', label: 'Price Retested Resistance' },
    { value: 'price_in_supply', label: 'Price In Strong Supply' },
    { value: 'retest_supply', label: 'Price Retested Supply' },
    { value: 'price_in_demand', label: 'Price In Strong Demand' },
    { value: 'weak_demand', label: 'Price In Weak Demand' },
    { value: 'broke_support', label: 'Price Broke Support' },
    { value: 'retest_support', label: 'Price Retested Support' },
];

export const CANDLE_PATTERN_OPTIONS: { value: CandlePattern; label: string }[] = [
    { value: 'bullish', label: 'Basic Bullish Candle' },
    { value: 'bearish', label: 'Basic Bearish Candle' },
    { value: 'hammer', label: 'Hammer' },
    { value: 'pin_bar', label: 'Pin Bar' },
    { value: 'bullish_engulfing', label: 'Bullish Engulfing' },
    { value: 'bearish_engulfing', label: 'Bearish Engulfing' },
    { value: 'morning_star', label: 'Morning Star' },
    { value: 'evening_star', label: 'Evening Star' },
];

export const STRATEGY_ACTION_OPTIONS: { value: PredictionSide; label: string }[] = [
    { value: 'over', label: 'Over' },
    { value: 'under', label: 'Under' },
    { value: 'even', label: 'Even' },
    { value: 'odd', label: 'Odd' },
    { value: 'matches', label: 'Matches' },
    { value: 'differs', label: 'Differs' },
    { value: 'rise', label: 'Rise' },
    { value: 'fall', label: 'Fall' },
    { value: 'only_ups', label: 'Only Ups' },
    { value: 'only_downs', label: 'Only Downs' },
];

export const TIME_CONDITION_OPTIONS: { value: 'second_in_minute' | 'second_in_hour'; label: string }[] = [
    { value: 'second_in_minute', label: 'Second in Minute' },
    { value: 'second_in_hour', label: 'Second in Hour' },
];

export const STREAK_TYPE_OPTIONS: { value: 'win' | 'loss' | 'trade'; label: string }[] = [
    { value: 'win', label: 'Win Streak' },
    { value: 'loss', label: 'Loss Streak' },
    { value: 'trade', label: 'Trade Streak' },
];

const STRATEGY_STORAGE_KEY = 'digit_trading_lab_strategies';
const DIGIT_VALUE_OPERATORS = new Set<DigitConditionOperator>([
    'over', 'under', 'equal', 'match', 'differs', 'above_barrier', 'below_barrier', 'less_or_equal', 'greater_or_equal',
]);
const BARRIER_ACTIONS = new Set<PredictionSide>(['over', 'under', 'matches', 'differs']);
const GROUP_RANKS = new Set<PercentageRank>(['top_2', 'top_3', 'top_4', 'top_5', 'bottom_2', 'bottom_3', 'bottom_4', 'bottom_5']);

const clampInteger = (value: unknown, min: number, max: number, fallback: number) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
};

const clampNumber = (value: unknown, min: number, max: number, fallback: number) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
};

const optionIncludes = <T extends string>(options: { value: T }[], value: unknown): value is T =>
    options.some(option => option.value === value);

const createId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const createDefaultLandingRule = (): LandingRule => ({
    type: 'any_odd',
    value: 5,
    groupPreset: 'low_0_4',
    customGroup: '1,3,5,7,9',
    rank: 'most_1',
    percentageLookback: DEFAULT_PERCENTAGE_LOOKBACK,
});

export const createDefaultBreakout = (): StrategyBreakout => ({
    enabled: false,
    landing: createDefaultLandingRule(),
});

export const createDefaultConfirmation = (): StrategyConfirmation => ({
    mode: 'none',
    referenceDirection: 'rise',
    count: 2,
    timeoutTicks: 10,
    reappearanceTimeoutTicks: 10,
    secondBreakoutTimeoutTicks: 10,
    landingEnabled: false,
    landing: createDefaultLandingRule(),
    reappearanceLandingEnabled: false,
    reappearanceLanding: createDefaultLandingRule(),
    candlePattern: 'bullish',
    candleTimeframe: 1,
    candleTimeframeUnit: 'm',
    minimumBodyPercent: 20,
    wickToBodyRatio: 2,
    maximumNeutralBodyPercent: 20,
    timingSegment: 'ending',
    timingWindow: 5,
    timingWindowUnit: 's',
    timingTimeframe: 1,
    timingTimeframeUnit: 'm',
    timingOncePerCandle: true,
});

export const createDefaultCondition = (source: StrategyConditionSource = 'digits'): StrategyCondition => ({
    id: createId('condition'),
    source,
    lookback: 2,
    countMode: 'exact',
    digitOperator: 'even',
    digitValue: 5,
    digitValueMax: 9,
    digitValues: '',
    digitTargetMode: 'fixed',
    digitTargetRank: 'most_1',
    digitTargetLookback: DEFAULT_PERCENTAGE_LOOKBACK,
    groupPreset: 'low_0_4',
    customGroup: '0,1,2,3,4',
    movementOperator: 'rise',
    candleCount: 2,
    candleTimeframe: 1,
    candleTimeframeUnit: 'm',
    candleDirection: 'bullish',
    percentageLookback: DEFAULT_PERCENTAGE_LOOKBACK,
    percentageRank: 'most_1',
    percentageTest: 'even',
    percentageScope: 'any',
    percentageValue: 5,
    percentageTargetMode: 'fixed',
    percentageTargetRank: 'most_1',
    percentageGroupPreset: 'low_0_4',
    percentageCustomGroup: '0,1,2,3,4',
    liveCandleSegment: source === 'live_candle' ? 'full' : 'ending',
    liveCandleSeconds: 3,
    liveCandleDirection: 'any',
    liveCandleOncePerCandle: true,
    liveCandleNeutralBodyPercent: 10,
    analysisTimeframe: 1,
    analysisTimeframeUnit: 'm',
    indicatorLeft: 'price',
    indicatorComparison: 'above',
    indicatorRight: 'bollinger_upper',
    indicatorPriceApplied: 'close',
    bollingerPeriod: 10,
    bollingerDeviation: 0.9,
    bollingerShift: 0,
    bollingerAppliedPrice: 'close',
    movingAveragePeriod: 50,
    movingAverageShift: 0,
    movingAverageMethod: 'exponential',
    movingAverageAppliedPrice: 'close',
    marketStructureState: 'price_in_strong_support',
    marketStructureLookback: 100,
    marketStructureSwingRadius: 2,
    marketStructureMinimumTouches: 2,
    marketStructureZoneAtrMultiplier: 0.5,
    marketStructureMinimumStrength: 0.6,
    marketStructureMaximumRetests: 2,
    marketStructureImpulseAtrMultiplier: 1.5,
    timeCondition: 'second_in_minute',
    timeStart: 0,
    timeEnd: 29,
    streakType: 'loss',
    streakCount: 3,
    breakout: createDefaultBreakout(),
    confirmation: createDefaultConfirmation(),
});

export const createDefaultEntryPoint = (): StrategyEntryPoint => ({
    enabled: false,
    mode: 'manual',
    source: 'digits',
    condition: createDefaultCondition('digits'),
    strikeOperator: 'above',
    strikeValue: 0,
    analysisWindowSeconds: 15,
    breakout: createDefaultBreakout(),
    confirmation: createDefaultConfirmation(),
});

export const createDefaultConditionGroup = (conditions?: StrategyCondition[]): ConditionGroup => ({
    id: createId('group'),
    conditions: conditions ? conditions.slice(0, 20) : [createDefaultCondition()],
    setupChain: { mode: 'sequential', startBlockId: '', routes: [] },
    entryPoint: createDefaultEntryPoint(),
});

export const createDefaultStrategyDraft = (): StrategyDraft => ({
    logic: 'all',
    conditions: [createDefaultCondition()],
    conditionGroups: [createDefaultConditionGroup()],
    breakout: createDefaultBreakout(),
    confirmation: createDefaultConfirmation(),
    setupChain: { mode: 'sequential', startBlockId: '', routes: [] },
    entryPoint: createDefaultEntryPoint(),
    action: 'even',
    actionValue: 5,
    actionBarrierMode: 'manual',
    actionBarrierRank: 'most_1' as PercentageRank,
    actionBarrierLookback: 1000,
    actionDuration: 1,
    actionDurationUnit: 't',
    cooldownValue: 0,
    cooldownUnit: 'ticks' as const,
    chainedActions: [],
});

export const DEFAULT_STRATEGY_DRAFT: StrategyDraft = createDefaultStrategyDraft();

// ── Chained Action Helpers ──

export function createDefaultChainedAction(activateAfterAction: number): ChainedAction {
    return {
        id: createId('chained'),
        activateAfterAction,
        activateOnResult: 'loss',
        activateOnCount: 1,
        executionMode: 'immediate',
        action: 'even',
        actionValue: 5,
        actionBarrierMode: 'manual',
        actionBarrierRank: 'most_1' as PercentageRank,
        actionBarrierLookback: 1000,
        actionDuration: 1,
        actionDurationUnit: 't',
        onWinRoute: 'return_to_primary',
        onLossRoute: 'return_to_primary',
    };
}

function normalizeChainedRoute(raw: unknown): ChainedActionRoute {
    if (typeof raw === 'object' && raw !== null && typeof (raw as any).goto === 'number') {
        return { goto: Math.max(0, Math.round((raw as any).goto)) };
    }
    if (raw === 'return_to_primary' || raw === 'stay_here') return raw;
    return 'return_to_primary';
}

export function stringifyChainedRoute(route: ChainedActionRoute): string {
    if (typeof route === 'object') return `goto:${route.goto}`;
    return route;
}

export function parseChainedRoute(s: string): ChainedActionRoute {
    if (s.startsWith('goto:')) return { goto: parseInt(s.slice(5), 10) };
    if (s === 'stay_here') return 'stay_here';
    return 'return_to_primary';
}

export function conditionRequiresValue(condition: DigitConditionOperator): boolean {
    return DIGIT_VALUE_OPERATORS.has(condition);
}

export function actionRequiresBarrier(action: PredictionSide): boolean {
    return BARRIER_ACTIONS.has(action);
}

export function rankIsGroup(rank: PercentageRank): boolean {
    return GROUP_RANKS.has(rank);
}

export function landingRequiresValue(type: LandingRuleType): boolean {
    return type === 'above' || type === 'below' || type === 'exact';
}

export function landingRequiresGroup(type: LandingRuleType): boolean {
    return type === 'group';
}

export function getCandleTimeframeSeconds(value: number, unit: CandleTimeframeUnit): number {
    const amount = Math.max(1, Math.round(Number(value) || 1));
    switch (unit) {
        case 'm': return amount * 60;
        case 'h': return amount * 3600;
        case 'd': return amount * 86400;
        default: return amount;
    }
}

export function getStrategyDurationLimits(action: PredictionSide, unit: DurationUnit): { min: number; max: number } {
    if (action === 'only_ups' || action === 'only_downs') return { min: 2, max: 5 };
    if (action === 'rise' || action === 'fall') {
        switch (unit) {
            case 's': return { min: 1, max: 15 };
            case 'm': return { min: 1, max: 60 };
            case 'h': return { min: 1, max: 24 };
            case 'd': return { min: 1, max: 365 };
            default: return { min: 1, max: 10 };
        }
    }
    return { min: 1, max: 10 };
}

export function parseDigitGroup(preset: DigitGroupPreset, customGroup: string): number[] {
    if (preset === 'low_0_4') return [0, 1, 2, 3, 4];
    if (preset === 'mid_3_6') return [3, 4, 5, 6];
    if (preset === 'high_5_9') return [5, 6, 7, 8, 9];
    return Array.from(new Set(String(customGroup || '')
        .split(/[\s,]+/)
        .map(value => Number(value))
        .filter(value => Number.isInteger(value) && value >= 0 && value <= 9)))
        .sort((left, right) => left - right);
}

const normalizeLanding = (landing?: Partial<LandingRule>): LandingRule => {
    const fallback = createDefaultLandingRule();
    return {
        type: optionIncludes(LANDING_RULE_OPTIONS, landing?.type) ? landing.type : fallback.type,
        value: clampInteger(landing?.value, 0, 9, fallback.value),
        groupPreset: optionIncludes(DIGIT_GROUP_OPTIONS, landing?.groupPreset) ? landing.groupPreset : fallback.groupPreset,
        customGroup: String(landing?.customGroup ?? fallback.customGroup),
        rank: optionIncludes(PERCENTAGE_RANK_OPTIONS, landing?.rank) ? landing.rank : fallback.rank,
        percentageLookback: clampInteger(
            landing?.percentageLookback,
            MIN_PERCENTAGE_LOOKBACK,
            MAX_PERCENTAGE_LOOKBACK,
            fallback.percentageLookback,
        ),
    };
};

const normalizeBreakout = (breakout?: Partial<StrategyBreakout>): StrategyBreakout => ({
    enabled: breakout?.enabled === true,
    landing: normalizeLanding(breakout?.landing),
});

const normalizeConfirmation = (stored?: Partial<StrategyConfirmation>): StrategyConfirmation => {
    const fallback = createDefaultConfirmation();
    const mode = optionIncludes(CONFIRMATION_MODE_OPTIONS, stored?.mode) ? stored.mode : fallback.mode;
    const timingTimeframe = clampInteger(stored?.timingTimeframe, 1, 9999, fallback.timingTimeframe);
    const timingTimeframeUnit = ['s', 'm', 'h', 'd'].includes(String(stored?.timingTimeframeUnit))
        ? stored?.timingTimeframeUnit as CandleTimeframeUnit
        : fallback.timingTimeframeUnit;
    const candleSeconds = getCandleTimeframeSeconds(timingTimeframe, timingTimeframeUnit);
    const requestedWindowUnit = ['s', 'm', 'h', 'd'].includes(String(stored?.timingWindowUnit))
        ? stored?.timingWindowUnit as CandleTimeframeUnit
        : fallback.timingWindowUnit;
    const timingWindowUnit = getCandleTimeframeSeconds(1, requestedWindowUnit) <= candleSeconds
        ? requestedWindowUnit
        : 's';
    const maximumWindow = Math.max(1, Math.floor(candleSeconds / getCandleTimeframeSeconds(1, timingWindowUnit)));
    return {
        mode,
        referenceDirection: stored?.referenceDirection === 'fall' ? 'fall' : 'rise',
        count: clampInteger(stored?.count, 1, 100, fallback.count),
        timeoutTicks: clampInteger(stored?.timeoutTicks, 1, 1000, fallback.timeoutTicks),
        reappearanceTimeoutTicks: clampInteger(stored?.reappearanceTimeoutTicks, 1, 1000, fallback.reappearanceTimeoutTicks),
        secondBreakoutTimeoutTicks: clampInteger(stored?.secondBreakoutTimeoutTicks, 1, 1000, fallback.secondBreakoutTimeoutTicks),
        landingEnabled: typeof stored?.landingEnabled === 'boolean'
            ? stored.landingEnabled
            : mode !== 'none' && Boolean(stored?.landing),
        landing: normalizeLanding(stored?.landing),
        reappearanceLandingEnabled: stored?.reappearanceLandingEnabled === true,
        reappearanceLanding: normalizeLanding(stored?.reappearanceLanding),
        candlePattern: optionIncludes(CANDLE_PATTERN_OPTIONS, stored?.candlePattern) ? stored.candlePattern : fallback.candlePattern,
        candleTimeframe: clampInteger(stored?.candleTimeframe, 1, 9999, fallback.candleTimeframe),
        candleTimeframeUnit: ['s', 'm', 'h', 'd'].includes(String(stored?.candleTimeframeUnit))
            ? stored?.candleTimeframeUnit as CandleTimeframeUnit
            : fallback.candleTimeframeUnit,
        minimumBodyPercent: clampNumber(stored?.minimumBodyPercent, 0, 100, fallback.minimumBodyPercent),
        wickToBodyRatio: clampNumber(stored?.wickToBodyRatio, 0.1, 100, fallback.wickToBodyRatio),
        maximumNeutralBodyPercent: clampNumber(stored?.maximumNeutralBodyPercent, 0, 100, fallback.maximumNeutralBodyPercent),
        timingSegment: stored?.timingSegment === 'beginning' ? 'beginning' : 'ending',
        timingWindow: clampInteger(stored?.timingWindow, 1, maximumWindow, Math.min(fallback.timingWindow, maximumWindow)),
        timingWindowUnit,
        timingTimeframe,
        timingTimeframeUnit,
        timingOncePerCandle: stored?.timingOncePerCandle !== false,
    };
};

const normalizeSetupChain = (stored: Partial<SetupChain> | undefined, blockIds: string[]): SetupChain => {
    const firstBlockId = blockIds[0] || '';
    return {
        mode: stored?.mode === 'custom' ? 'custom' : 'sequential',
        startBlockId: blockIds.includes(String(stored?.startBlockId || ''))
            ? String(stored?.startBlockId)
            : firstBlockId,
        routes: Array.isArray(stored?.routes)
            ? stored.routes.slice(0, 100).map((route, index) => {
                const raw = route as Partial<SetupChainRoute>;
                const target = String(raw.to || 'next');
                return {
                    id: String(raw.id || `setup-route-${index}`),
                    fromBlockId: blockIds.includes(String(raw.fromBlockId || ''))
                        ? String(raw.fromBlockId)
                        : firstBlockId,
                    event: raw.event === 'expired' || raw.event === 'failed' ? raw.event : 'confirmed',
                    to: ['next', 'execute', 'reset'].includes(target) || blockIds.includes(target)
                        ? target
                        : 'next',
                };
            })
            : [],
    };
};

const normalizeEntryPoint = (stored?: Partial<StrategyEntryPoint>, conditionId = 'entry-condition'): StrategyEntryPoint => {
    const entrySourceOptions: EntryPointSource[] = [
        'digits', 'moves', 'candles', 'percentage', 'live_candle', 'indicator', 'market_structure', 'time', 'streak', 'strike',
    ];
    const source = entrySourceOptions.includes(stored?.source as EntryPointSource)
        ? stored?.source as EntryPointSource
        : 'digits';
    return {
        enabled: stored?.enabled === true,
        mode: stored?.mode === 'smart' ? 'smart' : 'manual',
        source,
        condition: normalizeStrategyCondition({
            ...(stored?.condition || createDefaultCondition(source === 'strike' ? 'digits' : source)),
            source: source === 'strike' ? 'digits' : source,
        }, conditionId),
        strikeOperator: stored?.strikeOperator === 'below' || stored?.strikeOperator === 'equal'
            ? stored.strikeOperator
            : 'above',
        strikeValue: clampNumber(stored?.strikeValue, 0, Number.MAX_SAFE_INTEGER, 0),
        analysisWindowSeconds: clampInteger(stored?.analysisWindowSeconds, 1, 3600, 15),
        breakout: normalizeBreakout(stored?.breakout),
        confirmation: normalizeConfirmation(stored?.confirmation),
    };
};

export function normalizeStrategyCondition(input: Partial<StrategyCondition>, fallbackId?: string): StrategyCondition {
    const fallback = createDefaultCondition(optionIncludes([
        { value: 'digits' }, { value: 'moves' }, { value: 'candles' }, { value: 'percentage' },
        { value: 'live_candle' }, { value: 'indicator' }, { value: 'market_structure' },
        { value: 'time' }, { value: 'streak' },
    ], input.source) ? input.source : 'digits');
    const isAndIf = input.marker === 'AND IF';
    const marker: ConditionMarker | undefined = input.marker === 'AND' || isAndIf ? input.marker as ConditionMarker : undefined;
    return {
        id: String(input.id || fallbackId || fallback.id),
        marker,
        negate: input.negate === true,
        source: fallback.source,
        lookback: clampInteger(input.lookback, 1, 1000, fallback.lookback),
        countMode: ['at_least', 'at_most', 'consecutive'].includes(String(input.countMode))
            ? input.countMode as ConditionCountMode
            : 'exact',
        digitOperator: optionIncludes(DIGIT_CONDITION_OPTIONS, input.digitOperator) ? input.digitOperator : fallback.digitOperator,
        digitValue: clampInteger(input.digitValue, 0, 9, fallback.digitValue),
        digitValueMax: input.digitValueMax != null ? clampInteger(input.digitValueMax, 0, 9, fallback.digitValueMax as number) : undefined,
        digitValues: typeof input.digitValues === 'string' ? input.digitValues : fallback.digitValues,
        digitTargetMode: input.digitTargetMode === 'ranked' ? 'ranked' : 'fixed',
        digitTargetRank: optionIncludes(PERCENTAGE_RANK_OPTIONS, input.digitTargetRank) ? input.digitTargetRank : fallback.digitTargetRank,
        digitTargetLookback: clampInteger(
            input.digitTargetLookback,
            MIN_PERCENTAGE_LOOKBACK,
            MAX_PERCENTAGE_LOOKBACK,
            fallback.digitTargetLookback,
        ),
        groupPreset: optionIncludes(DIGIT_GROUP_OPTIONS, input.groupPreset) ? input.groupPreset : fallback.groupPreset,
        customGroup: String(input.customGroup ?? fallback.customGroup),
        movementOperator: optionIncludes(MOVE_CONDITION_OPTIONS, input.movementOperator) ? input.movementOperator : fallback.movementOperator,
        candleCount: clampInteger(input.candleCount, 1, 1000, fallback.candleCount),
        candleTimeframe: clampInteger(input.candleTimeframe, 1, 9999, fallback.candleTimeframe),
        candleTimeframeUnit: ['s', 'm', 'h', 'd'].includes(String(input.candleTimeframeUnit))
            ? input.candleTimeframeUnit as CandleTimeframeUnit
            : fallback.candleTimeframeUnit,
        candleDirection: input.candleDirection === 'bearish' ? 'bearish' : 'bullish',
        percentageLookback: clampInteger(
            input.percentageLookback,
            MIN_PERCENTAGE_LOOKBACK,
            MAX_PERCENTAGE_LOOKBACK,
            fallback.percentageLookback,
        ),
        percentageRank: optionIncludes(PERCENTAGE_RANK_OPTIONS, input.percentageRank) ? input.percentageRank : fallback.percentageRank,
        percentageTest: optionIncludes(RANKED_DIGIT_TEST_OPTIONS, input.percentageTest) ? input.percentageTest : fallback.percentageTest,
        percentageScope: input.percentageScope === 'all' ? 'all' : 'any',
        percentageValue: clampInteger(input.percentageValue, 0, 9, fallback.percentageValue),
        percentageTargetMode: input.percentageTargetMode === 'ranked' ? 'ranked' : 'fixed',
        percentageTargetRank: optionIncludes(PERCENTAGE_RANK_OPTIONS, input.percentageTargetRank)
            ? input.percentageTargetRank
            : fallback.percentageTargetRank,
        percentageGroupPreset: optionIncludes(DIGIT_GROUP_OPTIONS, input.percentageGroupPreset)
            ? input.percentageGroupPreset
            : fallback.percentageGroupPreset,
        percentageCustomGroup: String(input.percentageCustomGroup ?? fallback.percentageCustomGroup),
        liveCandleSegment: ['full', 'beginning', 'ending'].includes(String(input.liveCandleSegment))
            ? input.liveCandleSegment as LiveCandleSegment
            : input.source === 'live_candle' ? 'ending' : fallback.liveCandleSegment,
        liveCandleSeconds: clampInteger(input.liveCandleSeconds, 1, 86400, fallback.liveCandleSeconds),
        liveCandleDirection: ['bullish', 'bearish', 'neutral', 'any'].includes(String(input.liveCandleDirection))
            ? input.liveCandleDirection as LiveCandleDirection
            : fallback.liveCandleDirection,
        liveCandleOncePerCandle: input.liveCandleOncePerCandle !== false,
        liveCandleNeutralBodyPercent: clampNumber(input.liveCandleNeutralBodyPercent, 0, 100, fallback.liveCandleNeutralBodyPercent),
        analysisTimeframe: clampInteger(input.analysisTimeframe, 1, 9999, fallback.analysisTimeframe),
        analysisTimeframeUnit: ['s', 'm', 'h', 'd'].includes(String(input.analysisTimeframeUnit))
            ? input.analysisTimeframeUnit as CandleTimeframeUnit
            : fallback.analysisTimeframeUnit,
        indicatorLeft: optionIncludes(INDICATOR_OPERAND_OPTIONS, input.indicatorLeft) ? input.indicatorLeft : fallback.indicatorLeft,
        indicatorComparison: input.indicatorComparison === 'below' ? 'below' : 'above',
        indicatorRight: optionIncludes(INDICATOR_OPERAND_OPTIONS, input.indicatorRight) ? input.indicatorRight : fallback.indicatorRight,
        indicatorPriceApplied: optionIncludes(APPLIED_PRICE_OPTIONS, input.indicatorPriceApplied) ? input.indicatorPriceApplied : fallback.indicatorPriceApplied,
        bollingerPeriod: clampInteger(input.bollingerPeriod, 2, 5000, fallback.bollingerPeriod),
        bollingerDeviation: clampNumber(input.bollingerDeviation, 0.001, 100, fallback.bollingerDeviation),
        bollingerShift: clampInteger(input.bollingerShift, 0, 5000, fallback.bollingerShift),
        bollingerAppliedPrice: optionIncludes(APPLIED_PRICE_OPTIONS, input.bollingerAppliedPrice) ? input.bollingerAppliedPrice : fallback.bollingerAppliedPrice,
        movingAveragePeriod: clampInteger(input.movingAveragePeriod, 2, 5000, fallback.movingAveragePeriod),
        movingAverageShift: clampInteger(input.movingAverageShift, 0, 5000, fallback.movingAverageShift),
        movingAverageMethod: ['simple', 'exponential', 'smoothed', 'linear_weighted'].includes(String(input.movingAverageMethod))
            ? input.movingAverageMethod as MovingAverageMethod
            : fallback.movingAverageMethod,
        movingAverageAppliedPrice: optionIncludes(APPLIED_PRICE_OPTIONS, input.movingAverageAppliedPrice) ? input.movingAverageAppliedPrice : fallback.movingAverageAppliedPrice,
        marketStructureState: optionIncludes(MARKET_STRUCTURE_OPTIONS, input.marketStructureState) ? input.marketStructureState : fallback.marketStructureState,
        marketStructureLookback: clampInteger(input.marketStructureLookback, 20, 5000, fallback.marketStructureLookback),
        marketStructureSwingRadius: clampInteger(input.marketStructureSwingRadius, 1, 20, fallback.marketStructureSwingRadius),
        marketStructureMinimumTouches: clampInteger(input.marketStructureMinimumTouches, 1, 20, fallback.marketStructureMinimumTouches),
        marketStructureZoneAtrMultiplier: clampNumber(input.marketStructureZoneAtrMultiplier, 0.05, 10, fallback.marketStructureZoneAtrMultiplier),
        marketStructureMinimumStrength: clampNumber(input.marketStructureMinimumStrength, 0, 1, fallback.marketStructureMinimumStrength),
        marketStructureMaximumRetests: clampInteger(input.marketStructureMaximumRetests, 0, 100, fallback.marketStructureMaximumRetests),
        marketStructureImpulseAtrMultiplier: clampNumber(input.marketStructureImpulseAtrMultiplier, 0.1, 20, fallback.marketStructureImpulseAtrMultiplier),
        timeCondition: optionIncludes(TIME_CONDITION_OPTIONS, input.timeCondition) ? input.timeCondition : fallback.timeCondition,
        timeStart: clampInteger(input.timeStart, 0, 3599, fallback.timeStart as number),
        timeEnd: clampInteger(input.timeEnd, 0, 3599, fallback.timeEnd as number),
        streakType: optionIncludes(STREAK_TYPE_OPTIONS, input.streakType) ? input.streakType : fallback.streakType,
        streakCount: clampInteger(input.streakCount, 1, 1000, fallback.streakCount as number),
        breakout: normalizeBreakout(input.breakout),
        confirmation: normalizeConfirmation(input.confirmation),
    };
}

export interface StrategyTradeAction {
    id: string;
    action: PredictionSide;
    actionValue: number;
    actionBarrierMode?: BarrierMode;
    actionBarrierRank?: PercentageRank;
    actionBarrierLookback?: number;
    actionDuration: number;
    actionDurationUnit: DurationUnit;
    activateAfterAction?: number;
    activateOnResult?: 'win' | 'loss' | 'any';
    activateOnCount?: number;
    executionMode?: ChainedActionExecutionMode;
    onWinRoute?: ChainedActionRoute;
    onLossRoute?: ChainedActionRoute;
}

const legacyCondition = (rule: StrategyRuleInput): StrategyCondition => {
    const storedSource = String(rule.source || 'digits');
    const storedCondition = String(rule.condition || 'even');
    const movementOperators = new Set(['rise', 'fall', 'only_ups', 'only_downs']);
    const source: StrategyConditionSource = storedSource === 'candles'
        ? 'candles'
        : storedSource === 'moves' || (storedSource === 'digits_moves' && movementOperators.has(storedCondition))
            ? 'moves'
            : storedSource === 'percentage' ? 'percentage' : 'digits';
    const condition = createDefaultCondition(source);
    return normalizeStrategyCondition({
        ...condition,
        lookback: rule.lookback,
        digitOperator: optionIncludes(DIGIT_CONDITION_OPTIONS, storedCondition) ? storedCondition : condition.digitOperator,
        digitValue: rule.conditionValue,
        movementOperator: optionIncludes(MOVE_CONDITION_OPTIONS, storedCondition) ? storedCondition : condition.movementOperator,
        candleCount: rule.candleCount,
        candleTimeframe: rule.candleTimeframe,
        candleTimeframeUnit: rule.candleTimeframeUnit,
        candleDirection: rule.candleDirection,
    });
};

export function normalizeStrategyRule(rule: StrategyRuleInput, fallbackId?: string): StrategyRule {
    const fallback = createDefaultStrategyDraft();
    const action = optionIncludes(STRATEGY_ACTION_OPTIONS, rule.action) ? rule.action : fallback.action;
    const requestedUnit = ['t', 's', 'm', 'h', 'd'].includes(String(rule.actionDurationUnit))
        ? rule.actionDurationUnit as DurationUnit
        : fallback.actionDurationUnit;
    const actionDurationUnit = action === 'rise' || action === 'fall' ? requestedUnit : 't';
    const durationLimits = getStrategyDurationLimits(action, actionDurationUnit);
    const normalizeTradeAction = (
        input: Partial<StrategyTradeAction> | undefined,
        index: number,
    ): StrategyTradeAction => {
        const nextAction = optionIncludes(STRATEGY_ACTION_OPTIONS, input?.action) ? input!.action! : action;
        const requestedActionUnit = ['t', 's', 'm', 'h', 'd'].includes(String(input?.actionDurationUnit))
            ? input!.actionDurationUnit as DurationUnit
            : actionDurationUnit;
        const nextUnit = nextAction === 'rise' || nextAction === 'fall' ? requestedActionUnit : 't';
        const limits = getStrategyDurationLimits(nextAction, nextUnit);
        return {
            id: String(input?.id || createId(`trade-action-${index}`)),
            action: nextAction,
            actionValue: clampInteger(input?.actionValue, 0, 9, clampInteger(rule.actionValue, 0, 9, fallback.actionValue)),
            actionBarrierMode: input?.actionBarrierMode === 'ranked' ? 'ranked' : 'manual',
            actionBarrierRank: optionIncludes(PERCENTAGE_RANK_OPTIONS, input?.actionBarrierRank as any)
                ? input?.actionBarrierRank as PercentageRank
                : 'most_1' as PercentageRank,
            actionBarrierLookback: clampInteger(input?.actionBarrierLookback, 10, 20000, 1000),
            actionDuration: clampInteger(input?.actionDuration, limits.min, limits.max, limits.min),
            actionDurationUnit: nextUnit,
            activateAfterAction: index === 0
                ? 0
                : clampInteger(input?.activateAfterAction, 0, 9, Math.max(0, index - 1)),
            activateOnResult: input?.activateOnResult === 'win' || input?.activateOnResult === 'any'
                ? input.activateOnResult
                : 'loss',
            activateOnCount: clampInteger(input?.activateOnCount, 1, 999, 1),
            executionMode: input?.executionMode === 'conditional' ? 'conditional' : 'immediate',
            onWinRoute: normalizeChainedRoute(input?.onWinRoute),
            onLossRoute: normalizeChainedRoute(input?.onLossRoute),
        };
    };
    const conditions = Array.isArray(rule.conditions) && rule.conditions.length
        ? rule.conditions.slice(0, 20).map((condition, index) => normalizeStrategyCondition(condition, `condition-${index}`))
        : [legacyCondition(rule)];
    const normalizeGroupConditions = (raw: unknown[]): StrategyCondition[] =>
        raw.slice(0, 20).map((condition, index) => normalizeStrategyCondition(condition as Partial<StrategyCondition>, `group-condition-${index}`));
    const storedGroups = Array.isArray(rule.conditionGroups) ? rule.conditionGroups : [];
    const storedGroupConditions = storedGroups.flatMap(group => Array.isArray(group.conditions) ? group.conditions : []);
    const hasMatchingFlatConditions = Array.isArray(rule.conditions)
        && rule.conditions.length === storedGroupConditions.length
        && rule.conditions.every((condition, index) => String(condition.id || '') === String(storedGroupConditions[index]?.id || ''));
    const hasStoredGroups = storedGroups.length > 1
        || (storedGroups.length === 1 && (!Array.isArray(rule.conditions) || hasMatchingFlatConditions));
    let conditionGroups: ConditionGroup[] = hasStoredGroups
        ? (rule.conditionGroups as ConditionGroup[]).slice(0, 10).map((group, index) => {
              const raw = group as unknown as Record<string, unknown>;
              const override = raw.actionOverride as Partial<ConditionGroup['actionOverride']> | undefined;
              const normalizedOverride = override && optionIncludes(STRATEGY_ACTION_OPTIONS, override.action)
                  ? {
                        action: override.action,
                        actionValue: override.actionValue != null ? clampInteger(override.actionValue, 0, 9, 5) : undefined,
                        actionBarrierMode: override.actionBarrierMode === 'ranked' ? 'ranked' as BarrierMode : undefined,
                        actionBarrierRank: optionIncludes(PERCENTAGE_RANK_OPTIONS, override.actionBarrierRank as any)
                            ? override.actionBarrierRank as PercentageRank
                            : undefined,
                        actionBarrierLookback: override.actionBarrierLookback != null
                            ? clampInteger(override.actionBarrierLookback, 10, 20000, 1000)
                            : undefined,
                        actionDuration: override.actionDuration != null ? clampInteger(override.actionDuration, 1, 365, 1) : undefined,
                        actionDurationUnit: ['t', 's', 'm', 'h', 'd'].includes(String(override.actionDurationUnit))
                            ? override.actionDurationUnit as DurationUnit
                            : undefined,
                    }
                  : undefined;
              return {
                  id: String(group.id || `group-${index}`),
                  conditions: Array.isArray(group.conditions) && group.conditions.length
                      ? normalizeGroupConditions(group.conditions)
                      : [normalizeStrategyCondition(createDefaultCondition(), `group-${index}-condition-0`)],
                  actionOverride: normalizedOverride,
              };
          })
        : [{ id: createId('group'), conditions }];
    const confirmationMode = optionIncludes(CONFIRMATION_MODE_OPTIONS, rule.confirmation?.mode)
        ? rule.confirmation.mode
        : fallback.confirmation.mode;
    const storedConfirmation = rule.confirmation as Partial<StrategyConfirmation> | undefined;
    const landingEnabled = typeof storedConfirmation?.landingEnabled === 'boolean'
        ? storedConfirmation.landingEnabled
        : confirmationMode !== 'none' && Boolean(storedConfirmation?.landing);
    const timingTimeframe = clampInteger(
        rule.confirmation?.timingTimeframe,
        1,
        9999,
        fallback.confirmation.timingTimeframe,
    );
    const timingTimeframeUnit = ['s', 'm', 'h', 'd'].includes(String(rule.confirmation?.timingTimeframeUnit))
        ? rule.confirmation?.timingTimeframeUnit as CandleTimeframeUnit
        : fallback.confirmation.timingTimeframeUnit;
    const timingCandleSeconds = getCandleTimeframeSeconds(timingTimeframe, timingTimeframeUnit);
    const requestedTimingWindowUnit = ['s', 'm', 'h', 'd'].includes(String(rule.confirmation?.timingWindowUnit))
        ? rule.confirmation?.timingWindowUnit as CandleTimeframeUnit
        : fallback.confirmation.timingWindowUnit;
    const timingWindowUnit = getCandleTimeframeSeconds(1, requestedTimingWindowUnit) <= timingCandleSeconds
        ? requestedTimingWindowUnit
        : 's';
    const maximumTimingWindow = Math.max(1, Math.floor(
        timingCandleSeconds /
        getCandleTimeframeSeconds(1, timingWindowUnit),
    ));

    const normalizedLegacyBreakout = normalizeBreakout(rule.breakout);
    const normalizedLegacyConfirmation = normalizeConfirmation(rule.confirmation);
    const rawBlockConditions = Array.isArray(rule.conditionGroups) && rule.conditionGroups.length
        ? rule.conditionGroups.flatMap(group => Array.isArray(group.conditions) ? group.conditions : [])
        : Array.isArray(rule.conditions) ? rule.conditions : [];
    const hasStoredBlockStages = rawBlockConditions.some(condition => {
        const raw = condition as unknown as Record<string, unknown>;
        const breakout = raw.breakout as Partial<StrategyBreakout> | undefined;
        const confirmation = raw.confirmation as Partial<StrategyConfirmation> | undefined;
        return breakout?.enabled === true || (confirmation?.mode != null && confirmation.mode !== 'none');
    });
    if (!hasStoredBlockStages && (normalizedLegacyBreakout.enabled || normalizedLegacyConfirmation.mode !== 'none')) {
        conditionGroups = conditionGroups.map(group => ({
            ...group,
            conditions: group.conditions.map((condition, index) => index === group.conditions.length - 1
                ? {
                    ...condition,
                    breakout: normalizedLegacyBreakout,
                    confirmation: normalizedLegacyConfirmation,
                }
                : condition),
        }));
    }

    conditionGroups = conditionGroups.map((group, groupIndex) => {
        const rawGroup = Array.isArray(rule.conditionGroups)
            ? rule.conditionGroups[groupIndex] as unknown as Record<string, unknown> | undefined
            : undefined;
        const storedActions = Array.isArray(rawGroup?.tradeActions)
            ? rawGroup.tradeActions as Partial<StrategyTradeAction>[]
            : [];
        const legacyAction = group.actionOverride
            ? group.actionOverride
            : {
                action,
                actionValue: rule.actionValue,
                actionBarrierMode: rule.actionBarrierMode,
                actionBarrierRank: rule.actionBarrierRank,
                actionBarrierLookback: rule.actionBarrierLookback,
                actionDuration: rule.actionDuration,
                actionDurationUnit,
            };
        const legacyPathActions = groupIndex === 0 && storedActions.length <= 1 && Array.isArray(rule.chainedActions)
            ? rule.chainedActions.map(chainedAction => ({ ...chainedAction }))
            : [];
        const tradeActions = (storedActions.length
            ? [...storedActions, ...legacyPathActions]
            : [legacyAction, ...legacyPathActions])
            .slice(0, 10)
            .map((storedAction, actionIndex) => normalizeTradeAction(storedAction, actionIndex));
        tradeActions.forEach((tradeAction, actionIndex) => {
            tradeAction.activateAfterAction = actionIndex === 0
                ? 0
                : Math.min(tradeActions.length - 1, tradeAction.activateAfterAction ?? Math.max(0, actionIndex - 1));
            const normalizeRouteIndex = (route: ChainedActionRoute | undefined): ChainedActionRoute =>
                typeof route === 'object' && route !== null
                    ? { goto: Math.min(tradeActions.length - 1, Math.max(0, route.goto)) }
                    : route || 'return_to_primary';
            tradeAction.onWinRoute = normalizeRouteIndex(tradeAction.onWinRoute);
            tradeAction.onLossRoute = normalizeRouteIndex(tradeAction.onLossRoute);
        });
        const primaryAction = tradeActions[0];
        return {
            ...group,
            tradeActions,
            actionOverride: groupIndex === 0 && !group.actionOverride
                ? undefined
                : {
                    action: primaryAction.action,
                    actionValue: primaryAction.actionValue,
                    actionBarrierMode: primaryAction.actionBarrierMode,
                    actionBarrierRank: primaryAction.actionBarrierRank,
                    actionBarrierLookback: primaryAction.actionBarrierLookback,
                    actionDuration: primaryAction.actionDuration,
                    actionDurationUnit: primaryAction.actionDurationUnit,
                },
        };
    });

    const blockIds = conditionGroups.flatMap(group => group.conditions.map(condition => condition.id));
    const setupChain = normalizeSetupChain(rule.setupChain as Partial<SetupChain> | undefined, blockIds);
    const entryPoint = normalizeEntryPoint(rule.entryPoint as Partial<StrategyEntryPoint> | undefined);
    conditionGroups = conditionGroups.map((group, index) => {
        const rawGroup = Array.isArray(rule.conditionGroups)
            ? rule.conditionGroups[index] as unknown as Record<string, unknown> | undefined
            : undefined;
        const groupBlockIds = group.conditions.map(condition => condition.id);
        const rawGroupChain = rawGroup?.setupChain as Partial<SetupChain> | undefined;
        const rawGroupEntryPoint = rawGroup?.entryPoint as Partial<StrategyEntryPoint> | undefined;
        const firstGroupChain = setupChain.mode === 'custom'
            ? setupChain
            : rawGroupChain?.mode === 'custom' ? rawGroupChain : setupChain;
        const firstGroupEntryPoint = entryPoint.enabled
            ? entryPoint
            : rawGroupEntryPoint?.enabled === true ? rawGroupEntryPoint : entryPoint;
        return {
            ...group,
            setupChain: normalizeSetupChain(
                index === 0
                    ? firstGroupChain
                    : rawGroupChain,
                index === 0 ? blockIds : groupBlockIds,
            ),
            entryPoint: normalizeEntryPoint(
                index === 0
                    ? firstGroupEntryPoint
                    : rawGroupEntryPoint,
                `entry-${group.id}`,
            ),
        };
    });

    return {
        id: String(rule.id || fallbackId || createId('strategy')),
        enabled: rule.enabled !== false,
        logic: rule.logic === 'any' ? 'any' : 'all',
        conditions: conditionGroups.flatMap(group => group.conditions),
        conditionGroups,
        breakout: {
            enabled: rule.breakout?.enabled === true,
            landing: normalizeLanding(rule.breakout?.landing),
        },
        confirmation: {
            mode: confirmationMode,
            referenceDirection: rule.confirmation?.referenceDirection === 'fall' ? 'fall' : 'rise',
            count: clampInteger(rule.confirmation?.count, 1, 100, fallback.confirmation.count),
            timeoutTicks: clampInteger(rule.confirmation?.timeoutTicks, 1, 1000, fallback.confirmation.timeoutTicks),
            reappearanceTimeoutTicks: clampInteger(
                rule.confirmation?.reappearanceTimeoutTicks,
                1,
                1000,
                fallback.confirmation.reappearanceTimeoutTicks,
            ),
            secondBreakoutTimeoutTicks: clampInteger(
                rule.confirmation?.secondBreakoutTimeoutTicks,
                1,
                1000,
                fallback.confirmation.secondBreakoutTimeoutTicks,
            ),
            landingEnabled,
            landing: normalizeLanding(rule.confirmation?.landing),
            reappearanceLandingEnabled: typeof storedConfirmation?.reappearanceLandingEnabled === 'boolean'
                ? storedConfirmation.reappearanceLandingEnabled
                : false,
            reappearanceLanding: normalizeLanding(rule.confirmation?.reappearanceLanding),
            candlePattern: optionIncludes(CANDLE_PATTERN_OPTIONS, rule.confirmation?.candlePattern)
                ? rule.confirmation.candlePattern
                : fallback.confirmation.candlePattern,
            candleTimeframe: clampInteger(rule.confirmation?.candleTimeframe, 1, 9999, fallback.confirmation.candleTimeframe),
            candleTimeframeUnit: ['s', 'm', 'h', 'd'].includes(String(rule.confirmation?.candleTimeframeUnit))
                ? rule.confirmation?.candleTimeframeUnit as CandleTimeframeUnit
                : fallback.confirmation.candleTimeframeUnit,
            minimumBodyPercent: clampNumber(rule.confirmation?.minimumBodyPercent, 0, 100, fallback.confirmation.minimumBodyPercent),
            wickToBodyRatio: clampNumber(rule.confirmation?.wickToBodyRatio, 0.1, 100, fallback.confirmation.wickToBodyRatio),
            maximumNeutralBodyPercent: clampNumber(
                rule.confirmation?.maximumNeutralBodyPercent,
                0,
                100,
                fallback.confirmation.maximumNeutralBodyPercent,
            ),
            timingSegment: rule.confirmation?.timingSegment === 'beginning' ? 'beginning' : 'ending',
            timingWindow: clampInteger(
                rule.confirmation?.timingWindow,
                1,
                maximumTimingWindow,
                Math.min(fallback.confirmation.timingWindow, maximumTimingWindow),
            ),
            timingWindowUnit,
            timingTimeframe,
            timingTimeframeUnit,
            timingOncePerCandle: rule.confirmation?.timingOncePerCandle !== false,
        },
        setupChain,
        entryPoint,
        action,
        actionValue: clampInteger(rule.actionValue, 0, 9, fallback.actionValue),
        actionBarrierMode: rule.actionBarrierMode === 'ranked' ? 'ranked' : 'manual',
        actionBarrierRank: optionIncludes(PERCENTAGE_RANK_OPTIONS, rule.actionBarrierRank as any)
            ? (rule.actionBarrierRank as PercentageRank)
            : 'most_1' as PercentageRank,
        actionBarrierLookback: clampInteger(rule.actionBarrierLookback, 10, 20000, 1000),
        actionDuration: clampInteger(rule.actionDuration, durationLimits.min, durationLimits.max, durationLimits.min),
        actionDurationUnit,
        cooldownValue: clampInteger(rule.cooldownValue, 0, 10000, 0),
        cooldownUnit: (rule.cooldownUnit === 'seconds' || rule.cooldownUnit === 'minutes') ? rule.cooldownUnit : 'ticks' as const,
        // Legacy global actions are migrated into the first IF path above.
        chainedActions: [],
    };
}

export function createStrategyRule(draft: StrategyDraft): StrategyRule {
    return normalizeStrategyRule({ ...draft, id: createId('strategy'), enabled: true });
}

export function duplicateStrategyRule(strategy: StrategyRule): StrategyRule {
    return normalizeStrategyRule({ ...strategy, id: createId('strategy-copy'), enabled: strategy.enabled });
}

export function loadStrategies(): StrategyRule[] {
    try {
        const parsed = JSON.parse(localStorage.getItem(STRATEGY_STORAGE_KEY) || '[]');
        if (!Array.isArray(parsed)) return [];
        return parsed.map((rule, index) => normalizeStrategyRule(rule, `strategy-saved-${index}`));
    } catch {
        return [];
    }
}

export function saveStrategies(strategies: StrategyRule[]): void {
    try {
        localStorage.setItem(STRATEGY_STORAGE_KEY, JSON.stringify(strategies.map(rule => normalizeStrategyRule(rule))));
    } catch {
        // Persistence must never interrupt a running strategy.
    }
}

export function getStrategyRequiredTickHistory(strategies: StrategyRule[]): number {
    let required = 2;
    const includeCondition = (condition: StrategyCondition) => {
        if (condition.source === 'percentage') required = Math.max(required, condition.percentageLookback);
        if (condition.source === 'digits') {
            required = Math.max(required, condition.lookback);
            if (condition.digitTargetMode === 'ranked' && conditionRequiresValue(condition.digitOperator)) {
                required = Math.max(required, condition.digitTargetLookback);
            }
        }
        if (condition.source === 'moves') required = Math.max(required, condition.lookback + 1);
        if (condition.breakout?.enabled && condition.breakout.landing.type === 'ranked') {
            required = Math.max(required, condition.breakout.landing.percentageLookback);
        }
        if (condition.confirmation?.landingEnabled && condition.confirmation.landing.type === 'ranked') {
            required = Math.max(required, condition.confirmation.landing.percentageLookback);
        }
        if (condition.confirmation?.reappearanceLandingEnabled && condition.confirmation.reappearanceLanding.type === 'ranked') {
            required = Math.max(required, condition.confirmation.reappearanceLanding.percentageLookback);
        }
    };

    strategies.filter(strategy => strategy.enabled).forEach(strategy => {
        strategy.conditionGroups.forEach((group, groupIndex) => {
            group.conditions.forEach(includeCondition);
            const entryPoint = group.entryPoint || (groupIndex === 0 ? strategy.entryPoint : undefined);
            if (entryPoint?.enabled && entryPoint.source !== 'strike') includeCondition(entryPoint.condition);
            if (group.actionOverride?.actionBarrierMode === 'ranked') {
                required = Math.max(required, group.actionOverride.actionBarrierLookback || DEFAULT_PERCENTAGE_LOOKBACK);
            }
        });

        if (strategy.breakout.enabled && strategy.breakout.landing.type === 'ranked') {
            required = Math.max(required, strategy.breakout.landing.percentageLookback);
        }
        if (
            strategy.confirmation.mode !== 'none' &&
            strategy.confirmation.landingEnabled &&
            strategy.confirmation.landing.type === 'ranked'
        ) {
            required = Math.max(required, strategy.confirmation.landing.percentageLookback);
        }

        // Trade action ranked barrier needs its own lookback worth of digit history.
        if (strategy.actionBarrierMode === 'ranked') {
            required = Math.max(required, strategy.actionBarrierLookback!);
        }
        strategy.conditionGroups.forEach(group => group.tradeActions?.forEach(action => {
            if (action.actionBarrierMode === 'ranked') {
                required = Math.max(required, action.actionBarrierLookback || DEFAULT_PERCENTAGE_LOOKBACK);
            }
        }));
    });

    return Math.min(MAX_PERCENTAGE_LOOKBACK, Math.max(2, required));
}

const getLastDigit = (quote: number, decimalPlaces: number) => {
    const digit = Number(quote.toFixed(Math.max(0, decimalPlaces)).slice(-1));
    return Number.isInteger(digit) ? digit : null;
};

const getNumericQuotes = (quotes: Array<number | string>) => quotes.map(Number).filter(Number.isFinite);

export function getDigitsFromQuotes(
    quotes: Array<number | string>,
    decimalPlaces: number | null,
    count?: number,
): number[] {
    const numericQuotes = getNumericQuotes(quotes);
    const window = count ? numericQuotes.slice(-Math.max(1, count)) : numericQuotes;
    const precision = Number.isInteger(decimalPlaces) && Number(decimalPlaces) >= 0 ? Number(decimalPlaces) : 2;
    return window.map(quote => getLastDigit(quote, precision)).filter((digit): digit is number => digit !== null);
}

export function getRankedDigits(
    quotes: Array<number | string>,
    decimalPlaces: number | null,
    lookback: number,
    rank: PercentageRank,
): number[] {
    const sampleSize = Math.max(10, Math.round(lookback));
    const digits = getDigitsFromQuotes(quotes, decimalPlaces);
    return rankDigitsFromWindow(digits, sampleSize, rank);
}

/**
 * Rank digits from a pre-extracted digit array (e.g. from a live tick stream).
 * Matches the tick analyser: always computes from the last N available digits,
 * using percentage distribution like calculateDigitPercentages in digit-stats.ts.
 */
export function getRankedDigitsFromDigits(
    digits: number[],
    lookback: number,
    rank: PercentageRank,
): number[] {
    const sampleSize = Math.max(10, Math.round(lookback));
    return rankDigitsFromWindow(digits, sampleSize, rank);
}

/**
 * Core ranking — mirrors exactly what the tick analyser does:
 * 1. Take the last sampleSize digits (or fewer if buffer hasn't filled)
 * 2. Count occurrences of each digit 0-9
 * 3. Compute percentage = (count * 100) / total  (same as digit-stats.ts)
 * 4. Sort by count descending, tie-break by digit ascending
 * 5. Resolve the requested rank position
 */
const rankDigitsFromWindow = (digits: number[], sampleSize: number, rank: PercentageRank): number[] => {
    const window = digits.slice(-sampleSize);
    if (window.length === 0) return [];

    // Step 1-2: Count digit occurrences (identical to tick analyser)
    const counts = Array(10).fill(0) as number[];
    window.forEach(digit => { if (digit >= 0 && digit <= 9) counts[digit] += 1; });

    // Step 3: Compute percentages (matches calculateDigitPercentages in digit-stats.ts)
    const total = counts.reduce((sum, c) => sum + c, 0);
    if (total === 0) return [];

    // Step 4: Sort by count descending, then digit ascending (matches tick analyser + findRankedDigits)
    const most = Array.from({ length: 10 }, (_, digit) => digit)
        .sort((left, right) => counts[right] - counts[left] || left - right);
    const least = Array.from({ length: 10 }, (_, digit) => digit)
        .sort((left, right) => counts[left] - counts[right] || left - right);

    // Step 5: Resolve the requested rank
    const [kind, rawPosition] = rank.split('_');
    const position = Number(rawPosition);
    if (kind === 'most') return position >= 1 && position <= 10 ? [most[position - 1]] : [];
    if (kind === 'least') return position >= 1 && position <= 10 ? [least[position - 1]] : [];
    if (kind === 'top') return most.slice(0, position);
    return least.slice(0, position);
};

const resolveConditionTargets = (
    mode: ComparisonTargetMode,
    fixedValue: number,
    rank: PercentageRank,
    lookback: number,
    quotes: Array<number | string>,
    decimalPlaces: number | null,
) => mode === 'ranked' ? getRankedDigits(quotes, decimalPlaces, lookback, rank) : [fixedValue];

const testDigit = (
    digit: number,
    test: RankedDigitTest,
    value: number,
    group: number[],
    targets: number[] = [value],
) => {
    switch (test) {
        case 'even': return digit % 2 === 0;
        case 'odd': return digit % 2 !== 0;
        case 'above': return digit > value;
        case 'below': return digit < value;
        case 'exact': return targets.includes(digit);
        case 'exact_even': return digit % 2 === 0 && targets.includes(digit);
        case 'exact_odd': return digit % 2 !== 0 && targets.includes(digit);
        case 'within_group': return group.includes(digit);
        default: return false;
    }
};

const digitMatchesCondition = (
    digit: number,
    condition: StrategyCondition,
    targets: number[],
    group: number[],
) => {
    const lowerTarget = targets.length ? Math.min(...targets) : condition.digitValue;
    const upperTarget = targets.length ? Math.max(...targets) : condition.digitValue;
    switch (condition.digitOperator) {
        case 'even': return digit % 2 === 0;
        case 'odd': return digit % 2 !== 0;
        case 'over':
        case 'above_barrier': return digit > lowerTarget;
        case 'under':
        case 'below_barrier': return digit < upperTarget;
        case 'less_or_equal': return digit <= upperTarget;
        case 'greater_or_equal': return digit >= lowerTarget;
        case 'equal': return targets.includes(digit);
        case 'match': {
            if (condition.digitValues && condition.digitValues.trim()) {
                const multiTargets = condition.digitValues.split(/[\s,]+/)
                    .map(v => Number(v))
                    .filter(v => Number.isInteger(v) && v >= 0 && v <= 9);
                return multiTargets.includes(digit);
            }
            return targets.includes(digit);
        }
        case 'range': {
            const max = condition.digitValueMax ?? condition.digitValue;
            const lo = Math.min(condition.digitValue, max);
            const hi = Math.max(condition.digitValue, max);
            return digit >= lo && digit <= hi;
        }
        case 'differs': return !targets.includes(digit);
        case 'within_group': return group.includes(digit);
        default: return false;
    }
};

export function evaluateStrategyCondition(
    condition: StrategyCondition,
    quotes: Array<number | string>,
    decimalPlaces: number | null,
): StrategySignal {
    const numericQuotes = getNumericQuotes(quotes);

    if (condition.source === 'time') {
        if (!condition.timeCondition) return { matched: false, signalKey: '' };
        const now = new Date();
        let current: number;
        if (condition.timeCondition === 'second_in_minute') {
            current = now.getSeconds();
        } else {
            current = now.getMinutes() * 60 + now.getSeconds();
        }
        const start = condition.timeStart ?? 0;
        const end = condition.timeEnd ?? (condition.timeCondition === 'second_in_minute' ? 59 : 3599);
        const matched = start <= end
            ? (current >= start && current <= end)
            : (current >= start || current <= end);
        const negated = condition.negate ? !matched : matched;
        return { matched: negated, signalKey: `time:${condition.id}:${current}` };
    }

    if (condition.source === 'streak') {
        // Streak conditions require session context and are evaluated via evaluateStreakCondition.
        return { matched: false, signalKey: '' };
    }

    if (condition.source === 'digits') {
        const digits = getDigitsFromQuotes(numericQuotes, decimalPlaces, condition.lookback);
        if (digits.length < condition.lookback) return { matched: false, signalKey: '' };
        const group = parseDigitGroup(condition.groupPreset, condition.customGroup);
        const targets = resolveConditionTargets(
            condition.digitTargetMode,
            condition.digitValue,
            condition.digitTargetRank,
            condition.digitTargetLookback,
            quotes,
            decimalPlaces,
        );
        if (conditionRequiresValue(condition.digitOperator) && !targets.length) {
            return { matched: false, signalKey: '' };
        }
        const needsFullHistory = condition.countMode === 'at_least' || condition.countMode === 'at_most' || condition.countMode === 'consecutive';
        const evaluatedDigits = needsFullHistory
            ? getDigitsFromQuotes(numericQuotes, decimalPlaces)
            : digits;
        const matchingSuffix = needsFullHistory ? [] as number[] : digits;

        if (condition.countMode === 'at_least') {
            for (let index = evaluatedDigits.length - 1; index >= 0; index -= 1) {
                if (!digitMatchesCondition(evaluatedDigits[index], condition, targets, group)) break;
                matchingSuffix.unshift(evaluatedDigits[index]);
            }
        } else if (condition.countMode === 'at_most') {
            for (let index = evaluatedDigits.length - 1; index >= 0; index -= 1) {
                if (!digitMatchesCondition(evaluatedDigits[index], condition, targets, group)) break;
                matchingSuffix.unshift(evaluatedDigits[index]);
            }
        } else if (condition.countMode === 'consecutive') {
            let maxStreak = 0;
            let currentStreak = 0;
            for (const digit of evaluatedDigits) {
                if (digitMatchesCondition(digit, condition, targets, group)) {
                    currentStreak++;
                    if (currentStreak > maxStreak) maxStreak = currentStreak;
                } else {
                    currentStreak = 0;
                }
            }
            const matched = maxStreak >= condition.lookback;
            return {
                matched: condition.negate ? !matched : matched,
                signalKey: `digits:${condition.id}:consecutive:${maxStreak}`,
            };
        }

        const matched = condition.countMode === 'at_least'
            ? matchingSuffix.length >= condition.lookback
            : condition.countMode === 'at_most'
                ? matchingSuffix.length < condition.lookback
                : digits.every(digit => digitMatchesCondition(digit, condition, targets, group));
        return {
            matched: condition.negate ? !matched : matched,
            signalKey: `digits:${condition.id}:${condition.countMode}:${matchingSuffix.length}:${matchingSuffix.slice(-condition.lookback).join(',')}:target:${targets.join(',')}`,
        };
    }

    if (condition.source === 'moves') {
        if (numericQuotes.length < condition.lookback + 1) return { matched: false, signalKey: '' };
        const needsFullHistory = condition.countMode === 'at_least' || condition.countMode === 'at_most' || condition.countMode === 'consecutive';
        const window = needsFullHistory
            ? numericQuotes
            : numericQuotes.slice(-(condition.lookback + 1));
        const moves = window.slice(1).map((quote, index) => quote - window[index]);
        const targetIsRise = condition.movementOperator === 'rise' || condition.movementOperator === 'only_ups';
        const moveMatches = (move: number) => targetIsRise ? move > 0 : move < 0;

        if (condition.countMode === 'at_least') {
            let matchingCount = 0;
            for (let index = moves.length - 1; index >= 0; index -= 1) {
                if (!moveMatches(moves[index])) break;
                matchingCount += 1;
            }
            return {
                matched: condition.negate ? !(matchingCount >= condition.lookback) : matchingCount >= condition.lookback,
                signalKey: `moves:${condition.id}:at_least:${matchingCount}:${window.slice(-(matchingCount + 1)).join(',')}`,
            };
        }

        if (condition.countMode === 'at_most') {
            let matchingCount = 0;
            for (let index = moves.length - 1; index >= 0; index -= 1) {
                if (!moveMatches(moves[index])) break;
                matchingCount += 1;
            }
            return {
                matched: condition.negate ? !(matchingCount < condition.lookback) : matchingCount < condition.lookback,
                signalKey: `moves:${condition.id}:at_most:${matchingCount}`,
            };
        }

        if (condition.countMode === 'consecutive') {
            let maxStreak = 0;
            let currentStreak = 0;
            for (const move of moves) {
                if (moveMatches(move)) {
                    currentStreak++;
                    if (currentStreak > maxStreak) maxStreak = currentStreak;
                } else {
                    currentStreak = 0;
                }
            }
            return {
                matched: condition.negate ? !(maxStreak >= condition.lookback) : maxStreak >= condition.lookback,
                signalKey: `moves:${condition.id}:consecutive:${maxStreak}`,
            };
        }

        let matched = false;
        switch (condition.movementOperator) {
            case 'rise': matched = window[window.length - 1] > window[0]; break;
            case 'fall': matched = window[window.length - 1] < window[0]; break;
            case 'only_ups': matched = moves.every(move => move > 0); break;
            case 'only_downs': matched = moves.every(move => move < 0); break;
            default: break;
        }
        return { matched: condition.negate ? !matched : matched, signalKey: `moves:${condition.id}:${window.join(',')}` };
    }

    if (condition.source === 'percentage') {
        const ranked = getRankedDigits(quotes, decimalPlaces, condition.percentageLookback, condition.percentageRank);
        if (!ranked.length) return { matched: false, signalKey: '' };
        const group = parseDigitGroup(condition.percentageGroupPreset, condition.percentageCustomGroup);
        const targets = resolveConditionTargets(
            condition.percentageTargetMode,
            condition.percentageValue,
            condition.percentageTargetRank,
            condition.percentageLookback,
            quotes,
            decimalPlaces,
        );
        if ((condition.percentageTest === 'exact' || condition.percentageTest === 'exact_even' || condition.percentageTest === 'exact_odd') && !targets.length) {
            return { matched: false, signalKey: '' };
        }
        const results = ranked.map(digit => testDigit(digit, condition.percentageTest, condition.percentageValue, group, targets));
        const matched = condition.percentageScope === 'all' ? results.every(Boolean) : results.some(Boolean);
        return {
            matched: condition.negate ? !matched : matched,
            signalKey: `percentage:${condition.id}:${condition.percentageRank}:${ranked.join(',')}:target:${targets.join(',')}`,
        };
    }

    return { matched: false, signalKey: '' };
}

export function getClosedCandles(candles: StrategyCandle[], granularity: number, nowEpoch: number): StrategyCandle[] {
    const seconds = Math.max(1, Math.round(granularity));
    return candles
        .filter(candle => Number.isFinite(candle.epoch) && Number.isFinite(candle.open) && Number.isFinite(candle.close))
        .filter(candle => candle.epoch + seconds <= nowEpoch)
        .sort((left, right) => left.epoch - right.epoch);
}

export function evaluateCandleCondition(
    condition: StrategyCondition,
    candles: StrategyCandle[],
    nowEpoch: number,
): StrategySignal {
    const granularity = getCandleTimeframeSeconds(condition.candleTimeframe, condition.candleTimeframeUnit);
    const closed = getClosedCandles(candles, granularity, nowEpoch);
    if (closed.length < condition.candleCount) return { matched: false, signalKey: '' };
    const candleMatches = (candle: StrategyCandle) => condition.candleDirection === 'bullish'
        ? candle.close > candle.open
        : candle.close < candle.open;

    if (condition.countMode === 'consecutive') {
        let maxStreak = 0;
        let currentStreak = 0;
        for (const candle of closed) {
            if (candleMatches(candle)) {
                currentStreak++;
                if (currentStreak > maxStreak) maxStreak = currentStreak;
            } else {
                currentStreak = 0;
            }
        }
        const matched = maxStreak >= condition.candleCount;
        return {
            matched: condition.negate ? !matched : matched,
            signalKey: `candles:${condition.id}:consecutive:${maxStreak}:${granularity}`,
        };
    }

    let window = closed.slice(-condition.candleCount);
    if (condition.countMode === 'at_least') {
        window = [];
        for (let index = closed.length - 1; index >= 0; index -= 1) {
            if (!candleMatches(closed[index])) break;
            window.unshift(closed[index]);
        }
    } else if (condition.countMode === 'at_most') {
        window = [];
        for (let index = closed.length - 1; index >= 0; index -= 1) {
            if (!candleMatches(closed[index])) break;
            window.unshift(closed[index]);
        }
    }

    let matched: boolean;
    if (condition.countMode === 'at_most') {
        matched = window.length < condition.candleCount;
    } else {
        matched = window.length >= condition.candleCount && window.every(candleMatches);
    }
    return {
        matched: condition.negate ? !matched : matched,
        signalKey: `candles:${condition.id}:${granularity}:${window.map(candle => candle.epoch).join(',')}`,
    };
}

export function combineConditionSignals(
    strategy: StrategyRule,
    signals: StrategySignal[],
): StrategySignal {
    const groups = strategy.conditionGroups;
    if (!groups.length) return { matched: false, signalKey: '' };
    let signalIndex = 0;
    const evaluateGroup = (group: ConditionGroup): { matched: boolean; signalKey: string } => {
        const groupSignals: StrategySignal[] = [];
        for (let conditionIndex = 0; conditionIndex < group.conditions.length; conditionIndex++) {
            if (signalIndex >= signals.length) return { matched: false, signalKey: '' };
            groupSignals.push(signals[signalIndex]);
            signalIndex += 1;
        }
        if (!groupSignals.length || groupSignals.length !== group.conditions.length) return { matched: false, signalKey: '' };
        const allMatched = groupSignals.every(signal => signal.matched);
        if (!allMatched) return { matched: false, signalKey: '' };
        const keys = groupSignals
            .map((signal, i) => signal.matched ? `${group.conditions[i].id}:${signal.signalKey}` : '')
            .filter(Boolean);
        return { matched: true, signalKey: `group:${group.id}:${keys.join('|')}` };
    };
    const mainGroup = evaluateGroup(groups[0]);
    if (!mainGroup.matched) return { matched: false, signalKey: '' };
    if (groups.length === 1) return { matched: true, signalKey: `setup:${strategy.id}:groups:${mainGroup.signalKey}` };
    const orIfGroups = groups.slice(1);
    const matchedOrIf = orIfGroups.some(group => evaluateGroup(group).matched);
    if (!matchedOrIf) return { matched: false, signalKey: '' };
    return { matched: true, signalKey: `setup:${strategy.id}:groups:${mainGroup.signalKey}` };
}

export function findTriggeredGroupIndex(strategy: StrategyRule, signals: StrategySignal[]): number {
    const groups = strategy.conditionGroups;
    if (!groups.length) return 0;
    let signalIndex = 0;
    for (let gi = 0; gi < groups.length; gi++) {
        let allMatched = true;
        for (let conditionIndex = 0; conditionIndex < groups[gi].conditions.length; conditionIndex++) {
            if (signalIndex >= signals.length) {
                allMatched = false;
                continue;
            }
            if (!signals[signalIndex].matched) allMatched = false;
            signalIndex++;
        }
        if (gi > 0 && allMatched) return gi;
    }
    return 0;
}

export function evaluateStreakCondition(
    condition: StrategyCondition,
    currentStreakCount: number,
): StrategySignal {
    if (!condition.streakType || !condition.streakCount) return { matched: false, signalKey: '' };
    const matched = currentStreakCount >= condition.streakCount;
    return { matched: condition.negate ? !matched : matched, signalKey: `streak:${condition.id}:${currentStreakCount}` };
}

export function evaluateLandingRule(
    landing: LandingRule,
    quotes: Array<number | string>,
    decimalPlaces: number | null,
): boolean {
    const digits = getDigitsFromQuotes(quotes, decimalPlaces, 1);
    const latestDigit = digits[digits.length - 1];
    if (!Number.isInteger(latestDigit)) return false;
    switch (landing.type) {
        case 'any_odd': return latestDigit % 2 !== 0;
        case 'any_even': return latestDigit % 2 === 0;
        case 'above': return latestDigit > landing.value;
        case 'below': return latestDigit < landing.value;
        case 'exact': return latestDigit === landing.value;
        case 'group': return parseDigitGroup(landing.groupPreset, landing.customGroup).includes(latestDigit);
        case 'ranked': return getRankedDigits(
            quotes,
            decimalPlaces,
            landing.percentageLookback,
            landing.rank,
        ).includes(latestDigit);
        default: return false;
    }
}

export const createDefaultRuntimeState = (): StrategyRuntimeState => ({
    phase: 'setup',
    armedRevision: -1,
    lastRevision: -1,
    previousQuote: null,
    sequenceCount: 0,
    capturedDigits: [],
});

const resetRuntimeAtRevision = (revision: number): StrategyRuntimeState => ({
    ...createDefaultRuntimeState(),
    lastRevision: revision,
});

const triggerResult = (strategy: StrategyRule, revision: number, externalSignalKey?: string): StrategyRuntimeResult => ({
    state: resetRuntimeAtRevision(revision),
    signal: {
        matched: true,
        signalKey: externalSignalKey
            ? `strategy:${strategy.id}:${externalSignalKey}`
            : `strategy:${strategy.id}:revision:${revision}`,
    },
});

const moveDirection = (previous: number, current: number): ReferenceDirection | null => {
    if (current > previous) return 'rise';
    if (current < previous) return 'fall';
    return null;
};

const DIGIT_CONFIRMATION_MODES = new Set<ConfirmationMode>([
    'digit_sequence_breakout',
    'breakout_reappearance',
    'breakout_reappearance_second_breakout',
]);

const REAPPEARANCE_MODES = new Set<ConfirmationMode>([
    'breakout_reappearance',
    'breakout_reappearance_second_breakout',
]);

const EXTERNAL_CONFIRMATION_MODES = new Set<ConfirmationMode>(['candle_pattern', 'candle_timing']);

const getConfirmationStartPhase = (mode: ConfirmationMode): StrategyRuntimePhase =>
    DIGIT_CONFIRMATION_MODES.has(mode) ? 'confirmation_breakout' : 'confirmation';

const resetExpiredConfirmation = (
    state: StrategyRuntimeState,
    confirmation: StrategyConfirmation,
    revision: number,
) => {
    const timeout = state.phase === 'confirmation_reappearance'
        ? confirmation.reappearanceTimeoutTicks
        : state.phase === 'confirmation_second_breakout'
            ? confirmation.secondBreakoutTimeoutTicks
            : confirmation.timeoutTicks;
    return DIGIT_CONFIRMATION_MODES.has(confirmation.mode) && revision - state.armedRevision > timeout;
};

export const isLatestDigitInsideSetup = (
    strategy: StrategyRule,
    quotes: Array<number | string>,
    decimalPlaces: number | null,
) : boolean | null => {
    const allDigitConditions = strategy.conditionGroups.flatMap(group =>
        group.conditions.filter(condition => condition.source === 'digits'),
    );
    if (!allDigitConditions.length) return null;
    const mainDigitConditions = strategy.conditionGroups[0].conditions
        .filter(condition => condition.source === 'digits');
    const mainMatches = mainDigitConditions.map(condition => evaluateStrategyCondition(
        { ...condition, lookback: 1, countMode: 'exact' },
        quotes,
        decimalPlaces,
    ).matched);
    const mainAllMatched = mainMatches.length > 0 && mainMatches.every(Boolean);
    if (strategy.conditionGroups.length === 1) return mainAllMatched;
    const orIfGroupsMatched = strategy.conditionGroups.slice(1).some(group => {
        const digitConditions = group.conditions.filter(condition => condition.source === 'digits');
        if (!digitConditions.length) return true;
        return digitConditions.every(condition => evaluateStrategyCondition(
            { ...condition, lookback: 1, countMode: 'exact' },
            quotes,
            decimalPlaces,
        ).matched);
    });
    return mainAllMatched && orIfGroupsMatched;
};

const confirmationBreakoutMatches = (
    strategy: StrategyRule,
    quotes: Array<number | string>,
    decimalPlaces: number | null,
) => {
    const { confirmation } = strategy;
    const landingMatches = !confirmation.landingEnabled || evaluateLandingRule(confirmation.landing, quotes, decimalPlaces);
    if (confirmation.mode === 'sequence_breakout') return landingMatches;
    const insideSetup = isLatestDigitInsideSetup(strategy, quotes, decimalPlaces);
    if (insideSetup === null) return confirmation.landingEnabled && landingMatches;
    return !insideSetup && landingMatches;
};

export function advanceStrategyRuntime(
    strategy: StrategyRule,
    setupSignal: StrategySignal,
    quotes: Array<number | string>,
    decimalPlaces: number | null,
    revision: number,
    previousState?: StrategyRuntimeState,
    externalConfirmation?: StrategySignal,
): StrategyRuntimeResult {
    const state = previousState ? { ...previousState } : createDefaultRuntimeState();
    const numericQuotes = getNumericQuotes(quotes);
    const latestQuote = numericQuotes[numericQuotes.length - 1];
    const hasConfirmation = strategy.confirmation.mode !== 'none';

    if (state.phase === 'setup') {
        if (revision <= state.lastRevision) {
            return { state, signal: { matched: false, signalKey: '' } };
        }
        if (!setupSignal.matched || !setupSignal.signalKey) {
            return { state, signal: { matched: false, signalKey: '' } };
        }
        if (!strategy.breakout.enabled && !hasConfirmation) {
            return triggerResult(strategy, revision);
        }
        if (!strategy.breakout.enabled && EXTERNAL_CONFIRMATION_MODES.has(strategy.confirmation.mode) && externalConfirmation?.matched) {
            return triggerResult(strategy, revision, externalConfirmation.signalKey);
        }
        const confirmationPhase = getConfirmationStartPhase(strategy.confirmation.mode);
        return {
            state: {
                phase: strategy.breakout.enabled ? 'breakout' : confirmationPhase,
                armedRevision: revision,
                lastRevision: revision,
                previousQuote: Number.isFinite(latestQuote) ? latestQuote : null,
                sequenceCount: 0,
                capturedDigits: [],
            },
            signal: { matched: false, signalKey: '' },
        };
    }

    if (revision <= state.lastRevision || !Number.isFinite(latestQuote)) {
        return { state, signal: { matched: false, signalKey: '' } };
    }

    if (state.phase === 'breakout') {
        state.lastRevision = revision;
        state.previousQuote = latestQuote;
        if (!evaluateLandingRule(strategy.breakout.landing, quotes, decimalPlaces)) {
            return { state, signal: { matched: false, signalKey: '' } };
        }
        if (!hasConfirmation) return triggerResult(strategy, revision);
        state.phase = getConfirmationStartPhase(strategy.confirmation.mode);
        state.armedRevision = revision;
        state.sequenceCount = 0;
        return { state, signal: { matched: false, signalKey: '' } };
    }

    if (state.phase === 'confirmation_breakout') {
        state.lastRevision = revision;
        state.previousQuote = latestQuote;
        if (resetExpiredConfirmation(state, strategy.confirmation, revision)) {
            return { state: resetRuntimeAtRevision(revision), signal: { matched: false, signalKey: '' } };
        }
        if (!confirmationBreakoutMatches(strategy, quotes, decimalPlaces)) {
            return { state, signal: { matched: false, signalKey: '' } };
        }
        if (!REAPPEARANCE_MODES.has(strategy.confirmation.mode)) return triggerResult(strategy, revision);
        state.phase = 'confirmation_reappearance';
        state.armedRevision = revision;
        return { state, signal: { matched: false, signalKey: '' } };
    }

    if (state.phase === 'confirmation_reappearance') {
        state.lastRevision = revision;
        state.previousQuote = latestQuote;
        if (resetExpiredConfirmation(state, strategy.confirmation, revision)) {
            return { state: resetRuntimeAtRevision(revision), signal: { matched: false, signalKey: '' } };
        }
        if (isLatestDigitInsideSetup(strategy, quotes, decimalPlaces) !== true) {
            return { state, signal: { matched: false, signalKey: '' } };
        }
        if (strategy.confirmation.reappearanceLandingEnabled
            && !evaluateLandingRule(strategy.confirmation.reappearanceLanding, quotes, decimalPlaces)) {
            return { state, signal: { matched: false, signalKey: '' } };
        }
        if (strategy.confirmation.mode === 'breakout_reappearance') return triggerResult(strategy, revision);
        state.phase = 'confirmation_second_breakout';
        state.armedRevision = revision;
        return { state, signal: { matched: false, signalKey: '' } };
    }

    if (state.phase === 'confirmation_second_breakout') {
        state.lastRevision = revision;
        state.previousQuote = latestQuote;
        if (resetExpiredConfirmation(state, strategy.confirmation, revision)) {
            return { state: resetRuntimeAtRevision(revision), signal: { matched: false, signalKey: '' } };
        }
        return confirmationBreakoutMatches(strategy, quotes, decimalPlaces)
            ? triggerResult(strategy, revision)
            : { state, signal: { matched: false, signalKey: '' } };
    }

    if (EXTERNAL_CONFIRMATION_MODES.has(strategy.confirmation.mode)) {
        state.lastRevision = revision;
        state.previousQuote = latestQuote;
        if (strategy.confirmation.mode === 'candle_timing' && !setupSignal.matched) {
            return { state: resetRuntimeAtRevision(revision), signal: { matched: false, signalKey: '' } };
        }
        return externalConfirmation?.matched
            ? triggerResult(strategy, revision, externalConfirmation.signalKey)
            : { state, signal: { matched: false, signalKey: '' } };
    }

    const previousQuote = state.previousQuote;
    state.lastRevision = revision;
    state.previousQuote = latestQuote;
    if (!Number.isFinite(previousQuote)) return { state, signal: { matched: false, signalKey: '' } };
    const actualDirection = moveDirection(Number(previousQuote), latestQuote);
    const isOpposite = strategy.confirmation.mode === 'exact_opposite' || strategy.confirmation.mode === 'at_least_opposite';
    const targetDirection: ReferenceDirection = isOpposite
        ? strategy.confirmation.referenceDirection === 'rise' ? 'fall' : 'rise'
        : strategy.confirmation.referenceDirection;
    state.sequenceCount = actualDirection === targetDirection ? state.sequenceCount + 1 : 0;
    if (state.sequenceCount < strategy.confirmation.count) {
        return { state, signal: { matched: false, signalKey: '' } };
    }
    if (strategy.confirmation.mode === 'sequence_breakout') {
        state.phase = 'confirmation_breakout';
        state.armedRevision = revision;
        return { state, signal: { matched: false, signalKey: '' } };
    }
    return triggerResult(strategy, revision);
}

export const createDefaultChainRuntimeState = (): StrategyChainRuntimeState => ({
    phase: 'blocks',
    groups: {},
    pendingGroupIndex: 0,
    pendingSignalKey: '',
    entryRuntime: createDefaultRuntimeState(),
    smartWindow: {
        startedAt: 0,
        quotes: [],
        sawConfiguredSignal: false,
        armedTriggerDigit: null,
    },
});

const resetChainRuntime = (): StrategyChainRuntimeState => createDefaultChainRuntimeState();

const strategyForBlock = (
    strategy: StrategyRule,
    condition: StrategyCondition,
    breakout: StrategyBreakout = condition.breakout || createDefaultBreakout(),
    confirmation: StrategyConfirmation = condition.confirmation || createDefaultConfirmation(),
): StrategyRule => ({
    ...strategy,
    conditions: [condition],
    conditionGroups: [{ id: `runtime-${condition.id}`, conditions: [condition] }],
    breakout,
    confirmation,
});

const resolveChainTarget = (
    strategy: StrategyRule,
    group: ConditionGroup,
    blockIndex: number,
    event: SetupChainRouteEvent,
): SetupChainRouteTarget => {
    const chain = group.setupChain || strategy.setupChain;
    if (chain.mode !== 'custom') return blockIndex >= group.conditions.length - 1 ? 'execute' : 'next';
    return chain.routes.find(route =>
        route.fromBlockId === group.conditions[blockIndex]?.id && route.event === event
    )?.to || (event === 'confirmed' ? (blockIndex >= group.conditions.length - 1 ? 'execute' : 'next') : 'reset');
};

const getGroupEntryPoint = (strategy: StrategyRule, groupIndex: number): StrategyEntryPoint =>
    strategy.conditionGroups[groupIndex]?.entryPoint || strategy.entryPoint;

const getGroupAction = (strategy: StrategyRule, groupIndex: number): { action: PredictionSide; barrier: number } => {
    const group = strategy.conditionGroups[groupIndex];
    const override = group?.tradeActions?.[0] || group?.actionOverride;
    return {
        action: override?.action || strategy.action,
        barrier: override?.actionValue ?? strategy.actionValue,
    };
};

const smartOutcomeMatches = (
    action: PredictionSide,
    barrier: number,
    previousQuote: number,
    nextQuote: number,
    nextDigit: number,
): boolean => {
    if (action === 'even') return nextDigit % 2 === 0;
    if (action === 'odd') return nextDigit % 2 !== 0;
    if (action === 'over') return nextDigit > barrier;
    if (action === 'under') return nextDigit < barrier;
    if (action === 'matches') return nextDigit === barrier;
    if (action === 'differs') return nextDigit !== barrier;
    if (action === 'rise' || action === 'only_ups') return nextQuote > previousQuote;
    return nextQuote < previousQuote;
};

export function selectSmartEntryTrigger(
    action: PredictionSide,
    barrier: number,
    quotes: Array<number | string>,
    decimalPlaces: number | null,
): number | null {
    const numericQuotes = getNumericQuotes(quotes);
    const digits = getDigitsFromQuotes(quotes, decimalPlaces, numericQuotes.length);
    if (numericQuotes.length < 4 || digits.length !== numericQuotes.length) return null;
    const scores = Array.from({ length: 10 }, () => ({ hits: 0, total: 0 }));
    for (let index = 0; index < numericQuotes.length - 1; index++) {
        const trigger = digits[index];
        const nextDigit = digits[index + 1];
        if (!Number.isInteger(trigger) || !Number.isInteger(nextDigit)) continue;
        scores[trigger].total += 1;
        if (smartOutcomeMatches(action, barrier, numericQuotes[index], numericQuotes[index + 1], nextDigit)) {
            scores[trigger].hits += 1;
        }
    }
    let bestDigit: number | null = null;
    let bestScore = 0;
    scores.forEach((score, digit) => {
        if (score.total < 2) return;
        const confidence = score.hits / score.total;
        if (confidence >= 0.6 && (confidence > bestScore || (confidence === bestScore && score.hits > (bestDigit === null ? 0 : scores[bestDigit].hits)))) {
            bestDigit = digit;
            bestScore = confidence;
        }
    });
    return bestDigit;
}

export function advanceStrategyChainRuntime(
    strategy: StrategyRule,
    conditionSignals: StrategySignal[],
    quotes: Array<number | string>,
    decimalPlaces: number | null,
    revision: number,
    serverEpoch: number,
    previousState?: StrategyChainRuntimeState,
    externalConfirmations: Record<string, StrategySignal | undefined> = {},
    entrySignal: StrategySignal = { matched: false, signalKey: '' },
    groupEntrySignals: Record<string, StrategySignal | undefined> = {},
): StrategyChainRuntimeResult {
    const state: StrategyChainRuntimeState = previousState
        ? {
            ...previousState,
            groups: { ...previousState.groups },
            entryRuntime: { ...previousState.entryRuntime },
            smartWindow: { ...previousState.smartWindow, quotes: [...previousState.smartWindow.quotes] },
        }
        : createDefaultChainRuntimeState();

    if (state.phase === 'entry') {
        const pendingGroup = strategy.conditionGroups[state.pendingGroupIndex];
        const entryPoint = getGroupEntryPoint(strategy, state.pendingGroupIndex);
        const pendingEntrySignal = pendingGroup
            ? groupEntrySignals[pendingGroup.id] || entrySignal
            : entrySignal;
        if (!entryPoint.enabled) {
            return {
                state: resetChainRuntime(),
                signal: { matched: true, signalKey: `${state.pendingSignalKey}:entry:none:${revision}` },
                triggeredGroupIndex: state.pendingGroupIndex,
            };
        }
        if (entryPoint.mode === 'smart') {
            const latestQuote = Number(quotes[quotes.length - 1]);
            const latestDigit = getDigitsFromQuotes(quotes, decimalPlaces, 1)[0];
            if (Number.isFinite(latestQuote)) state.smartWindow.quotes.push(latestQuote);
            state.smartWindow.quotes = state.smartWindow.quotes.slice(-20000);
            state.smartWindow.sawConfiguredSignal ||= pendingEntrySignal.matched;
            if (!state.smartWindow.startedAt) state.smartWindow.startedAt = serverEpoch;
            if (state.smartWindow.armedTriggerDigit !== null && latestDigit === state.smartWindow.armedTriggerDigit) {
                return {
                    state: resetChainRuntime(),
                    signal: { matched: true, signalKey: `${state.pendingSignalKey}:entry:smart:${serverEpoch}:${latestDigit}` },
                    triggeredGroupIndex: state.pendingGroupIndex,
                };
            }
            if (serverEpoch - state.smartWindow.startedAt >= entryPoint.analysisWindowSeconds) {
                const groupAction = getGroupAction(strategy, state.pendingGroupIndex);
                const armedTriggerDigit = state.smartWindow.sawConfiguredSignal
                    ? selectSmartEntryTrigger(groupAction.action, groupAction.barrier, state.smartWindow.quotes, decimalPlaces)
                    : null;
                state.smartWindow = armedTriggerDigit === null
                    ? { startedAt: serverEpoch, quotes: Number.isFinite(latestQuote) ? [latestQuote] : [], sawConfiguredSignal: false, armedTriggerDigit: null }
                    : { ...state.smartWindow, startedAt: serverEpoch, armedTriggerDigit };
            }
            return { state, signal: { matched: false, signalKey: '' }, triggeredGroupIndex: state.pendingGroupIndex };
        }
        const entryStrategy = strategyForBlock(
            strategy,
            entryPoint.condition,
            entryPoint.breakout,
            entryPoint.confirmation,
        );
        const entryRuntime = advanceStrategyRuntime(
            entryStrategy,
            pendingEntrySignal,
            quotes,
            decimalPlaces,
            revision,
            state.entryRuntime,
            externalConfirmations[entryPoint.condition.id],
        );
        state.entryRuntime = entryRuntime.state;
        return entryRuntime.signal.matched
            ? {
                state: resetChainRuntime(),
                signal: { matched: true, signalKey: `${state.pendingSignalKey}:entry:manual:${entryRuntime.signal.signalKey}` },
                triggeredGroupIndex: state.pendingGroupIndex,
            }
            : { state, signal: { matched: false, signalKey: '' }, triggeredGroupIndex: state.pendingGroupIndex };
    }

    let signalOffset = 0;
    for (let groupIndex = 0; groupIndex < strategy.conditionGroups.length; groupIndex++) {
        const group = strategy.conditionGroups[groupIndex];
        const groupSignals = conditionSignals.slice(signalOffset, signalOffset + group.conditions.length);
        signalOffset += group.conditions.length;
        if (!group.conditions.length) continue;
        const storedGroupState = state.groups[group.id];
        const groupChain = group.setupChain || strategy.setupChain;
        const defaultStartId = group.conditions.some(condition => condition.id === groupChain.startBlockId)
            ? groupChain.startBlockId
            : group.conditions[0].id;
        const activeBlockId = storedGroupState?.activeBlockId || defaultStartId;
        const blockIndex = Math.max(0, group.conditions.findIndex(condition => condition.id === activeBlockId));
        const condition = group.conditions[blockIndex];
        const previousBlockRuntime = storedGroupState?.blockRuntime || createDefaultRuntimeState();
        const blockResult = advanceStrategyRuntime(
            strategyForBlock(strategy, condition),
            groupSignals[blockIndex] || { matched: false, signalKey: '' },
            quotes,
            decimalPlaces,
            revision,
            previousBlockRuntime,
            externalConfirmations[condition.id],
        );
        const expired = previousBlockRuntime.phase !== 'setup' && blockResult.state.phase === 'setup' && !blockResult.signal.matched;
        const event: SetupChainRouteEvent | null = blockResult.signal.matched ? 'confirmed' : expired ? 'expired' : null;
        if (!event) {
            state.groups[group.id] = { activeBlockId: condition.id, blockRuntime: blockResult.state };
            continue;
        }
        const target = resolveChainTarget(strategy, group, blockIndex, event);
        if (target === 'execute') {
            state.phase = 'entry';
            state.pendingGroupIndex = groupIndex;
            state.pendingSignalKey = `strategy:${strategy.id}:group:${group.id}:chain:${revision}`;
            state.entryRuntime = createDefaultRuntimeState();
            state.smartWindow = { startedAt: serverEpoch, quotes: [], sawConfiguredSignal: false, armedTriggerDigit: null };
            if (!getGroupEntryPoint(strategy, groupIndex).enabled) {
                return {
                    state: resetChainRuntime(),
                    signal: { matched: true, signalKey: `${state.pendingSignalKey}:entry:none` },
                    triggeredGroupIndex: groupIndex,
                };
            }
            return { state, signal: { matched: false, signalKey: '' }, triggeredGroupIndex: groupIndex };
        }
        if (target === 'reset') {
            state.groups[group.id] = { activeBlockId: defaultStartId, blockRuntime: resetRuntimeAtRevision(revision) };
            continue;
        }
        const nextBlock = target === 'next'
            ? group.conditions[blockIndex + 1]
            : strategy.conditionGroups.flatMap(candidateGroup => candidateGroup.conditions)
                .find(candidate => candidate.id === target);
        const targetGroup = nextBlock
            ? strategy.conditionGroups.find(candidateGroup => candidateGroup.conditions.some(candidate => candidate.id === nextBlock.id))
            : group;
        if (nextBlock && targetGroup && targetGroup.id !== group.id) {
            state.groups[group.id] = { activeBlockId: defaultStartId, blockRuntime: resetRuntimeAtRevision(revision) };
            state.groups[targetGroup.id] = { activeBlockId: nextBlock.id, blockRuntime: resetRuntimeAtRevision(revision) };
            return { state, signal: { matched: false, signalKey: '' }, triggeredGroupIndex: groupIndex };
        }
        state.groups[group.id] = {
            activeBlockId: nextBlock?.id || defaultStartId,
            blockRuntime: resetRuntimeAtRevision(revision),
        };
    }
    return { state, signal: { matched: false, signalKey: '' }, triggeredGroupIndex: 0 };
}

export function resolveFreshStrategySignals(
    candidates: StrategySignalCandidate[],
    consumedSignals: Record<string, string>,
): {
    triggered: StrategySignalCandidate | null;
    pending: StrategySignalCandidate[];
    consumedSignals: Record<string, string>;
} {
    const nextConsumed = { ...consumedSignals };
    let triggered: StrategySignalCandidate | null = null;
    const pending: StrategySignalCandidate[] = [];
    for (const candidate of candidates) {
        const { strategy, signal } = candidate;
        if (!signal.matched || !signal.signalKey) continue;
        if (nextConsumed[strategy.id] === signal.signalKey) continue;
        nextConsumed[strategy.id] = signal.signalKey;
        if (!triggered) {
            triggered = candidate;
        } else {
            pending.push(candidate);
        }
    }
    return { triggered, pending, consumedSignals: nextConsumed };
}

const pluralize = (value: number, singular: string) => `${value} ${singular}${value === 1 ? '' : 's'}`;
const title = (value: string) => value.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
const optionLabel = <T extends string>(options: { value: T; label: string }[], value: T) =>
    options.find(option => option.value === value)?.label || title(value);

export function describeCondition(condition: StrategyCondition): string {
    if (condition.source === 'live_candle') {
        const desc = condition.liveCandleSegment === 'full'
            ? `the live ${condition.analysisTimeframe}${condition.analysisTimeframeUnit} candle is ${condition.liveCandleDirection}`
            : `${condition.liveCandleSegment === 'beginning' ? 'first' : 'last'} ${condition.liveCandleSeconds} seconds of the live ${condition.analysisTimeframe}${condition.analysisTimeframeUnit} candle are ${condition.liveCandleDirection}${condition.liveCandleOncePerCandle ? ', once per candle' : ''}`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    if (condition.source === 'indicator') {
        const left = optionLabel(INDICATOR_OPERAND_OPTIONS, condition.indicatorLeft);
        const right = optionLabel(INDICATOR_OPERAND_OPTIONS, condition.indicatorRight);
        const operands = [condition.indicatorLeft, condition.indicatorRight];
        const settings: string[] = [];
        if (operands.some(operand => operand.startsWith('bollinger_'))) {
            settings.push(`BB ${condition.bollingerPeriod}, ${condition.bollingerDeviation.toFixed(3)}`);
        }
        if (operands.includes('moving_average')) {
            settings.push(`${title(condition.movingAverageMethod)} MA ${condition.movingAveragePeriod}`);
        }
        const desc = `${left} is ${condition.indicatorComparison} ${right} on ${condition.analysisTimeframe}${condition.analysisTimeframeUnit}${settings.length ? ` (${settings.join('; ')})` : ''}`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    if (condition.source === 'market_structure') {
        const desc = `${optionLabel(MARKET_STRUCTURE_OPTIONS, condition.marketStructureState)} on ${condition.analysisTimeframe}${condition.analysisTimeframeUnit} using ${condition.marketStructureLookback} closed candles`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    if (condition.source === 'time') {
        const mode = condition.timeCondition === 'second_in_hour' ? 'second in hour' : 'second in minute';
        const start = condition.timeStart ?? 0;
        const end = condition.timeEnd ?? (condition.timeCondition === 'second_in_minute' ? 59 : 3599);
        const desc = `current ${mode} is between ${start} and ${end}`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    if (condition.source === 'streak') {
        const streakLabel = optionLabel(STREAK_TYPE_OPTIONS, condition.streakType ?? 'loss');
        const desc = `current ${streakLabel.toLowerCase()} is ${condition.streakCount ?? 3} or more`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    if (condition.source === 'moves') {
        const countSuffix = condition.countMode === 'at_least'
            ? ' or more'
            : condition.countMode === 'at_most'
                ? ' or fewer'
                : condition.countMode === 'consecutive'
                    ? `+ consecutive`
                    : '';
        const desc = `last ${condition.lookback}${countSuffix} moves are ${optionLabel(MOVE_CONDITION_OPTIONS, condition.movementOperator)}`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    if (condition.source === 'candles') {
        const countSuffix = condition.countMode === 'at_least'
            ? ' or more'
            : condition.countMode === 'at_most'
                ? ' or fewer'
                : condition.countMode === 'consecutive'
                    ? `+ consecutive`
                    : '';
        const desc = `last ${condition.candleCount}${countSuffix} closed candle${condition.candleCount === 1 ? '' : 's'} on ${condition.candleTimeframe}${condition.candleTimeframeUnit} are ${condition.candleDirection}`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    if (condition.source === 'percentage') {
        const rank = optionLabel(PERCENTAGE_RANK_OPTIONS, condition.percentageRank);
        const test = optionLabel(RANKED_DIGIT_TEST_OPTIONS, condition.percentageTest);
        const target = condition.percentageTargetMode === 'ranked'
            ? optionLabel(PERCENTAGE_RANK_OPTIONS, condition.percentageTargetRank)
            : String(condition.percentageValue);
        const detail = condition.percentageTest === 'above' || condition.percentageTest === 'below'
            ? ` ${condition.percentageValue}`
            : condition.percentageTest === 'exact' || condition.percentageTest === 'exact_even' || condition.percentageTest === 'exact_odd'
                ? ` ${target}`
            : condition.percentageTest === 'within_group'
                ? ` ${optionLabel(DIGIT_GROUP_OPTIONS, condition.percentageGroupPreset)}`
                : '';
        const scope = rankIsGroup(condition.percentageRank) ? `${title(condition.percentageScope)} of ` : '';
        const verb = rankIsGroup(condition.percentageRank) ? 'are' : 'is';
        const desc = `in last ${condition.percentageLookback} ticks, ${scope}${rank} ${verb} ${test}${detail}`;
        return condition.negate ? `NOT ${desc}` : desc;
    }
    // Digits source
    const operator = optionLabel(DIGIT_CONDITION_OPTIONS, condition.digitOperator);
    let detail: string;
    if (condition.digitOperator === 'range') {
        detail = ` ${condition.digitValue}–${condition.digitValueMax ?? condition.digitValue}`;
    } else if (condition.digitOperator === 'match' && condition.digitValues && condition.digitValues.trim()) {
        detail = ` any of ${condition.digitValues.trim()}`;
    } else if (conditionRequiresValue(condition.digitOperator)) {
        const target = condition.digitTargetMode === 'ranked'
            ? optionLabel(PERCENTAGE_RANK_OPTIONS, condition.digitTargetRank)
            : String(condition.digitValue);
        detail = ` ${target}`;
    } else if (condition.digitOperator === 'within_group') {
        detail = ` ${optionLabel(DIGIT_GROUP_OPTIONS, condition.groupPreset)}`;
    } else {
        detail = '';
    }
    const countSuffix = condition.countMode === 'at_least'
        ? ' or more'
        : condition.countMode === 'at_most'
            ? ' or fewer'
            : condition.countMode === 'consecutive'
                ? `+ consecutive`
                : '';
    const desc = `last ${condition.lookback}${countSuffix} digits are ${operator}${detail}`;
    return condition.negate ? `NOT ${desc}` : desc;
}

export function describeLandingRule(landing: LandingRule): string {
    const label = optionLabel(LANDING_RULE_OPTIONS, landing.type);
    if (landingRequiresValue(landing.type)) return `${label} ${landing.value}`;
    if (landing.type === 'group') return `${label} ${optionLabel(DIGIT_GROUP_OPTIONS, landing.groupPreset)}`;
    if (landing.type === 'ranked') return `${label} ${optionLabel(PERCENTAGE_RANK_OPTIONS, landing.rank)}`;
    return label;
}

const describeConfirmationStage = (breakout: StrategyBreakout, confirmation: StrategyConfirmation): string => {
    const parts: string[] = [];
    if (breakout.enabled) parts.push(`wait for ${describeLandingRule(breakout.landing)}`);
    if (confirmation.mode !== 'none') {
        const timing = DIGIT_CONFIRMATION_MODES.has(confirmation.mode)
            ? ` within ${pluralize(confirmation.timeoutTicks, 'tick')}`
            : ['exact_same', 'at_least_same', 'exact_opposite', 'at_least_opposite', 'sequence_breakout'].includes(confirmation.mode)
                ? ` (${pluralize(confirmation.count, 'tick')})`
                : '';
        let detail = `${optionLabel(CONFIRMATION_MODE_OPTIONS, confirmation.mode)}${timing}`;
        if (confirmation.landingEnabled) detail += ` landing on ${describeLandingRule(confirmation.landing)}`;
        if (REAPPEARANCE_MODES.has(confirmation.mode)) {
            detail += `, reappearance within ${pluralize(confirmation.reappearanceTimeoutTicks, 'tick')}`;
            if (confirmation.reappearanceLandingEnabled) detail += ` on ${describeLandingRule(confirmation.reappearanceLanding)}`;
        }
        if (confirmation.mode === 'breakout_reappearance_second_breakout') {
            detail += `, second breakout within ${pluralize(confirmation.secondBreakoutTimeoutTicks, 'tick')}`;
        }
        if (confirmation.mode === 'candle_pattern') {
            detail = `${optionLabel(CANDLE_PATTERN_OPTIONS, confirmation.candlePattern)} on closed ${confirmation.candleTimeframe}${confirmation.candleTimeframeUnit} candles`;
        }
        if (confirmation.mode === 'candle_timing') {
            detail = `${confirmation.timingSegment === 'beginning' ? 'first' : 'last'} ${confirmation.timingWindow}${confirmation.timingWindowUnit} of the live ${confirmation.timingTimeframe}${confirmation.timingTimeframeUnit} candle`;
        }
        parts.push(`confirm ${detail}`);
    }
    return parts.length ? `, then ${parts.join(', then ')}` : '';
};

const describeStrategyPaths = (strategy: StrategyRule): string => {
    const describeAction = (
        action: PredictionSide,
        value: number,
        barrierMode: BarrierMode,
        barrierRank: PercentageRank,
        barrierLookback: number,
        duration: number,
        durationUnit: DurationUnit,
    ): string => {
        const barrier = actionRequiresBarrier(action)
            ? barrierMode === 'ranked'
                ? ` of ${optionLabel(PERCENTAGE_RANK_OPTIONS, barrierRank)} (${barrierLookback} ticks)`
                : ` ${value}`
            : '';
        const unit = durationUnit === 't'
            ? 'tick'
            : durationUnit === 's'
                ? 'second'
                : durationUnit === 'm'
                    ? 'minute'
                    : durationUnit === 'h' ? 'hour' : 'day';
        return `trade ${title(action)}${barrier} for ${pluralize(duration, unit)}`;
    };
    return strategy.conditionGroups.map((group, groupIndex) => {
        const conditions = group.conditions.map((condition, conditionIndex) => {
            const isFinalTimedEntry = conditionIndex === group.conditions.length - 1
                && condition.confirmation?.mode === 'candle_timing';
            const description = `${describeCondition(condition)}${isFinalTimedEntry ? '' : describeConfirmationStage(
                condition.breakout || createDefaultBreakout(),
                condition.confirmation || createDefaultConfirmation(),
            )}`;
            if (conditionIndex === 0) return description;
            return `${condition.marker === 'AND IF' ? 'AND IF' : 'AND'} ${description}`;
        }).join(' ');
        const chain = group.setupChain?.mode === 'custom'
            ? `, follow ${group.setupChain.routes.length} custom route${group.setupChain.routes.length === 1 ? '' : 's'} from ${group.setupChain.startBlockId || 'Block 1'}`
            : '';
        const actions = group.tradeActions?.length ? group.tradeActions : [{
            id: `legacy-${group.id}`,
            action: group.actionOverride?.action || strategy.action,
            actionValue: group.actionOverride?.actionValue ?? strategy.actionValue,
            actionBarrierMode: group.actionOverride?.actionBarrierMode || strategy.actionBarrierMode,
            actionBarrierRank: group.actionOverride?.actionBarrierRank || strategy.actionBarrierRank,
            actionBarrierLookback: group.actionOverride?.actionBarrierLookback || strategy.actionBarrierLookback,
            actionDuration: group.actionOverride?.actionDuration || strategy.actionDuration,
            actionDurationUnit: group.actionOverride?.actionDurationUnit || strategy.actionDurationUnit,
        }];
        const finalConfirmation = group.conditions[group.conditions.length - 1]?.confirmation;
        const timedEntry = finalConfirmation?.mode === 'candle_timing'
            ? `in the ${finalConfirmation.timingSegment === 'beginning' ? 'first' : 'last'} ${pluralize(
                finalConfirmation.timingWindow,
                finalConfirmation.timingWindowUnit === 's'
                    ? 'second'
                    : finalConfirmation.timingWindowUnit === 'm'
                        ? 'minute'
                        : finalConfirmation.timingWindowUnit === 'h' ? 'hour' : 'day',
            )} of the live ${finalConfirmation.timingTimeframe}${finalConfirmation.timingTimeframeUnit} candle, `
            : '';
        const actionSummary = actions.map((tradeAction, actionIndex) => `${actionIndex > 0 ? 'then ' : ''}${describeAction(
            tradeAction.action,
            tradeAction.actionValue,
            tradeAction.actionBarrierMode || 'manual',
            tradeAction.actionBarrierRank || 'most_1',
            tradeAction.actionBarrierLookback || 1000,
            tradeAction.actionDuration,
            tradeAction.actionDurationUnit,
        )}`).join(', ');
        return `${groupIndex === 0 ? 'IF' : 'OR IF'} ${conditions}${chain}, THEN ${timedEntry}${actionSummary}`;
    }).join('. ');
};

export function describeStrategy(strategy: StrategyRule): string {
    let desc = describeStrategyPaths(strategy);
    if (strategy.chainedActions?.length) {
        const describeRoute = (route: ChainedActionRoute): string => {
            if (typeof route === 'object') return `go to #${route.goto}`;
            if (route === 'stay_here') return 'stay here';
            return 'return to primary';
        };
        for (const ca of strategy.chainedActions) {
            const caBarrier = actionRequiresBarrier(ca.action)
                ? ca.actionBarrierMode === 'ranked'
                    ? ` of ${optionLabel(PERCENTAGE_RANK_OPTIONS, ca.actionBarrierRank || 'most_1')} (${ca.actionBarrierLookback || 1000} ticks)`
                    : ` ${ca.actionValue}`
                : '';
            const caUnit = ca.actionDurationUnit === 't' ? 'tick' : ca.actionDurationUnit === 's' ? 'second' : ca.actionDurationUnit === 'm' ? 'minute' : ca.actionDurationUnit === 'h' ? 'hour' : 'day';
            const afterWord = ca.activateOnCount === 0 ? 'immediately on' : `after ${ca.activateOnCount} ${ca.activateOnResult}${ca.activateOnCount > 1 ? 's' : ''} on`;
            const conditionNote = ca.executionMode === 'conditional' ? ' when conditions are met' : '';
            desc += `. ${afterWord} #${ca.activateAfterAction}, trade ${title(ca.action)}${caBarrier} for ${pluralize(ca.actionDuration, caUnit)}${conditionNote}. On win → ${describeRoute(ca.onWinRoute)}, on loss → ${describeRoute(ca.onLossRoute)}`;
        }
    }
    return desc;
}

/**
 * Digit Trading Engine — self-contained trading + money management logic.
 * Zero dependency on Blockly bot engine or existing trade stores.
 * Uses direct api_base.api.send() for purchases and api_base.api.onMessage() for settlements.
 */
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { normalizeAutoMarketGroups } from '@/external/bot-skeleton/services/tradeEngine/utils/auto-market-groups';
import { makeCopySourceTransactionId } from '@/services/copy-trading-service';
import { DEFAULT_OUP_ADVANCED_GAPS, OupAdvancedGapConfig } from './advanced-over-under-pro-tool-engine';
import {
    buildNewContractProposalRequest,
    CANCELLATION_OPTIONS,
    CancellationOption,
    getNewContractDurationLimits,
    getSideForDerivType,
    isNewContractDerivType,
    isNewContractFamily,
    isValidBarrierOffset,
    MULTIPLIER_CHOICES,
    NEW_CONTRACT_FAMILY_SIDES,
    NewContractFamily,
    NewContractTradeExtras,
} from './deriv-contract-catalog';
import { MatchesRank, normalizeMatchesRank, normalizeMatchesScannerMarkets } from './matches-tool-engine';
import {
    SIGNAL_SEEKER_DEFAULT_BARRIERS,
    SIGNAL_SEEKER_SERIES_B_BARRIERS,
    SIGNAL_SEEKER_SERIES_B_SIDES,
    SIGNAL_SEEKER_STAGE_SIDES,
    normalizeSignalSeekerEnhancedBarrier,
    normalizeSignalSeekerEnhancedSide,
    normalizeSignalSeekerPercent,
    normalizeSignalSeekerPredictionBarriers,
    normalizeSignalSeekerPredictionSides,
    type SignalSeekerPredictionBarriers,
    type SignalSeekerPredictionSides,
} from './signal-seeker-strategy';
import {
    AUTO_MARKET_MONITOR_THRESHOLD_DEFAULT,
    AutoMarketMonitorSide,
    normalizeAutoMarketMonitorSelection,
    normalizeAutoMarketMonitorSideFilter,
    normalizeAutoMarketMonitorThreshold,
} from './auto-market-monitor-engine';
import {
    MONITOR_ANNOUNCE_BUFFER_PERCENT,
    MONITOR_DISQUALIFIED_SOUND_DEFAULT,
    MONITOR_FOUND_SOUND_DEFAULT,
    normalizeMonitorAnnounceBuffer,
    normalizeMonitorSoundId,
    type TMonitorSoundId,
} from './auto-market-monitor-sounds';
import {
    normalizeOuaEqualityTolerance,
    normalizeOuaMarketSelection,
    normalizeOuaPanelSettings,
    normalizeOuaThreshold,
    OUA_PULLBACKS_DEFAULT,
    type OuaPanelSettingsRecord,
} from './over-under-automation-engine';
import {
    createDefaultStepIndexHedgingSettings,
    normalizeStepIndexHedgingSettings,
    type TStepIndexHedgingSettings,
} from './step-index-hedging-engine';

import { normalizeBoomCrashConfig } from './rise-fall-boom-crash-engine';

// Digit Trading Automation — pure sequence/recovery normalization helpers
// (zero-dependency module; no import cycle).
import {
    normalizeDtaRecoveryMethod,
    normalizeDtaRecoverySide,
    normalizeDtaSequence,
    type DtaSequenceEntry,
} from './digit-trading-automation-engine';

// Digit Trading Automation V2 — pure sequence/detection normalization
// helpers (zero-dependency module; no import cycle).
import {
    DTV2_OVER_DETECTION_DEFAULT,
    DTV2_PATTERNS_ALL_ENABLED,
    DTV2_RECOVERY_ATTEMPTS_DEFAULT,
    DTV2_RECOVERY_POLICY_DEFAULT,
    DTV2_UNDER_DETECTION_DEFAULT,
    normalizeDtv2Detection,
    normalizeDtv2EnabledPatterns,
    normalizeDtv2RecoveryPolicy,
    normalizeDtv2Sequence,
    type Dtv2Detection,
    type Dtv2EnabledPatterns,
    type Dtv2RecoveryPolicy,
    type Dtv2SequenceEntry,
} from './digit-trading-automation-v2-engine';

// ───────────── Types ─────────────
export type DigitContractType =
    | 'over_under'
    // Over & Under Automation — the lab-side automation tool directly
    // below the original Over/Under contract. Purchases the EXISTING
    // DIGITOVER / DIGITUNDER contracts through the shared engine.
    | 'over_under_automation'
    | 'even_odd'
    | 'matches_differs'
    | 'matches_tool'
    | 'differs_tool'
    // Hybrid Automation — the lab-side automation tool directly below
    // the Differs Tool. Purchases the EXISTING DIGITDIFF / DIGITOVER /
    // DIGITUNDER contracts through the shared engine (least-digit
    // equality patterns + streak-breakout recovery) — never a new
    // broker code.
    | 'hybrid_automation'
    // Digit Trading Automation — the lab-side sequential execution engine
    // directly below Hybrid Automation. Drives the EXISTING DIGITMATCH /
    // DIGITDIFF / DIGITOVER / DIGITUNDER contracts through a
    // user-customizable sequence plus a dedicated Rise/Fall / Even/Odd
    // comeback-recovery engine (CALL / PUT / DIGITEVEN / DIGITODD) —
    // never a new broker code.
    | 'digit_trading_automation'
    // Digit Trading Automation V2 — the independently configurable Hybrid
    // strategy tool directly below Digit Trading Automation (V2 master
    // spec §3). Drives the EXISTING DIGITDIFF / DIGITOVER / DIGITUNDER
    // contracts through its own sequence-driven coordinator: least-digit
    // Differs with independently toggleable A/B/C equality patterns,
    // editable Over/Under streak-breakout recovery digit sets, strict
    // next-trade market rotation, and a first-recovery-win factory
    // completion policy — never a new broker code, never V1's state.
    | 'digit_trading_automation_v2'
    // Signal Seeker — the lab-side rotation+sequencer tool directly below
    // the Differs Tool. Purchases ONLY the existing DIGITOVER /
    // DIGITUNDER contracts with strategy-fixed barriers (Over 1 / Under 6
    // / Over 2) through the shared engine — never a new broker code.
    | 'signal_seeker'
    | 'rise_fall'
    // Rise/Fall Boom and Crash Indices — an application-level interface for
    // the EXISTING standard Rise/Fall option (CALL / PUT) on the Boom / Crash
    // indices Deriv offers it on. Same proposal → buy path as Rise/Fall;
    // never a new broker code.
    | 'rise_fall_boom_crash'
    | 'rise_fall_tool'
    | 'only_ups_downs'
    | 'strategy_builder'
    | 'advanced_over_under_pro'
    | 'high_low_tick'
    // New contract families — independent cards, each with its own
    // execution state and contract-specific parameters. See
    // deriv-contract-catalog.ts for the verified Deriv API rules.
    | 'multipliers'
    | 'touch_no_touch'
    | 'vanilla_options'
    | 'turbo_options'
    | 'between_contracts'
    | 'in_out_contracts'
    | 'asian_options'
    | 'reset_call_put'
    | 'accumulators';
export type MmType =
    | 'none'
    | 'martingale'
    | 'add'
    | 'percentage'
    | 'stake_list'
    | 'compound_win'
    | 'compound_loss'
    | 'cwr';
export type CwrRecoveryMode = 'none' | 'martingale' | 'add_fixed' | 'percentage_balance';
export type TickSpeed = 'normal' | 'medium' | 'fast';
export type ExecutionMode = 'conditions' | 'continuous' | 'continuous_recovery_analysis';
// The fixed Entry Point trigger modes. 'sniper' is the Candle Sniper
// Entry engine (Opening Candle / Closed Candle modes) — it REPLACED the
// retired Smart Trigger adaptive learner; saved configs still carrying
// 'smart' migrate to 'sniper' on load (normalizeFixedEntryPoint).
export type FixedEntryPointMode = 'manual' | 'sniper';
export type FixedSniperMode = 'opening' | 'closed';
export type FixedEntryPointSource = 'digits' | 'percentage' | 'movements' | 'candles';
export type FixedDigitTrigger =
    | 'exact'
    | 'even'
    | 'odd'
    | 'barrier_count'
    | `most_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`
    | `least_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`
    | `top_${2 | 3 | 4 | 5}`
    | `bottom_${2 | 3 | 4 | 5}`;
export type BarrierCountMatchMode = 'exact' | 'or_more';
export type BarrierCountDirection = 'above' | 'below';

export interface FixedEntryPointConfig {
    enabled: boolean;
    mode: FixedEntryPointMode;
    source: FixedEntryPointSource;
    digitTrigger: FixedDigitTrigger;
    digitValue: number;
    digitCount: number;
    lookback: number;
    barrierCountRequired: number; // Digit Barrier Count trigger: how many qualifying digits are needed
    barrierCountMatch: BarrierCountMatchMode; // Digit Barrier Count trigger: exact count or threshold
    barrierCountDirection: BarrierCountDirection; // Digit Barrier Count trigger: which side of the barrier counts
    barrierDigit: number; // Digit Barrier Count trigger: the barrier digit itself (never qualifies)
    movementDirection: 'rise' | 'fall';
    movementCount: number;
    candleDirection: 'bullish' | 'bearish' | 'any';
    candleCount: number;
    candleTimeframe: number;
    candleTimeframeUnit: 's' | 'm' | 'h' | 'd';
    sniperMode: FixedSniperMode; // Candle Sniper Entry: Opening Candle or Closed Candle qualification
    analysisWindowSeconds: number; // retired Smart Trigger setting — kept so stored configs load harmlessly
}
export type DurationUnit = 't' | 's' | 'm' | 'h' | 'd';

// ─── Rise and Fall Tool: Purchase Timing ───
// Controls WHEN the next automated purchase may begin. Independent from
// Purchase Duration (HOW LONG the contract lasts).
export type PurchaseTimingMode = 'beginning' | 'immediate' | 'ending';
export type PurchaseTimingUnit = DurationUnit; // reuse same units (t/s/m/h/d)
export type ActivationTrigger = 'loss' | 'win' | 'recovery_win' | 'drawdown' | 'total_trades' | 'profit_target';
export type ResetStakeTrigger = 'win' | 'loss' | 'profit_gte';
export type ResetStakeProfitMode = 'base_stake' | 'custom';
export type PredictionSide =
    | 'over'
    | 'under'
    | 'even'
    | 'odd'
    | 'matches'
    | 'differs'
    | 'rise'
    | 'fall'
    | 'only_ups'
    | 'only_downs'
    | 'tick_high'
    | 'tick_low'
    // New contract families: the "prediction" IS the selected contract
    // side inside the family card (e.g. Multiplier Up / Multiplier Down).
    | 'multup'
    | 'multdown'
    | 'touch'
    | 'notouch'
    | 'vanilla_call'
    | 'vanilla_put'
    | 'turbo_long'
    | 'turbo_short'
    | 'ends_between'
    | 'stays_between'
    | 'ends_out'
    | 'goes_out'
    | 'asian_up'
    | 'asian_down'
    | 'reset_call'
    | 'reset_put'
    | 'accumulator';
export type StakeMode = 'fixed' | 'percentage';
export type EntryCondition = 'none' | 'second_least_to_least';
export type EntryConditionMarket = string; // symbol like 'R_100' or '__auto__'
export type BarrierMode = 'manual' | 'ranked';

export interface DigitDistributionSnapshot {
    counts: number[];
    sampleSize: number;
    trackedDigit: number;
    trackedPercentage: number;
}

export interface ContractTypeConfig {
    baseStake: number;
    stakeMode: StakeMode;
    percentageStake: number; // 0.01 – 100, only used when stakeMode === 'percentage'
    takeProfit: number;
    stopLoss: number;
    tradeLimit: number; // 0 keeps the session unlimited
    purchaseDuration: number; // ticks (1-10, default 1)
    durationUnit: DurationUnit;
    mmType: MmType;
    mmParam: number;
    /** Comma-separated stake values for the Stake List money-management type. Parsed at trade time with the existing stake validation rules. */
    stakeList: string;
    /** Step Index Hedging Automation (Rise/Fall contract only). The
     * standalone card below the Hedging (Rise + Fall) card. Master toggle
     * disabled by default; when enabled + AUTO EXECUTE, the existing
     * execution pipeline only purchases on a fresh qualifying signal from
     * that card's confirmation-histogram monitor. */
    stepIndexHedging: TStepIndexHedgingSettings;
    cwrRecoveryMode: CwrRecoveryMode;
    cwrRecoveryMultiplier: number;
    activationTrigger: ActivationTrigger | null;
    activationCount: number;
    resetStakeEnabled: boolean;
    resetStakeTrigger: ResetStakeTrigger;
    resetStakeCount: number;
    resetStakeProfitMode: ResetStakeProfitMode;
    resetStakeProfitThreshold: number;
    tickSpeed: TickSpeed;
    executionMode: ExecutionMode;
    prediction: PredictionSide | null;
    entryCondition: EntryCondition; // matches/differs only
    entryConditionMarket: EntryConditionMarket; // '__auto__' for all markets, or specific symbol
    strategyAutoMarkets: boolean; // strategy builder only
    stayOnWinningMarket: boolean; // lock to winning market, switch on loss
    entryPoint: FixedEntryPointConfig;
    matchesEntryMode: BarrierMode;
    matchesEntryDigit: number;
    matchesEntryRank: MatchesRank;
    matchesBarrierMode: BarrierMode;
    matchesBarrierDigit: number;
    matchesBarrierRank: MatchesRank;
    matchesMaximumRuns: number;
    matchesScannerEnabled: boolean;
    matchesScannerAutoExecute: boolean;
    matchesScannerRankA: MatchesRank;
    matchesScannerRankB: MatchesRank;
    matchesScannerMinimumTolerance: number;
    matchesScannerTolerance: number;
    matchesAbortOnToleranceDrift: boolean;
    matchesAbortTolerance: number;
    matchesScannerMarketGroups: Record<string, boolean>;
    matchesScannerMarkets: Record<string, boolean>;
    // ─── Differs Tool ───
    // Surgical sibling of the Matches Tool. Ranks markets by the four-rank
    // gap qualification rule (R1→R2, R2→R3, R3→R4 all ≤ differsMaximumGap),
    // then purchases DIGITDIFF on the unique least-appearing digit after a
    // Rank1 → next-tick Rank2 entry trigger.
    differsMaximumGap: number;
    differsMaximumRuns: number;
    differsScannerEnabled: boolean;
    differsScannerAutoExecute: boolean;
    differsScannerMarketGroups: Record<string, boolean>;
    differsScannerMarkets: Record<string, boolean>;
    differsAbortOnGapDrift: boolean;
    differsAbortGap: number;
    // ─── Signal Seeker ───
    // The rotation+sequencer tool directly below the Differs Tool. The
    // contract and barrier are FIXED by the strategy phases (Over 1 /
    // Under 6 / Over 2 — never user-adjustable); these two fields are the
    // ONLY Signal Seeker inputs beyond the shared Trade Settings: the
    // eligible market selection (the Auto Market Monitor's category +
    // per-market filters bridge onto them).
    signalSeekerMarketGroups: Record<string, boolean>;
    signalSeekerMarkets: Record<string, boolean>;
    // ─── Hybrid Automation ───
    // The tool's eligible-market selection (the reused Market Category
    // card bridges onto these two fields exactly like Signal Seeker's)
    // and its recovery prediction barriers (defaults Over 2 / Under 8;
    // a barrier defines its side's streak/breakout detection ranges) and
    // the independently editable minimum consecutive digits (defaults
    // 3 over / 2 under; prediction settings spec §2).
    hybridMarketGroups: Record<string, boolean>;
    hybridMarkets: Record<string, boolean>;
    hybridOverBarrier: number;
    hybridUnderBarrier: number;
    hybridOverMinDigits: number;
    hybridUnderMinDigits: number;
    /** Recovery workflow (recovery spec §1): Manual counts a configured
     * number of completed recovery trades after each Differs loss
     * (default 1 — the historical single-recovery behaviour); Full
     * Recovery continues until the cycle net P/L (trigger loss + all
     * settled recovery P/L) reaches break-even or positive. */
    hybridRecoveryMode: 'manual' | 'full';
    hybridRecoveryAttempts: number;
    // ─── Advanced Over & Under Pro Tool ───
    // Surgical sibling of the Differs Tool. Ranks markets by the OUP
    // directional + four-rank gap qualification rule (Strong Over /
    // Strong Under), then purchases DIGITOVER / DIGITUNDER on the
    // rank1 digit after a directional reappearance entry trigger.
    // Back-to-back execution (default 4 runs) with the same lifecycle
    // + recovery rules as the Differs Tool.
    oupMaximumGap: number;
    oupGapMode: 'auto' | 'advanced';
    oupAdvancedGaps: OupAdvancedGapConfig[];
    oupMaximumRuns: number;
    oupScannerEnabled: boolean;
    oupScannerAutoExecute: boolean;
    oupScannerMarketGroups: Record<string, boolean>;
    oupScannerMarkets: Record<string, boolean>;
    oupOverBarrier: number;
    oupUnderBarrier: number;
    oupDirection: 'over' | 'under' | 'both';
    oupRiskFullRecovery: boolean;
    oupRiskFullRecoveryMmType: 'none' | 'martingale' | 'add' | 'percentage' | 'compound_loss';
    oupRiskFullRecoveryMmParam: number;
    /**
     * Ignore Losing Market — when enabled, the OUP auto-scanner blocks a
     * market that just produced a loss-led cycle from being armed for the
     * next N execution cycles (default 3). Cycles are editable. The
     * toggle has two modes:
     *   - 'normal'     : only block when Risk Full Recovery activated.
     *   - 'aggressive' : block on ANY cycle-ending loss.
     * Turning the toggle OFF resets all blocked markets. The feature
     * only applies to Advanced Over & Under Pro and never interrupts
     * live execution. See `OupIgnoredMarketState` runtime state in
     * digit-trading-lab.tsx.
     */
    oupIgnoreLosingMarket: boolean;
    oupIgnoreLosingMarketMode: 'normal' | 'aggressive';
    oupIgnoreLosingMarketCycles: number;
    /**
     * Opposite Recovery — when enabled, after a configurable number of
     * consecutive losses (default 2, editable), the bot flips the trade
     * direction and uses the opposite-side barrier for subsequent trades
     * in the same cycle. For example, if the user is trading Over at
     * barrier 2 and hits the threshold, the bot switches to Under at the
     * configured `oupOppositeRecoveryOverBarrier` (default 4). If trading
     * Under at barrier 7, it switches to Over at
     * `oupOppositeRecoveryUnderBarrier` (default 5). After full recovery
     * (PnL >= 0) or break-even, the normal prediction/barriers take over
     * again. The feature only applies to Advanced Over & Under Pro, only
     * changes the barrier prediction and direction, and never interrupts
     * live execution — the normal MM systems and the Risk Full Recovery
     * MM continue to operate exactly as before. Both reverse barriers
     * are editable.
     */
    oupOppositeRecovery: boolean;
    oupOppositeRecoveryThreshold: number;
    oupOppositeRecoveryOverBarrier: number;
    oupOppositeRecoveryUnderBarrier: number;
    /**
     * Maximum number of Opposite Recovery trades before the bot stops
     * and closes the cycle with an accepted loss. Default 2, editable.
     * This is the cap on how many opposite-recovery trades to attempt
     * before giving up.
     */
    oupOppositeRecoveryMaxTrades: number;
    /**
     * Over/Under Auto Market Monitor — a MONITOR-ONLY card in the
     * Over/Under contract view (the lab's own movable card directly below
     * Trade Settings). It watches the user-selected markets with the
     * existing digit-distribution pipeline and ranks the ones whose digit
     * distribution qualifies (Strong Over / Strong Under / Both) by
     * strength. It NEVER executes, purchases or initiates trades and owns
     * no money management — clicking a ranked market only selects it via
     * the lab's existing market-selection mechanism.
     *
     * enabled        — monitoring master toggle (opt-in, default OFF).
     * threshold      — a digit counts as low only when its percentage is
     *                  STRICTLY below this value (default 9.9%).
     * marketGroups   — per-group selection (default: ALL groups selected,
     *                  matching the Over/Under tool's Market Categories).
     * markets        — per-market selection (default: every market of
     *                  every selected group monitored).
     */
    autoMarketMonitorEnabled: boolean;
    /** Which signal side the Auto Market Monitor scans — 'both' (default)
     * or ONE chosen side ('over' / 'under'). */
    autoMarketMonitorSideFilter: AutoMarketMonitorSide;
    autoMarketMonitorThreshold: number;
    autoMarketMonitorMarketGroups: Record<string, boolean>;
    autoMarketMonitorMarkets: Record<string, boolean>;
    /** Auto Market Monitor announcement buffer — how far INSIDE the
     * qualification boundary (in %) a market must sit before its found
     * alert fires (default 0.1% → the 9.8% line with the 9.9%
     * threshold). Shapes notifications only; the ranking list ignores
     * it. */
    autoMarketMonitorAnnounceBuffer: number;
    /** Auto Market Monitor notifications — the site-sound channel (default
     * ON: Announcement on qualification, Severe error on disqualification,
     * per-event sounds selectable in the card) and the voice channel
     * (default ON: speaks the market name with its signal side for both
     * events). Only an explicit stored false turns a channel off. */
    autoMarketMonitorSoundAlerts: boolean;
    autoMarketMonitorFoundSound: TMonitorSoundId;
    autoMarketMonitorDisqualifiedSound: TMonitorSoundId;
    autoMarketMonitorVoiceFound: boolean;
    autoMarketMonitorVoiceDisqualified: boolean;
    /**
     * Signal Seeker only — the four INDEPENDENT per-stage prediction
     * barriers (enhancement spec §2): stage 1 Over (default 1), stage 2
     * Under (default 6), stage 3 Over (default 2), stage 4 Under
     * (default 6). Stage identity is the phase; the contract side is
     * user-selectable per stage (see predictionSides); only the digit is
     * editable here. Sanitized on every load (validated against the
     * stage's resolved side: Over 0–8, Under 1–9; invalid → that stage's
     * default).
     */
    predictionBarriers: SignalSeekerPredictionBarriers;
    /**
     * Signal Seeker only — the four INDEPENDENT per-stage contract sides
     * ('over'/'under'), defaults Over/Under/Over/Under. Each stage's side
     * is freely selectable in the Prediction Barrier Settings card and is
     * used together with predictionBarriers for that stage's purchases.
     */
    predictionSides: SignalSeekerPredictionSides;
    /**
     * Signal Seeker Auto only — SERIES B's four INDEPENDENT per-stage
     * prediction barriers (dual-series spec §2): stage 1 Under (default
     * 8), stage 2 Over (default 3), stage 3 Under (default 7), stage 4
     * Over (default 3). Series A is the existing predictionBarriers blob
     * — existing saved values are NEVER migrated or discarded; Series B
     * sanitizes against its own defaults (Over 0–8, Under 1–9 by side).
     */
    predictionBarriersB: SignalSeekerPredictionBarriers;
    /**
     * Signal Seeker Auto only — SERIES B's four per-stage contract sides,
     * defaults Under/Over/Under/Over (dual-series spec §2.1). Each stage
     * is freely selectable, independent of the same stage in Series A.
     */
    predictionSidesB: SignalSeekerPredictionSides;
    /**
     * Signal Seeker Auto only — the ENHANCED Stage 1 candidate contracts
     * (dynamic Stage-1 spec §2.2), defaults Over 2 (Series A) and
     * Under 7 (Series B). Filter-OFF-only alternatives at Stage 1 —
     * never recovery stages, never used with the filter ON, and never
     * linked to the same series' Stage 3 settings. Sanitized against
     * each side's accepted range with its own default fallback.
     */
    predictionSideEnhancedA: 'over' | 'under';
    predictionBarrierEnhancedA: number;
    predictionSideEnhancedB: 'over' | 'under';
    predictionBarrierEnhancedB: number;
    /**
     * Signal Seeker Auto only — the SAVED tier percentage thresholds (§8),
     * per series: the STANDARD-tier losing-digit average maximum
     * (default 10.0% — standard Stage 1 candidates and recovery
     * Stages 2/4), the ENHANCED-tier average maximum (default 9.8% —
     * enhanced Stage 1 candidates and recovery Stage 3) and the
     * enhanced per-digit cap (default 10.0%). Inclusive; unrounded
     * math. These are the ONE consistent percentage qualification of
     * the filter-free unified execution path.
     */
    filterOffStandardAvgA: number;
    filterOffEnhancedAvgA: number;
    filterOffEnhancedCapA: number;
    filterOffStandardAvgB: number;
    filterOffEnhancedAvgB: number;
    filterOffEnhancedCapB: number;
    // ─── Over & Under Automation ───
    // The Over & Under Automation tool's own strategy state — namespaced
    // under `ouAutomation*` so nothing is shared with the original
    // Over/Under contract (which keeps its own record and behavior).
    //   bothEnabled          — Both mode (default OFF): monitor Over AND
    //                          Under independently on the eligible market
    //                          and execute only the qualifying side.
    //   overPrediction /
    //   underPrediction      — the barriers the bot BUYS while Both is ON
    //                          (defaults Over 3 / Under 6). They override
    //                          the single-side barrier for purchase
    //                          prediction without erasing it.
    //   overDataBarrier /
    //   underDataBarrier     — the DATA series barriers that qualify the
    //                          histogram signals (defaults Over 6 /
    //                          Under 3) — independent of the purchases.
    //   threshold            — distribution gate: a losing digit counts
    //                          only STRICTLY below it (default 9.8%).
    //   equalityTolerance    — equality tolerance in percentage points
    //                          (default 0 = exact integer-count equality).
    //   scannerEnabled       — the tool's market scanner master toggle
    //                          (default ON — the tool's core).
    //   marketGroups/markets — the scanner's selection, shared with the
    //                          tool's Auto Market Monitor card instance.
    ouAutomationBothEnabled: boolean;
    ouAutomationOverPrediction: number;
    ouAutomationUnderPrediction: number;
    ouAutomationOverDataBarrier: number;
    ouAutomationUnderDataBarrier: number;
    ouAutomationThreshold: number;
    ouAutomationPredictionMinimum: number;
    ouAutomationEqualityTolerance: number;
    ouAutomationPullbacks: 1 | 2;
    ouAutomationScannerEnabled: boolean;
    ouAutomationMarketGroups: Record<string, boolean>;
    ouAutomationMarkets: Record<string, boolean>;
    // The histogram panels' VISUAL inspection settings (full 18-option
    // catalog per selector). A null field is UNTOUCHED and follows the
    // mode defaults; a customized field is never overwritten by later
    // trade-prediction edits. Purely visual — never part of the signal.
    ouAutomationPanelSettings: OuaPanelSettingsRecord;
    // ─── Rise and Fall Tool: Purchase Timing ───
    // Controls WHEN the next automated purchase may begin.
    // Independent from Purchase Duration (purchaseDuration / durationUnit).
    purchaseTimingMode: PurchaseTimingMode;
    purchaseTimingValue: number;
    purchaseTimingUnit: PurchaseTimingUnit;
    // ─── High/Low Tick Tool ───
    // TICKHIGH / TICKLOW contract: the user predicts which future tick
    // (by position, 1-based) will contain the highest (TICKHIGH) or lowest
    // (TICKLOW) value within the contract's tick duration window. The
    // selected tick is a contract parameter, NOT the duration — the two
    // must never be mapped onto one another.
    highLowTickSelectedTick: number;
    // High/Low Tick Hedging — OFF by default. When enabled, the bot takes
    // BOTH contract sides (TICKHIGH + TICKLOW) as ONE synchronized hedge:
    // same market, same stake, same selected tick, same duration and —
    // because both legs are purchased together in one batch with no micro
    // delays — the same entry and exit spots. Each leg uses the same
    // user-configured stake value; the money management system engages
    // ONLY when the settled hedge's total PnL is negative (both legs lost).
    highLowTickHedging: boolean;
    /**
     * Hedge Countdown — when ON (default), the bot waits for a
     * configurable time boundary before each hedge purchase. This aligns
     * both legs' entry to the same candle/tick boundary, ensuring
     * identical entry and exit spots. The delay is measured in the
     * selected unit (seconds, ticks, minutes, hours) with a default of 5
     * seconds. The delay is capped at 60 for all units. The countdown
     * begins from the end of the previous hedge settlement.
     */
    highLowTickHedgeCountdown: boolean;
    highLowTickHedgeCountdownValue: number;
    highLowTickHedgeCountdownUnit: 's' | 't' | 'm' | 'h';
    // ─── New contract families (see deriv-contract-catalog.ts) ───
    // Barrier values are SIGNED OFFSET strings ("+1.00" / "-0.50") — the
    // exact representation the Deriv proposal API expects for sub-24h
    // contracts. AUTO mode uses the default offset; each barrier can be
    // switched to CUSTOM individually from the Live Barrier Updates card.
    // These fields are shared by the barrier families; each family keeps
    // its own config entry, so one card never sees another's barriers.
    barrierUpper: string;
    barrierLower: string;
    barrierUpperCustom: boolean;
    barrierLowerCustom: boolean;
    // Single-barrier families (Touch / No Touch): the sign decides the
    // side of the barrier relative to spot.
    barrierTouch: string;
    barrierTouchCustom: boolean;
    // Vanilla / Turbo: the chosen strike / knock-out offset. AUTO mode
    // snaps to the API's live barrier_choices; CUSTOM allows a typed one.
    vanillaStrike: string;
    vanillaStrikeCustom: boolean;
    turboBarrier: string;
    turboBarrierCustom: boolean;
    // Multipliers: multiplier value, optional automatic close orders and
    // an optional purchased cancellation window.
    multiplier: number;
    multiplierLimitOrderEnabled: boolean;
    multiplierTakeProfit: number;
    multiplierStopLoss: number;
    multiplierCancellation: CancellationOption;
    // Accumulators: per-tick growth fraction (e.g. 0.03 = 3% per tick —
    // the valid set comes from the ACCU contract's growth_rate_range in
    // the contracts_for response) plus an optional automatic take-profit
    // that closes the deal when the accumulated profit reaches it.
    accumulatorGrowthRate: number;
    accumulatorTakeProfitEnabled: boolean;
    accumulatorTakeProfit: number;
    /**
     * ─── Rise + Fall Hedging (Rise/Fall contract only) ───
     * OFF by default. When enabled, the bot takes BOTH contract sides
     * (CALL + PUT) as ONE synchronized hedge cycle: same market, same
     * duration and — because both legs are purchased together in one
     * batch with no micro delays — the same entry and exit spots. Each
     * leg keeps its OWN money-management state; after BOTH legs settle,
     * the COMBINED settled PnL decides recovery:
     *   - combined PnL positive  → NO recovery: both legs return to the
     *     base stake (even if one leg individually lost).
     *   - combined PnL negative  → ONLY the losing leg(s) advance
     *     through the user-configured money-management system; a winning
     *     leg stays at its base stake. Both legs advance only when both
     *     lost.
     *   - combined PnL exactly 0 → the same break-even policy the
     *     High/Low Tick hedge uses (no progression, streaks break).
     * See processRiseFallHedgeResult — the decision matrix lives there.
     */
    riseFallHedging: boolean;
    // Rise/Fall Boom and Crash Indices only — the market this interface
    // remembers, and the market its duration was set for.
    boomCrashMarketSymbol?: string;
    boomCrashDurationMarketSymbol?: string;
    /**
     * Rise + Fall Hedge Countdown — same alignment mechanism as the
     * High/Low Tick hedge countdown. OFF by default (users can turn it
     * on): when ON, the bot waits for the configured time boundary
     * before each hedge purchase so both legs share one entry (and
     * therefore one exit) spot.
     */
    riseFallHedgeCountdown: boolean;
    riseFallHedgeCountdownValue: number;
    riseFallHedgeCountdownUnit: 's' | 't' | 'm' | 'h';
    /**
     * ─── Over + Under Hedging (Over/Under contract only) ───
     * OFF by default. When enabled, the bot takes BOTH contract sides
     * (DIGITOVER + DIGITUNDER) as ONE synchronized hedge cycle: same
     * market and duration — and, because the batch validates every leg
     * first and then submits both buy requests together with NO micro
     * delays and NO countdown, identical entry and exit spots. The
     * hedge OVERRIDES the normal single prediction barrier: it is never
     * used while hedging is ON. Instead the two hedge barriers below
     * (default Over 5 / Under 4, both user-editable) are purchased
     * together at the same entry. Each leg keeps its OWN
     * money-management state and the COMBINED settled PnL decides
     * recovery through the same decision matrix the Rise + Fall hedge
     * uses (see processOverUnderHedgeResult).
     */
    overUnderHedging: boolean;
    /**
     * DIGITOVER hedge barrier — the Over leg wins when the last digit
     * is strictly ABOVE this value. Deriv accepts 0–8; default 5
     * (covers digits 6–9).
     */
    overUnderHedgeOverBarrier: number;
    /**
     * DIGITUNDER hedge barrier — the Under leg wins when the last digit
     * is strictly BELOW this value. Deriv accepts 1–9; default 4
     * (covers digits 0–3).
     */
    overUnderHedgeUnderBarrier: number;
    /**
     * ─── Even + Odd Hedging (Even/Odd contract only) ───
     * OFF by default. When enabled, the bot takes BOTH contract sides
     * (DIGITEVEN + DIGITODD) as ONE synchronized hedge cycle: identical
     * market and duration — and, because the batch validates every leg
     * first and then submits both buy requests together with no micro
     * delays and no countdown, identical entry and exit spots. No
     * single Even/Odd prediction is used while hedging is ON — both
     * parity sides are always bought together. Each leg keeps its OWN
     * money-management state and the COMBINED settled PnL decides
     * recovery through the same decision matrix the Rise + Fall hedge
     * uses (Even delegates to Rise, Odd delegates to Fall — see
     * processEvenOddHedgeResult).
     */
    evenOddHedging: boolean;
    /**
     * Auto Market Trend Scanner — analyzes supported High/Low Tick
     * markets for directional trends using EMA, Bollinger Bands, and
     * candle confirmation. OFF by default. When ON, selects the
     * strongest qualified market and switches to it automatically.
     */
    trendScannerEnabled: boolean;
    trendScannerTimeframe: '1m' | '5m' | '15m' | '30m' | '1h' | '4h';
    trendScannerDirection: 'both' | 'bullish' | 'bearish';
    trendScannerEMA: boolean;
    trendScannerBB: boolean;
    trendScannerCandleConfirmation: boolean;
    trendScannerConfirmationCount: number;
    /**
     * Separate confirmation timeframe — independent from the scanner
     * (higher) timeframe. The scanner timeframe defines the trend via
     * EMA/BB. The confirmation timeframe confirms that the lower-
     * timeframe price action aligns with the higher-timeframe trend
     * via completed candle confirmation. Default 1 minute.
     */
    trendScannerConfirmationTimeframe: '1m' | '5m' | '15m' | '30m' | '1h' | '4h';
    /**
     * Auto Execute — when ON, the scanner automatically locks the
     * qualified market and purchases it. When the current contract
     * expires/settles, it unsubscribes from the old market and
     * switches to the next valid qualified market. OFF by default —
     * the user must manually Start even when the scanner finds a
     * qualified market. When ON, the scanner acts as a smart auto
     * system that handles both market selection AND execution.
     */
    trendScannerAutoExecute: boolean;
    /**
     * ─── Rise/Fall Trend Identifier (Rise/Fall contract only) ───
     * OFF by default. A focused single-market analysis layer that
     * reuses the High/Low Tick Auto Market Trend Scanner's trend
     * identification logic (EMA, Bollinger Bands and candle
     * confirmation) to classify ONLY the market currently selected
     * by the user in the Rise/Fall contract as UPTREND, DOWNTREND
     * or CONSOLIDATING. It never scans multiple markets, never
     * ranks markets and never switches the selected market — the
     * user's Rise/Fall market selection stays the sole source of
     * truth. It is informational only: it never purchases, never
     * triggers hedging and never alters money management. Every
     * default mirrors the Auto Market Trend Scanner default exactly
     * (timeframe 1h, direction both, EMA ON, BB ON, candle
     * confirmation ON with 3 candles on the 1m confirmation
     * timeframe).
     *
     * The indicator VALUES (EMA period, BB period, BB deviation) are
     * user-editable — Advanced Candle Master convention — and default
     * to the Auto Market Trend Scanner's fixed values (14 / 20 / 2).
     * When the user changes them, the trend identification uses the
     * user's settings.
     */
    riseFallTrendIdentifierEnabled: boolean;
    riseFallTrendIdentifierTimeframe: '1m' | '5m' | '15m' | '30m' | '1h' | '4h';
    riseFallTrendIdentifierDirection: 'both' | 'bullish' | 'bearish';
    riseFallTrendIdentifierEMA: boolean;
    riseFallTrendIdentifierBB: boolean;
    riseFallTrendIdentifierCandleConfirmation: boolean;
    riseFallTrendIdentifierConfirmationCount: number;
    riseFallTrendIdentifierConfirmationTimeframe: '1m' | '5m' | '15m' | '30m' | '1h' | '4h';
    /** EMA period for the trend definition — user-editable, scanner default 14. */
    riseFallTrendIdentifierEmaPeriod: number;
    /** Bollinger Bands period — user-editable, scanner default 20. */
    riseFallTrendIdentifierBbPeriod: number;
    /** Bollinger Bands deviation — user-editable, scanner default 2. */
    riseFallTrendIdentifierBbDeviation: number;
    // ─── Digit Trading Automation ───
    // The tool's own configuration, namespaced under `dta*` so nothing is
    // shared with any other tool. The normal sequence entries carry STABLE
    // ids (repeated contracts are independent entries; editing one
    // barrier never affects another). Recovery covers exactly two
    // families — Rise/Fall (default) and Even/Odd — and is triggered only
    // by an actual settled normal loss. Money management, limits and
    // risk stops stay in the SHARED Trade Settings fields above.
    /** The customizable normal sequence (Matches/Differs/Over/Under). */
    dtaSequence: DtaSequenceEntry[];
    /** Recovery family — 'rise_fall' (default) or 'even_odd'. */
    dtaRecoveryMethod: 'rise_fall' | 'even_odd';
    /** Recovery Analysis ON: histogram dominance + 3-opposite breakout.
     * OFF: the explicit manual side below (never a guessed direction). */
    dtaRecoveryAnalysis: boolean;
    /** Manual recovery side used when Analysis is OFF. */
    dtaRecoverySide: 'rise' | 'fall' | 'even' | 'odd';
    /** Simplified Auto Market Monitor selection (category → enabled). */
    dtaMonitorMarketGroups: Record<string, boolean>;
    /** Simplified Auto Market Monitor selection (symbol → enabled). */
    dtaMonitorMarkets: Record<string, boolean>;
    // ── Digit Trading Automation V2 (isolated `dtv2*` namespace — never
    // shared with V1's `dta*` fields) ──
    /** The V2 editable sequence (Differs/Over/Under rows; stable ids;
     * null Differs barrier = the dynamic least-frequent digit). */
    dtv2Sequence: Dtv2SequenceEntry[];
    /** Enabled Differs equality patterns (A/B/C; factory all enabled). */
    dtv2Patterns: Dtv2EnabledPatterns;
    /** Over recovery detection rule (factory: streak {0,1,2} ≥3,
     * breakout {4..8}). Independent of any prediction edit. */
    dtv2OverDetection: Dtv2Detection;
    /** Under recovery detection rule (factory: streak {8,9} ≥2,
     * breakout {1..6}). Independent of any prediction edit. */
    dtv2UnderDetection: Dtv2Detection;
    /** Recovery completion policy (factory: first recovery win). */
    dtv2RecoveryPolicy: Dtv2RecoveryPolicy;
    /** Manual-policy attempt count (1–20; used only when policy=manual). */
    dtv2RecoveryAttempts: number;
    /** V2 Market Category selection (group → enabled). */
    dtv2MarketGroups: Record<string, boolean>;
    /** V2 individual market selection (symbol → enabled). */
    dtv2Markets: Record<string, boolean>;
}

export interface StrategyMarketSupport {
    symbol: string;
    display_name: string;
    contractTypes: string[];
}

export interface SessionState {
    isRunning: boolean;
    currentStake: number;
    /** Stake List — number of list values consumed since the last money-management reset. The next activated trade uses values[position % list.length]. */
    stakeListPosition: number;
    sessionPnl: number;
    consecutiveLosses: number;
    consecutiveWins: number;
    consecutiveWinProfit: number;
    isRecoveryMode: boolean;
    recoveryWins: number;
    recoveryCompleted: boolean; // true once a full recovery cycle succeeded — prevents re-entry until a NEW loss streak
    lossStreakAccumulatedLoss: number;
    totalTrades: number;
    wins: number;
    losses: number;
    /** Gross realized profit — sum of positive settled amounts (Bubble Lab stats + audit). */
    grossWin: number;
    /** Gross realized loss magnitude — sum of |negative settled amounts| (Bubble Lab stats + audit). */
    grossLoss: number;
    lastProfit: number;
    isWaitingForSettlement: boolean;
    mmActiveTrades: number; // trades executed while MM activation condition is continuously true
    mmResetWins: number;
    mmResetLosses: number;
    mmCycleStartPnl: number;
    mmCycleStartTrades: number;
    cwrCompoundedStake: number;
    cwrRecoveryLevel: number;
}

// ───────────── Defaults ─────────────
export const DEFAULT_ENTRY_POINT: FixedEntryPointConfig = {
    enabled: false,
    mode: 'manual',
    source: 'digits',
    digitTrigger: 'exact',
    digitValue: 5,
    digitCount: 1,
    lookback: 1000,
    barrierCountRequired: 2,
    barrierCountMatch: 'exact',
    barrierCountDirection: 'below',
    barrierDigit: 4,
    movementDirection: 'rise',
    movementCount: 2,
    candleDirection: 'bullish',
    candleCount: 1,
    candleTimeframe: 1,
    candleTimeframeUnit: 'm',
    sniperMode: 'opening',
    analysisWindowSeconds: 15,
};

// ─── Entry Point normalization (persistence migration) ───
// Stored configs may predate the Candle Sniper Entry replacement of the
// Smart Trigger: a saved 'smart' mode migrates to 'sniper' (the sniper's
// Opening Candle default), unknown sniper modes and candle directions
// fall back to their defaults, and every other saved value passes
// through untouched.
export const normalizeFixedEntryPoint = (entryPoint: FixedEntryPointConfig): FixedEntryPointConfig => ({
    ...entryPoint,
    // The retired Smart Trigger migrates to the Candle Sniper Entry; any
    // other unknown value falls back to the safe Manual Trigger default.
    mode:
        entryPoint.mode === 'manual' || entryPoint.mode === 'sniper'
            ? entryPoint.mode
            : entryPoint.mode === 'smart'
              ? 'sniper'
              : 'manual',
    sniperMode: entryPoint.sniperMode === 'closed' ? 'closed' : 'opening',
    candleDirection:
        entryPoint.candleDirection === 'bullish' ||
        entryPoint.candleDirection === 'bearish' ||
        entryPoint.candleDirection === 'any'
            ? entryPoint.candleDirection
            : 'bullish',
});

export const resolveParityEntryTrigger = (
    entryPoint: Pick<FixedEntryPointConfig, 'digitTrigger'>,
    prediction: PredictionSide | null
): 'even' | 'odd' => {
    if (entryPoint.digitTrigger === 'even' || entryPoint.digitTrigger === 'odd') {
        return entryPoint.digitTrigger;
    }
    return prediction === 'odd' ? 'odd' : 'even';
};

// ─── Stake List ───
// The default comma-separated stake sequence for the Stake List money-
// management type. The existing Basis Stake stays the starting/reference
// stake; the list only supplies stakes while the user's configured
// activation condition holds.
export const DEFAULT_STAKE_LIST = '0.7, 1.5, 3, 4, 6, 10, 15, 20, 30';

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

export const DEFAULT_CONFIG: ContractTypeConfig = {
    baseStake: 0.35,
    stakeMode: 'fixed',
    percentageStake: 10,
    takeProfit: 10,
    stopLoss: 10,
    tradeLimit: 0,
    purchaseDuration: 1,
    mmType: 'none',
    mmParam: 2,
    stakeList: DEFAULT_STAKE_LIST,
    stepIndexHedging: createDefaultStepIndexHedgingSettings(),
    cwrRecoveryMode: 'none',
    cwrRecoveryMultiplier: 2,
    activationTrigger: null,
    activationCount: 1,
    resetStakeEnabled: true,
    resetStakeTrigger: 'win',
    resetStakeCount: 1,
    resetStakeProfitMode: 'base_stake',
    resetStakeProfitThreshold: 0.35,
    tickSpeed: 'normal',
    executionMode: 'conditions',
    durationUnit: 't',
    prediction: null,
    entryCondition: 'none',
    entryConditionMarket: '__auto__',
    strategyAutoMarkets: false,
    stayOnWinningMarket: false,
    entryPoint: { ...DEFAULT_ENTRY_POINT },
    matchesEntryMode: 'ranked',
    matchesEntryDigit: 0,
    matchesEntryRank: 'most_1',
    matchesBarrierMode: 'ranked',
    matchesBarrierDigit: 0,
    matchesBarrierRank: 'most_2',
    matchesMaximumRuns: 4,
    matchesScannerEnabled: false,
    matchesScannerAutoExecute: false,
    matchesScannerRankA: 'most_1',
    matchesScannerRankB: 'most_2',
    matchesScannerMinimumTolerance: 0.1,
    matchesScannerTolerance: 0.2,
    matchesAbortOnToleranceDrift: true,
    matchesAbortTolerance: 0.3,
    matchesScannerMarketGroups: normalizeAutoMarketGroups(),
    matchesScannerMarkets: {},
    // Differs Tool defaults — see field docs in ContractTypeConfig.
    differsMaximumGap: 0.3,
    differsMaximumRuns: 10,
    differsScannerEnabled: false,
    differsScannerAutoExecute: false,
    differsScannerMarketGroups: normalizeAutoMarketGroups(),
    differsScannerMarkets: {},
    differsAbortOnGapDrift: true,
    differsAbortGap: 0.3,
    // Signal Seeker defaults — every group and market selected (the
    // established monitor default); the strategy owns contract + barrier.
    signalSeekerMarketGroups: normalizeAutoMarketGroups(),
    signalSeekerMarkets: {},
    // Hybrid Automation defaults — Martingale money management is THIS
    // tool's default only (blueprint §1.3/§8); every other tool keeps
    // its own default. Predictions default to Over 2 / Under 8.
    hybridMarketGroups: normalizeAutoMarketGroups(),
    hybridMarkets: {},
    hybridOverBarrier: 2,
    hybridUnderBarrier: 8,
    hybridOverMinDigits: 3,
    hybridUnderMinDigits: 3,
    hybridRecoveryMode: 'manual',
    hybridRecoveryAttempts: 1,
    // Advanced Over & Under Pro Tool defaults — see field docs in
    // ContractTypeConfig. Mirrors the Differs Tool's defaults with the
    // OUP-specific additions (over/under barriers, direction selector).
    oupMaximumGap: 0.3,
    oupGapMode: 'auto',
    oupAdvancedGaps: DEFAULT_OUP_ADVANCED_GAPS.map(g => ({
        over: { ...g.over },
        under: { ...g.under },
    })),
    oupMaximumRuns: 4,
    oupScannerEnabled: false,
    oupScannerAutoExecute: false,
    oupScannerMarketGroups: normalizeAutoMarketGroups(),
    oupScannerMarkets: {},
    oupOverBarrier: 2,
    oupUnderBarrier: 7,
    oupDirection: 'both',
    oupRiskFullRecovery: false,
    oupRiskFullRecoveryMmType: 'none',
    oupRiskFullRecoveryMmParam: 1.3,
    oupIgnoreLosingMarket: false,
    oupIgnoreLosingMarketMode: 'normal',
    oupIgnoreLosingMarketCycles: 3,
    oupOppositeRecovery: false,
    oupOppositeRecoveryThreshold: 2,
    oupOppositeRecoveryOverBarrier: 4,
    oupOppositeRecoveryUnderBarrier: 5,
    oupOppositeRecoveryMaxTrades: 2,
    // Over/Under Auto Market Monitor — opt-in monitor-only card in the
    // Over/Under contract view; every group and market selected by
    // default, strict threshold 9.9%.
    autoMarketMonitorEnabled: false,
    autoMarketMonitorSideFilter: 'both',
    autoMarketMonitorThreshold: AUTO_MARKET_MONITOR_THRESHOLD_DEFAULT,
    autoMarketMonitorMarketGroups: normalizeAutoMarketGroups(),
    autoMarketMonitorMarkets: {},
    autoMarketMonitorAnnounceBuffer: MONITOR_ANNOUNCE_BUFFER_PERCENT,
    // Auto Market Monitor notifications — sound alerts ON (Announcement on
    // found, Severe error on disqualification) and voice alerts ON (the
    // spoken market names are the default notification), exactly as the
    // monitor's Notifications section documents.
    autoMarketMonitorSoundAlerts: true,
    autoMarketMonitorFoundSound: MONITOR_FOUND_SOUND_DEFAULT,
    autoMarketMonitorDisqualifiedSound: MONITOR_DISQUALIFIED_SOUND_DEFAULT,
    autoMarketMonitorVoiceFound: true,
    autoMarketMonitorVoiceDisqualified: true,
    // Signal Seeker — the four per-stage prediction barriers at their
    // approved defaults (Over 1, Under 6, Over 2, Under 6) and the four
    // per-stage contract sides at their strategy defaults (Over, Under,
    // Over, Under). Each stage's side and digit are independent settings.
    predictionBarriers: { ...SIGNAL_SEEKER_DEFAULT_BARRIERS },
    predictionSides: { ...SIGNAL_SEEKER_STAGE_SIDES },
    // Series B (Signal Seeker Auto, dual-series spec §2.1) — Under 8 /
    // Over 3 / Under 7 / Over 3 with sides Under/Over/Under/Over. Used
    // only where no saved Series B value exists; Series A is untouched.
    predictionBarriersB: { ...SIGNAL_SEEKER_SERIES_B_BARRIERS },
    predictionSidesB: { ...SIGNAL_SEEKER_SERIES_B_SIDES },
    // Enhanced Stage 1 candidates (dynamic Stage-1 spec §2.2) — Over 2 on
    // Series A, Under 7 on Series B. Defaults match the pre-existing
    // Stage 3 contracts but are NOT linked to them.
    predictionSideEnhancedA: 'over',
    predictionBarrierEnhancedA: 2,
    predictionSideEnhancedB: 'under',
    predictionBarrierEnhancedB: 7,
    // Tier thresholds (§8) — per-series stage gates: standard
    // average <= 10.0% (standard Stage 1 + Stages 2/4), enhanced average
    // <= 9.8% with a 10.0% per-digit cap (enhanced Stage 1 + Stage 3).
    filterOffStandardAvgA: 10.0,
    filterOffEnhancedAvgA: 9.8,
    filterOffEnhancedCapA: 10.0,
    filterOffStandardAvgB: 10.0,
    filterOffEnhancedAvgB: 9.8,
    filterOffEnhancedCapB: 10.0,
    // Over & Under Automation defaults — the user's strategy identity:
    // BUY OVER 3 using OVER 6 histogram data; BUY UNDER 6 using UNDER 3
    // histogram data; strict < 9.8% distribution gate first. Both stays
    // OFF; the scanner is the tool's core so it defaults ON.
    ouAutomationBothEnabled: false,
    ouAutomationOverPrediction: 3,
    ouAutomationUnderPrediction: 6,
    ouAutomationOverDataBarrier: 6,
    ouAutomationUnderDataBarrier: 3,
    ouAutomationThreshold: 9.8,
    ouAutomationPredictionMinimum: 60,
    ouAutomationEqualityTolerance: 0,
    ouAutomationPullbacks: OUA_PULLBACKS_DEFAULT,
    ouAutomationScannerEnabled: true,
    ouAutomationMarketGroups: normalizeAutoMarketGroups(),
    ouAutomationMarkets: {},
    ouAutomationPanelSettings: normalizeOuaPanelSettings(undefined),
    // Rise and Fall Tool: Purchase Timing defaults
    purchaseTimingMode: 'beginning',
    purchaseTimingValue: 1,
    purchaseTimingUnit: 'm',
    // High/Low Tick Tool defaults — 10-tick window with tick 5 selected.
    highLowTickSelectedTick: 5,
    // New contract families — verified defaults. Barrier offsets follow
    // the API's relative-barrier representation for sub-24h contracts.
    barrierUpper: '+1.00',
    barrierLower: '-1.00',
    barrierUpperCustom: false,
    barrierLowerCustom: false,
    barrierTouch: '+0.50',
    barrierTouchCustom: false,
    vanillaStrike: '+0.00',
    vanillaStrikeCustom: false,
    turboBarrier: '-1.90',
    turboBarrierCustom: false,
    multiplier: 100,
    multiplierLimitOrderEnabled: false,
    multiplierTakeProfit: 5,
    multiplierStopLoss: 5,
    multiplierCancellation: 'none',
    // Accumulators — 3% growth per tick by default (the middle of the
    // API's growth_rate_range and the standalone app's canonical
    // percentage — the chart's growing barriers follow this selection
    // and the user can always change it), take-profit OFF by default.
    accumulatorGrowthRate: 0.03,
    accumulatorTakeProfitEnabled: false,
    accumulatorTakeProfit: 5,
    // Hedging is OFF by default — the bot only takes both sides when the
    // user explicitly enables it.
    highLowTickHedging: false,
    highLowTickHedgeCountdown: true,
    highLowTickHedgeCountdownValue: 5,
    highLowTickHedgeCountdownUnit: 's',
    // Rise + Fall Hedging is OFF by default — the bot only takes both
    // sides (CALL + PUT) when the user explicitly enables it. The hedge
    // countdown is likewise OFF by default (users can turn it on).
    riseFallHedging: false,
    riseFallHedgeCountdown: false,
    riseFallHedgeCountdownValue: 5,
    riseFallHedgeCountdownUnit: 's',
    // Over + Under Hedging is OFF by default — the bot only takes both
    // sides (DIGITOVER + DIGITUNDER) when the user explicitly enables
    // it. Default hedge barriers: Over 5 (wins on digits 6–9) and
    // Under 4 (wins on digits 0–3), purchased together at one entry.
    overUnderHedging: false,
    overUnderHedgeOverBarrier: 5,
    overUnderHedgeUnderBarrier: 4,
    // Even + Odd Hedging is OFF by default — the bot only takes both
    // sides (DIGITEVEN + DIGITODD) when the user explicitly enables it.
    // No barrier and no countdown: both parity legs are purchased
    // together at one entry spot, exactly like the Rise + Fall hedge.
    evenOddHedging: false,
    trendScannerEnabled: false,
    trendScannerTimeframe: '1h',
    trendScannerDirection: 'both',
    trendScannerEMA: true,
    trendScannerBB: true,
    trendScannerCandleConfirmation: true,
    trendScannerConfirmationCount: 3,
    trendScannerConfirmationTimeframe: '1m',
    trendScannerAutoExecute: false,
    // Rise/Fall Trend Identifier defaults — identical to the Auto Market
    // Trend Scanner defaults (the scanner is the source of truth). OFF by
    // default: the card is an analysis layer only and never activates any
    // trading behavior by itself.
    riseFallTrendIdentifierEnabled: false,
    riseFallTrendIdentifierTimeframe: '1h',
    riseFallTrendIdentifierDirection: 'both',
    riseFallTrendIdentifierEMA: true,
    riseFallTrendIdentifierBB: true,
    riseFallTrendIdentifierCandleConfirmation: true,
    riseFallTrendIdentifierConfirmationCount: 3,
    riseFallTrendIdentifierConfirmationTimeframe: '1m',
    // Editable indicator values — defaults are the Auto Market Trend
    // Scanner's fixed values (the scanner hard-codes EMA 14, BB 20 / 2).
    riseFallTrendIdentifierEmaPeriod: 14,
    riseFallTrendIdentifierBbPeriod: 20,
    riseFallTrendIdentifierBbDeviation: 2,
    // Digit Trading Automation — the exact default six-contract sequence
    // (Differs 9 → Under 9 → Under 8 → Differs 0 → Over 0 → Over 1),
    // Rise/Fall as the DEFAULT recovery family with Analysis ON (the
    // intended default recovery strategy), and the monitor's four
    // categories all selected (absent = enabled).
    dtaSequence: normalizeDtaSequence(undefined),
    dtaRecoveryMethod: 'rise_fall',
    dtaRecoveryAnalysis: true,
    dtaRecoverySide: 'rise',
    dtaMonitorMarketGroups: {},
    dtaMonitorMarkets: {},
    // Digit Trading Automation V2 — the factory Hybrid strategy (V2 spec
    // §4): Least Digit Differs → Over 2 → Under 7, patterns A/B+C,
    // the §7 factory detection rules, first-recovery-win completion.
    dtv2Sequence: normalizeDtv2Sequence(undefined),
    dtv2Patterns: { ...DTV2_PATTERNS_ALL_ENABLED },
    dtv2OverDetection: { ...DTV2_OVER_DETECTION_DEFAULT },
    dtv2UnderDetection: { ...DTV2_UNDER_DETECTION_DEFAULT },
    dtv2RecoveryPolicy: DTV2_RECOVERY_POLICY_DEFAULT,
    dtv2RecoveryAttempts: DTV2_RECOVERY_ATTEMPTS_DEFAULT,
    dtv2MarketGroups: {},
    dtv2Markets: {},
};

// Rise/Fall and its Boom and Crash Indices sibling share the CALL / PUT execution paths.
export const isRiseFallFamily = (contractType: DigitContractType): boolean =>
    contractType === 'rise_fall' || contractType === 'rise_fall_boom_crash';

export const hasExecutionPrediction = (
    contractType: DigitContractType,
    config: Pick<ContractTypeConfig, 'prediction' | 'oupScannerAutoExecute'> & {
        highLowTickHedging?: boolean;
        riseFallHedging?: boolean;
        overUnderHedging?: boolean;
    }
): boolean =>
    contractType === 'strategy_builder' ||
    // Digit Trading Automation V2 — its predictions live in its own
    // sequence rows (Differs/Over/Under), never in config.prediction.
    // The shared Start gate must recognize it structurally (the
    // strategy_builder precedent): a persisted config (which stores
    // prediction: null from before V2 joined the shared lifecycle)
    // must never disable Start.
    contractType === 'digit_trading_automation_v2' ||
    Boolean(config.prediction) ||
    // High/Low Tick hedging takes BOTH sides (TICKHIGH + TICKLOW), so no
    // High/Low prediction is required to start — the selected tick is the
    // only contract parameter the hedge needs.
    (contractType === 'high_low_tick' && config.highLowTickHedging === true) ||
    // Rise + Fall hedging likewise takes BOTH sides (CALL + PUT), so no
    // Rise/Fall prediction is required to start the hedge.
    (isRiseFallFamily(contractType) && config.riseFallHedging === true) ||
    // Over + Under hedging likewise takes BOTH sides (DIGITOVER +
    // DIGITUNDER) with its own two barriers, so no single Over/Under
    // prediction is required to start the hedge.
    (contractType === 'over_under' && config.overUnderHedging === true) ||
    // Over & Under Automation always has a signal side — the single-side
    // selector defaults to Over, and Both mode monitors both sides
    // independently on the eligible market.
    contractType === 'over_under_automation' ||
    // Even + Odd hedging likewise takes BOTH parity sides (DIGITEVEN +
    // DIGITODD), so no single Even/Odd prediction is required to start
    // the hedge.
    (contractType === 'even_odd' && (config as { evenOddHedging?: boolean }).evenOddHedging === true) ||
    (contractType === 'advanced_over_under_pro' && config.oupScannerAutoExecute) ||
    // Signal Seeker has no user prediction at all — the strategy state
    // machine owns the contract and the exclusive barrier (Over 1 /
    // Under 6 / Over 2), so Start is gated by the eligible-market
    // selection instead (the TradingPanel canStart prop).
    contractType === 'signal_seeker' ||
    // Digit Trading Automation has no single prediction either — the
    // sequence/recovery state machine owns every contract and barrier,
    // so Start is gated by the sequence validity (the runtime).
    contractType === 'digit_trading_automation';

export const DEFAULT_SESSION: SessionState = {
    isRunning: false,
    currentStake: DEFAULT_CONFIG.baseStake,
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
};

// ───────────── Mapping: prediction → Deriv contract_type ─────────────
const PREDICTION_TO_CONTRACT: Record<PredictionSide, string> = {
    over: 'DIGITOVER',
    under: 'DIGITUNDER',
    even: 'DIGITEVEN',
    odd: 'DIGITODD',
    matches: 'DIGITMATCH',
    differs: 'DIGITDIFF',
    rise: 'CALL',
    fall: 'PUT',
    only_ups: 'RUNHIGH',
    only_downs: 'RUNLOW',
    tick_high: 'TICKHIGH',
    tick_low: 'TICKLOW',
    // New contract families — official identifiers verified against the
    // current proposal schema + live contracts_for responses.
    multup: 'MULTUP',
    multdown: 'MULTDOWN',
    touch: 'ONETOUCH',
    notouch: 'NOTOUCH',
    vanilla_call: 'VANILLALONGCALL',
    vanilla_put: 'VANILLALONGPUT',
    turbo_long: 'TURBOSLONG',
    turbo_short: 'TURBOSSHORT',
    ends_between: 'EXPIRYRANGE',
    stays_between: 'RANGE',
    ends_out: 'EXPIRYMISS',
    goes_out: 'UPORDOWN',
    asian_up: 'ASIANU',
    asian_down: 'ASIAND',
    reset_call: 'RESETCALL',
    reset_put: 'RESETPUT',
    // Accumulators: a direction-less contract — it keeps accumulating
    // while every tick stays inside the barrier that grows by the
    // growth rate each tick, and settles when the barrier breaks or
    // the API's maximum ticks are reached.
    accumulator: 'ACCU',
};

// ───────────── High/Low Tick contract helpers ─────────────
// High/Low Tick maps EXCLUSIVELY to the official Deriv contract types
// TICKHIGH (High) and TICKLOW (Low). It must never be confused with
// Rise/Fall (CALL/PUT — price vs entry) or Higher/Lower (barrier-based).
export const HIGH_LOW_TICK_DERIV_TYPES = new Set(['TICKHIGH', 'TICKLOW']);

export const isHighLowTickDerivType = (contractType: string): boolean => HIGH_LOW_TICK_DERIV_TYPES.has(contractType);

/**
 * Validate a High/Low Tick selection: the selected tick must be a positive
 * integer tick position inside the contract's tick-duration window
 * (1 ≤ selectedTick ≤ duration). The duration window comes from the shared
 * tick-duration control; the Deriv proposal API remains the authoritative
 * validator for any additional per-market constraints.
 */
export const isHighLowTickSelectionValid = (selectedTick: number, duration: number): boolean =>
    Number.isInteger(selectedTick) &&
    selectedTick >= 1 &&
    Number.isInteger(duration) &&
    duration >= 1 &&
    selectedTick <= duration;

const NEEDS_BARRIER = new Set<string>(['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']);

// ───────────── MM Label helpers ─────────────
export const MM_TYPE_OPTIONS: { value: MmType; label: string; description: string }[] = [
    { value: 'none', label: 'None', description: 'No money management — always use base stake' },
    { value: 'martingale', label: 'Martingale', description: 'Multiply the base stake by X at each activation level' },
    { value: 'add', label: 'Add Fixed', description: 'Add X to the base stake at each activation level' },
    { value: 'percentage', label: '% of Balance', description: 'Use X% of current account balance as next stake' },
    {
        value: 'stake_list',
        label: 'Stake List',
        description:
            'Use configured stakes in sequence, one per activated trade — recycles after the last value, resets to basis per the reset rule',
    },
    {
        value: 'compound_win',
        label: 'Compound Win+Stake',
        description: 'Add qualifying accumulated wins to the base stake',
    },
    {
        value: 'compound_loss',
        label: 'Compound Loss+Stake',
        description: 'Add the active loss streak to the base stake, then reset after a win',
    },
    {
        value: 'cwr',
        label: 'Compound Win + Recovery Reset',
        description: 'Compound winning cycles, recover after a loss, then reset cleanly to base stake',
    },
];

export const CWR_RECOVERY_OPTIONS: { value: CwrRecoveryMode; label: string; description: string }[] = [
    {
        value: 'none',
        label: 'None',
        description: 'Return to base stake during recovery without an additional progression',
    },
    { value: 'martingale', label: 'Martingale', description: 'Multiply the recovery stake after each recovery loss' },
    { value: 'add_fixed', label: 'Add Fixed', description: 'Add a fixed amount after each recovery loss' },
    {
        value: 'percentage_balance',
        label: '% of Balance',
        description: 'Use a percentage of the available balance during recovery',
    },
];

export function getCwrRecoveryDefaultParam(mode: CwrRecoveryMode): number {
    switch (mode) {
        case 'martingale':
            return 2;
        case 'add_fixed':
            return 1;
        case 'percentage_balance':
            return 0.1;
        default:
            return 1;
    }
}

export function getCwrRecoveryParamLabel(mode: CwrRecoveryMode): string {
    switch (mode) {
        case 'martingale':
            return 'Recovery Multiplier (X)';
        case 'add_fixed':
            return 'Recovery Add Amount ($)';
        case 'percentage_balance':
            return 'Recovery % of Balance';
        default:
            return 'Recovery Value';
    }
}

export function getCwrRecoveryParamHint(mode: CwrRecoveryMode): string {
    switch (mode) {
        case 'martingale':
            return 'Multiply the active recovery stake after each recovery loss';
        case 'add_fixed':
            return 'Add this amount to the active recovery stake after each recovery loss';
        case 'percentage_balance':
            return 'Use this percentage of the available balance for each recovery trade';
        default:
            return '';
    }
}

export const ACTIVATION_OPTIONS: { value: ActivationTrigger; label: string }[] = [
    { value: 'loss', label: 'After Loss(es)' },
    { value: 'win', label: 'After Win(s)' },
    { value: 'recovery_win', label: 'After Recovery Win(s)' },
    { value: 'drawdown', label: 'After Drawdown' },
    { value: 'total_trades', label: 'After N Trades' },
    { value: 'profit_target', label: 'After Profit Target' },
];

export function getMmParamLabel(mmType: MmType): string {
    switch (mmType) {
        case 'martingale':
            return 'Multiplier (X)';
        case 'add':
            return 'Add Amount (X)';
        case 'percentage':
            return '% of Balance (X)';
        case 'cwr':
            return 'Recovery Value';
        case 'compound_win':
            return 'Mode';
        case 'compound_loss':
            return 'Mode';
        default:
            return 'Value';
    }
}

export function getMmParamHint(mmType: MmType): string {
    switch (mmType) {
        case 'martingale':
            return 'e.g. 2 means double the stake';
        case 'add':
            return 'e.g. 0.35 adds $0.35 to stake';
        case 'percentage':
            return 'e.g. 2 means 2% of balance';
        case 'cwr':
            return 'Configured by the selected recovery strategy';
        default:
            return '';
    }
}

export function getMmDescription(mmType: MmType): string {
    return MM_TYPE_OPTIONS.find(o => o.value === mmType)?.description || '';
}

export function getMmDefaultParam(mmType: MmType): number {
    switch (mmType) {
        case 'martingale':
            return 2;
        case 'add':
            return 1;
        case 'percentage':
            return 10;
        case 'cwr':
            return 2;
        default:
            return 1;
    }
}

// ───────────── Tick Speed helpers ─────────────
// The three-mode ladder (mirrors the default bot's execution semantics):
//   Normal    — result-serial: wait for each settlement, pause 1 s
//               (NORMAL_POST_SETTLEMENT_DELAY_MS — user-approved
//               calibration baseline).
//   Medium    — result-serial at TWICE the Normal frequency: each pause is
//               half of Normal's on measured intervals (total interval =
//               Normal ÷ 2, derived from the observed processing
//               overhead; one trade at a time unlike Fast Tick).
//   Fast Tick — settlement-independent: one purchase attempt at the
//               beginning of EVERY new websocket tick; open contracts
//               settle in the background and never block the next purchase
//               (the default bot's fastTickExecutionEnabled behavior).
export const TICK_SPEED_OPTIONS: { value: TickSpeed; label: string; description: string }[] = [
    {
        value: 'normal',
        label: 'Normal',
        description: 'Wait for the settlement of each trade, then pause 1 second before the next execution',
    },
    {
        value: 'medium',
        label: 'Medium',
        description:
            'Twice the Normal frequency — each pause is half of Normal\u2019s, one trade at a time (balanced between Normal and Fast Tick)',
    },
    {
        value: 'fast',
        label: 'Fast Tick',
        description:
            'Take the next trade at the beginning of every new tick — settlements never block the next purchase',
    },
];

// ── Execution timing instrumentation (master prompt Phase 3) ───────────
// Ring buffers for the lab's OWN (application-controllable) delay
// components, measured with monotonic wall-clock deltas and kept strictly
// separate from network / broker latency:
//   settlement_processing_ms — settlement resolve → next-trade SCHEDULE
//   dispatch_overshoot_ms    — scheduled due-time → actual fire dispatch
// Purchase RTT (proposal → buy acknowledgment) is NOT sampled here; the
// existing traceExecutionTiming events ('proposal-received',
// 'buy-acknowledged') cover it live when diagnostics are enabled.
export type ExecutionTimingKind = 'settlement_processing_ms' | 'dispatch_overshoot_ms';

const EXECUTION_TIMING_BUFFER_LIMIT = 200;
const executionTimingBuffers: Record<ExecutionTimingKind, number[]> = {
    settlement_processing_ms: [],
    dispatch_overshoot_ms: [],
};

export const recordExecutionSample = (kind: ExecutionTimingKind, ms: number): void => {
    if (!Number.isFinite(ms) || ms < 0) return;
    const buffer = executionTimingBuffers[kind];
    buffer.push(Math.round(ms));
    if (buffer.length > EXECUTION_TIMING_BUFFER_LIMIT) buffer.shift();
};

export const resetExecutionTimingForTests = (): void => {
    executionTimingBuffers.settlement_processing_ms = [];
    executionTimingBuffers.dispatch_overshoot_ms = [];
};

const percentileOf = (sorted: number[], p: number): number => {
    if (!sorted.length) return 0;
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[index];
};

export interface ExecutionTimingReportEntry {
    count: number;
    averageMs: number;
    medianMs: number;
    minMs: number;
    maxMs: number;
    p95Ms: number;
}

export const getExecutionTimingReport = (): Record<ExecutionTimingKind, ExecutionTimingReportEntry> => {
    const build = (samples: number[]): ExecutionTimingReportEntry => {
        if (!samples.length) return { count: 0, averageMs: 0, medianMs: 0, minMs: 0, maxMs: 0, p95Ms: 0 };
        const sorted = [...samples].sort((a, b) => a - b);
        const sum = sorted.reduce((total, value) => total + value, 0);
        return {
            count: sorted.length,
            averageMs: Math.round(sum / sorted.length),
            medianMs: sorted[Math.floor(sorted.length / 2)],
            minMs: sorted[0],
            maxMs: sorted[sorted.length - 1],
            p95Ms: percentileOf(sorted, 95),
        };
    };
    return {
        settlement_processing_ms: build(executionTimingBuffers.settlement_processing_ms),
        dispatch_overshoot_ms: build(executionTimingBuffers.dispatch_overshoot_ms),
    };
};

/**
 * Normal speed's calibrated post-settlement pause — THE calibration knob
 * (master prompt §3.2). User-approved calibration: Normal waits 1,000 ms
 * after each settlement before dispatching the next trade.
 */
export const NORMAL_POST_SETTLEMENT_DELAY_MS = 1000;

/**
 * Median observed application overhead (settlement handling + dispatch
 * overshoot). Sum-of-medians estimator for the settle→dispatch overhead δ.
 */
export const getObservedProcessingMs = (): number => {
    const report = getExecutionTimingReport();
    return report.settlement_processing_ms.medianMs + report.dispatch_overshoot_ms.medianMs;
};

/**
 * Medium target interval = Normal target interval ÷ 2 (master prompt §3.3).
 * Normal's interval ≈ D_normal + δ (observed overhead), so Medium's delay
 * = max(0, (D_normal − δ) / 2) keeps Medium's TOTAL interval at half of
 * Normal's on measured values. Qualifying conditions, purchase
 * acknowledgments, risk controls and broker restrictions are untouched.
 */
export const getMediumTickDelayMs = (): number =>
    Math.max(0, Math.round((NORMAL_POST_SETTLEMENT_DELAY_MS - getObservedProcessingMs()) / 2));

export function getTickDelay(speed: TickSpeed): number {
    switch (speed) {
        case 'fast':
            return 0; // Fast mode is driven by websocket ticks (preserved).
        case 'medium':
            return getMediumTickDelayMs(); // Medium = Normal ÷ 2 on measured intervals.
        default:
            return NORMAL_POST_SETTLEMENT_DELAY_MS;
    }
}

export function shouldReplaceScheduledTrade(existingDueAt: number | null, requestedDueAt: number): boolean {
    return existingDueAt === null || requestedDueAt < existingDueAt;
}

export function shouldConsumeFastTrigger(lastConsumedRevision: number, triggerRevision: number): boolean {
    return triggerRevision > lastConsumedRevision;
}

export function shouldUseChartFastTickDriver(
    contractType: DigitContractType,
    strategyAutoMarkets: boolean,
    hasLockedStrategyMarket: boolean,
    hasDedicatedStrategyStream: boolean
): boolean {
    if (contractType !== 'strategy_builder') return true;
    if (hasDedicatedStrategyStream) return false;
    if (hasLockedStrategyMarket) return true;
    return !strategyAutoMarkets;
}

// ───────────── Contract-selection independence (MASTER EXECUTION PROMPT Phase 1) ─────────────
// A scheduled or card-switch decision used to key off the Trading Lab's
// ACTIVE CARD selection for every run. That silently dropped every purchase
// of a Bubble Lab-origin run whose contract differs from the lab card (the
// run showed "running" but never fired) and let a card switch kill the run
// mid-flight. These two pure decisions make the run ORIGIN the authority:
// lab-origin runs keep today's exact card-bound semantics; bubble-origin
// runs execute their OWN selection and survive card switches.

export type TradingLabRunOrigin = 'bubble_lab';

/**
 * Whether a pending scheduler callback may dispatch its trade.
 *
 * @param runActive          isRunActive(ct, generation, runId) — the run's
 *                           own generation/id guard. Always authoritative.
 * @param runOrigin          the scheduled run's origin (undefined = lab).
 * @param selectedContractType  the Trading Lab's ACTIVE CARD selection.
 * @param runContractType    the contract the RUN targets.
 */
export function shouldDispatchScheduledTrade(options: {
    runActive: boolean;
    runOrigin?: TradingLabRunOrigin;
    selectedContractType: DigitContractType;
    runContractType: DigitContractType;
}): boolean {
    if (!options.runActive) return false;
    // The lab-card soft stop applies ONLY to lab-origin runs: a run started
    // from Bubble Lab must execute Bubble Lab's OWN contract regardless of
    // which tool card the lab currently displays. Its lifecycle is governed
    // by its own run context (Start/Stop via the bridge), never by the card.
    if (options.runOrigin === 'bubble_lab') return true;
    return options.selectedContractType === options.runContractType;
}

/**
 * Whether switching the lab's active card must stop this run.
 * Lab-origin runs keep the established soft-stop (a card switch away from a
 * running tool stops scheduling it). Bubble Lab-origin runs are INDEPENDENT:
 * changing the lab card must never silently override or kill them.
 */
export function shouldStopRunOnCardSwitch(options: {
    runActive: boolean;
    runOrigin?: TradingLabRunOrigin;
    runContractType: DigitContractType;
    selectedContractType: DigitContractType;
}): boolean {
    return Boolean(
        options.runActive &&
            options.runContractType !== options.selectedContractType &&
            options.runOrigin !== 'bubble_lab'
    );
}

// ───────────── Execution timing (MASTER EXECUTION PROMPT Phase 6) ─────────────
// Lightweight, opt-in, production-safe spans across the purchase lifecycle.
// Enabled ONLY by the `lab_exec_timing=1` URL parameter (same pattern as the
// settlement tracer's `lab_settlement_timing=1`); zero cost otherwise, and
// the payload carries no credentials, tokens or account identifiers.

let executionTimingEnabledCache: boolean | null = null;

const isExecutionTimingEnabled = (): boolean => {
    if (executionTimingEnabledCache === null) {
        try {
            executionTimingEnabledCache = new URLSearchParams(window.location.search).get('lab_exec_timing') === '1';
        } catch {
            executionTimingEnabledCache = false;
        }
    }
    return executionTimingEnabledCache;
};

/** Test hook — the URL parameter is read once per page load. */
export const resetExecutionTimingCacheForTests = (): void => {
    executionTimingEnabledCache = null;
};

export const traceExecutionTiming = (event: string, detail: Record<string, number | string> = {}): void => {
    if (!isExecutionTimingEnabled()) return;
    try {
        console.info(`[DigitLab exec timing] ${JSON.stringify({ event, ...detail, at: Date.now() })}`);
    } catch {
        /* Diagnostics must never affect execution. */
    }
};

export function getPreferredAutoMarketCandidateIndex<T extends { symbol: string }>(
    candidates: T[],
    previousSymbol: string | null
): number {
    if (!candidates.length) return -1;
    if (!previousSymbol) return 0;
    const differentMarketIndex = candidates.findIndex(candidate => candidate.symbol !== previousSymbol);
    return differentMarketIndex >= 0 ? differentMarketIndex : 0;
}

export function rotateAutoMarketsAfterSymbol<T extends { symbol: string }>(
    markets: T[],
    previousSymbol: string | null
): T[] {
    if (markets.length < 2 || !previousSymbol) return [...markets];
    const previousIndex = markets.findIndex(market => market.symbol === previousSymbol);
    if (previousIndex < 0) return [...markets];
    const nextIndex = (previousIndex + 1) % markets.length;
    return [...markets.slice(nextIndex), ...markets.slice(0, nextIndex)];
}

export function getSettlementPollInterval(speed: TickSpeed): number {
    switch (speed) {
        case 'fast':
            return 200; // Fast polling for fast tick mode
        case 'medium':
            return 300; // Faster polling for medium
        default:
            return 1500;
    }
}

export const DURATION_UNIT_OPTIONS: { value: DurationUnit; label: string; min: number; max: number }[] = [
    { value: 't', label: 'Ticks', min: 1, max: 10 },
    { value: 's', label: 'Seconds', min: 1, max: 15 },
    { value: 'm', label: 'Minutes', min: 1, max: 60 },
    { value: 'h', label: 'Hours', min: 1, max: 24 },
    { value: 'd', label: 'Days', min: 1, max: 365 },
];

export const STAKE_MODE_OPTIONS: { value: StakeMode; label: string; description: string }[] = [
    { value: 'fixed', label: 'Base Stake', description: 'Use a fixed amount per trade' },
    { value: 'percentage', label: '% of Balance', description: 'Use X% of account balance per trade' },
];

export const ENTRY_CONDITION_OPTIONS: { value: EntryCondition; label: string; description: string }[] = [
    { value: 'none', label: 'None (Immediate)', description: 'Trade every cycle without conditions' },
    {
        value: 'second_least_to_least',
        label: '2nd Least → Least Digit',
        description: 'Wait for the second-least digit to become least after a 2-point distribution drop',
    },
];

// Duration limits specific to the Rise and Fall Tool's Trade Settings.
// These are independent from the Deriv API's DURATION_UNIT_OPTIONS limits
// (which apply to the original Rise/Fall contract). The Rise and Fall Tool
// uses its own limits per the user's specification:
//   Ticks: 1-10, Seconds: 5-59, Minutes: 1-59, Hours: 1-23, Days: 1-365
const RISE_FALL_TOOL_DURATION_LIMITS: Record<DurationUnit, { min: number; max: number }> = {
    t: { min: 1, max: 10 },
    s: { min: 5, max: 59 },
    m: { min: 1, max: 59 },
    h: { min: 1, max: 23 },
    d: { min: 1, max: 365 },
};

export function getDurationLimits(ct: DigitContractType, unit?: DurationUnit): { min: number; max: number } {
    if (ct === 'only_ups_downs') return { min: 2, max: 5 };
    if (ct === 'rise_fall_tool' && unit) {
        return RISE_FALL_TOOL_DURATION_LIMITS[unit] || { min: 1, max: 10 };
    }
    if (ct === 'rise_fall' && unit) {
        const opt = DURATION_UNIT_OPTIONS.find(o => o.value === unit);
        return opt ? { min: opt.min, max: opt.max } : { min: 1, max: 10 };
    }
    // New contract families use the verified per-side ranges from the
    // catalog (e.g. Asian 5-10 ticks, Turbo 15-59s, Reset m/h only).
    if (isNewContractFamily(ct)) {
        const familySides = NEW_CONTRACT_FAMILY_SIDES[ct];
        if (unit && familySides.length) {
            const ranges = familySides
                .map(side => getNewContractDurationLimits(side, unit))
                .filter((range): range is { min: number; max: number } => range !== null);
            if (ranges.length) {
                return {
                    min: Math.min(...ranges.map(range => range.min)),
                    max: Math.max(...ranges.map(range => range.max)),
                };
            }
        }
        return { min: 1, max: 10 };
    }
    return { min: 1, max: 10 };
}

/**
 * Compute the expiry epoch (seconds) given a buy_time epoch and duration config.
 * For tick-based contracts (durationUnit='t'), returns null — tick expiry is
 * determined server-side and not predictable from buy_time.
 */
export function computeExpiryEpoch(buyTimeEpoch: number, duration: number, durationUnit: DurationUnit): number | null {
    if (durationUnit === 't') return null; // ticks — server determines expiry
    const buyMoment = buyTimeEpoch;
    switch (durationUnit) {
        case 's':
            return buyMoment + duration;
        case 'm':
            return buyMoment + duration * 60;
        case 'h':
            return buyMoment + duration * 3600;
        case 'd':
            return buyMoment + duration * 86400;
        default:
            return null;
    }
}

/**
 * Format remaining seconds into a human-readable countdown string.
 * Returns '' when time is up or negative.
 */
export function formatCountdown(remainingSeconds: number): string {
    if (remainingSeconds <= 0) return '';
    if (remainingSeconds < 60) return `${Math.ceil(remainingSeconds)}s`;
    const mins = Math.floor(remainingSeconds / 60);
    const secs = Math.ceil(remainingSeconds % 60);
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

// ───────────── Core: Calculate next stake ─────────────
/**
 * The effective monetary stake of a configuration — THE ONE calculation the
 * execution pipeline uses (percentage mode: balance × clamped %, floored at
 * 0.35). Exported for Bubble Lab's Trade Area effective-stake DISPLAY so the
 * shown amount can never drift from what a purchase would actually use (the
 * display reuses this function; percentages are never computed twice).
 */
export function getEffectiveBaseStake(config: ContractTypeConfig, currentBalance: number): number {
    return config.stakeMode === 'percentage'
        ? Math.max(0.35, (currentBalance * Math.min(100, Math.max(0.01, config.percentageStake))) / 100)
        : config.baseStake;
}

export type CwrStakeEvent = 'compound_win' | 'enter_recovery' | 'escalate_recovery' | 'reset';

export function calculateCwrNextStake(
    config: ContractTypeConfig,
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

export function getResetStakeProfitThreshold(config: ContractTypeConfig, currentBalance = 0): number {
    return config.resetStakeProfitMode === 'custom'
        ? Math.max(0.01, Math.abs(config.resetStakeProfitThreshold || 0.35))
        : Math.max(0.01, getEffectiveBaseStake(config, currentBalance));
}

function getCyclePnl(session: SessionState): number {
    return Math.round((session.sessionPnl - (session.mmCycleStartPnl ?? 0)) * 100) / 100;
}

function isCwrRecoveryActivationReached(config: ContractTypeConfig, session: SessionState): boolean {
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

export function calculateNextStake(config: ContractTypeConfig, session: SessionState, currentBalance: number): number {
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

/**
 * Whether the NEXT purchase may go out while a previous contract is still
 * open (settlement-independent execution).
 *
 * Only Fast Tick overlaps — for EVERY money-management type — exactly like
 * the default bot's fastTickExecutionEnabled: the next trade fires at the
 * beginning of every new tick without waiting for settlements, and open
 * contracts settle in the background (overlapping trades run at the current
 * stake until a settlement updates the money-management state).
 *
 * Normal and Medium are result-serial (one trade at a time); their
 * difference is the post-settlement pause (1 s vs 0 s). The money-
 * management type no longer participates in this decision — it only shapes
 * the stake, never the cadence.
 */
export function canOpenBeforeSettlement(speed: TickSpeed, _mmType: MmType): boolean {
    return speed === 'fast';
}

/**
 * Calculate the stake for the OUP Risk Full Recovery override.
 *
 * When `oupRiskFullRecovery` is ON and the recovery MM has taken over
 * (after the default MM had its recovery attempt and PnL is still
 * negative), this function computes the next trade's stake using the
 * user-selected recovery MM type:
 *
 *   - 'none': use base stake (no recovery MM)
 *   - 'martingale': base stake * X^recoveryTradeCount — compounds on
 *     each recovery trade so the stake grows: base*X, base*X^2,
 *     base*X^3, ... until PnL reaches break-even or positive.
 *   - 'add': base stake + X * recoveryTradeCount — adds X on each
 *     recovery trade so the stake grows: base+X, base+2X, base+3X, ...
 *   - 'percentage': (X% of current balance) — uses the live balance
 *     so it naturally updates as the balance changes.
 *   - 'compound_loss': base stake + abs(sessionPnl) — every next trade
 *     uses the base stake + the current total loss, so a single win
 *     recovers the entire deficit. No X value needed.
 *
 * @param recoveryTradeCount Number of recovery trades already executed
 *   since the Risk Full Recovery took over (0 = first recovery trade,
 *   1 = second, etc.). Used for martingale compounding and add scaling.
 *
 * Returns the computed stake clamped to >= 0.35, rounded to 2 decimals.
 */
export function calculateOupRiskFullRecoveryStake(
    config: ContractTypeConfig,
    session: SessionState,
    currentBalance: number,
    recoveryTradeCount: number = 0
): number {
    const baseStake = getEffectiveBaseStake(config, currentBalance);
    const mmType = config.oupRiskFullRecoveryMmType;
    const mmParam = config.oupRiskFullRecoveryMmParam;
    const lossStreak = Math.abs(session.sessionPnl);
    // recoveryTradeCount is 0 on the first recovery trade, so
    // martingale uses X^(count+1) = X^1 = X on the first trade,
    // X^2 on the second, X^3 on the third, etc.
    const compoundLevel = recoveryTradeCount + 1;

    let stake = baseStake;

    switch (mmType) {
        case 'martingale':
            stake = baseStake * Math.pow(mmParam, compoundLevel);
            break;
        case 'add':
            stake = baseStake + mmParam * compoundLevel;
            break;
        case 'percentage':
            stake = (currentBalance * mmParam) / 100;
            break;
        case 'compound_loss':
            stake = baseStake + lossStreak;
            break;
        case 'none':
        default:
            stake = baseStake;
            break;
    }

    return roundStake(Math.max(0.35, stake));
}

export function isContinuousExecutionMode(mode: ExecutionMode): boolean {
    return mode === 'continuous' || mode === 'continuous_recovery_analysis';
}

export function shouldResumeAnalysisAfterCycleReset(mode: ExecutionMode, mmCycleJustReset: boolean): boolean {
    return mode === 'continuous_recovery_analysis' && mmCycleJustReset;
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
export function evaluateSessionRiskStops(config: ContractTypeConfig, session: SessionState): SessionRiskStopEvaluation {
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

function resetMoneyManagementCycle(session: SessionState, config: ContractTypeConfig, currentBalance: number): void {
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
    config: ContractTypeConfig,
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
    config: ContractTypeConfig,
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

// ───────────── Core: Process a SETTLED High/Low Tick hedge → update session ─────────────
//
// A hedge is ONE trade with TWO legs (TICKHIGH + TICKLOW) bought together
// at the same entry spot with the same stake. The legs settle independently
// at the broker, but the session treats the SETTLED HEDGE as a single
// result:
//
//   - Total PnL negative (both legs lost) → the user-configured money
//     management system engages exactly as it would for a single losing
//     trade (martingale steps up, the loss streak grows, etc.).
//   - Total PnL positive → the normal win path (martingale-style systems
//     reset to the base stake, recovery cycles complete).
//   - Total PnL exactly zero → NOT a loss: the loss streak breaks (so a
//     martingale never escalates on a break-even hedge) while the PnL and
//     win/loss counters stay honest.
export function processHedgeTradeResult(
    combinedProfit: number,
    config: ContractTypeConfig,
    session: SessionState,
    currentBalance = 0
): TradeResultUpdate {
    if (combinedProfit !== 0) {
        return processTradeResult(combinedProfit, config, session, currentBalance);
    }

    // Break-even hedge (total PnL exactly zero — one leg's win cancelled
    // the other leg's loss). It is not negative, so the money management
    // must NOT engage. Mirror the win path's streak handling so recovery
    // systems step back toward the base stake, without counting the
    // break-even as a win or a loss.
    const newSession = { ...session };
    let mmCycleJustReset = false;

    newSession.totalTrades += 1;
    newSession.lastProfit = 0;
    newSession.isWaitingForSettlement = false;
    newSession.consecutiveLosses = 0;
    newSession.consecutiveWins = 0;
    newSession.consecutiveWinProfit = 0;

    const breakEvenRiskStops = evaluateSessionRiskStops(config, newSession);
    if (breakEvenRiskStops.shouldStop) {
        return {
            session: newSession,
            shouldStop: true,
            stopReason: breakEvenRiskStops.stopReason,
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
    if (profitResetReached) {
        resetMoneyManagementCycle(newSession, config, currentBalance);
        mmCycleJustReset = true;
    }

    const nextStake = calculateNextStake(config, newSession, 0);
    newSession.currentStake = nextStake;

    return { session: newSession, shouldStop: false, stopReason: null, nextStake, mmCycleJustReset };
}

// ───────────── Core: Process a SETTLED Rise + Fall hedge → per-leg MM ─────────────
//
// A Rise + Fall hedge is ONE cycle with TWO legs (CALL + PUT) bought
// together at the same entry spot. The legs settle independently at the
// broker, but the money-management decision is made ONLY after BOTH legs
// have settled, using their ACTUAL settled P&Ls:
//
//   combinedHedgePnL = risePnL + fallPnL
//
//   - combined > 0 → PROFITABLE hedge: NO recovery for either leg, even
//     if one leg individually lost. Both legs return to the base stake
//     (the winning leg's profit offset the losing leg's loss).
//   - combined < 0 with exactly one losing leg → NEGATIVE hedge: ONLY the
//     losing leg advances through the user-configured money-management
//     system (martingale, add, percentage, …). The winning leg stays at
//     its base stake and NEVER inherits the losing leg's recovery state.
//   - combined < 0 with both legs losing → BOTH legs advance.
//   - combined === 0 → break-even: the same policy the High/Low Tick
//     hedge applies at exactly zero PnL — no progression, streaks break,
//     each leg steps back toward its base stake without the hedge being
//     counted as a win or a loss.
//
// The per-leg sessions are pure money-management state containers: the
// session-level accounting (totalTrades, sessionPnl, win/loss counters,
// take-profit / stop-loss / trade-limit) is processed on the aggregate
// session by the caller, exactly like the strategy-builder hedge.
export interface RiseFallHedgeLegSessions {
    rise: SessionState;
    fall: SessionState;
}

export type RiseFallHedgeOutcome = 'PROFITABLE' | 'BREAK_EVEN' | 'NEGATIVE';

export interface RiseFallHedgeDecision {
    riseSession: SessionState;
    fallSession: SessionState;
    combinedPnl: number;
    outcome: RiseFallHedgeOutcome;
    /** True when the Rise leg lost under a negative hedge and must advance its money-management progression. */
    riseRecovery: boolean;
    /** True when the Fall leg lost under a negative hedge and must advance its money-management progression. */
    fallRecovery: boolean;
}

/**
 * Fresh per-leg sessions for a new Rise + Fall hedging run. Each leg
 * starts at the base stake computed by the existing money-management
 * engine (respects fixed vs % of balance stake modes).
 */
export function createRiseFallHedgeLegSessions(
    config: ContractTypeConfig,
    currentBalance: number
): RiseFallHedgeLegSessions {
    const freshLeg = (): SessionState => ({
        ...DEFAULT_SESSION,
        isRunning: true,
        currentStake: calculateNextStake(config, DEFAULT_SESSION, currentBalance),
    });
    return { rise: freshLeg(), fall: freshLeg() };
}

/**
 * Stake for one leg of the next Rise + Fall hedge. Mirrors the
 * strategy-builder hedge leg resolution: percentage-of-balance stake
 * mode without money management reads the live balance, every other
 * mode uses the leg's own tracked stake state.
 */
export function getRiseFallHedgeLegStake(
    config: ContractTypeConfig,
    legSession: SessionState,
    currentBalance: number
): number {
    return config.stakeMode === 'percentage' && config.mmType === 'none'
        ? calculateNextStake(config, legSession, currentBalance)
        : legSession.currentStake;
}

function freshRiseFallHedgeLeg(config: ContractTypeConfig, currentBalance: number): SessionState {
    return {
        ...DEFAULT_SESSION,
        isRunning: true,
        currentStake: calculateNextStake(config, DEFAULT_SESSION, currentBalance),
    };
}

/**
 * Advance ONE losing leg through the existing money-management engine.
 * The leg's own session state (loss streak, recovery flags, accumulated
 * loss) feeds processTradeResult, so the user's selected MM system —
 * not this hedge — decides what the next "recovery" stake is.
 */
function advanceRiseFallHedgeLeg(
    profit: number,
    config: ContractTypeConfig,
    previous: SessionState,
    currentBalance: number
): SessionState {
    const processed = processTradeResult(profit, config, previous, currentBalance);
    const next = processed.session;
    next.isRunning = true;
    next.isWaitingForSettlement = false;
    next.currentStake = calculateNextStake(config, next, currentBalance);
    return next;
}

/**
 * Break-even leg (combined hedge PnL exactly zero). Mirrors the High/Low
 * Tick hedge's zero-PnL policy on a per-leg session: the loss streak
 * breaks so progression systems step back toward base, the trade counts
 * neither as a win nor as a loss, and no recovery is armed.
 */
function breakEvenRiseFallHedgeLeg(
    config: ContractTypeConfig,
    previous: SessionState,
    currentBalance: number
): SessionState {
    const next = { ...previous };
    next.totalTrades += 1;
    next.lastProfit = 0;
    next.isWaitingForSettlement = false;
    next.consecutiveLosses = 0;
    next.consecutiveWins = 0;
    next.consecutiveWinProfit = 0;

    const cyclePnl = next.sessionPnl - (next.mmCycleStartPnl ?? 0);
    if (config.activationTrigger === 'drawdown') {
        const threshold = Math.max(0.01, Math.abs(config.activationCount || 1));
        next.mmActiveTrades = cyclePnl <= -threshold ? next.mmActiveTrades + 1 : 0;
    } else if (config.activationTrigger === 'profit_target') {
        const threshold = Math.max(0.01, Math.abs(config.activationCount || 1));
        next.mmActiveTrades = cyclePnl >= threshold ? next.mmActiveTrades + 1 : 0;
    } else {
        next.mmActiveTrades = 0;
    }

    next.currentStake = calculateNextStake(config, next, currentBalance);
    return next;
}

/**
 * The Rise + Fall hedge decision matrix. Called ONLY after BOTH legs of
 * the hedge cycle have settled with their actual broker-reported P&Ls.
 *
 * | Rise | Fall | Combined PnL | Next Rise Stake | Next Fall Stake |
 * |------|------|--------------|-----------------|-----------------|
 * | WIN  | WIN  | Positive     | Base            | Base            |
 * | WIN  | LOSS | Positive     | Base            | Base            |
 * | LOSS | WIN  | Positive     | Base            | Base            |
 * | WIN  | LOSS | Negative     | Base            | MM progression  |
 * | LOSS | WIN  | Negative     | MM progression  | Base            |
 * | LOSS | LOSS | Negative     | MM progression  | MM progression  |
 *
 * "Base" and the progression amount are always computed by the existing
 * money-management engine — this function only decides WHICH leg(s)
 * advance.
 */
export function processRiseFallHedgeResult(
    riseProfit: number,
    fallProfit: number,
    config: ContractTypeConfig,
    previousLegs: RiseFallHedgeLegSessions,
    currentBalance = 0
): RiseFallHedgeDecision {
    const combinedPnl = roundStake(riseProfit + fallProfit);

    // CASE A — profitable hedge: a winning leg offset the losing leg.
    // No recovery for anyone; both legs return to base.
    if (combinedPnl > 0) {
        return {
            riseSession: freshRiseFallHedgeLeg(config, currentBalance),
            fallSession: freshRiseFallHedgeLeg(config, currentBalance),
            combinedPnl,
            outcome: 'PROFITABLE',
            riseRecovery: false,
            fallRecovery: false,
        };
    }

    // Zero-P&L edge case — deterministic break-even policy (same
    // convention as the High/Low Tick hedge): no Martingale progression,
    // streaks break, both legs step back toward base.
    if (combinedPnl === 0) {
        return {
            riseSession: breakEvenRiseFallHedgeLeg(config, previousLegs.rise, currentBalance),
            fallSession: breakEvenRiseFallHedgeLeg(config, previousLegs.fall, currentBalance),
            combinedPnl,
            outcome: 'BREAK_EVEN',
            riseRecovery: false,
            fallRecovery: false,
        };
    }

    // CASE B / CASE C — negative hedge: only the losing leg(s) advance.
    // A leg with exactly zero P&L is not a losing leg, so it stays at base.
    const riseRecovery = riseProfit < 0;
    const fallRecovery = fallProfit < 0;
    return {
        riseSession: riseRecovery
            ? advanceRiseFallHedgeLeg(riseProfit, config, previousLegs.rise, currentBalance)
            : freshRiseFallHedgeLeg(config, currentBalance),
        fallSession: fallRecovery
            ? advanceRiseFallHedgeLeg(fallProfit, config, previousLegs.fall, currentBalance)
            : freshRiseFallHedgeLeg(config, currentBalance),
        combinedPnl,
        outcome: 'NEGATIVE',
        riseRecovery,
        fallRecovery,
    };
}

/**
 * Single auditable journal line for a settled Rise + Fall hedge (spec
 * §30). Uses the application's existing journal-notify channel; no
 * separate logging framework.
 */
export function formatRiseFallHedgeLog(
    riseProfit: number,
    fallProfit: number,
    decision: RiseFallHedgeDecision
): string {
    const legResult = (profit: number): string => (profit > 0 ? 'WIN' : profit < 0 ? 'LOSS' : 'DRAW');
    const signed = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
    const recovery =
        decision.riseRecovery && decision.fallRecovery
            ? 'RISE + FALL'
            : decision.riseRecovery
              ? 'RISE ONLY'
              : decision.fallRecovery
                ? 'FALL ONLY'
                : 'NONE';
    const result =
        decision.outcome === 'PROFITABLE'
            ? 'PROFITABLE HEDGE'
            : decision.outcome === 'BREAK_EVEN'
              ? 'BREAK-EVEN HEDGE'
              : 'NEGATIVE HEDGE';
    return `Rise + Fall Hedge — Rise: ${legResult(riseProfit)} (${signed(riseProfit)}) | Fall: ${legResult(fallProfit)} (${signed(fallProfit)}) | Combined P&L: ${signed(decision.combinedPnl)} | Result: ${result} | Recovery: ${recovery}`;
}

// ───────────── Core: Over + Under hedge → per-leg MM ─────────────
//
// An Over + Under hedge is ONE cycle with TWO legs (DIGITOVER +
// DIGITUNDER) bought together at the same entry spot — NO countdown,
// the batch fires immediately on Start. The legs settle independently
// at the broker, but the money-management decision is made ONLY after
// BOTH legs have settled, using their ACTUAL settled P&Ls through the
// exact same combined-PnL decision matrix the Rise + Fall hedge uses
// (the matrix implementation is delegated to processRiseFallHedgeResult
// so the two hedges can never diverge):
//
//   combinedHedgePnL = overPnL + underPnL
//
//   - combined > 0 → PROFITABLE hedge: NO recovery for either leg.
//   - combined < 0 → NEGATIVE hedge: ONLY the losing leg(s) advance
//     through the user-configured money-management system.
//   - combined === 0 → break-even: no progression, streaks break.
//
// With the default barriers (Over 5 / Under 4) the digits 4 and 5 make
// BOTH legs lose; any other digit makes exactly one leg win. The matrix
// above handles every payout combination without special-casing.
export interface OverUnderHedgeLegSessions {
    over: SessionState;
    under: SessionState;
}

export interface OverUnderHedgeDecision {
    overSession: SessionState;
    underSession: SessionState;
    combinedPnl: number;
    outcome: RiseFallHedgeOutcome;
    /** True when the Over leg lost under a negative hedge and must advance its money-management progression. */
    overRecovery: boolean;
    /** True when the Under leg lost under a negative hedge and must advance its money-management progression. */
    underRecovery: boolean;
}

/**
 * Fresh per-leg sessions for a new Over + Under hedging run — the exact
 * same base-stake computation the Rise + Fall hedge legs use (respects
 * fixed vs % of balance stake modes).
 */
export function createOverUnderHedgeLegSessions(
    config: ContractTypeConfig,
    currentBalance: number
): OverUnderHedgeLegSessions {
    const legs = createRiseFallHedgeLegSessions(config, currentBalance);
    return { over: legs.rise, under: legs.fall };
}

/**
 * Stake for one leg of the next Over + Under hedge — identical
 * resolution to the Rise + Fall hedge legs (percentage-of-balance
 * without money management reads the live balance; every other mode
 * uses the leg's own tracked stake state).
 */
export function getOverUnderHedgeLegStake(
    config: ContractTypeConfig,
    legSession: SessionState,
    currentBalance: number
): number {
    return getRiseFallHedgeLegStake(config, legSession, currentBalance);
}

/**
 * The Over + Under hedge decision matrix. Called ONLY after BOTH legs
 * of the hedge cycle have settled with their actual broker-reported
 * P&Ls. Delegates to processRiseFallHedgeResult — the single source of
 * truth for the two-legged combined-PnL matrix — mapping Over→Rise and
 * Under→Fall, so the two hedge features can never drift apart.
 */
export function processOverUnderHedgeResult(
    overProfit: number,
    underProfit: number,
    config: ContractTypeConfig,
    previousLegs: OverUnderHedgeLegSessions,
    currentBalance = 0
): OverUnderHedgeDecision {
    const decision = processRiseFallHedgeResult(
        overProfit,
        underProfit,
        config,
        { rise: previousLegs.over, fall: previousLegs.under },
        currentBalance
    );
    return {
        overSession: decision.riseSession,
        underSession: decision.fallSession,
        combinedPnl: decision.combinedPnl,
        outcome: decision.outcome,
        overRecovery: decision.riseRecovery,
        underRecovery: decision.fallRecovery,
    };
}

/**
 * Single auditable journal line for a settled Over + Under hedge —
 * the Over/Under sibling of formatRiseFallHedgeLog.
 */
export function formatOverUnderHedgeLog(
    overProfit: number,
    underProfit: number,
    decision: OverUnderHedgeDecision
): string {
    const legResult = (profit: number): string => (profit > 0 ? 'WIN' : profit < 0 ? 'LOSS' : 'DRAW');
    const signed = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
    const recovery =
        decision.overRecovery && decision.underRecovery
            ? 'OVER + UNDER'
            : decision.overRecovery
              ? 'OVER ONLY'
              : decision.underRecovery
                ? 'UNDER ONLY'
                : 'NONE';
    const result =
        decision.outcome === 'PROFITABLE'
            ? 'PROFITABLE HEDGE'
            : decision.outcome === 'BREAK_EVEN'
              ? 'BREAK-EVEN HEDGE'
              : 'NEGATIVE HEDGE';
    return `Over + Under Hedge — Over: ${legResult(overProfit)} (${signed(overProfit)}) | Under: ${legResult(underProfit)} (${signed(underProfit)}) | Combined P&L: ${signed(decision.combinedPnl)} | Result: ${result} | Recovery: ${recovery}`;
}

// ───────────── Core: Even + Odd hedge → per-leg MM ─────────────
//
// An Even + Odd hedge is ONE cycle with TWO legs (DIGITEVEN +
// DIGITODD) bought together at the same entry spot — NO barrier and
// NO countdown, the batch fires immediately on Start. The legs settle
// independently at the broker, but the money-management decision is
// made ONLY after BOTH legs have settled, using their ACTUAL settled
// P&Ls through the exact same combined-PnL decision matrix the
// Rise + Fall hedge uses (the matrix implementation is delegated to
// processRiseFallHedgeResult so the two hedges can never diverge):
//   - combined PnL positive  → NO recovery — both legs return to
//     base, even if one leg individually lost.
//   - combined PnL negative  → ONLY the losing leg(s) advance
//     through the user-configured money-management system; the
//     winning leg stays at base.
//   - combined PnL exactly 0 → break-even policy (no progression).

export interface EvenOddHedgeLegSessions {
    even: SessionState;
    odd: SessionState;
}

export interface EvenOddHedgeDecision {
    evenSession: SessionState;
    oddSession: SessionState;
    combinedPnl: number;
    outcome: RiseFallHedgeOutcome;
    /** True when the Even leg lost under a negative hedge and must advance its money-management progression. */
    evenRecovery: boolean;
    /** True when the Odd leg lost under a negative hedge and must advance its money-management progression. */
    oddRecovery: boolean;
}

/**
 * Fresh per-leg sessions for a new Even + Odd hedging run. Each leg
 * starts at the base stake computed by the existing money-management
 * engine — identical construction to the Rise + Fall hedge legs.
 */
export function createEvenOddHedgeLegSessions(
    config: ContractTypeConfig,
    currentBalance: number
): EvenOddHedgeLegSessions {
    const legs = createRiseFallHedgeLegSessions(config, currentBalance);
    return { even: legs.rise, odd: legs.fall };
}

/**
 * Stake for one leg of the next Even + Odd hedge — identical
 * resolution to the Rise + Fall hedge legs (percentage-of-balance
 * without money management reads the live balance; every other mode
 * uses the leg's own tracked stake state).
 */
export function getEvenOddHedgeLegStake(
    config: ContractTypeConfig,
    legSession: SessionState,
    currentBalance: number
): number {
    return getRiseFallHedgeLegStake(config, legSession, currentBalance);
}

/**
 * The Even + Odd hedge decision matrix. Called ONLY after BOTH legs
 * of the hedge cycle have settled with their actual broker-reported
 * P&Ls. Delegates to processRiseFallHedgeResult — the single source of
 * truth for the two-legged combined-PnL matrix — mapping Even→Rise and
 * Odd→Fall, so the hedge features can never drift apart.
 */
export function processEvenOddHedgeResult(
    evenProfit: number,
    oddProfit: number,
    config: ContractTypeConfig,
    previousLegs: EvenOddHedgeLegSessions,
    currentBalance = 0
): EvenOddHedgeDecision {
    const decision = processRiseFallHedgeResult(
        evenProfit,
        oddProfit,
        config,
        { rise: previousLegs.even, fall: previousLegs.odd },
        currentBalance
    );
    return {
        evenSession: decision.riseSession,
        oddSession: decision.fallSession,
        combinedPnl: decision.combinedPnl,
        outcome: decision.outcome,
        evenRecovery: decision.riseRecovery,
        oddRecovery: decision.fallRecovery,
    };
}

/**
 * Single auditable journal line for a settled Even + Odd hedge —
 * the Even/Odd sibling of formatRiseFallHedgeLog.
 */
export function formatEvenOddHedgeLog(evenProfit: number, oddProfit: number, decision: EvenOddHedgeDecision): string {
    const legResult = (profit: number): string => (profit > 0 ? 'WIN' : profit < 0 ? 'LOSS' : 'DRAW');
    const signed = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
    const recovery =
        decision.evenRecovery && decision.oddRecovery
            ? 'EVEN + ODD'
            : decision.evenRecovery
              ? 'EVEN ONLY'
              : decision.oddRecovery
                ? 'ODD ONLY'
                : 'NONE';
    const result =
        decision.outcome === 'PROFITABLE'
            ? 'PROFITABLE HEDGE'
            : decision.outcome === 'BREAK_EVEN'
              ? 'BREAK-EVEN HEDGE'
              : 'NEGATIVE HEDGE';
    return `Even + Odd Hedge — Even: ${legResult(evenProfit)} (${signed(evenProfit)}) | Odd: ${legResult(oddProfit)} (${signed(oddProfit)}) | Combined P&L: ${signed(decision.combinedPnl)} | Result: ${result} | Recovery: ${recovery}`;
}

// ───────────── Entry Trigger: Digit Barrier Count ─────────────

export interface BarrierCountTriggerSettings {
    required: number;
    matchMode: BarrierCountMatchMode;
    direction: BarrierCountDirection;
    barrier: number;
}

export interface BarrierCountEvaluation {
    matched: boolean;
    qualifyingCount: number;
}

/**
 * Length of the trailing run of consecutive digits sitting strictly
 * above/below the barrier. The barrier digit itself never qualifies for
 * either direction, so it always terminates a run.
 */
export function getTrailingBarrierRunLength(
    digits: number[],
    direction: BarrierCountDirection,
    barrier: number
): number {
    const qualifies = (digit: number): boolean => (direction === 'above' ? digit > barrier : digit < barrier);
    let run = 0;
    for (let index = digits.length - 1; index >= 0 && qualifies(digits[index]); index -= 1) {
        run += 1;
    }
    return run;
}

/**
 * Digit Barrier Count entry trigger.
 *
 * Tracks the live run of consecutive qualifying digits in the existing digit
 * stream and answers one question per tick:
 * "Has the configured ABOVE/BELOW count condition qualified for entry?"
 *
 * matchMode 'exact'   → qualifies on the tick the ongoing run reaches the
 *                       user's exact configured threshold.
 * matchMode 'or_more' → reaching the threshold only arms the trigger; it
 *                       qualifies when that same run breaks out of the
 *                       barrier condition and the completed run length is
 *                       greater than or equal to the threshold. The breakout
 *                       digit itself never counts toward the run.
 *
 * Qualification is evaluated purely from the digit stream, so each completed
 * sequence can produce at most one trigger event and the next qualification
 * requires a fresh qualifying run.
 */
export function checkBarrierCountCondition(
    digits: number[],
    settings: BarrierCountTriggerSettings
): BarrierCountEvaluation {
    const required = Math.max(1, Math.floor(settings.required || 1));
    if (!digits.length) return { matched: false, qualifyingCount: 0 };

    if (settings.matchMode === 'exact') {
        const runLength = getTrailingBarrierRunLength(digits, settings.direction, settings.barrier);
        return { matched: runLength === required, qualifyingCount: runLength };
    }

    // 'or_more': an ongoing run never qualifies — only a completed (broken-out) one can.
    const latestDigit = digits[digits.length - 1];
    const latestQualifies =
        settings.direction === 'above' ? latestDigit > settings.barrier : latestDigit < settings.barrier;
    if (latestQualifies) {
        return {
            matched: false,
            qualifyingCount: getTrailingBarrierRunLength(digits, settings.direction, settings.barrier),
        };
    }
    const completedRun = getTrailingBarrierRunLength(digits.slice(0, -1), settings.direction, settings.barrier);
    return { matched: completedRun >= required, qualifyingCount: completedRun };
}

// ───────────── Entry Condition: Digit Distribution Analysis ─────────────

/**
 * Compute digit counts (0–9) from the last N digits.
 * Returns array of 10 counts.
 */
export function computeDigitCounts(digits: number[], windowSize: number): number[] {
    const counts = new Array(10).fill(0) as number[];
    const relevant = digits.slice(-windowSize);
    for (const d of relevant) {
        if (d >= 0 && d <= 9) counts[d]++;
    }
    return counts;
}

/**
 * Sort digits by count ascending, return [{digit, count}, ...] least-first.
 */
function rankDigitsByCount(counts: number[]): { digit: number; count: number }[] {
    const ranked = counts.map((count, digit) => ({ digit, count }));
    ranked.sort((a, b) => a.count - b.count || a.digit - b.digit);
    return ranked;
}

/**
 * Check "second least → least" condition.
 *
 * Tracks the previous second-least digit and its baseline percentage. The
 * condition fires once that same digit becomes least and its share of the
 * rolling distribution has fallen by at least two percentage points.
 *
 * Returns the trigger state, barrier digit, and next tracking snapshot.
 */
export function checkSecondLeastToLeastCondition(
    digits: number[],
    windowSize: number,
    prevSnapshot: DigitDistributionSnapshot | null
): { triggered: boolean; barrier: number; newSnapshot: DigitDistributionSnapshot } {
    const counts = computeDigitCounts(digits, windowSize);
    const ranked = rankDigitsByCount(counts);
    const sampleSize = Math.min(Math.max(0, windowSize), digits.length);

    const makeSnapshot = (trackedDigit: number, trackedPercentage: number): DigitDistributionSnapshot => ({
        counts,
        sampleSize,
        trackedDigit,
        trackedPercentage,
    });

    if (ranked.length < 2 || sampleSize === 0) {
        return { triggered: false, barrier: 0, newSnapshot: makeSnapshot(0, 0) };
    }

    const secondLeast = ranked[1];
    const secondLeastPercentage = (secondLeast.count / sampleSize) * 100;

    if (!prevSnapshot || prevSnapshot.sampleSize === 0) {
        return {
            triggered: false,
            barrier: 0,
            newSnapshot: makeSnapshot(secondLeast.digit, secondLeastPercentage),
        };
    }

    const trackedDigit = prevSnapshot.trackedDigit;
    const trackedCount = counts[trackedDigit] ?? 0;
    const trackedPercentage = (trackedCount / sampleSize) * 100;
    const minimumCount = ranked[0].count;
    const isNowLeast = trackedCount === minimumCount;
    const percentageDrop = prevSnapshot.trackedPercentage - trackedPercentage;

    if (isNowLeast && percentageDrop >= 2) {
        return {
            triggered: true,
            barrier: trackedDigit,
            newSnapshot: makeSnapshot(secondLeast.digit, secondLeastPercentage),
        };
    }

    const trackedRank = ranked.findIndex(item => item.digit === trackedDigit);
    if (trackedRank > 1) {
        return {
            triggered: false,
            barrier: 0,
            newSnapshot: makeSnapshot(secondLeast.digit, secondLeastPercentage),
        };
    }

    return {
        triggered: false,
        barrier: 0,
        newSnapshot: makeSnapshot(trackedDigit, prevSnapshot.trackedPercentage),
    };
}

export function isPurchaseBlocked(isInFlight: boolean, speed: TickSpeed, isWaitingForSettlement: boolean): boolean {
    return isInFlight || (speed !== 'fast' && isWaitingForSettlement);
}

/** The Deriv buy endpoint's explicit rejection for a proposal id it no
 * longer knows — the quote expired or was superseded between proposal and
 * buy (tick-contract quotes are short-lived). Matches the server message
 * ("Unknown contract proposal.") and the camelCase error code
 * (UnknownContractProposal) regardless of any wrapper prefix. */
export function isUnknownContractProposalError(message: string): boolean {
    return message.replace(/\s+/g, '').toLowerCase().includes('unknowncontractproposal');
}

/** The Deriv proposal endpoint's rejection for a contract whose current
 * quote pays out no more than the stake ("This contract offers no
 * return.") — the digit distribution is skewed far enough that the house
 * edge consumes the entire expected payout at this instant. A MARKET-ODDS
 * condition, not an account or request defect: the same contract can
 * quote normally again as soon as the distribution shifts. Matches the
 * server message regardless of any wrapper prefix or punctuation. */
export function isNoReturnProposalError(message: string): boolean {
    return message.replace(/\s+/g, ' ').toLowerCase().includes('offers no return');
}

export function shouldRetryPurchaseAttempt(error: string): boolean {
    return (
        error.startsWith('Proposal failed:') ||
        error.startsWith('Proposal rejected:') ||
        error === 'No proposal response' ||
        error === 'No proposal ID received' ||
        // An EXPLICIT buy rejection naming the proposal id as unknown comes
        // from an answered API call — no contract was created — so re-purchasing
        // from a fresh proposal can never duplicate one. Network-ambiguous buy
        // failures ('Buy failed: …') deliberately stay non-retryable.
        (error.startsWith('Buy rejected:') && isUnknownContractProposalError(error))
    );
}

/**
 * Return open synthetic-market candidates. Exact Matches/Differs support is
 * verified asynchronously by discoverDigitMarkets() using contracts_for.
 */
function filterDigitMarketCandidates(
    symbols: Array<Record<string, unknown>>
): { symbol: string; display_name: string }[] {
    return symbols
        .filter(
            (s: any) =>
                s.symbol &&
                typeof s.symbol === 'string' &&
                (s.market === 'synthetic_index' || s.market_display_name === 'Derived') &&
                s.exchange_is_open !== 0
        )
        .map((s: any) => ({
            symbol: s.symbol,
            display_name: s.display_name || s.symbol,
        }));
}

export function getDigitMarkets(): { symbol: string; display_name: string }[] {
    const symbols = (api_base?.active_symbols as Array<Record<string, unknown>>) || [];
    return filterDigitMarketCandidates(symbols);
}

let digitMarketsCacheKey = '';
let digitMarketsCache: { symbol: string; display_name: string }[] = [];
let digitMarketsPromise: Promise<{ symbol: string; display_name: string }[]> | null = null;
const marketContractTypesCache = new Map<string, string[]>();
const marketContractTypesCachedAt = new Map<string, number>();
// An EMPTY contracts_for result is cached only briefly: discovery tools
// keep their API-call budgeting (no hammering a throttled bootstrap),
// while a transient failure can never exclude a market FOREVER — the
// silent no-purchase regression this window removes.
const MARKET_CONTRACT_TYPES_NEGATIVE_TTL_MS = 15_000;
const marketContractTypesPromises = new Map<string, Promise<string[]>>();

// Exported for the new contract families' availability discovery
// (Live Barrier Updates cards + Start gating query contracts_for).
export async function getMarketContractTypes(symbol: string): Promise<string[]> {
    const cached = marketContractTypesCache.get(symbol);
    if (cached) {
        // Confirmed lists persist; EMPTY results expire after the short
        // negative window so the next caller retries the market.
        if (
            cached.length ||
            Date.now() - (marketContractTypesCachedAt.get(symbol) ?? 0) <= MARKET_CONTRACT_TYPES_NEGATIVE_TTL_MS
        ) {
            return cached;
        }
    }
    const pending = marketContractTypesPromises.get(symbol);
    if (pending) return pending;

    const request = (async () => {
        try {
            const response: any = await api_base.api?.send({ contracts_for: symbol });
            const contractTypes = Array.from(
                new Set<string>(
                    (response?.contracts_for?.available ?? [])
                        .map((contract: any) => String(contract?.contract_type || ''))
                        .filter(Boolean)
                )
            );
            marketContractTypesCache.set(symbol, contractTypes);
            marketContractTypesCachedAt.set(symbol, Date.now());
            return contractTypes;
        } catch {
            return [];
        } finally {
            marketContractTypesPromises.delete(symbol);
        }
    })();

    marketContractTypesPromises.set(symbol, request);
    return request;
}

async function resolveMarketCandidates(): Promise<{ symbol: string; display_name: string }[]> {
    if (!api_base?.api) return getDigitMarkets();
    if (!api_base.active_symbols?.length && api_base.active_symbols_promise) {
        try {
            await api_base.active_symbols_promise;
        } catch {
            /* use any available symbols */
        }
    }

    let candidates = getDigitMarkets();
    if (!candidates.length) {
        try {
            const response: any = await api_base.api.send({ active_symbols: 'brief' });
            candidates = filterDigitMarketCandidates(response?.active_symbols ?? []);
        } catch {
            /* return an empty supported-market list */
        }
    }
    return candidates;
}

export async function discoverDigitMarkets(): Promise<{ symbol: string; display_name: string }[]> {
    const candidates = await resolveMarketCandidates();
    const cacheKey = candidates
        .map(market => market.symbol)
        .sort()
        .join('|');
    if (cacheKey === digitMarketsCacheKey && digitMarketsCache.length) return digitMarketsCache;
    if (digitMarketsPromise && cacheKey === digitMarketsCacheKey) return digitMarketsPromise;

    digitMarketsCacheKey = cacheKey;
    digitMarketsPromise = (async () => {
        const supported: { symbol: string; display_name: string }[] = [];
        const concurrency = 6;

        for (let index = 0; index < candidates.length; index += concurrency) {
            const batch = candidates.slice(index, index + concurrency);
            const results = await Promise.all(
                batch.map(async market => {
                    const types = new Set(await getMarketContractTypes(market.symbol));
                    return types.has('DIGITMATCH') && types.has('DIGITDIFF') ? market : null;
                })
            );
            supported.push(
                ...results.filter((market): market is { symbol: string; display_name: string } => Boolean(market))
            );
        }

        digitMarketsCache = supported;
        return supported;
    })();

    try {
        return await digitMarketsPromise;
    } finally {
        digitMarketsPromise = null;
    }
}

const roundStake = (stake: number): number => Math.round((stake + Number.EPSILON) * 100) / 100;

export async function discoverStrategyMarkets(actions: PredictionSide[]): Promise<StrategyMarketSupport[]> {
    const requiredTypes = new Set(actions.map(getDerivContractType));
    if (!requiredTypes.size) return [];
    const candidates = await resolveMarketCandidates();
    const supported: StrategyMarketSupport[] = [];
    const concurrency = 4;

    for (let index = 0; index < candidates.length; index += concurrency) {
        const batch = candidates.slice(index, index + concurrency);
        const results = await Promise.all(
            batch.map(async market => {
                const contractTypes = await getMarketContractTypes(market.symbol);
                return contractTypes.some(contractType => requiredTypes.has(contractType))
                    ? { ...market, contractTypes }
                    : null;
            })
        );
        supported.push(...results.filter((market): market is StrategyMarketSupport => Boolean(market)));
    }

    return supported;
}

export function getLastDigitForSymbol(quote: number | string, symbol: string): number | null {
    const numericQuote = Number(quote);
    if (!Number.isFinite(numericQuote)) return null;
    const decimalPlaces = Number((api_base?.pip_sizes as Record<string, number>)?.[symbol]);
    const precision = Number.isInteger(decimalPlaces) && decimalPlaces >= 0 ? decimalPlaces : 2;
    const digit = Number(numericQuote.toFixed(precision).slice(-1));
    return Number.isInteger(digit) ? digit : null;
}

let highLowTickMarketsCacheKey = '';
let highLowTickMarketsCache: { symbol: string; display_name: string }[] = [];
let highLowTickMarketsPromise: Promise<{ symbol: string; display_name: string }[]> | null = null;

/**
 * Discover every market that currently supports the High/Low Tick contract
 * (TICKHIGH / TICKLOW), per the live `contracts_for` metadata. Reuses the
 * shared `resolveMarketCandidates` + `getMarketContractTypes` cache — no
 * second contract-metadata cache is created. The Deriv metadata is the
 * source of truth: markets that do not report TICKHIGH/TICKLOW support are
 * excluded and must not be presented as tradable for this contract.
 */
export async function discoverHighLowTickMarkets(): Promise<{ symbol: string; display_name: string }[]> {
    const candidates = await resolveMarketCandidates();
    const cacheKey = candidates
        .map(market => market.symbol)
        .sort()
        .join('|');
    if (cacheKey === highLowTickMarketsCacheKey && highLowTickMarketsCache.length) return highLowTickMarketsCache;
    if (highLowTickMarketsPromise && cacheKey === highLowTickMarketsCacheKey) return highLowTickMarketsPromise;

    highLowTickMarketsCacheKey = cacheKey;
    highLowTickMarketsPromise = (async () => {
        const supported: { symbol: string; display_name: string }[] = [];
        const concurrency = 6;

        for (let index = 0; index < candidates.length; index += concurrency) {
            const batch = candidates.slice(index, index + concurrency);
            const results = await Promise.all(
                batch.map(async market => {
                    const types = new Set(await getMarketContractTypes(market.symbol));
                    return types.has('TICKHIGH') || types.has('TICKLOW') ? market : null;
                })
            );
            supported.push(
                ...results.filter((market): market is { symbol: string; display_name: string } => Boolean(market))
            );
        }

        highLowTickMarketsCache = supported;
        return supported;
    })();

    try {
        return await highLowTickMarketsPromise;
    } finally {
        highLowTickMarketsPromise = null;
    }
}

// ───────────── Core: Purchase a digit contract ─────────────
// Uses the standard proposal → buy flow (same as normal bots) for reliability.
// Direct parameter buying can fail for certain contract_type + duration combos.
export interface DigitContractPurchaseParams {
    symbol: string;
    currency: string;
    stake: number;
    contractType: string;
    barrier?: number;
    duration: number;
    durationUnit?: DurationUnit;
    /** [High/Low Tick only] The future tick position (1-based) predicted to hold the highest (TICKHIGH) or lowest (TICKLOW) value. */
    selectedTick?: number;
    /** [New contract families only] Verified contract-specific extras (barrier offsets, multiplier, limit order, cancellation). */
    newContractExtras?: NewContractTradeExtras;
}

export interface DigitContractPurchaseResult {
    contract_id: string;
    buy_price: number;
    payout: number;
    balance_after: number;
    buy_time?: number;
    transaction_ids?: { buy: number };
    error?: string;
}

export interface PurchaseExecutionControl {
    shouldContinue?: () => boolean;
    signal?: AbortSignal;
    /**
     * Purchase from the pre-warmed SUBSCRIBED proposal stream instead of a
     * fresh `proposal: 1` round trip. The stream is keyed by the exact
     * purchase shape and re-published by Deriv on every tick, so the buy
     * goes out the moment the decision to purchase is made — no avoidable
     * proposal latency. A cold purchase requests one fresh quote immediately;
     * its stream is warmed only after acceptance, outside the buy path.
     * Quote reads never submit purchases themselves.
     */
    useHotProposal?: boolean;
}

export function isPurchaseExecutionActive(control: PurchaseExecutionControl = {}): boolean {
    if (control.signal?.aborted) return false;
    if (!control.shouldContinue) return true;
    try {
        return control.shouldContinue();
    } catch {
        return false;
    }
}

export function waitForPurchaseRetry(delay: number, control: PurchaseExecutionControl = {}): Promise<boolean> {
    if (!isPurchaseExecutionActive(control)) return Promise.resolve(false);
    return new Promise(resolve => {
        let settled = false;
        const finish = (active: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            control.signal?.removeEventListener('abort', onAbort);
            resolve(active);
        };
        const onAbort = () => finish(false);
        const timer = setTimeout(() => finish(isPurchaseExecutionActive(control)), Math.max(0, delay));
        control.signal?.addEventListener('abort', onAbort, { once: true });
    });
}

type HotProposal = {
    id: string;
    askPrice: number;
    /** Local publish time. Tick-contract quotes are short-lived — a push
     * older than the freshness window below carries an id that is already
     * dead server-side, and buying it is rejected as an unknown contract
     * proposal. */
    publishedAt: number;
};

type HotProposalStream = {
    latest: HotProposal | null;
    lastConsumedId: string | null;
    subscriptionId: string | null;
    messageSubscription: { unsubscribe?: () => void } | null;
    initializing: Promise<HotProposal | null> | null;
    waiters: Set<(proposal: HotProposal | null) => void>;
    /** Last time this stream's proposal was requested — drives the bounded-growth eviction below. */
    lastUsedAt: number;
};

const hotProposalStreams = new Map<string, HotProposalStream>();

/**
 * How old a pushed hot proposal may be when it is served. Deriv
 * re-publishes the subscribed proposal on every tick and retires the
 * previous quote quickly — buying an id from an older push is rejected
 * with "Unknown contract proposal". The window covers the tick cadence of
 * every digit-tradeable market (1–2 s) with margin, so a healthy stream
 * still serves its latest push instantly; anything older is treated as
 * consumed and the purchase falls through to a fresh request immediately.
 */
const HOT_PROPOSAL_MAX_AGE_MS = 2500;

/**
 * Upper bound on simultaneously live hot-proposal streams. Each distinct
 * purchase shape (symbol/stake/barrier/...) owns one subscribed stream; a
 * money-management progression walks through different stakes, so without
 * a bound the streams of superseded stakes would keep receiving a
 * proposal push on every tick until the next Start clears them. Evicting
 * the least-recently-used streams keeps the subscription set small while
 * never disturbing the active back-to-back keys (e.g. the two legs of a
 * hedge batch, or the current stake the bot is firing from).
 */
const HOT_PROPOSAL_STREAM_LIMIT = 8;

const evictStaleHotProposalStreams = (protectedKeys: Set<string>): void => {
    if (hotProposalStreams.size <= HOT_PROPOSAL_STREAM_LIMIT) return;
    const candidates = [...hotProposalStreams.entries()]
        .filter(([key]) => !protectedKeys.has(key))
        .sort(([, a], [, b]) => a.lastUsedAt - b.lastUsedAt);
    let toEvict = hotProposalStreams.size - HOT_PROPOSAL_STREAM_LIMIT;
    for (const [key, stream] of candidates) {
        if (toEvict <= 0) break;
        hotProposalStreams.delete(key);
        toEvict -= 1;
        // Resolving the waiters with null routes those purchases through
        // the existing fresh-request fallback — an evicted stream never
        // fails a purchase, it only loses its pre-warmed proposal.
        stream.waiters.forEach(resolve => resolve(null));
        stream.waiters.clear();
        stream.messageSubscription?.unsubscribe?.();
        if (stream.subscriptionId && api_base?.api) {
            try {
                api_base.api.send({ forget: stream.subscriptionId });
            } catch {
                /* best-effort */
            }
        }
    }
};

export function getHotProposalKey(params: DigitContractPurchaseParams): string {
    return [
        params.symbol,
        params.currency,
        params.stake.toFixed(2),
        params.contractType,
        params.barrier ?? '',
        params.duration,
        params.durationUnit || 't',
        params.selectedTick ?? '',
        // New contract families: distinct offsets / multiplier / limit
        // order / cancellation must never share a pre-warmed stream.
        params.newContractExtras?.barrierOffsets?.barrier ?? '',
        params.newContractExtras?.barrierOffsets?.barrier2 ?? '',
        params.newContractExtras?.multiplier ?? '',
        params.newContractExtras?.limitOrder ? JSON.stringify(params.newContractExtras.limitOrder) : '',
        params.newContractExtras?.cancellation ?? '',
        // Accumulators: distinct growth rates / take-profits must never
        // share a pre-warmed proposal stream.
        params.newContractExtras?.growthRate ?? '',
    ].join('|');
}

function makeProposalRequest(params: DigitContractPurchaseParams, subscribe = false): Record<string, unknown> {
    // New contract families build their exact request through the
    // verified catalog (barrier/barrier2 offsets, multiplier, limit
    // order, cancellation, and duration omission for multipliers).
    // Every pre-existing contract type keeps the byte-identical request
    // shape below.
    if (isNewContractDerivType(params.contractType) && params.newContractExtras) {
        const side = getSideForDerivType(params.contractType);
        if (side) {
            return buildNewContractProposalRequest(
                {
                    symbol: params.symbol,
                    currency: params.currency,
                    stake: params.stake,
                    side,
                    duration: params.duration,
                    durationUnit: params.durationUnit || 't',
                    extras: params.newContractExtras,
                },
                subscribe
            );
        }
    }
    const proposalReq: Record<string, unknown> = {
        proposal: 1,
        amount: params.stake,
        basis: 'stake',
        contract_type: params.contractType,
        currency: params.currency,
        duration: params.duration,
        duration_unit: params.durationUnit || 't',
        symbol: params.symbol,
    };
    if (NEEDS_BARRIER.has(params.contractType) && params.barrier !== undefined) {
        proposalReq.barrier = String(params.barrier);
    }
    // High/Low Tick (TICKHIGH / TICKLOW): send the selected tick position
    // and the current-API underlying symbol field. The Deriv options API
    // (developers.deriv.com) names the market field `underlying_symbol` and
    // rejects requests that also carry `symbol` ("Properties not allowed:
    // symbol"), so `symbol` is removed for these contract types only. The
    // shared compat layer maps `underlying_symbol` back to `symbol` on
    // legacy sockets, keeping every other request byte-identical.
    if (isHighLowTickDerivType(params.contractType)) {
        proposalReq.underlying_symbol = params.symbol;
        delete proposalReq.symbol;
        if (params.selectedTick !== undefined) {
            proposalReq.selected_tick = params.selectedTick;
        }
    }
    if (subscribe) proposalReq.subscribe = 1;
    return proposalReq;
}

function normalizeProposal(response: any, fallbackStake: number): HotProposal | null {
    const id = String(response?.proposal?.id || '');
    if (!id) return null;
    return {
        id,
        askPrice: parseFloat(response?.proposal?.ask_price) || fallbackStake,
        publishedAt: Date.now(),
    };
}

function publishHotProposal(stream: HotProposalStream, proposal: HotProposal | null) {
    if (proposal) stream.latest = proposal;
    if (!proposal || proposal.id === stream.lastConsumedId) return;
    const waiters = [...stream.waiters];
    stream.waiters.clear();
    waiters.forEach(resolve => resolve(proposal));
}

async function initializeHotProposalStream(
    params: DigitContractPurchaseParams,
    stream: HotProposalStream
): Promise<HotProposal | null> {
    if (!api_base?.api) return null;
    const subscriptionApi = api_base.api;
    const response: any = await subscriptionApi.send(makeProposalRequest(params, true));
    if (response?.error) return null;
    // Stop, eviction, or reconnect may finish before this acknowledgment.
    // Never resurrect its listener or apply its quote to a replacement stream.
    if (hotProposalStreams.get(getHotProposalKey(params)) !== stream || subscriptionApi !== api_base?.api) {
        if (response?.subscription?.id) {
            void Promise.resolve(subscriptionApi.send({ forget: response.subscription.id })).catch(() => undefined);
        }
        return null;
    }
    stream.subscriptionId = response?.subscription?.id ?? null;
    const initial = normalizeProposal(response, params.stake);
    publishHotProposal(stream, initial);
    stream.messageSubscription =
        subscriptionApi.onMessage?.()?.subscribe(({ data }: { data: any }) => {
            if (data?.msg_type !== 'proposal' || !data?.proposal) return;
            if (stream.subscriptionId && data?.subscription?.id !== stream.subscriptionId) return;
            publishHotProposal(stream, normalizeProposal(data, params.stake));
        }) ?? null;
    return initial;
}

/** Re-arm a hot proposal stream whose pushes have gone quiet (e.g. after a
 * socket reconnect the old subscription id is dead and no new proposal
 * would ever arrive, pinning every future purchase to the fresh-request
 * fallback). The dead subscription is forgotten and a fresh subscribed
 * stream opens in the background — the purchase that noticed the staleness
 * continues through its own fresh-request fallback meanwhile. */
function rearmQuietHotProposalStream(stream: HotProposalStream, params: DigitContractPurchaseParams): void {
    if (stream.initializing) return;
    const deadSubscriptionId = stream.subscriptionId;
    stream.subscriptionId = null;
    stream.latest = null;
    stream.messageSubscription?.unsubscribe?.();
    stream.messageSubscription = null;
    if (deadSubscriptionId && api_base?.api) {
        try {
            api_base.api.send({ forget: deadSubscriptionId });
        } catch {
            /* best-effort */
        }
    }
    stream.initializing = initializeHotProposalStream(params, stream)
        .catch(() => null)
        .finally(() => {
            if (stream) stream.initializing = null;
        });
}

function primeHotProposalStream(params: DigitContractPurchaseParams): void {
    const key = getHotProposalKey(params);
    let stream = hotProposalStreams.get(key);
    if (!stream) {
        stream = {
            latest: null,
            lastConsumedId: null,
            subscriptionId: null,
            messageSubscription: null,
            initializing: null,
            waiters: new Set(),
            lastUsedAt: Date.now(),
        };
        hotProposalStreams.set(key, stream);
        // A brand-new key may push the live set past the bound — evict the
        // stalest streams, never the ones this call protects (its own key).
        evictStaleHotProposalStreams(new Set([key]));
    }
    stream.lastUsedAt = Date.now();
    if (!stream.initializing && !stream.subscriptionId) {
        stream.initializing = initializeHotProposalStream(params, stream)
            .catch(() => null)
            .finally(() => {
                if (stream) stream.initializing = null;
            });
    }
}

async function takeHotProposal(params: DigitContractPurchaseParams): Promise<HotProposal | null> {
    const stream = hotProposalStreams.get(getHotProposalKey(params));
    // Never open or await a subscription on the critical purchase path.
    // A cold/initializing cache is a miss, not a second competing quote read.
    if (!stream) return null;
    stream.lastUsedAt = Date.now();
    if (stream.latest && stream.latest.id !== stream.lastConsumedId) {
        if (Date.now() - stream.latest.publishedAt <= HOT_PROPOSAL_MAX_AGE_MS) {
            stream.lastConsumedId = stream.latest.id;
            return stream.latest;
        }
        // The last push is older than the freshness window — its quote has
        // been superseded server-side and buying it would be rejected as an
        // unknown contract proposal. Consume it silently (never re-served),
        // re-arm the quiet stream in the background, and let this purchase
        // continue through the fresh-request fallback below.
        stream.lastConsumedId = stream.latest.id;
        rearmQuietHotProposalStream(stream, params);
    }
    return null;
}

export function clearHotProposalSubscriptions(): void {
    hotProposalStreams.forEach(stream => {
        stream.waiters.forEach(resolve => resolve(null));
        stream.waiters.clear();
        stream.messageSubscription?.unsubscribe?.();
        if (stream.subscriptionId && api_base?.api) {
            try {
                api_base.api.send({ forget: stream.subscriptionId });
            } catch {
                /* best-effort */
            }
        }
    });
    hotProposalStreams.clear();
}

// ───────────── Copy trading replication trigger ─────────────
// Every accepted purchase in the Trading Lab (manual, automated and hedge
// legs) must notify the copy trading service so the trade mirrors to every
// authorized copier. Mirroring is strictly fire-and-forget: it can never
// slow down, block, or fail a purchase.
/** Contract parameters for the mirror = the exact accepted proposal shape
 * without the proposal/subscribe envelope keys. High/Low Tick requests
 * already carry `underlying_symbol`, new families already carry their
 * barrier/multiplier extras — the server whitelist accepts every field. */
const toCopyTradingParameters = (proposalRequest: Record<string, unknown>): Record<string, unknown> => {
    const { proposal: _proposal, subscribe: _subscribe, ...parameters } = proposalRequest;
    return parameters;
};

/** Keep quoted Lab buys on the trader's direct WebSocket connection. */
const sendLabPurchase = (request: Record<string, unknown>, api = api_base.api) => {
    const direct = (api as unknown as { sendLabPurchase?: (request: Record<string, unknown>) => Promise<unknown> })
        .sendLabPurchase;
    return direct ? direct.call(api, request) : api.send(request);
};

const dispatchCopyTradeMirroring = (contractParameters: Record<string, unknown>, sourceTransactionId: string): void => {
    try {
        if (!contractParameters || !sourceTransactionId) return;
        void import('@/services/copy-trading-service')
            .then(({ notifyCopyTradingPurchase }) =>
                notifyCopyTradingPurchase(contractParameters, sourceTransactionId, { independentTrader: true })
            )
            .catch(() => undefined);
    } catch {
        // Copy mirroring must never disturb trade execution.
    }
};

/** Fire-and-forget abort of a mirror dispatch whose own purchase did NOT
 * execute (the buy was rejected or the connection failed). Idempotent,
 * never re-buys anything, and never disturbs the trader's error handling:
 * fan-out pages that already executed at Deriv are reported honestly by
 * the server instead of being silently reversed. */
const abortCopyTradeMirroring = (sourceTransactionId: string): void => {
    try {
        if (!sourceTransactionId) return;
        void import('@/services/copy-trading-service')
            .then(({ abortCopyTradingExecution }) => abortCopyTradingExecution(sourceTransactionId))
            .catch(() => undefined);
    } catch {
        // The abort is best-effort only.
    }
};

/** Fire-and-forget journal settlement sync, fired the instant the trader's
 * own contract settles (copied contracts settle in the same tick window).
 * The server runs one bounded, cooldown-gated reconciliation pass so
 * Won/Lost lands on every copier journal within seconds. Gated server- and
 * service-side; it can never delay, block, or fail trading. */
export const dispatchCopyTradeJournalSync = (): void => {
    try {
        void import('@/services/copy-trading-service')
            .then(({ notifyCopyTradingSettlement }) => notifyCopyTradingSettlement())
            .catch(() => undefined);
    } catch {
        // Journal sync must never disturb trade execution.
    }
};

export async function purchaseDigitContract(
    params: DigitContractPurchaseParams,
    control: PurchaseExecutionControl = {}
): Promise<DigitContractPurchaseResult | null> {
    if (!isPurchaseExecutionActive(control)) {
        return {
            contract_id: '',
            buy_price: 0,
            payout: 0,
            balance_after: 0,
            error: 'Purchase cancelled before proposal',
        };
    }
    if (!api_base?.api)
        return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: 'API not connected' };

    const purchaseApi = api_base.api;

    // ── Step 1: Get a proposal (validates availability + gets price) ──
    const proposalReq = makeProposalRequest(params);
    const purchaseTimingStartedAt = Date.now();

    let proposalId: string | undefined;
    let askPrice: number = params.stake;

    try {
        const authenticatedApi = purchaseApi as typeof purchaseApi & {
            ensureTradeAuthorization?: () => Promise<string | null>;
        };
        if (authenticatedApi.ensureTradeAuthorization) {
            const authError = await authenticatedApi.ensureTradeAuthorization();
            if (authError) return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: authError };
        }
        if (api_base.api !== purchaseApi || !isPurchaseExecutionActive(control)) {
            return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: 'Purchase cancelled before proposal' };
        }
        const proposalRequestStartedAt = Date.now();
        const hotProposal = control.useHotProposal ? await takeHotProposal(params) : null;
        if (!isPurchaseExecutionActive(control)) {
            return {
                contract_id: '',
                buy_price: 0,
                payout: 0,
                balance_after: 0,
                error: 'Purchase cancelled before proposal',
            };
        }
        let proposalResp: any;
        if (hotProposal) {
            proposalResp = { proposal: { id: hotProposal.id, ask_price: hotProposal.askPrice } };
        } else {
            proposalResp = await api_base.api.send(proposalReq);
        }
        traceExecutionTiming('proposal-received', {
            source: hotProposal ? 'hot' : 'fresh',
            contract_type: params.contractType,
            elapsedMs: Date.now() - proposalRequestStartedAt,
        });
        if (!isPurchaseExecutionActive(control)) {
            return {
                contract_id: '',
                buy_price: 0,
                payout: 0,
                balance_after: 0,
                error: 'Purchase cancelled before buy',
            };
        }
        if (proposalResp?.error) {
            const errMsg = proposalResp.error.message || proposalResp.error.code || 'Proposal rejected';
            traceExecutionTiming('purchase-failed', {
                stage: 'proposal',
                contract_type: params.contractType,
            });
            return {
                contract_id: '',
                buy_price: 0,
                payout: 0,
                balance_after: 0,
                error: `Proposal rejected: ${String(errMsg)}`,
            };
        }
        if (proposalResp?.proposal) {
            proposalId = proposalResp.proposal.id;
            askPrice = parseFloat(proposalResp.proposal.ask_price) || params.stake;
        } else {
            return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: 'No proposal response' };
        }
    } catch (e: unknown) {
        // Extract error message from various shapes: Error, DOM Event, API error object, etc.
        let details = 'Network error';
        if (e instanceof Error) {
            details = e.message || details;
        } else if (e && typeof e === 'object') {
            const obj = e as Record<string, unknown>;
            details =
                (obj.message as string) ||
                (obj.code as string) ||
                (typeof obj.error === 'object'
                    ? ((obj.error as Record<string, unknown>)?.message as string)
                    : undefined) ||
                (obj.error as string) ||
                details;
        } else if (typeof e === 'string') {
            details = e;
        }
        console.error('[DigitLab] Proposal error:', e);
        return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: `Proposal failed: ${details}` };
    }

    if (!proposalId) {
        return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: 'No proposal ID received' };
    }

    if (!isPurchaseExecutionActive(control)) {
        return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: 'Purchase cancelled before buy' };
    }

    // Prepare mirroring metadata without awaiting any copy service. Dispatch
    // only after broker acceptance; independent accounts may enter on different ticks.
    const copyParameters = toCopyTradingParameters(proposalReq);
    const copySourceId = makeCopySourceTransactionId();

    // ── Step 2: Buy using the proposal ID ──
    const buyRequest = {
        buy: proposalId,
        price: askPrice,
    };

    try {
        if (api_base.api !== purchaseApi) {
            return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: 'Deriv account changed before purchase' };
        }
        const buyRequestStartedAt = Date.now();
        let response: any = await sendLabPurchase(buyRequest, purchaseApi);
        traceExecutionTiming('buy-acknowledged', {
            accepted: String(Boolean(response?.buy)),
            contract_type: params.contractType,
            elapsedMs: Date.now() - buyRequestStartedAt,
            totalMs: Date.now() - purchaseTimingStartedAt,
        });
        if (
            response?.error &&
            isPurchaseExecutionActive(control) &&
            isUnknownContractProposalError(String(response.error.message || response.error.code || ''))
        ) {
            // The buy was EXPLICITLY rejected — an answered API call, so no
            // contract was created — and the rejection names the proposal id
            // itself as unknown: the quoted proposal expired or was superseded
            // between proposal and buy (tick-contract quotes are short-lived).
            // One immediate fresh proposal → buy recovers the purchase without
            // surfacing an operational hiccup as a fatal error; retrying can
            // never duplicate a contract because the first buy created none.
            const freshProposal: any = await api_base.api.send(proposalReq);
            if (!isPurchaseExecutionActive(control)) {
                abortCopyTradeMirroring(copySourceId);
                return {
                    contract_id: '',
                    buy_price: 0,
                    payout: 0,
                    balance_after: 0,
                    error: 'Purchase cancelled before buy',
                };
            }
            if (freshProposal?.error) {
                abortCopyTradeMirroring(copySourceId);
                return {
                    contract_id: '',
                    buy_price: 0,
                    payout: 0,
                    balance_after: 0,
                    error: `Proposal rejected: ${String(freshProposal.error.message || freshProposal.error.code || 'Proposal rejected')}`,
                };
            }
            if (freshProposal?.proposal?.id) {
                response = await sendLabPurchase({
                    buy: String(freshProposal.proposal.id),
                    price: parseFloat(freshProposal.proposal.ask_price) || params.stake,
                }, purchaseApi);
            }
        }
        if (response?.error) {
            const errMsg = response.error.message || response.error.code || 'Purchase failed';
            abortCopyTradeMirroring(copySourceId);
            return {
                contract_id: '',
                buy_price: 0,
                payout: 0,
                balance_after: 0,
                error: `Buy rejected: ${String(errMsg)}`,
            };
        }
        if (response?.buy) {
            if (control.useHotProposal && isPurchaseExecutionActive(control) && api_base.api === purchaseApi) {
                // Only accepted normal buys warm their next quote. A cache
                // failure must never hide the authoritative purchase receipt.
                try {
                    primeHotProposalStream(params);
                } catch {
                    /* optional read only */
                }
            }
            // Only accepted trader purchases may fan out; never await copying.
            dispatchCopyTradeMirroring(copyParameters, copySourceId);
            return {
                contract_id: response.buy.contract_id,
                buy_price: parseFloat(response.buy.buy_price) || params.stake,
                payout: parseFloat(response.buy.payout) || 0,
                balance_after: parseFloat(response.buy.balance_after) || 0,
                buy_time: response.buy.buy_time,
                transaction_ids: response.buy.transaction_ids
                    ? { buy: parseInt(response.buy.transaction_ids.buy) }
                    : undefined,
            };
        }
        abortCopyTradeMirroring(copySourceId);
        return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: 'No buy response' };
    } catch (e: unknown) {
        let details = 'Network error';
        if (e instanceof Error) {
            details = e.message || details;
        } else if (e && typeof e === 'object') {
            const obj = e as Record<string, unknown>;
            details =
                (obj.message as string) ||
                (obj.code as string) ||
                (typeof obj.error === 'object'
                    ? ((obj.error as Record<string, unknown>)?.message as string)
                    : undefined) ||
                (obj.error as string) ||
                details;
        } else if (typeof e === 'string') {
            details = e;
        }
        console.error('[DigitLab] Buy error:', e);
        abortCopyTradeMirroring(copySourceId);
        return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: `Buy failed: ${details}` };
    }
}

// ───────────── Core: Subscribe to contract settlement ─────────────
// Uses BOTH onMessage subscription AND polling fallback (same pattern as useAIBotTrading.ts)
// onSettled now receives (profit, contractData) so the caller can emit bot.contract events.
//
// ─── Settlement transport reliability contract (v2) ───
// A purchased contract MUST report its real broker outcome. The transport
// below is built so that NO socket state can silence it:
//   • Push (onMessage) delivers the settlement when the shared socket is
//     healthy; polling is the always-on fallback for missed pushes.
//   • Every failed read is COUNTED — a thrown send, an API-error response,
//     a non-OPEN readyState, or a read that HANGS (zombie socket: TCP
//     half-open keeps readyState OPEN while every read waits forever —
//     each read is raced against a hard 8 s timeout).
//   • After 3 consecutive failed reads the connection is revived through
//     the app's standard reconnect path (rate-limited module-wide); the
//     push listener is re-bound to the FRESH api instance and the
//     proposal_open_contract subscription is re-sent on the new socket,
//     because api_base.init(true) replaces the instance the old listener
//     was welded to.
//   • Expiry backstop: when the caller anchors the contract's expected
//     settle time, polling accelerates to 1 s past expiry + 30 s grace
//     and any read that reports the contract still unsettled that far
//     past its expiry forces a rate-limited revival — a lost push can
//     delay a settlement but can never strand it.
//   • Resolution is deduped (first real broker outcome wins) and the
//     consumer callback is error-contained: a throwing consumer can never
//     kill the poll loop for other legs.
//   • Outcomes are NEVER fabricated: only real broker data (push or poll)
//     resolves the settlement.

const SETTLEMENT_READ_TIMEOUT_MS = 8000;
const SETTLEMENT_FAILURE_REVIVAL_THRESHOLD = 3;
const SETTLEMENT_REVIVAL_MIN_INTERVAL_MS = 5000;
const SETTLEMENT_EXPIRY_GRACE_MS = 30000;
const SETTLEMENT_BACKSTOP_POLL_MS = 1000;
const SETTLEMENT_SILENT_STREAM_REFRESH_MS = 30000;
let lastSettlementRevivalAt = 0;

const reviveSettlementConnection = (reason: string): boolean => {
    const now = Date.now();
    if (now - lastSettlementRevivalAt < SETTLEMENT_REVIVAL_MIN_INTERVAL_MS) return false;
    lastSettlementRevivalAt = now;
    try {
        console.warn(`[DigitLab] Settlement transport revival (${reason}) — re-initializing the shared connection.`);
        void Promise.resolve(api_base.init(true)).catch(() => undefined);
        return true;
    } catch {
        return false;
    }
};

/** Race a settlement read against a hard timeout so a hung (zombie) socket counts as a failed read instead of waiting forever. */
const sendWithReadTimeout = async (request: Record<string, unknown>): Promise<Record<string, any> | null> => {
    if (!api_base?.api) return null;
    if (
        api_base.api?.connection &&
        typeof WebSocket !== 'undefined' &&
        api_base.api.connection.readyState !== WebSocket.OPEN
    ) {
        throw new Error('socket-not-open');
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
        const read = api_base.api.send(request);
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('settlement-read-timeout')), SETTLEMENT_READ_TIMEOUT_MS);
        });
        return await Promise.race([read, timeout]);
    } finally {
        if (timer) clearTimeout(timer);
    }
};

/**
 * The broker's answer to a read for a contract whose push subscription is
 * already live: the transport is HEALTHY (a real response arrived) and the
 * settlement will arrive on the push stream. Never a failed read, never a
 * revival trigger. Recognized on both shapes the shared connection can
 * deliver: the V3 `{ error: { code } }` envelope and the compatibility
 * layer's normalized `{ errors: [...] }` / message-text variants.
 */
const isAlreadySubscribedResponse = (resp: unknown): boolean => {
    if (!resp || typeof resp !== 'object') return false;
    const record = resp as Record<string, any>;
    const error = record.error || record.errors?.[0];
    if (!error) return false;
    const code = String(error.code || error.error_code || '').toLowerCase();
    const message = String(error.message || error.detail || '').toLowerCase();
    return code.includes('alreadysubscribed') || message.includes('already subscribed');
};

export function subscribeToContractSettlement(
    contractId: string,
    onSettled: (profit: number, contractData: Record<string, unknown> | null) => void,
    pollInterval: number = 1500,
    onLiveUpdate?: (contractData: Record<string, unknown>) => void,
    expectedSettleEpoch?: number | null,
    options: {
        completeOnExpiry?: boolean;
        refreshOnExpiry?: boolean;
        refreshOnSale?: boolean;
        traceTiming?: boolean;
    } = {}
): { unsubscribe: () => void } {
    // Batch purchases keep IDs as strings for UI identity, but Deriv's
    // proposal_open_contract schema requires an INTEGER on the wire.
    // Passing the string rejected every hedge subscribe/poll and caused
    // the reconnect loop while its purchased cards stayed at Tick 0.
    const numericContractId = Number(contractId);
    const requestContractId =
        Number.isSafeInteger(numericContractId) && numericContractId > 0 ? numericContractId : contractId;
    let active = true;
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let consecutiveFailures = 0;
    let msgSub: { unsubscribe: () => void } | null = null;
    let currentApi: typeof api_base.api = api_base?.api;
    let pollInFlight = false;
    let ownedSubscription: { api: typeof api_base.api; id: string } | null = null;
    let lastContractUpdateAt = Date.now();
    let lastStreamRefreshAt = Date.now();
    let expiryRefreshRequested = false;
    let saleRefreshRequested = false;
    let expiryRefreshPending = false;
    let requestExpiryRefresh: () => void = () => undefined;
    const timingStartedAt = options.traceTiming ? Date.now() : 0;
    let timingEvents = 0;
    let lastTimingState = '';
    let tracedSubscribedRead = false;
    const traceTiming = (event: string, state = '') => {
        if (!options.traceTiming || timingEvents >= 12) return;
        timingEvents += 1;
        // Deliberately exclude contract/account IDs, tokens, prices and P&L.
        try {
            console.info(
                `[DigitLab settlement timing] ${JSON.stringify({ event, elapsedMs: Date.now() - timingStartedAt, state })}`
            );
        } catch {
            /* Diagnostics must never affect a purchased contract. */
        }
    };
    traceTiming('watch-started');

    const forgetOwnedSubscription = () => {
        const subscription = ownedSubscription;
        ownedSubscription = null;
        if (!subscription) return;
        try {
            void Promise.resolve(subscription.api?.send({ forget: subscription.id })).catch(() => undefined);
        } catch {
            /* The old socket may already be closed. */
        }
    };

    const resolve = (profit: number, contractData: Record<string, unknown> | null) => {
        if (!active || settled) return;
        settled = true;
        cleanup();
        // Settlement push: copied contracts settle in the same tick window,
        // so this sync lands Won/Lost on every copier journal within
        // seconds. Fire-and-forget; it can never disturb the settlement
        // handling below.
        dispatchCopyTradeJournalSync();
        // Error-contained consumer: one throwing callback (e.g. a drawer
        // edge case) must never take down the settlement or other legs.
        try {
            onSettled(profit, contractData);
            traceTiming('consumer-returned');
        } catch (consumerError) {
            console.error('[DigitLab] Settlement consumer error (outcome already recorded):', consumerError);
        }
    };

    const cleanup = () => {
        active = false;
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
        msgSub?.unsubscribe?.();
        msgSub = null;
        forgetOwnedSubscription();
    };

    const extractContract = (msg: any): Record<string, any> | null => {
        const data = msg?.data || msg;
        const contract = data?.proposal_open_contract;
        if (!contract) return null;
        if (String(contract.contract_id) !== String(contractId)) return null;
        return contract;
    };

    const handleContractUpdate = (contract: Record<string, any>, source: 'push' | 'subscription' | 'poll'): boolean => {
        // A poll already in flight can return an older OPEN snapshot after
        // push settled the leg. Never resurrect its card after finalization.
        if (!active || settled) return true;
        lastContractUpdateAt = Date.now();
        const isSold = contract.is_sold === true || Number(contract.is_sold) === 1;
        const finalStatus = ['sold', 'lost', 'won'].includes(contract.status);
        const isExpired = contract.is_expired === true || Number(contract.is_expired) === 1;
        const profit = parseFloat(contract.profit);
        if (options.traceTiming) {
            const state = `expired:${Number(contract.is_expired) === 1};sold:${isSold};final:${finalStatus};profitAvailable:${Number.isFinite(profit)};saleRecorded:${!!contract.transaction_ids?.sell};saleAmountAvailable:${Number.isFinite(parseFloat(contract.sell_price))}`;
            if (state !== lastTimingState) {
                lastTimingState = state;
                traceTiming(source, state);
            }
        }
        // Normal callers explicitly preserve the reference's expiry-based
        // local completion, which can precede final ledger confirmation.
        // Hedges/default callers still require a final broker outcome.
        // Neither path invents zero when the reported profit is unavailable.
        if ((isSold || finalStatus || (options.completeOnExpiry && isExpired)) && Number.isFinite(profit)) {
            resolve(profit, contract);
            return true;
        }
        // Normal trades can request the final snapshot as soon as the
        // broker announces expiry, rather than waiting for the next timer.
        // Expiry itself is never an accounting result. Coalesce repeated
        // expiry pushes into one read, behind any read already in flight.
        if (options.refreshOnExpiry && isExpired && !expiryRefreshRequested) {
            expiryRefreshRequested = true;
            expiryRefreshPending = true;
            requestExpiryRefresh();
        }
        if (!isSold && !finalStatus && !contract.is_expired && onLiveUpdate) {
            try {
                onLiveUpdate(contract);
            } catch (consumerError) {
                console.error('[DigitLab] Live contract consumer error:', consumerError);
            }
        }
        return false;
    };

    // ── Method 1: onMessage subscription (real-time push) ──
    // The onMessage callback wraps data in { data: ... } — access via msg.data
    const bindPushListener = () => {
        if (!active || settled) return;
        currentApi = api_base?.api;
        const listenerApi = currentApi;
        try {
            msgSub?.unsubscribe?.();
        } catch {
            /* previous stream already gone */
        }
        msgSub =
            currentApi?.onMessage()?.subscribe((msg: any) => {
                if (!active || settled) return;
                // Reuse the existing account stream. A matching ledger sell is
                // a prompt to READ the final snapshot, never an inferred P&L.
                // Only normal callers opt in; hedge subscriptions stay unchanged.
                if (options.traceTiming || options.refreshOnSale) {
                    const data = msg?.data || msg;
                    const transaction = data?.transaction;
                    if (
                        data?.msg_type === 'transaction' &&
                        transaction?.action === 'sell' &&
                        String(transaction.contract_id) === String(contractId)
                    ) {
                        traceTiming(
                            'sale-notified',
                            `amountAvailable:${Number.isFinite(parseFloat(transaction.amount))}`
                        );
                        if (options.refreshOnSale && listenerApi === api_base?.api && !saleRefreshRequested) {
                            saleRefreshRequested = true;
                            expiryRefreshPending = true;
                            requestExpiryRefresh();
                        }
                    }
                }
                const contract = extractContract(msg);
                if (!contract) return;
                handleContractUpdate(contract, 'push');
            }) ?? null;
    };
    bindPushListener();

    // ── Method 2: Subscribe + Polling fallback (same pattern as working useAIBotTrading.ts) ──
    // Send subscription request
    const doSubscribe = async () => {
        if (!api_base?.api || !active) return;
        const subscriptionApi = api_base.api;
        try {
            const response = await subscriptionApi.send({
                proposal_open_contract: 1,
                contract_id: requestContractId,
                subscribe: 1,
            });
            const subscriptionId = response?.subscription?.id;
            if (subscriptionId && !response?.error) {
                if (!active || settled || subscriptionApi !== api_base?.api) {
                    // A delayed response from the old socket must never
                    // release the new socket's already-acquired stream.
                    void Promise.resolve(subscriptionApi.send({ forget: subscriptionId })).catch(() => undefined);
                    return;
                }
                forgetOwnedSubscription();
                ownedSubscription = { api: subscriptionApi, id: subscriptionId };
            }
            if (!active || settled || subscriptionApi !== api_base?.api) return;
            // The first snapshot may be the only final update available
            // (e.g. the leg expired while its buy acknowledgment was delayed).
            const contract = extractContract(response);
            if (contract) handleContractUpdate(contract, 'subscription');
        } catch {
            // Subscription request failed — polling will still work
        }
    };

    doSubscribe();

    // Polling fallback — interval varies by tick speed. Past the expiry
    // backstop threshold the interval tightens to 1 s: a settlement that is
    // already due must land as soon as the transport allows.
    let pollTimerPeriod = pollInterval;
    const runPoll = async () => {
        if (!active || settled) return;
        // api_base can replace its instance through its own reconnect path,
        // independently of this watcher's revival. Healthy error envelopes
        // such as AlreadySubscribed cannot repair a listener on the old API.
        if (currentApi !== api_base?.api) {
            bindPushListener();
            void doSubscribe();
        }
        if (pollInFlight) return;
        pollInFlight = true;
        const backstopDue =
            Number.isFinite(expectedSettleEpoch) &&
            Date.now() > (expectedSettleEpoch as number) * 1000 + SETTLEMENT_EXPIRY_GRACE_MS;
        if (backstopDue && pollTimerPeriod !== SETTLEMENT_BACKSTOP_POLL_MS) {
            // Tighten the cadence once the settlement is overdue.
            pollTimerPeriod = SETTLEMENT_BACKSTOP_POLL_MS;
            if (pollTimer) clearInterval(pollTimer);
            pollTimer = setInterval(runPoll, pollTimerPeriod);
        }
        try {
            const pollingApi = api_base?.api;
            const resp: any = await sendWithReadTimeout({
                proposal_open_contract: 1,
                contract_id: requestContractId,
            });
            if (!active || settled || pollingApi !== api_base?.api) return;
            // A real broker response — ANY real broker response — proves the
            // transport is alive. `AlreadySubscribed` (the broker's answer
            // when this contract already has a live push subscription) is
            // exactly that: the subscription exists, the push stream will
            // deliver the settlement. Counting it as a failed read (as an
            // earlier revision did) sent the poller into an endless
            // revive-the-healthy-socket loop that tore down the shared
            // connection — and every other stream riding on it — while the
            // actual settlement was waiting on the healthy push channel.
            if (isAlreadySubscribedResponse(resp)) {
                if (options.traceTiming && !tracedSubscribedRead) {
                    tracedSubscribedRead = true;
                    traceTiming('read-already-subscribed');
                }
                consecutiveFailures = 0;
                // A healthy socket does not prove this contract's push
                // stream is delivering. Refresh ONLY the stream we own
                // after prolonged silence, retrieving its latest snapshot.
                if (
                    ownedSubscription &&
                    Date.now() - Math.max(lastContractUpdateAt, lastStreamRefreshAt) >=
                        SETTLEMENT_SILENT_STREAM_REFRESH_MS
                ) {
                    lastStreamRefreshAt = Date.now();
                    forgetOwnedSubscription();
                    void doSubscribe();
                }
            } else if (!resp?.proposal_open_contract) {
                consecutiveFailures += 1;
            } else {
                consecutiveFailures = 0;
                const c = resp.proposal_open_contract;
                if (String(c.contract_id) !== String(contractId)) return;
                if (handleContractUpdate(c, 'poll')) return;
            }
        } catch {
            // Polling error (thrown read, non-OPEN socket, or hung read past
            // the hard timeout) — counted like every other failed read.
            consecutiveFailures += 1;
        } finally {
            pollInFlight = false;
            requestExpiryRefresh();
        }
        if (!active || settled) return;
        // Failed reads can delay a settlement; they can never fabricate or
        // lose one. After a failure streak, revive the shared connection —
        // the push listener re-binds to the fresh instance and the
        // subscription is re-sent on the new socket. Under the expiry
        // backstop a settlement is already overdue, so a SINGLE suspicious
        // read is revival-worthy; healthy reads never trigger anything.
        const revivalThreshold = backstopDue ? 1 : SETTLEMENT_FAILURE_REVIVAL_THRESHOLD;
        if (consecutiveFailures >= revivalThreshold) {
            const revived = reviveSettlementConnection(
                `contract ${contractId} settlement reads failing (${consecutiveFailures} in a row${backstopDue ? ', past expiry' : ''})`
            );
            if (revived) {
                consecutiveFailures = 0;
                bindPushListener();
                void doSubscribe();
            }
        }
    };
    requestExpiryRefresh = () => {
        if (!expiryRefreshPending || !active || settled || pollInFlight) return;
        expiryRefreshPending = false;
        void runPoll();
    };
    requestExpiryRefresh();
    pollTimer = setInterval(runPoll, pollTimerPeriod);

    return {
        unsubscribe: cleanup,
    };
}

// ───────────── Helpers ─────────────
export function getDerivContractType(prediction: PredictionSide): string {
    return PREDICTION_TO_CONTRACT[prediction];
}

export type SettlementSoundId = 'earned-money' | 'error';

export function getSettlementSoundId(profit: number, enabled: boolean): SettlementSoundId | null {
    if (!enabled || !Number.isFinite(profit) || profit === 0) return null;
    return profit > 0 ? 'earned-money' : 'error';
}

// ───────────── LocalStorage helpers ─────────────
const STORAGE_KEY = 'digit_trading_lab_config';

interface StoredConfig {
    [key: string]: ContractTypeConfig;
}

const finiteStoredNumber = (value: unknown, fallback: number): number => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : fallback;
};

const mergeStoredConfig = (
    stored?: Partial<ContractTypeConfig>,
    defaults: Partial<ContractTypeConfig> = {}
): ContractTypeConfig => {
    const legacy = stored as
        | (Omit<Partial<ContractTypeConfig>, 'mmType' | 'resetStakeTrigger'> & {
              mmType?: MmType | 'compound_win_recovery';
              resetStakeTrigger?: ResetStakeTrigger | 'profit_target';
              compoundWinRecoveryMode?: CwrRecoveryMode;
              compoundWinRecoveryParam?: number;
          })
        | undefined;
    const migratedProfitReset =
        legacy?.resetStakeTrigger === 'profit_target'
            ? {
                  resetStakeTrigger: 'profit_gte' as ResetStakeTrigger,
                  resetStakeProfitMode: 'custom' as ResetStakeProfitMode,
                  resetStakeProfitThreshold: Math.max(0.01, legacy.resetStakeCount || 0.35),
              }
            : {};
    const isLegacyCwr = legacy?.mmType === 'compound_win_recovery';
    const isCurrentCwr = legacy?.mmType === 'cwr';
    const migratedCwr = isLegacyCwr
        ? {
              mmType: 'cwr' as MmType,
              cwrRecoveryMode: legacy.compoundWinRecoveryMode || 'none',
              cwrRecoveryMultiplier: legacy.compoundWinRecoveryParam || 2,
          }
        : {};
    const migratedCwrActivation =
        (isLegacyCwr || isCurrentCwr) && !legacy?.activationTrigger
            ? { activationTrigger: 'loss' as ActivationTrigger }
            : {};
    // General MM activation migration: if a non-none MM mode is active but
    // activationTrigger was never set (null/undefined), default to 'loss'.
    // This fixes the case where stored configs have mmType='martingale' with
    // activationTrigger=null, causing calculateNextStake to always return base.
    const resolvedMmType = migratedCwr.mmType ?? legacy?.mmType ?? defaults.mmType;
    const migratedMmActivation =
        !migratedCwrActivation.activationTrigger &&
        resolvedMmType &&
        resolvedMmType !== 'none' &&
        !legacy?.activationTrigger
            ? { activationTrigger: 'loss' as ActivationTrigger }
            : {};
    const matchesScannerMinimumTolerance = Math.max(0, finiteStoredNumber(stored?.matchesScannerMinimumTolerance, 0.1));
    // Signal Seeker: resolve the per-stage sides FIRST so the barrier
    // sanitization validates each digit against the side it will actually
    // be purchased with (a saved Over digit stays valid when its stage is
    // still Over and falls back to the stage default when the side moved).
    const predictionSides = normalizeSignalSeekerPredictionSides(stored?.predictionSides);
    const matchesScannerTolerance = Math.max(
        matchesScannerMinimumTolerance,
        finiteStoredNumber(stored?.matchesScannerTolerance, 0.2)
    );
    return {
        ...DEFAULT_CONFIG,
        ...defaults,
        ...stored,
        ...migratedProfitReset,
        ...migratedCwr,
        ...migratedCwrActivation,
        ...migratedMmActivation,
        // Step Index Hedging Automation — deep-sanitized nested settings;
        // the defaults keep the master toggle disabled (opt-in) and unused
        // contract types simply carry the disabled object harmlessly.
        stepIndexHedging: normalizeStepIndexHedgingSettings(stored?.stepIndexHedging),
        entryPoint: normalizeFixedEntryPoint({ ...DEFAULT_ENTRY_POINT, ...stored?.entryPoint }),
        matchesEntryMode: stored?.matchesEntryMode === 'manual' ? 'manual' : 'ranked',
        matchesEntryDigit: Math.min(9, Math.max(0, Math.round(finiteStoredNumber(stored?.matchesEntryDigit, 0)))),
        matchesEntryRank: normalizeMatchesRank(stored?.matchesEntryRank, 'most_1'),
        matchesBarrierMode: stored?.matchesBarrierMode === 'manual' ? 'manual' : 'ranked',
        matchesBarrierDigit: Math.min(9, Math.max(0, Math.round(finiteStoredNumber(stored?.matchesBarrierDigit, 0)))),
        matchesBarrierRank: normalizeMatchesRank(stored?.matchesBarrierRank, 'most_2'),
        matchesMaximumRuns: Math.max(1, Math.round(finiteStoredNumber(stored?.matchesMaximumRuns, 4))),
        matchesScannerEnabled: stored?.matchesScannerEnabled === true,
        matchesScannerAutoExecute: stored?.matchesScannerAutoExecute === true,
        matchesScannerRankA: normalizeMatchesRank(stored?.matchesScannerRankA, 'most_1'),
        matchesScannerRankB: normalizeMatchesRank(stored?.matchesScannerRankB, 'most_2'),
        matchesScannerMinimumTolerance,
        matchesScannerTolerance,
        matchesAbortOnToleranceDrift: stored?.matchesAbortOnToleranceDrift !== false,
        matchesAbortTolerance: Math.max(0, finiteStoredNumber(stored?.matchesAbortTolerance, 0.3)),
        matchesScannerMarketGroups: normalizeAutoMarketGroups(stored?.matchesScannerMarketGroups),
        matchesScannerMarkets: normalizeMatchesScannerMarkets(stored?.matchesScannerMarkets),
        // Differs Tool — surgical sibling of Matches Tool. Persistence is
        // isolated under the `differs*` keys; the Matches Tool's matches*
        // state is never read or written by the Differs Tool.
        differsMaximumGap: Math.max(0, finiteStoredNumber(stored?.differsMaximumGap, 0.3)),
        differsMaximumRuns: Math.max(1, Math.round(finiteStoredNumber(stored?.differsMaximumRuns, 10))),
        differsScannerEnabled: stored?.differsScannerEnabled === true,
        differsScannerAutoExecute: stored?.differsScannerAutoExecute === true,
        differsScannerMarketGroups: normalizeAutoMarketGroups(stored?.differsScannerMarketGroups),
        differsScannerMarkets: normalizeMatchesScannerMarkets(stored?.differsScannerMarkets),
        differsAbortOnGapDrift: stored?.differsAbortOnGapDrift !== false,
        differsAbortGap: Math.max(0, finiteStoredNumber(stored?.differsAbortGap, 0.3)),
        // Advanced Over & Under Pro Tool — surgical sibling of the
        // Differs Tool. Persistence is isolated under the `oup*` keys.
        oupMaximumGap: Math.max(0, finiteStoredNumber(stored?.oupMaximumGap, 0.3)),
        oupGapMode: stored?.oupGapMode === 'advanced' ? 'advanced' : 'auto',
        oupAdvancedGaps: normalizeOupAdvancedGaps(stored?.oupAdvancedGaps),
        oupMaximumRuns: Math.max(1, Math.round(finiteStoredNumber(stored?.oupMaximumRuns, 4))),
        oupScannerEnabled: stored?.oupScannerEnabled === true,
        oupScannerAutoExecute: stored?.oupScannerAutoExecute === true,
        oupScannerMarketGroups: normalizeAutoMarketGroups(stored?.oupScannerMarketGroups),
        oupScannerMarkets: normalizeMatchesScannerMarkets(stored?.oupScannerMarkets),
        oupOverBarrier: Math.min(8, Math.max(0, Math.round(finiteStoredNumber(stored?.oupOverBarrier, 2)))),
        oupUnderBarrier: Math.min(9, Math.max(1, Math.round(finiteStoredNumber(stored?.oupUnderBarrier, 7)))),
        oupDirection:
            stored?.oupDirection === 'over' || stored?.oupDirection === 'under' ? stored.oupDirection : 'both',
        oupRiskFullRecovery: stored?.oupRiskFullRecovery === true,
        oupRiskFullRecoveryMmType:
            stored?.oupRiskFullRecoveryMmType === 'martingale' ||
            stored?.oupRiskFullRecoveryMmType === 'add' ||
            stored?.oupRiskFullRecoveryMmType === 'percentage' ||
            stored?.oupRiskFullRecoveryMmType === 'compound_loss'
                ? stored.oupRiskFullRecoveryMmType
                : 'none',
        oupRiskFullRecoveryMmParam: finiteStoredNumber(stored?.oupRiskFullRecoveryMmParam, 1.3),
        oupIgnoreLosingMarket: stored?.oupIgnoreLosingMarket === true,
        oupIgnoreLosingMarketMode: stored?.oupIgnoreLosingMarketMode === 'aggressive' ? 'aggressive' : 'normal',
        oupIgnoreLosingMarketCycles: Math.max(
            1,
            Math.round(finiteStoredNumber(stored?.oupIgnoreLosingMarketCycles, 3))
        ),
        oupOppositeRecovery: stored?.oupOppositeRecovery === true,
        oupOppositeRecoveryThreshold: Math.max(
            1,
            Math.round(finiteStoredNumber(stored?.oupOppositeRecoveryThreshold, 2))
        ),
        oupOppositeRecoveryOverBarrier: Math.min(
            9,
            Math.max(0, Math.round(finiteStoredNumber(stored?.oupOppositeRecoveryOverBarrier, 4)))
        ),
        oupOppositeRecoveryUnderBarrier: Math.min(
            9,
            Math.max(0, Math.round(finiteStoredNumber(stored?.oupOppositeRecoveryUnderBarrier, 5)))
        ),
        oupOppositeRecoveryMaxTrades: Math.max(
            1,
            Math.round(finiteStoredNumber(stored?.oupOppositeRecoveryMaxTrades, 2))
        ),
        // High/Low Tick — the selected tick is a positive 1-based tick
        // position inside the tick-duration window. Cross-window validity
        // (selectedTick ≤ duration) is enforced by the trade-time check
        // `isHighLowTickSelectionValid` and the proposal error handling.
        highLowTickSelectedTick: Math.max(
            1,
            Math.round(finiteStoredNumber(stored?.highLowTickSelectedTick, defaults.highLowTickSelectedTick ?? 5))
        ),
        // Hedging stays opt-in: only an explicit `true` re-enables it —
        // missing, falsy or malformed stored values all resolve to OFF.
        highLowTickHedging: stored?.highLowTickHedging === true,
        highLowTickHedgeCountdown: stored?.highLowTickHedgeCountdown !== false,
        highLowTickHedgeCountdownValue: Math.min(
            60,
            Math.max(0, Math.round(finiteStoredNumber(stored?.highLowTickHedgeCountdownValue, 5)))
        ),
        highLowTickHedgeCountdownUnit:
            stored?.highLowTickHedgeCountdownUnit === 't' ||
            stored?.highLowTickHedgeCountdownUnit === 'm' ||
            stored?.highLowTickHedgeCountdownUnit === 'h'
                ? stored.highLowTickHedgeCountdownUnit
                : 's',
        // Rise + Fall Hedging stays opt-in exactly like the High/Low Tick
        // hedge: only an explicit `true` re-enables it — missing, falsy or
        // malformed stored values all resolve to OFF. The hedge countdown
        // is likewise opt-in: only an explicit `true` keeps it ON.
        riseFallHedging: stored?.riseFallHedging === true,
        riseFallHedgeCountdown: stored?.riseFallHedgeCountdown === true,
        riseFallHedgeCountdownValue: Math.min(
            60,
            Math.max(0, Math.round(finiteStoredNumber(stored?.riseFallHedgeCountdownValue, 5)))
        ),
        riseFallHedgeCountdownUnit:
            stored?.riseFallHedgeCountdownUnit === 't' ||
            stored?.riseFallHedgeCountdownUnit === 'm' ||
            stored?.riseFallHedgeCountdownUnit === 'h'
                ? stored.riseFallHedgeCountdownUnit
                : 's',
        // Over + Under Hedging stays opt-in exactly like the other
        // hedges: only an explicit `true` re-enables it. Barriers clamp
        // to the Deriv-accepted ranges — DIGITOVER 0–8, DIGITUNDER 1–9.
        overUnderHedging: stored?.overUnderHedging === true,
        overUnderHedgeOverBarrier: Math.min(
            8,
            Math.max(0, Math.round(finiteStoredNumber(stored?.overUnderHedgeOverBarrier, 5)))
        ),
        overUnderHedgeUnderBarrier: Math.min(
            9,
            Math.max(1, Math.round(finiteStoredNumber(stored?.overUnderHedgeUnderBarrier, 4)))
        ),
        // Even + Odd Hedging stays opt-in exactly like the other hedges:
        // only an explicit `true` re-enables it — missing, falsy or
        // malformed stored values all resolve to OFF.
        evenOddHedging: stored?.evenOddHedging === true,
        // Over/Under Auto Market Monitor — monitor-only. Master toggle is
        // opt-in (only an explicit true re-enables it), the threshold is
        // clamped to its band, and both selection layers default to
        // everything selected (absent = enabled, the lab's convention).
        autoMarketMonitorEnabled: stored?.autoMarketMonitorEnabled === true,
        autoMarketMonitorSideFilter: normalizeAutoMarketMonitorSideFilter(stored?.autoMarketMonitorSideFilter),
        autoMarketMonitorThreshold: normalizeAutoMarketMonitorThreshold(stored?.autoMarketMonitorThreshold),
        autoMarketMonitorMarketGroups: normalizeAutoMarketGroups(stored?.autoMarketMonitorMarketGroups),
        autoMarketMonitorMarkets: normalizeAutoMarketMonitorSelection(stored?.autoMarketMonitorMarkets),
        autoMarketMonitorAnnounceBuffer: normalizeMonitorAnnounceBuffer(stored?.autoMarketMonitorAnnounceBuffer),
        // Auto Market Monitor notifications — both channels default ON
        // (only an explicit stored false turns one off) and invalid stored
        // sound ids fall back to the documented defaults instead of ever
        // reaching the audio layer.
        autoMarketMonitorSoundAlerts: stored?.autoMarketMonitorSoundAlerts !== false,
        // Signal Seeker per-stage prediction sides + barriers — every
        // stage's side is sanitized to 'over'/'under' (anything else →
        // that stage's strategy default side) and every stage's digit is
        // independently sanitized against ITS OWN resolved side's accepted
        // range (Over 0–8, Under 1–9); blank/corrupt/out-of-range values
        // fall back to that stage's default, never to another stage's.
        predictionSides: predictionSides,
        predictionBarriers: normalizeSignalSeekerPredictionBarriers(stored?.predictionBarriers, predictionSides),
        // Series B (Signal Seeker Auto) — sanitized against ITS OWN
        // defaults; absent values initialize with the §2.1 defaults and
        // never overwrite or read Series A (dual-series spec §12).
        predictionSidesB: normalizeSignalSeekerPredictionSides(stored?.predictionSidesB, SIGNAL_SEEKER_SERIES_B_SIDES),
        predictionBarriersB: normalizeSignalSeekerPredictionBarriers(
            stored?.predictionBarriersB,
            normalizeSignalSeekerPredictionSides(stored?.predictionSidesB, SIGNAL_SEEKER_SERIES_B_SIDES),
            SIGNAL_SEEKER_SERIES_B_BARRIERS
        ),
        // Enhanced Stage 1 candidates (dynamic Stage-1 spec §2.2/§12) —
        // each side sanitizes to 'over'/'under' and each digit is
        // validated against ITS OWN side's range; absent values
        // initialize with the §2.2 defaults and never read Stage 3.
        predictionSideEnhancedA: normalizeSignalSeekerEnhancedSide(stored?.predictionSideEnhancedA, 'over'),
        predictionBarrierEnhancedA: normalizeSignalSeekerEnhancedBarrier(
            stored?.predictionBarrierEnhancedA,
            normalizeSignalSeekerEnhancedSide(stored?.predictionSideEnhancedA, 'over'),
            2
        ),
        predictionSideEnhancedB: normalizeSignalSeekerEnhancedSide(stored?.predictionSideEnhancedB, 'under'),
        predictionBarrierEnhancedB: normalizeSignalSeekerEnhancedBarrier(
            stored?.predictionBarrierEnhancedB,
            normalizeSignalSeekerEnhancedSide(stored?.predictionSideEnhancedB, 'under'),
            7
        ),
        // Per-series tier thresholds (§8/§14.25) — defaults
        // 10.0 / 9.8 / 10.0; saved values always win. These are the ONE
        // consistent percentage qualification of the filter-free unified
        // execution path.
        filterOffStandardAvgA: normalizeSignalSeekerPercent(stored?.filterOffStandardAvgA, 10.0),
        filterOffEnhancedAvgA: normalizeSignalSeekerPercent(stored?.filterOffEnhancedAvgA, 9.8),
        filterOffEnhancedCapA: normalizeSignalSeekerPercent(stored?.filterOffEnhancedCapA, 10.0),
        filterOffStandardAvgB: normalizeSignalSeekerPercent(stored?.filterOffStandardAvgB, 10.0),
        filterOffEnhancedAvgB: normalizeSignalSeekerPercent(stored?.filterOffEnhancedAvgB, 9.8),
        filterOffEnhancedCapB: normalizeSignalSeekerPercent(stored?.filterOffEnhancedCapB, 10.0),
        autoMarketMonitorFoundSound: normalizeMonitorSoundId(
            stored?.autoMarketMonitorFoundSound,
            MONITOR_FOUND_SOUND_DEFAULT
        ),
        autoMarketMonitorDisqualifiedSound: normalizeMonitorSoundId(
            stored?.autoMarketMonitorDisqualifiedSound,
            MONITOR_DISQUALIFIED_SOUND_DEFAULT
        ),
        autoMarketMonitorVoiceFound: stored?.autoMarketMonitorVoiceFound !== false,
        autoMarketMonitorVoiceDisqualified: stored?.autoMarketMonitorVoiceDisqualified !== false,
        // Over & Under Automation — persistence isolated under the
        // `ouAutomation*` keys (nothing shared with the original
        // Over/Under contract's record). Barriers clamp to the
        // DIGITOVER 0–8 / DIGITUNDER 1–9 ranges; the threshold keeps two
        // decimals; the scanner defaults ON (explicit false disables).
        ouAutomationBothEnabled: stored?.ouAutomationBothEnabled === true,
        ouAutomationOverPrediction: Math.min(
            8,
            Math.max(0, Math.round(finiteStoredNumber(stored?.ouAutomationOverPrediction, 3)))
        ),
        ouAutomationUnderPrediction: Math.min(
            9,
            Math.max(1, Math.round(finiteStoredNumber(stored?.ouAutomationUnderPrediction, 6)))
        ),
        ouAutomationOverDataBarrier: Math.min(
            8,
            Math.max(0, Math.round(finiteStoredNumber(stored?.ouAutomationOverDataBarrier, 6)))
        ),
        ouAutomationUnderDataBarrier: Math.min(
            9,
            Math.max(1, Math.round(finiteStoredNumber(stored?.ouAutomationUnderDataBarrier, 3)))
        ),
        ouAutomationThreshold: normalizeOuaThreshold(stored?.ouAutomationThreshold),
        ouAutomationPredictionMinimum: Math.min(
            100,
            Math.max(
                0,
                finiteStoredNumber(stored?.ouAutomationPredictionMinimum, DEFAULT_CONFIG.ouAutomationPredictionMinimum)
            )
        ),
        ouAutomationEqualityTolerance: normalizeOuaEqualityTolerance(stored?.ouAutomationEqualityTolerance),
        ouAutomationPullbacks: stored?.ouAutomationPullbacks === 1 ? 1 : OUA_PULLBACKS_DEFAULT,
        ouAutomationScannerEnabled: stored?.ouAutomationScannerEnabled !== false,
        ouAutomationMarketGroups: normalizeAutoMarketGroups(stored?.ouAutomationMarketGroups),
        ouAutomationMarkets: normalizeOuaMarketSelection(stored?.ouAutomationMarkets),
        ouAutomationPanelSettings: normalizeOuaPanelSettings(stored?.ouAutomationPanelSettings),
        trendScannerEnabled: stored?.trendScannerEnabled === true,
        trendScannerTimeframe: (['1m', '5m', '15m', '30m', '1h', '4h'].includes(stored?.trendScannerTimeframe as string)
            ? stored?.trendScannerTimeframe
            : '1h') as '1m' | '5m' | '15m' | '30m' | '1h' | '4h',
        trendScannerDirection:
            stored?.trendScannerDirection === 'bullish' || stored?.trendScannerDirection === 'bearish'
                ? stored.trendScannerDirection
                : 'both',
        trendScannerEMA: stored?.trendScannerEMA !== false,
        trendScannerBB: stored?.trendScannerBB !== false,
        trendScannerCandleConfirmation: stored?.trendScannerCandleConfirmation !== false,
        trendScannerConfirmationCount: Math.max(
            1,
            Math.round(finiteStoredNumber(stored?.trendScannerConfirmationCount, 3))
        ),
        trendScannerConfirmationTimeframe: (['1m', '5m', '15m', '30m', '1h', '4h'].includes(
            stored?.trendScannerConfirmationTimeframe as string
        )
            ? stored?.trendScannerConfirmationTimeframe
            : '1m') as '1m' | '5m' | '15m' | '30m' | '1h' | '4h',
        trendScannerAutoExecute: stored?.trendScannerAutoExecute === true,
        // Rise/Fall Trend Identifier — persisted exactly like the Auto
        // Market Trend Scanner fields: explicit-true opt-in, timeframe
        // whitelist, direction whitelist, confirmation components default
        // ON, confirmation count clamped to at least 1.
        riseFallTrendIdentifierEnabled: stored?.riseFallTrendIdentifierEnabled === true,
        riseFallTrendIdentifierTimeframe: (['1m', '5m', '15m', '30m', '1h', '4h'].includes(
            stored?.riseFallTrendIdentifierTimeframe as string
        )
            ? stored?.riseFallTrendIdentifierTimeframe
            : '1h') as '1m' | '5m' | '15m' | '30m' | '1h' | '4h',
        riseFallTrendIdentifierDirection:
            stored?.riseFallTrendIdentifierDirection === 'bullish' ||
            stored?.riseFallTrendIdentifierDirection === 'bearish'
                ? stored.riseFallTrendIdentifierDirection
                : 'both',
        riseFallTrendIdentifierEMA: stored?.riseFallTrendIdentifierEMA !== false,
        riseFallTrendIdentifierBB: stored?.riseFallTrendIdentifierBB !== false,
        riseFallTrendIdentifierCandleConfirmation: stored?.riseFallTrendIdentifierCandleConfirmation !== false,
        riseFallTrendIdentifierConfirmationCount: Math.max(
            1,
            Math.round(finiteStoredNumber(stored?.riseFallTrendIdentifierConfirmationCount, 3))
        ),
        riseFallTrendIdentifierConfirmationTimeframe: (['1m', '5m', '15m', '30m', '1h', '4h'].includes(
            stored?.riseFallTrendIdentifierConfirmationTimeframe as string
        )
            ? stored?.riseFallTrendIdentifierConfirmationTimeframe
            : '1m') as '1m' | '5m' | '15m' | '30m' | '1h' | '4h',
        // Editable indicator values — normalized with the Advanced Candle
        // Master clamps: periods are integers of at least 2, deviation is a
        // decimal of at least 0.1.
        riseFallTrendIdentifierEmaPeriod: Math.max(
            2,
            Math.round(finiteStoredNumber(stored?.riseFallTrendIdentifierEmaPeriod, 14))
        ),
        riseFallTrendIdentifierBbPeriod: Math.max(
            2,
            Math.round(finiteStoredNumber(stored?.riseFallTrendIdentifierBbPeriod, 20))
        ),
        riseFallTrendIdentifierBbDeviation: Math.max(
            0.1,
            finiteStoredNumber(stored?.riseFallTrendIdentifierBbDeviation, 2)
        ),
        // New contract families — unsafe stored values resolve to the
        // verified defaults (never propagated into a proposal request).
        // Offsets re-validate through the catalog parser; optional-chaining
        // keeps undefined / malformed stored values on the default path.
        barrierUpper: isValidBarrierOffset(`${stored?.barrierUpper ?? ''}`)
            ? `${stored?.barrierUpper}`
            : DEFAULT_CONFIG.barrierUpper,
        barrierLower: isValidBarrierOffset(`${stored?.barrierLower ?? ''}`)
            ? `${stored?.barrierLower}`
            : DEFAULT_CONFIG.barrierLower,
        barrierUpperCustom: stored?.barrierUpperCustom === true,
        barrierLowerCustom: stored?.barrierLowerCustom === true,
        barrierTouch: isValidBarrierOffset(`${stored?.barrierTouch ?? ''}`)
            ? `${stored?.barrierTouch}`
            : DEFAULT_CONFIG.barrierTouch,
        barrierTouchCustom: stored?.barrierTouchCustom === true,
        vanillaStrike: isValidBarrierOffset(`${stored?.vanillaStrike ?? ''}`)
            ? `${stored?.vanillaStrike}`
            : DEFAULT_CONFIG.vanillaStrike,
        vanillaStrikeCustom: stored?.vanillaStrikeCustom === true,
        turboBarrier: isValidBarrierOffset(`${stored?.turboBarrier ?? ''}`)
            ? `${stored?.turboBarrier}`
            : DEFAULT_CONFIG.turboBarrier,
        turboBarrierCustom: stored?.turboBarrierCustom === true,
        multiplier: MULTIPLIER_CHOICES.includes(Number(stored?.multiplier) as never)
            ? Number(stored?.multiplier)
            : DEFAULT_CONFIG.multiplier,
        multiplierLimitOrderEnabled: stored?.multiplierLimitOrderEnabled === true,
        multiplierTakeProfit: Math.max(
            0,
            finiteStoredNumber(stored?.multiplierTakeProfit, DEFAULT_CONFIG.multiplierTakeProfit)
        ),
        multiplierStopLoss: Math.max(
            0,
            finiteStoredNumber(stored?.multiplierStopLoss, DEFAULT_CONFIG.multiplierStopLoss)
        ),
        multiplierCancellation: (CANCELLATION_OPTIONS as readonly string[]).includes(
            String(stored?.multiplierCancellation)
        )
            ? (stored?.multiplierCancellation as CancellationOption)
            : 'none',
        // Accumulators — only growth rates that are exact per-tick
        // fractions in the API's verified band are restored; anything
        // else falls back to the 3% default. Take-profit mirrors the
        // multiplier limit-order persistence rules.
        accumulatorGrowthRate:
            Number.isFinite(Number(stored?.accumulatorGrowthRate)) &&
            Number(stored?.accumulatorGrowthRate) >= 0.001 &&
            Number(stored?.accumulatorGrowthRate) <= 0.05
                ? Number(stored?.accumulatorGrowthRate)
                : DEFAULT_CONFIG.accumulatorGrowthRate,
        accumulatorTakeProfitEnabled: stored?.accumulatorTakeProfitEnabled === true,
        accumulatorTakeProfit: Math.max(
            0,
            finiteStoredNumber(stored?.accumulatorTakeProfit, DEFAULT_CONFIG.accumulatorTakeProfit)
        ),
        // Stake List — the comma-separated sequence is persisted verbatim
        // (the user's order is the feature). Only a genuinely missing or
        // non-string stored value falls back to the default list; invalid
        // ENTRIES inside the string are filtered at parse time.
        stakeList:
            typeof stored?.stakeList === 'string' && stored.stakeList.trim()
                ? stored.stakeList
                : DEFAULT_CONFIG.stakeList,
        // Digit Trading Automation — the stored sequence is sanitized
        // (valid kinds, per-kind barrier ranges, stable ids) and every
        // config gets its OWN array copy — never a shared mutable default
        // across tools. Recovery method/side normalize to their families.
        dtaSequence: normalizeDtaSequence(stored?.dtaSequence ?? DEFAULT_CONFIG.dtaSequence),
        dtaRecoveryMethod: normalizeDtaRecoveryMethod(stored?.dtaRecoveryMethod),
        dtaRecoveryAnalysis: stored?.dtaRecoveryAnalysis !== false,
        dtaRecoverySide: normalizeDtaRecoverySide(
            normalizeDtaRecoveryMethod(stored?.dtaRecoveryMethod),
            stored?.dtaRecoverySide
        ),
        dtaMonitorMarketGroups: normalizeAutoMarketGroups(stored?.dtaMonitorMarketGroups),
        dtaMonitorMarkets: normalizeAutoMarketMonitorSelection(stored?.dtaMonitorMarkets),
        // Digit Trading Automation V2 — the isolated dtv2* namespace is
        // sanitized independently of V1's dta* fields (an invalid stored
        // sequence falls back to the factory Hybrid rows; detection
        // rules normalize per side with the factory sets as fallback).
        dtv2Sequence: normalizeDtv2Sequence(stored?.dtv2Sequence ?? DEFAULT_CONFIG.dtv2Sequence),
        dtv2Patterns: normalizeDtv2EnabledPatterns(stored?.dtv2Patterns),
        dtv2OverDetection: normalizeDtv2Detection(stored?.dtv2OverDetection, 'over'),
        dtv2UnderDetection: normalizeDtv2Detection(stored?.dtv2UnderDetection, 'under'),
        dtv2RecoveryPolicy: normalizeDtv2RecoveryPolicy(stored?.dtv2RecoveryPolicy),
        dtv2RecoveryAttempts:
            typeof stored?.dtv2RecoveryAttempts === 'number' && Number.isFinite(stored.dtv2RecoveryAttempts)
                ? Math.min(20, Math.max(1, Math.round(stored.dtv2RecoveryAttempts)))
                : DEFAULT_CONFIG.dtv2RecoveryAttempts,
        dtv2MarketGroups: normalizeAutoMarketGroups(stored?.dtv2MarketGroups),
        dtv2Markets: normalizeAutoMarketMonitorSelection(stored?.dtv2Markets),
    };
};

/**
 * Normalize stored advanced gap configs. Ensures at least 3 entries
 * (R1-R2, R2-R3, R3-R4) with defaults. Each entry has separate over
 * and under side configs. Validates each side's directionCheck and
 * directionBoundary.
 */
function normalizeOupAdvancedGaps(stored: unknown): OupAdvancedGapConfig[] {
    if (!Array.isArray(stored) || stored.length === 0) {
        return DEFAULT_OUP_ADVANCED_GAPS.map(g => ({
            over: { ...g.over },
            under: { ...g.under },
        }));
    }
    const normalizeSide = (side: any, defaultBoundary: number) => ({
        enabled: side?.enabled !== false,
        maxGap: Math.max(0, finiteStoredNumber(side?.maxGap, 0.3)),
        directionCheck:
            side?.directionCheck === 'above' || side?.directionCheck === 'below' ? side.directionCheck : 'none',
        directionBoundary: Math.min(
            9,
            Math.max(0, Math.round(finiteStoredNumber(side?.directionBoundary, defaultBoundary)))
        ),
    });
    const result: OupAdvancedGapConfig[] = stored.map((entry: any, i: number) => ({
        over: normalizeSide(entry?.over, 4),
        under: normalizeSide(entry?.under, i >= 3 ? 5 : 5),
    }));
    // Ensure at least 3 entries for the base 3-pair check.
    while (result.length < 3) {
        result.push({
            over: { ...DEFAULT_OUP_ADVANCED_GAPS[result.length].over },
            under: { ...DEFAULT_OUP_ADVANCED_GAPS[result.length].under },
        });
    }
    // Cap at 8 entries (R1-R2 through R8-R9 = 8 pairs).
    return result.slice(0, 8);
}

// ───────────── Defaults migration v2 (one-time) ─────────────
// A shipped-defaults revision: values that were saved by earlier
// versions as the resolved DEFAULT (never deliberately chosen by the
// user) move to the new defaults exactly once per browser. A marker
// key inside the same storage blob records that v2 ran; any LATER
// explicit user choice — including re-choosing an old default — is
// always preserved afterwards.
//
// Flips applied when the marker is absent:
//   1. settlementSoundsEnabled: false → true        (sound ON by default)
//   2. rise_fall.purchaseDuration: 3 → 1            (duration default 1)
//   3. rise_fall/even_odd/over_under
//      .executionMode: 'conditions' → 'continuous'  (back-to-back default)
//   4. rise_fall.riseFallHedgeCountdown: true → false (hedge countdown OFF)
const DEFAULTS_MIGRATION_MARKER = 'dtl_defaults_v2_applied';
const DEFAULTS_MIGRATION_EXECUTION_MODE_TYPES: DigitContractType[] = ['rise_fall', 'even_odd', 'over_under'];

export function applyTradingLabDefaultsV2(): void {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            // Fresh install: nothing to flip, but still record the marker
            // so a later explicit choice (e.g. re-choosing duration 3) is
            // never mistaken for the old implicit default.
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ [DEFAULTS_MIGRATION_MARKER]: true }));
            return;
        }
        const blob = JSON.parse(raw) as Record<string, any>;
        if (typeof blob !== 'object' || blob === null || Array.isArray(blob)) return;
        if (blob[DEFAULTS_MIGRATION_MARKER] === true) return;
        // 1. Settlement sounds: ON by default — the old implicit `false`
        //    (persisted on mount by earlier versions) flips to `true`.
        if (blob.settlementSoundsEnabled === false) {
            blob.settlementSoundsEnabled = true;
        }
        const riseFall = blob.rise_fall;
        if (typeof riseFall === 'object' && riseFall !== null) {
            // 2. Rise/Fall default duration 3 → 1.
            if (riseFall.purchaseDuration === 3) {
                riseFall.purchaseDuration = 1;
            }
            // 4. Rise + Fall hedge countdown: OFF by default.
            if (riseFall.riseFallHedgeCountdown === true) {
                riseFall.riseFallHedgeCountdown = false;
            }
        }
        // 3. Execution mode: 'Back to back after first signal' by default
        //    for the three basic contracts.
        DEFAULTS_MIGRATION_EXECUTION_MODE_TYPES.forEach(ct => {
            const stored = blob[ct];
            if (typeof stored === 'object' && stored !== null && stored.executionMode === 'conditions') {
                stored.executionMode = 'continuous';
            }
        });
        blob[DEFAULTS_MIGRATION_MARKER] = true;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
    } catch {
        // Malformed or unavailable storage: the fresh-default paths below
        // already produce the v2 defaults, so failing silently is safe.
    }
}

// ───────────── Defaults migration v3 (one-time) ─────────────
// The Accumulators' default growth rate moved to the standalone app's
// canonical 3% per tick (0.03) — the percentage the chart's growing
// barriers follow. Every accumulator config saved before that revision
// carries 0.01 strictly because 1% was the old shipped default (never a
// deliberate choice), so it flips to 0.03 exactly once per browser.
// Any other stored rate (0.02 / 0.04 / 0.05) was explicitly picked from
// the dropdown and is always preserved.
const DEFAULTS_MIGRATION_V3_MARKER = 'dtl_defaults_v3_applied';
const OLD_ACCUMULATOR_GROWTH_DEFAULT = 0.01;

export function applyTradingLabDefaultsV3(): void {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ [DEFAULTS_MIGRATION_V3_MARKER]: true }));
            return;
        }
        const blob = JSON.parse(raw) as Record<string, any>;
        if (typeof blob !== 'object' || blob === null || Array.isArray(blob)) return;
        if (blob[DEFAULTS_MIGRATION_V3_MARKER] === true) return;
        const accumulators = blob.accumulators;
        if (
            typeof accumulators === 'object' &&
            accumulators !== null &&
            accumulators.accumulatorGrowthRate === OLD_ACCUMULATOR_GROWTH_DEFAULT
        ) {
            accumulators.accumulatorGrowthRate = DEFAULT_CONFIG.accumulatorGrowthRate;
        }
        blob[DEFAULTS_MIGRATION_V3_MARKER] = true;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
    } catch {
        // Malformed or unavailable storage: the fresh-default paths below
        // already produce the v3 defaults, so failing silently is safe.
    }
}

// New contract families share one defaults table (all barrier /
// multiplier defaults live in DEFAULT_CONFIG); only the per-family
// duration defaults differ, and every one of them was verified against
// live proposal responses (see deriv-contract-catalog.ts). Execution
// mode defaults to back-to-back — the family's side selector IS the
// trade signal, matching the migrated Rise/Fall default.
const NEW_FAMILY_CONFIG_DEFAULTS: Record<NewContractFamily, Partial<ContractTypeConfig>> = {
    multipliers: { purchaseDuration: 1, durationUnit: 'm', executionMode: 'continuous' },
    touch_no_touch: { purchaseDuration: 5, durationUnit: 'm', executionMode: 'continuous' },
    vanilla_options: { purchaseDuration: 30, durationUnit: 'm', executionMode: 'continuous' },
    turbo_options: { purchaseDuration: 15, durationUnit: 's', executionMode: 'continuous' },
    between_contracts: { purchaseDuration: 5, durationUnit: 'm', executionMode: 'continuous' },
    in_out_contracts: { purchaseDuration: 5, durationUnit: 'm', executionMode: 'continuous' },
    asian_options: { purchaseDuration: 5, durationUnit: 't', executionMode: 'continuous' },
    reset_call_put: { purchaseDuration: 10, durationUnit: 'm', executionMode: 'continuous' },
    // Accumulators: no user duration at all (the contract runs until
    // the growing barrier breaks or the API's maximum ticks are
    // reached). The duration fields stay on safe defaults and are never
    // sent in the ACCU proposal (hideDuration keeps the UI off them).
    accumulators: { purchaseDuration: 1, durationUnit: 't', executionMode: 'continuous' },
};

const NEW_FAMILY_CONFIG_ENTRIES = (
    stored: Partial<Record<string, unknown>> | undefined
): Pick<Record<DigitContractType, ContractTypeConfig>, NewContractFamily> => ({
    multipliers: mergeStoredConfig(
        stored?.multipliers as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.multipliers
    ),
    touch_no_touch: mergeStoredConfig(
        stored?.touch_no_touch as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.touch_no_touch
    ),
    vanilla_options: mergeStoredConfig(
        stored?.vanilla_options as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.vanilla_options
    ),
    turbo_options: mergeStoredConfig(
        stored?.turbo_options as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.turbo_options
    ),
    between_contracts: mergeStoredConfig(
        stored?.between_contracts as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.between_contracts
    ),
    in_out_contracts: mergeStoredConfig(
        stored?.in_out_contracts as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.in_out_contracts
    ),
    asian_options: mergeStoredConfig(
        stored?.asian_options as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.asian_options
    ),
    reset_call_put: mergeStoredConfig(
        stored?.reset_call_put as Partial<ContractTypeConfig> | undefined,
        NEW_FAMILY_CONFIG_DEFAULTS.reset_call_put
    ),
    accumulators: (() => {
        const accumulatorConfig = mergeStoredConfig(
            stored?.accumulators as Partial<ContractTypeConfig> | undefined,
            NEW_FAMILY_CONFIG_DEFAULTS.accumulators
        );
        // Accumulators carry NO money management — the zip-faithful
        // control set is the growth rate + optional take-profit (the
        // Accumulator Settings card) and the stake (Trade Settings).
        // Pin the stored selection to 'none' so a stale MM choice from
        // before the MM area was removed can never silently drive
        // accumulator stakes.
        accumulatorConfig.mmType = 'none';
        return accumulatorConfig;
    })(),
});

// ───────────── Defaults migration v4 (one-time) ─────────────
// Hybrid Automation's UNDER minimum-digits default moved from 2 to 3
// (matching Over). A stored 2 was the old shipped default — persisted
// automatically, never a deliberate choice — so it flips to 3 exactly
// once per browser. Any value stored AFTER this migration ran (marker
// inside the same blob) is a genuine user choice and is preserved,
// including a deliberate re-selection of 2.
const DEFAULTS_MIGRATION_V4_MARKER = 'dtl_defaults_v4_applied';
const OLD_HYBRID_UNDER_MIN_DEFAULT = 2;

export function applyTradingLabDefaultsV4(): void {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ [DEFAULTS_MIGRATION_V4_MARKER]: true }));
            return;
        }
        const blob = JSON.parse(raw) as Record<string, any>;
        if (typeof blob !== 'object' || blob === null || Array.isArray(blob)) return;
        if (blob[DEFAULTS_MIGRATION_V4_MARKER] === true) return;
        const hybrid = blob.hybrid_automation;
        if (
            typeof hybrid === 'object' &&
            hybrid !== null &&
            hybrid.hybridUnderMinDigits === OLD_HYBRID_UNDER_MIN_DEFAULT
        ) {
            hybrid.hybridUnderMinDigits = 3;
        }
        blob[DEFAULTS_MIGRATION_V4_MARKER] = true;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
    } catch {
        // Malformed or unavailable storage: fresh-default paths already
        // produce the v4 defaults, so failing silently is safe.
    }
}

export function loadAllConfigs(): Record<DigitContractType, ContractTypeConfig> {
    try {
        // One-time defaults migrations — run BEFORE the blob is read so
        // both this load and every later read see the migrated values.
        applyTradingLabDefaultsV2();
        applyTradingLabDefaultsV3();
        applyTradingLabDefaultsV4();
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw)
            return {
                over_under: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
                over_under_automation: mergeStoredConfig(undefined, {
                    prediction: 'over',
                    executionMode: 'continuous',
                }),
                even_odd: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
                matches_differs: mergeStoredConfig(),
                matches_tool: mergeStoredConfig(undefined, { prediction: 'matches', executionMode: 'continuous' }),
                differs_tool: mergeStoredConfig(undefined, { prediction: 'differs', executionMode: 'continuous' }),
                signal_seeker: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
                // Hybrid Automation — Martingale is THIS tool's first-use
                // default only (blueprint §1.3/§8); the stored user choice
                // always wins over the defaults after the first load.
                hybrid_automation: mergeStoredConfig(undefined, {
                    prediction: 'differs',
                    executionMode: 'continuous',
                    mmType: 'martingale',
                }),
                // Digit Trading Automation — sequential execution engine;
                // Start is gated by the sequence itself (the runtime owns
                // the contracts), so no prediction is required.
                digit_trading_automation: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
                // Digit Trading Automation V2 — the factory MM is
                // MARTINGALE for THIS tool only (V2 spec §4.3; a stored
                // user choice still wins through the merge order).
                digit_trading_automation_v2: mergeStoredConfig(undefined, {
                    executionMode: 'continuous',
                    mmType: 'martingale',
                }),
                advanced_over_under_pro: mergeStoredConfig(undefined, {
                    prediction: 'over',
                    executionMode: 'continuous',
                }),
                rise_fall: mergeStoredConfig(undefined, { purchaseDuration: 1, executionMode: 'continuous' }),
                rise_fall_boom_crash: normalizeBoomCrashConfig(
                    mergeStoredConfig(undefined, { purchaseDuration: 1, executionMode: 'continuous' })
                ),
                rise_fall_tool: mergeStoredConfig(undefined, { purchaseDuration: 1, durationUnit: 'm' }),
                only_ups_downs: mergeStoredConfig(undefined, { purchaseDuration: 2 }),
                high_low_tick: mergeStoredConfig(undefined, {
                    prediction: 'tick_high',
                    // Default tick duration is 5 (was 10). The selected tick
                    // is also 5, so the default market trades the full
                    // 5-tick window with the selected tick at the last
                    // position. Users can still adjust the duration up to
                    // 10 ticks in the UI.
                    purchaseDuration: 5,
                    durationUnit: 't',
                    highLowTickSelectedTick: 5,
                }),
                strategy_builder: mergeStoredConfig(),
                ...NEW_FAMILY_CONFIG_ENTRIES(undefined),
            };
        const parsed = JSON.parse(raw) as StoredConfig;
        return {
            over_under: mergeStoredConfig(parsed.over_under, { executionMode: 'continuous' }),
            over_under_automation: mergeStoredConfig(parsed.over_under_automation, {
                prediction: 'over',
                executionMode: 'continuous',
            }),
            even_odd: mergeStoredConfig(parsed.even_odd, { executionMode: 'continuous' }),
            matches_differs: mergeStoredConfig(parsed.matches_differs),
            matches_tool: mergeStoredConfig(parsed.matches_tool, {
                prediction: 'matches',
                executionMode: 'continuous',
            }),
            differs_tool: mergeStoredConfig(parsed.differs_tool, {
                prediction: 'differs',
                executionMode: 'continuous',
            }),
            signal_seeker: mergeStoredConfig(parsed.signal_seeker, { executionMode: 'continuous' }),
            // Hybrid Automation — Martingale default for this tool only;
            // the user's saved money management (any supported method)
            // is preserved by the merge order (stored > defaults).
            hybrid_automation: mergeStoredConfig(parsed.hybrid_automation, {
                prediction: 'differs',
                executionMode: 'continuous',
                mmType: 'martingale',
            }),
            // Digit Trading Automation — stored user config preserved by
            // the merge order (mergeStoredConfig sanitizes dtaSequence).
            digit_trading_automation: mergeStoredConfig(parsed.digit_trading_automation, {
                executionMode: 'continuous',
            }),
            // Digit Trading Automation V2 — stored user config preserved
            // by the merge order (sanitized dtv2* fields); the factory
            // MM default is martingale for THIS tool only.
            digit_trading_automation_v2: mergeStoredConfig(parsed.digit_trading_automation_v2, {
                executionMode: 'continuous',
                mmType: 'martingale',
            }),
            advanced_over_under_pro: mergeStoredConfig(parsed.advanced_over_under_pro, {
                prediction: 'over',
                executionMode: 'continuous',
            }),
            rise_fall: mergeStoredConfig(parsed.rise_fall, { purchaseDuration: 1, executionMode: 'continuous' }),
            rise_fall_boom_crash: normalizeBoomCrashConfig(
                mergeStoredConfig(parsed.rise_fall_boom_crash, { purchaseDuration: 1, executionMode: 'continuous' })
            ),
            rise_fall_tool: {
                ...mergeStoredConfig(parsed.rise_fall_tool, { purchaseDuration: 1, durationUnit: 'm' }),
                purchaseDuration: 1,
                durationUnit: 'm' as DurationUnit,
            },
            only_ups_downs: mergeStoredConfig(parsed.only_ups_downs, { purchaseDuration: 2 }),
            // High/Low Tick is a tick-duration contract: durationUnit is
            // always forced to 't' (never seconds/minutes), mirroring how
            // rise_fall_tool pins its own unit after the merge.
            high_low_tick: {
                ...mergeStoredConfig(parsed.high_low_tick, {
                    prediction: 'tick_high',
                    // Default tick duration is 5 (was 10). Stored
                    // user-overridden values are still preserved by
                    // mergeStoredConfig; this only sets the default for
                    // new installs / when no stored value exists.
                    purchaseDuration: 5,
                    highLowTickSelectedTick: 5,
                }),
                durationUnit: 't' as DurationUnit,
            },
            strategy_builder: mergeStoredConfig(parsed.strategy_builder),
            ...NEW_FAMILY_CONFIG_ENTRIES(parsed),
        };
    } catch {
        return {
            over_under: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
            over_under_automation: mergeStoredConfig(undefined, { prediction: 'over', executionMode: 'continuous' }),
            even_odd: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
            matches_differs: mergeStoredConfig(),
            matches_tool: mergeStoredConfig(undefined, { prediction: 'matches', executionMode: 'continuous' }),
            differs_tool: mergeStoredConfig(undefined, { prediction: 'differs', executionMode: 'continuous' }),
            signal_seeker: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
            hybrid_automation: mergeStoredConfig(undefined, {
                prediction: 'differs',
                executionMode: 'continuous',
                mmType: 'martingale',
            }),
            digit_trading_automation: mergeStoredConfig(undefined, { executionMode: 'continuous' }),
            digit_trading_automation_v2: mergeStoredConfig(undefined, {
                executionMode: 'continuous',
                mmType: 'martingale',
            }),
            advanced_over_under_pro: mergeStoredConfig(undefined, { prediction: 'over', executionMode: 'continuous' }),
            rise_fall: mergeStoredConfig(undefined, { purchaseDuration: 1, executionMode: 'continuous' }),
            rise_fall_boom_crash: normalizeBoomCrashConfig(
                mergeStoredConfig(undefined, { purchaseDuration: 1, executionMode: 'continuous' })
            ),
            rise_fall_tool: mergeStoredConfig(undefined, { purchaseDuration: 1, durationUnit: 'm' }),
            only_ups_downs: mergeStoredConfig(undefined, { purchaseDuration: 2 }),
            high_low_tick: mergeStoredConfig(undefined, {
                prediction: 'tick_high',
                // Default tick duration is 5 (was 10). The selected
                // tick (5) is still valid since 5 ≤ 5.
                purchaseDuration: 5,
                durationUnit: 't',
                highLowTickSelectedTick: 5,
            }),
            strategy_builder: mergeStoredConfig(),
            ...NEW_FAMILY_CONFIG_ENTRIES(undefined),
        };
    }
}

export function saveConfig(contractType: DigitContractType, config: ContractTypeConfig): void {
    try {
        const all = loadAllConfigs();
        all[contractType] = config;
        const existingRaw = localStorage.getItem(STORAGE_KEY);
        let existing: Record<string, unknown> = {};
        try {
            existing = JSON.parse(existingRaw || '{}');
        } catch {
            /* empty */
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...existing, ...all }));
    } catch {
        /* silent */
    }
}

export function saveAnalysisPrefs(data: {
    contractType: DigitContractType;
    tickCount: number;
    barrier: number;
    barrierMode?: BarrierMode;
    barrierRank?: string;
    settlementSoundsEnabled?: boolean;
}): void {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        let existing: Record<string, unknown> = {};
        try {
            existing = JSON.parse(raw || '{}');
        } catch {
            /* empty */
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...existing, ...data }));
    } catch {
        /* silent */
    }
}

// Validate every hedge leg before sending all buy requests together. This
// prevents a known-invalid leg from leaving the user with a partial hedge.
export async function purchaseDigitContractsBatch(
    params: DigitContractPurchaseParams[],
    control: PurchaseExecutionControl = {}
): Promise<DigitContractPurchaseResult[]> {
    if (!params.length) return [];
    if (!isPurchaseExecutionActive(control)) {
        return params.map(() => ({
            contract_id: '',
            buy_price: 0,
            payout: 0,
            balance_after: 0,
            error: 'Hedge purchase cancelled before proposal',
        }));
    }
    if (!api_base?.api) {
        return params.map(() => ({
            contract_id: '',
            buy_price: 0,
            payout: 0,
            balance_after: 0,
            error: 'API not connected',
        }));
    }

    const reference = params[0];
    const hasMixedTiming = params.some(
        item =>
            item.symbol !== reference.symbol ||
            item.currency !== reference.currency ||
            item.duration !== reference.duration ||
            (item.durationUnit || 't') !== (reference.durationUnit || 't') ||
            // High/Low Tick hedge legs must also share the selected tick so
            // both legs settle on the same exit tick — a mismatched tick would
            // silently break the same-entry/same-exit hedge invariant.
            (isHighLowTickDerivType(item.contractType) && (item.selectedTick ?? 0) !== (reference.selectedTick ?? 0))
    );
    if (hasMixedTiming) {
        return params.map(() => ({
            contract_id: '',
            buy_price: 0,
            payout: 0,
            balance_after: 0,
            error: 'Hedge batch requires one market, currency, duration, duration unit, and selected tick.',
        }));
    }

    const proposals = await Promise.all(
        params.map(async item => {
            if (!isPurchaseExecutionActive(control)) return { error: 'Hedge purchase cancelled before proposal' };
            // Shared request builder — byte-identical to the single-contract
            // proposal shape for every contract type, including the
            // High/Low Tick legs (underlying_symbol + selected_tick, never a
            // parallel `symbol` field).
            const request = makeProposalRequest(item);
            try {
                const response: any = await api_base.api.send(request);
                if (!isPurchaseExecutionActive(control)) return { error: 'Hedge purchase cancelled before buy' };
                if (response?.error || !response?.proposal?.id) {
                    return {
                        error: String(response?.error?.message || response?.error?.code || 'No proposal response'),
                    };
                }
                return {
                    proposalId: String(response.proposal.id),
                    askPrice: parseFloat(response.proposal.ask_price) || item.stake,
                    // Each hedge leg mirrors with ITS OWN contract parameters.
                    copyParameters: toCopyTradingParameters(request),
                };
            } catch (error: unknown) {
                return { error: error instanceof Error ? error.message : 'Proposal network error' };
            }
        })
    );

    const invalidProposal = proposals.find(proposal => 'error' in proposal);
    if (invalidProposal && 'error' in invalidProposal) {
        return params.map(() => ({
            contract_id: '',
            buy_price: 0,
            payout: 0,
            balance_after: 0,
            error: `Hedge proposal failed: ${invalidProposal.error}`,
        }));
    }

    if (!isPurchaseExecutionActive(control)) {
        return params.map(() => ({
            contract_id: '',
            buy_price: 0,
            payout: 0,
            balance_after: 0,
            error: 'Hedge purchase cancelled before buy',
        }));
    }

    return Promise.all(
        proposals.map(async (proposal, index) => {
            if (!('proposalId' in proposal)) {
                return {
                    contract_id: '',
                    buy_price: 0,
                    payout: 0,
                    balance_after: 0,
                    error: 'Hedge proposal unavailable',
                };
            }
            if (!isPurchaseExecutionActive(control)) {
                return {
                    contract_id: '',
                    buy_price: 0,
                    payout: 0,
                    balance_after: 0,
                    error: 'Hedge purchase cancelled before buy',
                };
            }
            // Each leg buys directly; only accepted legs are mirrored, without awaiting copying.
            const legCopyParameters = (proposal as { copyParameters?: Record<string, unknown> }).copyParameters || {};
            const legCopySourceId = makeCopySourceTransactionId();
            try {
                const response: any = await sendLabPurchase({ buy: proposal.proposalId, price: proposal.askPrice });
                if (response?.error || !response?.buy || !response.buy.contract_id) {
                    abortCopyTradeMirroring(legCopySourceId);
                    return {
                        contract_id: '',
                        buy_price: 0,
                        payout: 0,
                        balance_after: 0,
                        error: `Hedge buy failed: ${String(response?.error?.message || response?.error?.code || 'No buy response')}`,
                    };
                }
                // Copy accepted legs independently without blocking trader execution.
                dispatchCopyTradeMirroring(legCopyParameters, legCopySourceId);
                return {
                    contract_id: String(response.buy.contract_id),
                    buy_price: parseFloat(response.buy.buy_price) || params[index].stake,
                    payout: parseFloat(response.buy.payout) || 0,
                    balance_after: parseFloat(response.buy.balance_after) || 0,
                    buy_time: response.buy.buy_time,
                    transaction_ids: response.buy.transaction_ids
                        ? { buy: parseInt(response.buy.transaction_ids.buy) }
                        : undefined,
                };
            } catch (error: unknown) {
                return {
                    contract_id: '',
                    buy_price: 0,
                    payout: 0,
                    balance_after: 0,
                    error: `Hedge buy failed: ${error instanceof Error ? error.message : 'Network error'}`,
                };
            }
        })
    ).then((results: DigitContractPurchaseResult[]) => {
        // ── Purchased legs are REAL MONEY — they are never rewritten into
        // errors. An earlier revision marked an entire batch as an error
        // when the broker acknowledged the legs with different buy_time
        // values (a same-entry mismatch), expecting the caller to retry.
        // That silently ORPHANED the already-purchased contracts: the
        // stakes were deducted on the broker, yet the caller saw a failed
        // batch, so no settlement subscription was ever attached — the
        // legs settled on the broker and vanished from the journal,
        // session, money management and the next hedge (the exact
        // "purchased and deducted but the hedging legs never settle"
        // report). Worst case, every retry bought ANOTHER real pair that
        // was discarded the same way.
        //
        // The same-entry invariant is still enforced — one layer up. Each
        // hedge block in the lab already detects split buy
        // acknowledgments (buy_time mismatch) and stops NEW entries with
        // an explicit timing warning, while the purchased legs keep their
        // settlement subscriptions, their journal lines, their drawer
        // cards and their combined-P&L decision. Purchase logic itself is
        // untouched: same batch, same simultaneous legs, same entry/exit
        // spots.
        return results;
    });
}

// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — HYBRID AUTOMATION ENGINE (blueprint §4–§7)
//
// Pure, deterministic strategy module for the Hybrid Automation tool.
// NO I/O, NO deps injection, NO React — every function here is unit-
// testable against fixed tick fixtures. The controller
// (`hybrid-automation-controller.ts`) owns the execution lifecycle and
// feeds this engine; the lab owns the subscriptions.
//
// Strategy (blueprint §5–§6):
//   • PRIMARY — least-digit DIGITDIFF scanning, equality patterns A/B/C
//     evaluated on RAW COUNTS (never rounded UI percentages), each
//     signal = captured snapshot + a REAL subsequent breakout tick.
//   • RECOVERY — DIGITOVER 2 (≥3 consecutive 0–2, breakout 4–8) or
//     DIGITUNDER (≥2 consecutive above the prediction, breakout below
//     settings are editable WITHOUT changing the detection ranges.
//   • State machine STOPPED → SCANNING_DIFFERS ⇄ DIFFERS_OPEN →
//     SCANNING_RECOVERY ⇄ RECOVERY_OPEN per blueprint §7.
// ═══════════════════════════════════════════════════════════════════════

// ───────────── Constants ─────────────

/** Prediction defaults. EDITABLE at any time from the Prediction
 * Settings card; the streak/breakout detection ranges DERIVE from the
 * configured values (dynamic entry logic — prediction settings spec §2/§3). */
export const HYBRID_OVER_BARRIER_DEFAULT = 2;
export const HYBRID_UNDER_BARRIER_DEFAULT = 8;

/** Valid prediction ranges — a value is rejected when its required
 * breakout cannot exist: Over X needs streak digits below X (X ≥ 1)
 * AND breakout digits above X excluding 9 (X ≤ 7); Under X needs
 * streak digits above X (X ≤ 8) AND breakout digits below X excluding
 * 0 (X ≥ 2). */
export const HYBRID_OVER_PREDICTION_MIN = 1;
export const HYBRID_OVER_PREDICTION_MAX = 7;
export const HYBRID_UNDER_PREDICTION_MIN = 2;
export const HYBRID_UNDER_PREDICTION_MAX = 8;

export const isValidHybridOverPrediction = (value: unknown): boolean =>
    Number.isInteger(value) &&
    (value as number) >= HYBRID_OVER_PREDICTION_MIN &&
    (value as number) <= HYBRID_OVER_PREDICTION_MAX;

export const isValidHybridUnderPrediction = (value: unknown): boolean =>
    Number.isInteger(value) &&
    (value as number) >= HYBRID_UNDER_PREDICTION_MIN &&
    (value as number) <= HYBRID_UNDER_PREDICTION_MAX;

export const clampHybridOverPrediction = (value: unknown): number =>
    isValidHybridOverPrediction(value)
        ? (value as number)
        : Math.min(HYBRID_OVER_PREDICTION_MAX, Math.max(HYBRID_OVER_PREDICTION_MIN, Math.round(Number(value) || 0)));

export const clampHybridUnderPrediction = (value: unknown): number =>
    isValidHybridUnderPrediction(value)
        ? (value as number)
        : Math.min(HYBRID_UNDER_PREDICTION_MAX, Math.max(HYBRID_UNDER_PREDICTION_MIN, Math.round(Number(value) || 0)));

/** Minimum consecutive digits: any integer 1–10 is a feasible entry
 * condition for both sides (1 = single qualifying digit arms the
 * streak). */
export const HYBRID_MIN_DIGITS_MIN = 1;
export const HYBRID_MIN_DIGITS_MAX = 10;

export const isValidHybridMinDigits = (value: unknown): boolean =>
    Number.isInteger(value) && (value as number) >= HYBRID_MIN_DIGITS_MIN && (value as number) <= HYBRID_MIN_DIGITS_MAX;

export const clampHybridMinDigits = (value: unknown): number =>
    isValidHybridMinDigits(value)
        ? (value as number)
        : Math.min(HYBRID_MIN_DIGITS_MAX, Math.max(HYBRID_MIN_DIGITS_MIN, Math.round(Number(value) || 1)));

/** Streak digits for the configured Over prediction X: every digit
 * strictly BELOW X. */
export const hybridOverStreakDigits = (overBarrier: number): number[] =>
    Array.from({ length: Math.max(0, overBarrier) }, (_, digit) => digit);

/** Breakout digits for the configured Over prediction X: every digit
 * strictly ABOVE X, excluding 9. */
export const hybridOverBreakoutDigits = (overBarrier: number): number[] => {
    const digits: number[] = [];
    for (let digit = overBarrier + 1; digit <= 8; digit += 1) digits.push(digit);
    return digits;
};

/** Streak digits for the configured Under prediction X: every digit
 * strictly ABOVE X. */
export const hybridUnderStreakDigits = (underBarrier: number): number[] => {
    const digits: number[] = [];
    for (let digit = underBarrier + 1; digit <= 9; digit += 1) digits.push(digit);
    return digits;
};

/** Breakout digits for the configured Under prediction X: every digit
 * strictly BELOW X, excluding 0. */
export const hybridUnderBreakoutDigits = (underBarrier: number): number[] => {
    const digits: number[] = [];
    for (let digit = 1; digit <= underBarrier - 1; digit += 1) digits.push(digit);
    return digits;
};

/** DEFAULT minimum consecutive digits — the live thresholds are the
 * user-configured tracker fields (editable in Prediction Settings);
 * these constants name the defaults and nothing else. */
export const HYBRID_OVER_STREAK_MIN = 3;
export const HYBRID_UNDER_STREAK_MIN = 2;
export const HYBRID_OVER_MIN_DIGITS_DEFAULT = HYBRID_OVER_STREAK_MIN;
/** The UNDER minimum-digits DEFAULT moved to 3 (matching Over) — the
 * signal machinery keeps reading the CONFIGURED value, so this changes
 * defaults only, never the entry rules. */
export const HYBRID_UNDER_MIN_DIGITS_DEFAULT = 3;

/** Compact digit-range text ("0–2", "4, 6, 8") for monitor reasons. */
export const formatHybridDigitRuns = (digits: number[]): string => {
    if (!digits.length) return '—';
    const parts: string[] = [];
    let start = digits[0];
    let previous = digits[0];
    for (const digit of digits.slice(1)) {
        if (digit === previous + 1) {
            previous = digit;
            // eslint-disable-next-line no-continue
            continue;
        }
        parts.push(start === previous ? `${start}` : `${start}–${previous}`);
        start = digit;
        previous = digit;
    }
    parts.push(start === previous ? `${start}` : `${start}–${previous}`);
    return parts.join(', ');
};

/** Shared default analysis window (blueprint §4: 1,000 ticks per market
 * when consistent with the app — the lab's "Ticks to Analyse" default). */
export const HYBRID_DEFAULT_TICK_WINDOW = 1000;

// ───────────── Types ─────────────

/** Explicit strategy state machine (blueprint §7 diagram). */
export type HybridPhase = 'STOPPED' | 'SCANNING_DIFFERS' | 'DIFFERS_OPEN' | 'SCANNING_RECOVERY' | 'RECOVERY_OPEN';

/** User-facing run-state label (blueprint §2.4). */
export type HybridRunStateLabel =
    | 'Stopped'
    | 'Scanning Differs'
    | 'Differs Running'
    | 'Scanning Recovery'
    | 'Recovery Running';

export const hybridRunStateLabel = (phase: HybridPhase): HybridRunStateLabel => {
    switch (phase) {
        case 'STOPPED':
            return 'Stopped';
        case 'SCANNING_DIFFERS':
            return 'Scanning Differs';
        case 'DIFFERS_OPEN':
            return 'Differs Running';
        case 'SCANNING_RECOVERY':
            return 'Scanning Recovery';
        case 'RECOVERY_OPEN':
            return 'Recovery Running';
    }
};

/** Differs equality pattern (blueprint §5). B (three-way tie) is the
 * higher-priority form of A; C is the independent rank2==rank3 form. */
export type HybridDiffersPattern = 'A' | 'B' | 'C';

/** One market's digit distribution over ITS OWN rolling window
 * (blueprint §4 — raw counts are the source of truth). */
export type HybridDistribution = {
    counts: number[];
    percentages: number[];
    sampleSize: number;
    /** Digits 0–9 ordered by descending raw count, ascending digit
     * tie-break (blueprint §4 rank assignment). */
    ranks: number[];
    /** The least-appearing digit: smallest raw count; if tied, the
     * numerically smallest digit (blueprint §4). Always defined once
     * sampleSize > 0. */
    leastDigit: number;
    leastCount: number;
    /** True when 2+ digits share the minimum count (display honesty —
     * the least digit itself is still the deterministic choice above). */
    leastIsTied: boolean;
    /** Strongest valid equality pattern over the top-three ranks. */
    pattern: HybridDiffersPattern | null;
    /** The count gap that would have to close for the next-stronger
     * pattern (0 when a pattern is already valid). */
    equalityGap: number;
};

const EMPTY_COUNTS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

/** Analyze one market's OWN rolling window of last digits (oldest →
 * newest). Raw counts drive every equality decision. */
export const analyzeHybridWindow = (digits: readonly number[]): HybridDistribution => {
    const counts = [...EMPTY_COUNTS];
    for (const digit of digits) {
        if (Number.isInteger(digit) && digit >= 0 && digit <= 9) counts[digit] += 1;
    }
    const sampleSize = counts.reduce((sum, count) => sum + count, 0);
    const percentages = counts.map(count => (sampleSize ? (count * 100) / sampleSize : 0));
    const ranks = Array.from({ length: 10 }, (_, digit) => digit).sort(
        (left, right) => counts[right] - counts[left] || left - right
    );
    // Least-appearing digit — smallest raw count, numerically smallest
    // digit on a tie (blueprint §4; the scan is ascending so the first
    // strict minimum IS the numerically smallest tied digit).
    let leastDigit = 0;
    let leastCount = counts[0];
    let leastIsTied = false;
    for (let digit = 1; digit < 10; digit += 1) {
        if (counts[digit] < leastCount) {
            leastDigit = digit;
            leastCount = counts[digit];
            leastIsTied = false;
        } else if (counts[digit] === leastCount) {
            leastIsTied = true;
        }
    }
    const [rank1, rank2, rank3] = ranks;
    const c1 = counts[rank1];
    const c2 = counts[rank2];
    const c3 = counts[rank3];
    let pattern: HybridDiffersPattern | null = null;
    let equalityGap = 0;
    if (c1 === c2 && c2 === c3) {
        pattern = 'B';
    } else if (c1 === c2) {
        pattern = 'A';
        equalityGap = 0;
    } else if (c2 === c3) {
        pattern = 'C';
        equalityGap = 0;
    } else {
        // Closest-to-qualifying: the smallest adjacent top-three gap.
        equalityGap = Math.min(c1 - c2, c2 - c3);
    }
    return {
        counts,
        percentages,
        sampleSize,
        ranks,
        leastDigit,
        leastCount,
        leastIsTied,
        pattern,
        equalityGap,
    };
};

// ───────────── Differs signal detection (blueprint §5) ─────────────

/** A fired differs breakout event. The captured snapshot travels with
 * the signal — the purchase uses THESE values even if the window keeps
 * moving (blueprint §4 snapshot/breakout sequencing). */
export type HybridDiffersSignal = {
    kind: 'differs';
    /** Tick id of the BREAKOUT tick (the event identity — one purchase
     * per distinct qualifying breakout event). */
    tickId: number;
    /** Tick id of the preceding least-digit tick. */
    armedTickId: number;
    symbol: string;
    pattern: HybridDiffersPattern;
    /** The captured least-appearing digit = the DIGITDIFF barrier. */
    leastDigit: number;
    /** Captured top-three ranked digits (snapshot honesty for the
     * journal and the monitor). */
    topThree: number[];
    counts: number[];
};

/** A fired recovery breakout event (blueprint §6). */
export type HybridRecoverySignal = {
    kind: 'recovery';
    /** Tick id of the BREAKOUT tick. */
    tickId: number;
    symbol: string;
    side: 'over' | 'under';
    /** Contract for the purchase: DIGITOVER / DIGITUNDER. */
    contractType: 'DIGITOVER' | 'DIGITUNDER';
    /** Streak length that qualified the entry. */
    streakLength: number;
    /** The minimum-digits threshold that qualified this signal (the
     * tracker's configured value at signal time). */
    minDigits: number;
};

export type HybridSignal = HybridDiffersSignal | HybridRecoverySignal;

/** Internal differs arm state: the snapshot captured while the observed
 * tick IS the least-appearing digit and a pattern is valid. The NEXT
 * tick's breakaway completes the signal. */
type HybridDiffersArm = {
    armedTickId: number;
    leastDigit: number;
    pattern: HybridDiffersPattern;
    topThree: number[];
    counts: number[];
};

/** Per-market tracker: rolling window + differs arm + recovery streaks.
 * Blueprint §4 — an unambiguous tick sequence, per-market isolation,
 * and no retroactive re-evaluation of a moved window. */
export type HybridMarketTracker = {
    symbol: string;
    window: number[];
    windowLimit: number;
    revision: number;
    /** Tick id of the most recent accepted tick. */
    lastTickId: number | null;
    lastDigit: number | null;
    /** ms epoch of the most recent accepted tick (freshness). */
    observedAt: number;
    differsArm: HybridDiffersArm | null;
    /** Consecutive digits strictly below `overBarrier` ending at the
     * most recent tick. */
    overStreak: number;
    /** Consecutive digits strictly above `underBarrier` ending at the
     * most recent tick. */
    underStreak: number;
    /** The market's configured Over prediction (X) — streak digits are
     * strictly below it; breakouts land strictly above it (no 9). */
    overBarrier: number;
    /** The market's configured Under prediction (X) — streak digits are
     * strictly above it; breakouts land strictly below it (no 0). */
    underBarrier: number;
    /** The market's configured OVER minimum consecutive digits (N):
     * N+ consecutive digits strictly below overBarrier arm the entry. */
    overMinDigits: number;
    /** The market's configured UNDER minimum consecutive digits (N):
     * N+ consecutive digits strictly above underBarrier arm the entry. */
    underMinDigits: number;
};

export const createHybridMarketTracker = (
    symbol: string,
    windowLimit = HYBRID_DEFAULT_TICK_WINDOW,
    overBarrier: number = HYBRID_OVER_BARRIER_DEFAULT,
    underBarrier: number = HYBRID_UNDER_BARRIER_DEFAULT,
    overMinDigits: number = HYBRID_OVER_MIN_DIGITS_DEFAULT,
    underMinDigits: number = HYBRID_UNDER_MIN_DIGITS_DEFAULT
): HybridMarketTracker => ({
    symbol,
    window: [],
    windowLimit: Math.max(1, Math.round(windowLimit)),
    revision: 0,
    lastTickId: null,
    lastDigit: null,
    observedAt: 0,
    differsArm: null,
    overStreak: 0,
    underStreak: 0,
    overBarrier: clampHybridOverPrediction(overBarrier),
    underBarrier: clampHybridUnderPrediction(underBarrier),
    overMinDigits: clampHybridMinDigits(overMinDigits),
    underMinDigits: clampHybridMinDigits(underMinDigits),
});

/** Apply newly configured predictions to a tracker WITHOUT resetting
 * its analysis: the streak counters are recomputed from the market's
 * OWN window under the new ranges, so the next breakout evaluation is
 * never stale (prediction settings spec §5). Returns the SAME tracker
 * object when nothing changed. */
export const setHybridTrackerBarriers = (
    tracker: HybridMarketTracker,
    overBarrier: number,
    underBarrier: number,
    overMinDigits?: number,
    underMinDigits?: number
): HybridMarketTracker => {
    const over = clampHybridOverPrediction(overBarrier);
    const under = clampHybridUnderPrediction(underBarrier);
    const overMin = overMinDigits === undefined ? tracker.overMinDigits : clampHybridMinDigits(overMinDigits);
    const underMin = underMinDigits === undefined ? tracker.underMinDigits : clampHybridMinDigits(underMinDigits);
    if (
        tracker.overBarrier === over &&
        tracker.underBarrier === under &&
        tracker.overMinDigits === overMin &&
        tracker.underMinDigits === underMin
    )
        return tracker;
    // Streak counters depend on the BARRIERS only — recompute them from
    // the market's own window when a barrier moved; a threshold-only
    // change needs no recompute (qualification is compared live). No
    // window, differs-arm, or subscription state is touched.
    const barriersMoved = tracker.overBarrier !== over || tracker.underBarrier !== under;
    const trailingRun = (digits: number[]): number => {
        let run = 0;
        for (let index = tracker.window.length - 1; index >= 0; index -= 1) {
            if (!digits.includes(tracker.window[index])) break;
            run += 1;
        }
        return run;
    };
    return {
        ...tracker,
        overBarrier: over,
        underBarrier: under,
        overMinDigits: overMin,
        underMinDigits: underMin,
        overStreak: barriersMoved ? trailingRun(hybridOverStreakDigits(over)) : tracker.overStreak,
        underStreak: barriersMoved ? trailingRun(hybridUnderStreakDigits(under)) : tracker.underStreak,
    };
};

/** Observe ONE settled last-digit tick. Returns every signal the tick
 * completes (differs breakaway and/or recovery breakout — the scanner
 * filters by the active phase). Dedupes by tick id so a replayed or
 * duplicated feed event can never fire twice (blueprint §5/§10.15). */
export const observeHybridTick = (
    tracker: HybridMarketTracker,
    digit: number,
    tickId: number,
    observedAt: number = Date.now()
): { tracker: HybridMarketTracker; signals: HybridSignal[] } => {
    if (tracker.lastTickId !== null && tickId <= tracker.lastTickId) {
        return { tracker, signals: [] };
    }
    const signals: HybridSignal[] = [];
    // 1. DIFFERS — a breakout against the armed snapshot completes the
    //    signal BEFORE the window moves (the arm's snapshot is frozen).
    const arm = tracker.differsArm;
    if (arm && digit !== arm.leastDigit) {
        // Pattern C extra condition: the breakout must land on one of
        // the digits currently classified rank1/rank2/rank3 in the
        // CAPTURED snapshot (blueprint §5 Pattern C).
        const landsOnRank123 = arm.pattern !== 'C' || arm.topThree.includes(digit);
        if (landsOnRank123) {
            signals.push({
                kind: 'differs',
                tickId,
                armedTickId: arm.armedTickId,
                symbol: tracker.symbol,
                pattern: arm.pattern,
                leastDigit: arm.leastDigit,
                topThree: arm.topThree,
                counts: arm.counts,
            });
        }
    }
    // 2. RECOVERY — the PRE-tick streak qualified and this tick is a
    //    qualifying breakout for the tracker's CONFIGURED predictions:
    //    Over X breaks out strictly ABOVE X (9 rejected), Under X
    //    breaks out strictly BELOW X (0 rejected); shorter streaks and
    //    streak-side continuations never fire.
    if (tracker.overStreak >= tracker.overMinDigits && hybridOverBreakoutDigits(tracker.overBarrier).includes(digit)) {
        signals.push({
            kind: 'recovery',
            tickId,
            symbol: tracker.symbol,
            side: 'over',
            contractType: 'DIGITOVER',
            streakLength: tracker.overStreak,
            minDigits: tracker.overMinDigits,
        });
    }
    if (
        tracker.underStreak >= tracker.underMinDigits &&
        hybridUnderBreakoutDigits(tracker.underBarrier).includes(digit)
    ) {
        signals.push({
            kind: 'recovery',
            tickId,
            symbol: tracker.symbol,
            side: 'under',
            contractType: 'DIGITUNDER',
            streakLength: tracker.underStreak,
            minDigits: tracker.underMinDigits,
        });
    }
    // 3. Advance the window and the trackers with THIS tick.
    const window = [...tracker.window, digit].slice(-tracker.windowLimit);
    const distribution = analyzeHybridWindow(window);
    // Re-arm differs from the POST-tick snapshot when the observed
    // digit is the least-appearing one and a pattern is valid. The
    // snapshot captured here is the "preceding state" the NEXT tick
    // must break out of (blueprint §5/§4).
    let differsArm: HybridDiffersArm | null = null;
    if (distribution.sampleSize > 0 && digit === distribution.leastDigit && distribution.pattern) {
        differsArm = {
            armedTickId: tickId,
            leastDigit: distribution.leastDigit,
            pattern: distribution.pattern,
            topThree: distribution.ranks.slice(0, 3),
            counts: distribution.counts,
        };
    }
    const overStreak = hybridOverStreakDigits(tracker.overBarrier).includes(digit) ? tracker.overStreak + 1 : 0;
    const underStreak = hybridUnderStreakDigits(tracker.underBarrier).includes(digit) ? tracker.underStreak + 1 : 0;
    const next: HybridMarketTracker = {
        ...tracker,
        window,
        revision: tracker.revision + 1,
        lastTickId: tickId,
        lastDigit: digit,
        observedAt,
        differsArm,
        overStreak,
        underStreak,
    };
    return { tracker: next, signals };
};

/** Reset a tracker's sequence-sensitive state (market selection change,
 * history-length change, reconnect rebuild — blueprint §4). */
export const resetHybridMarketTracker = (tracker: HybridMarketTracker, windowLimit?: number): HybridMarketTracker => ({
    ...tracker,
    window: [],
    revision: 0,
    lastTickId: null,
    lastDigit: null,
    observedAt: 0,
    differsArm: null,
    overStreak: 0,
    underStreak: 0,
    // The configured predictions survive a reset (they are settings,
    // not sequence state).
    ...(windowLimit !== undefined ? { windowLimit: Math.max(1, Math.round(windowLimit)) } : {}),
});

// ───────────── State machine (blueprint §7) ─────────────

export type HybridOutcome = 'WIN' | 'LOSS';

/** Exactly ONE transition per CONFIRMED settlement (blueprint §7):
 * Differs win → Scanning Differs; Differs loss → Scanning Recovery;
 * Recovery win → Scanning Differs; Recovery loss → STAY in Scanning
 * Recovery (a new qualified signal on a different market). The next
 * state is fully determined by the contract kind and the outcome — the
 * table's source states are always the matching *_OPEN phase. */
export const transitionHybrid = (kind: 'differs' | 'recovery', outcome: HybridOutcome): HybridPhase => {
    if (kind === 'differs') {
        return outcome === 'WIN' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
    }
    return outcome === 'WIN' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
};

// ───────────── Recovery cycle model (recovery spec §2/§3) ─────────────

/** Recovery mode: MANUAL counts a configured number of completed
 * (purchased + authoritatively settled) Over/Under recovery trades after
 * each Differs loss; FULL runs the same workflow until the recovery
 * CYCLE's cumulative net P/L (the triggering Differs loss + every
 * settled recovery trade) reaches break-even or positive. */
export type HybridRecoveryMode = 'manual' | 'full';
export const HYBRID_RECOVERY_MODES: HybridRecoveryMode[] = ['manual', 'full'];
export const HYBRID_RECOVERY_MODE_DEFAULT: HybridRecoveryMode = 'manual';

export const isValidHybridRecoveryMode = (value: unknown): value is HybridRecoveryMode =>
    value === 'manual' || value === 'full';

export const normalizeHybridRecoveryMode = (value: unknown): HybridRecoveryMode =>
    isValidHybridRecoveryMode(value) ? value : HYBRID_RECOVERY_MODE_DEFAULT;

export const HYBRID_RECOVERY_ATTEMPTS_MIN = 1;
export const HYBRID_RECOVERY_ATTEMPTS_MAX = 20;
export const HYBRID_RECOVERY_ATTEMPTS_DEFAULT = 1;

export const clampHybridRecoveryAttempts = (value: unknown): number =>
    Math.min(
        HYBRID_RECOVERY_ATTEMPTS_MAX,
        Math.max(HYBRID_RECOVERY_ATTEMPTS_MIN, Math.round(Number(value) || HYBRID_RECOVERY_ATTEMPTS_DEFAULT))
    );

/** Half-cent epsilon — monetary comparisons never use float equality. */
export const HYBRID_RECOVERY_PL_EPSILON = 0.005;

export type HybridRecoveryDecision = 'return_to_differs' | 'continue_recovery';

/** The RECOVERY DECISION after a confirmed recovery settlement
 * (blueprint §7's decision step, made explicit per mode). MANUAL never
 * exits early on individual wins or a positive cycle P/L — only the
 * completed-attempt count decides. FULL exits when the cycle net P/L
 * reaches break-even or positive. */
export const hybridRecoveryDecision = (
    mode: HybridRecoveryMode,
    attemptsCompleted: number,
    attemptsTotal: number,
    cycleNetPl: number
): HybridRecoveryDecision => {
    if (mode === 'manual')
        return attemptsCompleted >= Math.max(HYBRID_RECOVERY_ATTEMPTS_MIN, Math.round(attemptsTotal))
            ? 'return_to_differs'
            : 'continue_recovery';
    return cycleNetPl >= -HYBRID_RECOVERY_PL_EPSILON ? 'return_to_differs' : 'continue_recovery';
};

/** One recovery cycle, captured at INITIALIZATION (the confirmed
 * Differs loss): the mode and the attempt limit are FROZEN for the
 * cycle — settings changes apply from the NEXT cycle (task §4). */
export type HybridRecoveryCycle = {
    mode: HybridRecoveryMode;
    attemptsTotal: number;
    attemptsCompleted: number;
    /** The triggering Differs trade's ACTUAL settled P/L (≤ 0). */
    triggerPl: number;
    /** Trigger loss + every settled recovery trade's actual broker P/L,
     * half-cent precision. */
    cycleNetPl: number;
};

export const createHybridRecoveryCycle = (
    mode: HybridRecoveryMode,
    attemptsTotal: number,
    triggerPl: number
): HybridRecoveryCycle => ({
    mode: normalizeHybridRecoveryMode(mode),
    attemptsTotal: clampHybridRecoveryAttempts(attemptsTotal),
    attemptsCompleted: 0,
    triggerPl: Math.round(triggerPl * 100) / 100,
    cycleNetPl: Math.round(triggerPl * 100) / 100,
});

/** Record ONE settled recovery trade into the cycle. Only the single
 * authoritative settlement path reaches this — rejected purchases,
 * unpurchased signals and duplicate settlement events never do. */
export const recordHybridRecoverySettlement = (cycle: HybridRecoveryCycle, profit: number): HybridRecoveryCycle => ({
    ...cycle,
    attemptsCompleted: cycle.attemptsCompleted + 1,
    cycleNetPl: Math.round((cycle.cycleNetPl + profit) * 100) / 100,
});

// ───────────── Candidate ranking (blueprint §3) ─────────────

/** A rotation-filtered, purchase-ready candidate built from a fired
 * signal. Ranking is deterministic and NEVER overrides eligibility or
 * the no-consecutive-same-market rule. */
export type HybridCandidate = {
    signal: HybridSignal;
    /** Pattern strength for differs: B=3, A=2, C=1; recovery ranks after
     * every differs candidate within its own phase scan (the phases
     * never mix: Scanning Differs sees only differs candidates). */
    patternScore: number;
    /** Raw-count gap that would close the next-stronger equality (0 for
     * valid patterns; recovery uses the streak surplus). */
    gap: number;
};

const DIFFERS_PATTERN_SCORE: Record<HybridDiffersPattern, number> = { B: 3, A: 2, C: 1 };

export const hybridCandidateFor = (signal: HybridSignal): HybridCandidate => {
    if (signal.kind === 'differs') {
        return {
            signal,
            patternScore: DIFFERS_PATTERN_SCORE[signal.pattern],
            gap: 0,
        };
    }
    return {
        signal,
        patternScore: signal.side === 'over' ? 2 : 1,
        gap: signal.streakLength - signal.minDigits,
    };
};

/** Deterministic ordering among simultaneously-qualified candidates:
 * strongest valid equality grouping first (B > A > C), then the
 * smallest remaining gap, then symbol — stable and replayable
 * (blueprint §3: "deterministic ranking based on actual condition
 * fulfillment and tick-count gaps"). */
export const rankHybridCandidates = (candidates: HybridCandidate[]): HybridCandidate[] =>
    [...candidates].sort(
        (left, right) =>
            right.patternScore - left.patternScore ||
            left.gap - right.gap ||
            left.signal.symbol.localeCompare(right.signal.symbol)
    );

// ───────────── Live monitor model (blueprint §3) ─────────────

export type HybridBreakoutState = 'ready' | 'in_progress' | 'absent';

/** Live Markets ranking status (task §5). Derived ONLY from real,
 * current data — a market is never labelled Qualified without a live
 * qualifying condition. */
export type HybridMonitorStatus = 'qualified' | 'near' | 'not_qualified' | 'insufficient' | 'disconnected';

export const HYBRID_MONITOR_STATUS_LABELS: Record<HybridMonitorStatus, string> = {
    qualified: 'Qualified',
    near: 'Near Qualification',
    not_qualified: 'Not Qualified',
    insufficient: 'Insufficient Data',
    disconnected: 'Disconnected',
};

/** Bounded exponential backoff for feed-recovery attempts (1s doubling
 * to a 30s cap — reliable recovery without reconnect storms). */
export const HYBRID_INIT_BACKOFF_MAX_MS = 30_000;
export const hybridInitBackoffMs = (attempts: number): number =>
    Math.min(HYBRID_INIT_BACKOFF_MAX_MS, 1000 * 2 ** Math.max(1, Math.round(attempts)));

/** A live tick accepted before the authoritative history response
 * arrived (held for the chronological merge). */
export type HybridPendingLiveTick = { digit: number; epoch: number };

/** Merge authoritative history with live ticks accepted during
 * initialization WITHOUT losing updates (task §7): live ticks NEWER
 * than the history tail keep their chronological place; overlapping
 * (older/equal-epoch) ticks are deduped; the result is bounded to the
 * analysis window. */
export const hybridMergeHistoryWithLive = (
    historyDigits: number[],
    historyLastEpoch: number | null,
    pendingLive: HybridPendingLiveTick[],
    windowLimit: number
): { digits: number[]; lastEpoch: number | null } => {
    const limit = Math.max(1, Math.round(windowLimit));
    const pending = pendingLive.filter(entry => historyLastEpoch === null || entry.epoch > historyLastEpoch);
    const digits = [...historyDigits, ...pending.map(entry => entry.digit)].slice(-limit);
    const lastEpoch = pending.length ? pending[pending.length - 1].epoch : historyLastEpoch;
    return { digits, lastEpoch };
};

/** Freshness re-own predicate (task §8): an OWNED feed whose freshest
 * tick is older than the stale threshold has silently lost its stream
 * (socket drop / post-reconnect loss — no forget/error event arrives).
 * Markets that never streamed (legitimately quiet/closed) and feeds
 * without an established subscription are NEVER re-owned; a feed that
 * stayed silent after its LAST re-own is left alone (a genuine quiet
 * market, not a dead socket) and becomes eligible again the moment a
 * tick arrives — reconnect storms are impossible. */
export type HybridFeedFreshness = {
    owned: boolean;
    subscriptionId: string | null;
    seq: number;
    observedAt: number;
    reownedAt: number;
    ticksSinceReown: number;
};
export const hybridNeedsFreshnessReown = (feed: HybridFeedFreshness, now: number): boolean =>
    feed.owned &&
    !!feed.subscriptionId &&
    feed.seq > 0 &&
    feed.observedAt > 0 &&
    now - feed.observedAt > HYBRID_STALE_MS &&
    // Probe a silent owned stream once per silent period; if it stayed
    // silent even after the probe, keep verifying on the slower re-arm
    // cadence so a dead stream is always probed again (bounded — one
    // probe per interval, never a storm).
    (feed.reownedAt === 0 || feed.ticksSinceReown > 0 || now - feed.reownedAt > HYBRID_REOWN_REARM_MS);

/** Lightweight market-data latency marks (dev-safe instrumentation):
 * bounded in-memory buffer, no console output, no UI. Pairs of marks
 * (e.g. feed.sub_req → feed.sub_ack) measure the API round trip; the
 * remaining gaps measure application-side processing. */
export type HybridPerfMark = { stage: string; symbol: string | null; at: number };
export const HYBRID_PERF_BUFFER_MAX = 240;
let hybridPerfMarks: HybridPerfMark[] = [];
export const hybridPerfMark = (stage: string, symbol: string | null = null): void => {
    hybridPerfMarks = [...hybridPerfMarks.slice(-(HYBRID_PERF_BUFFER_MAX - 1)), { stage, symbol, at: Date.now() }];
};
export const getHybridPerfMarks = (): HybridPerfMark[] => [...hybridPerfMarks];
export const clearHybridPerfMarks = (): void => {
    hybridPerfMarks = [];
};

/** The monitor's authoritative history request shape — EXACTLY the
 * proven Over/Under Auto Market Monitor seed shape (end:'latest' +
 * style:'ticks' + adjust_start_time:1). Shared by every request site in
 * the lab so Hybrid cannot drift from the working reference. */
export const HYBRID_HISTORY_REQUEST_SHAPE = {
    end: 'latest',
    style: 'ticks',
    adjust_start_time: 1,
} as const;

/** A market whose freshest tick is older than this has an unusually
 * long tick gap — the freshness probe verifies its stream (bounded:
 * at most one probe per silent period plus this re-arm interval). */
export const HYBRID_REOWN_REARM_MS = 60_000;
/** A market whose freshest tick is older than this MIGHT be stale —
 * whether it is REPORTED as Disconnected is decided by
 * hybridStaleFeedDisconnected (failure evidence), never by silence
 * alone. */
export const HYBRID_STALE_MS = 30_000;
/** Below this sample size a market has Insufficient Data. */
export const HYBRID_MIN_SAMPLE = 50;

export type HybridMonitorEntry = {
    symbol: string;
    displayName: string;
    /** Enabled in the Market Category selection — disabled markets are
     * listed as `Disabled / Not monitored`, never hidden. */
    enabled: boolean;
    status: HybridMonitorStatus;
    ready: boolean;
    /** The market's LIVE last digit (null before the first tick) —
     * visual only, never a filter. */
    lastDigit: number | null;
    observedAt: number;
    sampleSize: number;
    topThree: Array<{ digit: number; count: number; percentage: number }>;
    leastDigit: number | null;
    leastPercentage: number;
    pattern: HybridDiffersPattern | null;
    breakoutState: HybridBreakoutState;
    overStreak: number;
    underStreak: number;
    differsEligible: boolean;
    recoveryEligible: boolean;
    reason: string;
};

const percent1 = (value: number): number => Math.round(value * 10) / 10;

/** Build one monitor row from a tracker (or a disabled placeholder). */
/** The feed's live provenance, supplied by the lab for every monitor
 * refresh: a market that has NEVER streamed a live tick is still
 * Connecting/Loading — quiet history epochs must not read as a
 * disconnection (disconnection-repair task §3). */
/** The lab's live view of one market's feed. The optional evidence
 * fields (owned/subscribed/ownAttempts/probePending) let the monitor
 * distinguish a GENUINE disconnection from ordinary tick silence:
 * silence on a healthy owned stream (quiet/closed market) is never
 * reported as Disconnected — only lost ownership without a probe in
 * flight, or failing resubscription attempts, are. */
export type HybridFeedLiveState = {
    everLive: boolean;
    loading: boolean;
    owned?: boolean;
    subscribed?: boolean;
    ownAttempts?: number;
    probePending?: boolean;
};

/** True ONLY when tick silence is backed by failure evidence:
 *  • resubscription attempts failing (ownAttempts > 0), or
 *  • ownership lost (forget/error/reconnect restore) with no freshness
 *    probe in flight (probePending).
 * A feed still reporting ownership (with or without a probe) is a
 * healthy stream awaiting the next tick — quiet markets, closed
 * sessions and throttled tabs must NOT flash Disconnected. Callers
 * that pass only the legacy {everLive, loading} shape keep the
 * historical silence-based semantics. */
export const hybridStaleFeedDisconnected = (feed: HybridFeedLiveState | undefined): boolean => {
    if (!feed || feed.everLive !== true) return false;
    if ((feed.ownAttempts ?? 0) > 0) return true;
    const evidenceProvided =
        feed.owned !== undefined || feed.subscribed !== undefined || feed.probePending !== undefined;
    if (!evidenceProvided) return true;
    return feed.owned !== true && feed.probePending !== true;
};

export const buildHybridMonitorEntry = (
    symbol: string,
    displayName: string,
    enabled: boolean,
    tracker: HybridMarketTracker | undefined,
    distribution: HybridDistribution | undefined,
    feed?: HybridFeedLiveState
): HybridMonitorEntry => {
    if (!enabled || !tracker || !distribution || distribution.sampleSize === 0) {
        // Stale-with-data: a market that WAS live and went silent — the
        // monitor says Disconnected rather than showing stale numbers.
        // A market that never streamed live ticks is Connecting/Loading
        // (Insufficient Data), never Disconnected.
        const stale =
            enabled &&
            feed?.everLive === true &&
            (tracker?.observedAt ?? 0) > 0 &&
            Date.now() - (tracker?.observedAt ?? 0) > HYBRID_STALE_MS;
        // Silence alone is not disconnection: a quiet market with its
        // subscription intact keeps honest statuses (comparative
        // repair — the reference monitor never flags silence).
        const disconnected = stale && hybridStaleFeedDisconnected(feed);
        return {
            symbol,
            displayName,
            enabled,
            status: !enabled ? 'not_qualified' : disconnected ? 'disconnected' : 'insufficient',
            ready: false,
            lastDigit: tracker?.lastDigit ?? null,
            observedAt: tracker?.observedAt ?? 0,
            sampleSize: distribution?.sampleSize ?? 0,
            topThree: [],
            leastDigit: null,
            leastPercentage: 0,
            pattern: null,
            breakoutState: 'absent',
            overStreak: tracker?.overStreak ?? 0,
            underStreak: tracker?.underStreak ?? 0,
            differsEligible: false,
            recoveryEligible: false,
            reason: !enabled
                ? 'Disabled / Not monitored'
                : disconnected
                  ? 'Disconnected — waiting for fresh ticks'
                  : feed?.loading
                    ? 'Collecting tick history…'
                    : (tracker?.observedAt ?? 0) > 0
                      ? 'Awaiting live ticks…'
                      : 'Collecting tick history…',
        };
    }
    const topThree = distribution.ranks.slice(0, 3).map(digit => ({
        digit,
        count: distribution.counts[digit],
        percentage: percent1(distribution.percentages[digit]),
    }));
    // Breakout state: differs arm pending → ready; recovery streak
    // already ≥ min → ready; valid pattern or building streaks → in
    // progress; otherwise absent.
    let breakoutState: HybridBreakoutState = 'absent';
    if (tracker.differsArm) breakoutState = 'ready';
    else if (tracker.overStreak >= tracker.overMinDigits || tracker.underStreak >= tracker.underMinDigits)
        breakoutState = 'ready';
    else if (distribution.pattern || tracker.overStreak > 0 || tracker.underStreak > 0 || distribution.equalityGap <= 2)
        breakoutState = 'in_progress';
    const recoveryEligible =
        tracker.overStreak >= tracker.overMinDigits || tracker.underStreak >= tracker.underMinDigits;
    const reasonParts: string[] = [];
    if (distribution.pattern) {
        reasonParts.push(
            distribution.pattern === 'B'
                ? 'Three-way rank tie (Pattern B)'
                : distribution.pattern === 'A'
                  ? 'Top-two rank tie (Pattern A)'
                  : 'Rank2–rank3 tie (Pattern C)'
        );
    }
    if (tracker.overStreak >= tracker.overMinDigits)
        reasonParts.push(
            `Over streak ${tracker.overStreak}× ${formatHybridDigitRuns(
                hybridOverStreakDigits(tracker.overBarrier)
            )} — awaiting ${formatHybridDigitRuns(hybridOverBreakoutDigits(tracker.overBarrier))} breakout`
        );
    if (tracker.underStreak >= tracker.underMinDigits)
        reasonParts.push(
            `Under streak ${tracker.underStreak}× ${formatHybridDigitRuns(
                hybridUnderStreakDigits(tracker.underBarrier)
            )} — awaiting ${formatHybridDigitRuns(hybridUnderBreakoutDigits(tracker.underBarrier))} breakout`
        );
    if (!reasonParts.length && distribution.equalityGap > 0)
        reasonParts.push(`Top-three gap ${distribution.equalityGap} count(s) from a tie`);
    // Status ladder — Qualified only on a LIVE qualifying condition,
    // Near Qualification on real building state, Insufficient Data below
    // the minimum sample, Disconnected ONLY when a previously-live feed
    // went silent AND failure evidence exists (lost ownership without a
    // probe in flight, or failing resubscription attempts). Ordinary
    // tick silence on an owned stream is not a disconnection.
    const stale = feed?.everLive === true && Date.now() - tracker.observedAt > HYBRID_STALE_MS;
    let status: HybridMonitorStatus;
    if (stale && hybridStaleFeedDisconnected(feed)) {
        status = 'disconnected';
    } else if (distribution.sampleSize < HYBRID_MIN_SAMPLE) {
        status = 'insufficient';
    } else if (distribution.pattern || tracker.differsArm || recoveryEligible) {
        status = 'qualified';
    } else if (
        tracker.overStreak > 0 ||
        tracker.underStreak > 0 ||
        (distribution.equalityGap > 0 && distribution.equalityGap <= 5)
    ) {
        status = 'near';
    } else {
        status = 'not_qualified';
    }
    return {
        symbol,
        displayName,
        enabled: true,
        status,
        ready: true,
        lastDigit: tracker.lastDigit,
        observedAt: tracker.observedAt,
        sampleSize: distribution.sampleSize,
        topThree,
        leastDigit: distribution.leastDigit,
        leastPercentage: percent1(distribution.percentages[distribution.leastDigit]),
        pattern: distribution.pattern,
        breakoutState,
        overStreak: tracker.overStreak,
        underStreak: tracker.underStreak,
        differsEligible: Boolean(distribution.pattern),
        recoveryEligible,
        reason: reasonParts.length ? reasonParts.join(' · ') : 'No qualifying pattern yet',
    };
};

/** Monitor ordering (blueprint §3): qualified first, then
 * closest-to-qualifying, then the rest; disabled rows last. Purely a
 * DISPLAY order — eligibility and rotation are enforced at execution. */
export const sortHybridMonitorEntries = (entries: HybridMonitorEntry[]): HybridMonitorEntry[] =>
    [...entries].sort((left, right) => {
        if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
        const disconnectedDelta = Number(left.status === 'disconnected') - Number(right.status === 'disconnected');
        if (disconnectedDelta) return disconnectedDelta;
        const readyDelta = Number(right.ready) - Number(left.ready);
        if (readyDelta) return readyDelta;
        const leftQualified = left.breakoutState === 'ready' ? 1 : 0;
        const rightQualified = right.breakoutState === 'ready' ? 1 : 0;
        if (leftQualified !== rightQualified) return rightQualified - leftQualified;
        const leftStrength = (left.pattern ? DIFFERS_PATTERN_SCORE[left.pattern] : 0) + (left.recoveryEligible ? 2 : 0);
        const rightStrength =
            (right.pattern ? DIFFERS_PATTERN_SCORE[right.pattern] : 0) + (right.recoveryEligible ? 2 : 0);
        if (leftStrength !== rightStrength) return rightStrength - leftStrength;
        if (left.ready && right.ready) {
            const leftGap =
                left.topThree.length >= 3 ? left.topThree[0].count - left.topThree[2].count : Number.MAX_SAFE_INTEGER;
            const rightGap =
                right.topThree.length >= 3
                    ? right.topThree[0].count - right.topThree[2].count
                    : Number.MAX_SAFE_INTEGER;
            if (leftGap !== rightGap) return leftGap - rightGap;
        }
        return left.symbol.localeCompare(right.symbol);
    });

// ───────────── Config defaults (blueprint §2/§8) ─────────────

/** Hybrid-specific config overrides merged over the shared
 * `DEFAULT_CONFIG` by `loadAllConfigs()` — Martingale is THIS tool's
 * default money management only; every other tool keeps its own
 * defaults (blueprint §1.3/§8). */
export const HYBRID_AUTOMATION_CONFIG_DEFAULTS = {
    prediction: 'differs' as const,
    executionMode: 'continuous' as const,
    mmType: 'martingale' as const,
    hybridOverBarrier: HYBRID_OVER_BARRIER_DEFAULT,
    hybridUnderBarrier: HYBRID_UNDER_BARRIER_DEFAULT,
    hybridOverMinDigits: HYBRID_OVER_MIN_DIGITS_DEFAULT,
    hybridUnderMinDigits: HYBRID_UNDER_MIN_DIGITS_DEFAULT,
    hybridRecoveryMode: HYBRID_RECOVERY_MODE_DEFAULT,
    hybridRecoveryAttempts: HYBRID_RECOVERY_ATTEMPTS_DEFAULT,
    hybridMarketGroups: {} as Record<string, boolean>,
    hybridMarkets: {} as Record<string, boolean>,
};

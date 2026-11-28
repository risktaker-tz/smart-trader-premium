// ═══════════════════════════════════════════════════════════════════════
// Digit Trading Automation V2 — PURE ENGINE (zero React, zero I/O)
//
// The deterministic strategy module for the Digit Trading Automation V2
// tool (V2 master spec §4–§8). Architecturally a sibling of the Hybrid
// Automation engine — per-market trackers, captured-snapshot Differs
// breakouts and streak-breakout recovery — with the V2-ONLY differences
// the spec mandates:
//   • The editable sequence DRIVES execution: Differs rows are the
//     primary phase, Over/Under rows the recovery alternatives; removed
//     rows can never execute; stable entry ids survive reordering.
//   • Differs equality patterns A, B and C are INDEPENDENT, individually
//     enable/disable-able qualification gates (A: rank1==rank2, B:
//     rank1==rank2==rank3, C: rank2==rank3 with a top-three breakout).
//   • The Over/Under streak + breakout digit sets are standalone editable
//     fields — changing a prediction NEVER silently retunes detection
//     (spec §4.3: "changing Under 7 to Under 8 must not automatically
//     change the streak or breakout rule").
//   • Factory recovery completion = the FIRST confirmed recovery win
//     (the Hybrid tool's manual/full modes are reused unchanged when the
//     user deliberately selects them).
//   • Every equality decision uses RAW COUNTS from the same full window —
//     never rounded presentation percentages (spec §6.1/DATA-02).
//
// Purchase execution, settlement and money management live in
// digit-trading-automation-v2-controller.ts, which drives the EXISTING
// shared pipeline (purchaseDigitContract / subscribeToContractSettlement /
// calculateNextStake / processTradeResult) — never a new broker contract.
// ═══════════════════════════════════════════════════════════════════════

// ───────────── Sequence (editable rows drive the runtime) ─────────────

/** Sequence entry kinds. `matches` is NOT offered by the V2 editor and has
 * no V2 signal mechanism — a stored `matches` row is kept for visibility
 * but fails configuration validation with the exact row explanation
 * (spec §4.2: never silently substitute; never invent a strategy). */
export type Dtv2SequenceKind = 'differs' | 'over' | 'under' | 'matches';

/** A sequence entry. `id` is STABLE and persisted. `barrier === null` on a
 * Differs row means the dynamic least-frequent-digit prediction (the V2
 * factory behavior); a numeric Differs barrier is the supported explicit
 * fixed-barrier DIGITDIFF prediction carried over from the original tool. */
export interface Dtv2SequenceEntry {
    id: string;
    kind: Dtv2SequenceKind;
    /** Differs: null → dynamic least digit; 0–9 → fixed prediction.
     * Over: 0–8. Under: 1–9. Matches (unsupported): kept as stored. */
    barrier: number | null;
}

export const DTV2_SEQUENCE_KIND_OPTIONS: Array<{ value: Dtv2SequenceKind; label: string }> = [
    { value: 'differs', label: 'Differs' },
    { value: 'over', label: 'Over' },
    { value: 'under', label: 'Under' },
];

/** Per-kind permitted barrier digits (the Deriv digit-contract ranges the
 * original engine already validates against). */
export const DTV2_BARRIER_RANGE: Record<
    'differs' | 'over' | 'under',
    { min: number; max: number; allowNull: boolean }
> = {
    differs: { min: 0, max: 9, allowNull: true },
    over: { min: 0, max: 8, allowNull: false },
    under: { min: 1, max: 9, allowNull: false },
};

/** The factory sequence (V2 master spec §4.1): Least Digit Differs
 * (dynamic prediction) → Over 2 → Under 7. The two recovery rows are
 * ALTERNATIVES — either may execute after a confirmed Differs loss when
 * its own signal qualifies; they are never two compulsory legs. */
export const DTV2_DEFAULT_SEQUENCE: Dtv2SequenceEntry[] = [
    { id: 'dtv2-seq-default-1', kind: 'differs', barrier: null },
    { id: 'dtv2-seq-default-2', kind: 'over', barrier: 2 },
    { id: 'dtv2-seq-default-3', kind: 'under', barrier: 7 },
];

/** Genuine system bound on the sequence length (persistence + rendering
 * safety) — the same practical ceiling the original tool applies. */
export const DTV2_SEQUENCE_MAX_ENTRIES = 200;

let dtv2SequenceIdCounter = 0;

/** Fresh stable id for a newly added sequence entry. */
export const createDtv2SequenceEntryId = (): string => {
    dtv2SequenceIdCounter += 1;
    return `dtv2-seq-${Date.now().toString(36)}-${dtv2SequenceIdCounter.toString(36)}`;
};

const isSupportedDtv2Kind = (kind: unknown): kind is 'differs' | 'over' | 'under' =>
    kind === 'differs' || kind === 'over' || kind === 'under';

/** Clamp a numeric barrier into the per-kind legal digit range. */
export const clampDtv2Barrier = (kind: 'differs' | 'over' | 'under', value: number | null): number | null => {
    const range = DTV2_BARRIER_RANGE[kind];
    if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
        return range.allowNull ? null : range.min;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return range.allowNull ? null : range.min;
    return Math.min(range.max, Math.max(range.min, Math.round(numeric)));
};

/** Sanitize a stored sequence. Unknown kinds (e.g. a legacy `matches`
 * row) are PRESERVED so the UI can show and the validator can explain
 * them — never silently dropped, never silently executed. An empty or
 * non-array stored sequence falls back to the exact factory three. */
export const normalizeDtv2Sequence = (raw: unknown): Dtv2SequenceEntry[] => {
    if (!Array.isArray(raw)) return DTV2_DEFAULT_SEQUENCE.map(entry => ({ ...entry }));
    const normalized: Dtv2SequenceEntry[] = [];
    for (const item of raw) {
        if (typeof item !== 'object' || item === null) continue;
        const candidate = item as { id?: unknown; kind?: unknown; barrier?: unknown };
        const kind: Dtv2SequenceKind | null = isSupportedDtv2Kind(candidate.kind)
            ? candidate.kind
            : candidate.kind === 'matches'
              ? 'matches'
              : null;
        if (!kind) continue;
        const id =
            typeof candidate.id === 'string' && candidate.id.length > 0 ? candidate.id : createDtv2SequenceEntryId();
        const barrier =
            kind === 'matches'
                ? typeof candidate.barrier === 'number' && Number.isFinite(candidate.barrier)
                    ? Math.round(candidate.barrier)
                    : null
                : clampDtv2Barrier(kind, candidate.barrier as number | null);
        normalized.push({ id, kind, barrier });
        if (normalized.length >= DTV2_SEQUENCE_MAX_ENTRIES) break;
    }
    if (normalized.length === 0) return DTV2_DEFAULT_SEQUENCE.map(entry => ({ ...entry }));
    return normalized;
};

// ───────────── Configuration validation (Start gate) ─────────────

export interface Dtv2ConfigProblem {
    entryId: string | null;
    kind: Dtv2SequenceKind | null;
    reason: string;
}

export interface Dtv2ConfigValidation {
    valid: boolean;
    problems: Dtv2ConfigProblem[];
}

export const describeDtv2SequenceEntry = (entry: Dtv2SequenceEntry): string => {
    if (entry.kind === 'matches') return `Matches ${entry.barrier ?? ''}`.trim();
    const label = DTV2_SEQUENCE_KIND_OPTIONS.find(option => option.value === entry.kind)?.label ?? entry.kind;
    if (entry.kind === 'differs' && entry.barrier === null) return `${label} (auto least digit)`;
    return `${label} ${entry.barrier}`;
};

/** Full Start-time configuration validation (spec §4.2: "Prevent Start for
 * a configuration that cannot be executed faithfully; explain the exact
 * invalid or unsupported row"). Pure — the controller calls this before
 * every start. */
export const validateDtv2Sequence = (sequence: Dtv2SequenceEntry[]): Dtv2ConfigValidation => {
    const problems: Dtv2ConfigProblem[] = [];
    if (!sequence.length) {
        problems.push({ entryId: null, kind: null, reason: 'The contract sequence is empty.' });
        return { valid: false, problems };
    }
    const hasDiffers = sequence.some(entry => entry.kind === 'differs');
    if (!hasDiffers) {
        problems.push({
            entryId: null,
            kind: null,
            reason: 'At least one Differs row is required — it is the primary trading phase.',
        });
    }
    for (const entry of sequence) {
        const label = describeDtv2SequenceEntry(entry);
        if (entry.kind === 'matches') {
            problems.push({
                entryId: entry.id,
                kind: entry.kind,
                reason: `${label}: Matches has no V2 signal strategy — remove this row to start.`,
            });
            continue;
        }
        const range = DTV2_BARRIER_RANGE[entry.kind];
        if (entry.barrier === null && entry.kind !== 'differs') {
            problems.push({
                entryId: entry.id,
                kind: entry.kind,
                reason: `${label}: the prediction digit is missing.`,
            });
            continue;
        }
        if (entry.barrier !== null && (entry.barrier < range.min || entry.barrier > range.max)) {
            problems.push({
                entryId: entry.id,
                kind: entry.kind,
                reason: `${label}: the prediction must be between ${range.min} and ${range.max}.`,
            });
            continue;
        }
        // Broker coherence: the per-kind range above already guarantees a
        // winnable prediction (Over ≤ 8, Under ≥ 1) — the same ranges the
        // existing broker definitions enforce.
    }
    return { valid: problems.length === 0, problems };
};

// ───────────── Digit analysis (raw counts, deterministic ranks) ─────────────

/** Differs equality pattern (V2 spec §6.2). B (three-way tie) implies A
 * and C; every enabled pattern is evaluated INDEPENDENTLY as an
 * alternative entry condition. */
export type Dtv2DiffersPattern = 'A' | 'B' | 'C';

export const DIFFERS_PATTERN_SCORE: Record<Dtv2DiffersPattern, number> = { B: 3, A: 2, C: 1 };

export type Dtv2EnabledPatterns = { A: boolean; B: boolean; C: boolean };

export const DTV2_PATTERNS_ALL_ENABLED: Dtv2EnabledPatterns = { A: true, B: true, C: true };

/** Normalize the pattern enable flags — absent/invalid → enabled (the
 * factory default enables A, B and C). */
export const normalizeDtv2EnabledPatterns = (raw: unknown): Dtv2EnabledPatterns => {
    const source = (raw ?? {}) as Record<string, unknown>;
    return {
        A: source.A !== false,
        B: source.B !== false,
        C: source.C !== false,
    };
};

export interface Dtv2Distribution {
    counts: number[];
    /** Presentation-only percentages (raw counts drive every equality). */
    percentages: number[];
    sampleSize: number;
    /** Digits 0–9 by descending raw count, ascending digit on ties. */
    ranks: number[];
    leastDigit: number;
    leastCount: number;
    /** True when 2+ digits share the minimum count (display honesty). */
    leastIsTied: boolean;
    /** Validity of each pattern over the CURRENT window (raw counts). */
    patternsValid: Record<Dtv2DiffersPattern, boolean>;
    /** Smallest adjacent top-three gap — how far the next-stronger
     * equality is (0 when a pattern is valid; display aid only). */
    equalityGap: number;
}

const EMPTY_COUNTS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

/** Analyze one market's OWN rolling window of last digits. Equality uses
 * the underlying exact counts of the same full window — percentages are
 * presentation only (spec §6.1). */
export const analyzeDtv2Window = (digits: readonly number[], counts?: readonly number[]): Dtv2Distribution => {
    const safeCounts =
        counts && counts.length === 10
            ? Array.from({ length: 10 }, (_, digit) => Math.max(0, Math.round(Number(counts[digit]) || 0)))
            : (() => {
                  const built = [...EMPTY_COUNTS];
                  for (const digit of digits) {
                      if (Number.isInteger(digit) && digit >= 0 && digit <= 9) built[digit] += 1;
                  }
                  return built;
              })();
    const sampleSize = safeCounts.reduce((sum, count) => sum + count, 0);
    const percentages = safeCounts.map(count => (sampleSize ? (count * 100) / sampleSize : 0));
    const ranks = Array.from({ length: 10 }, (_, digit) => digit).sort(
        (left, right) => safeCounts[right] - safeCounts[left] || left - right
    );
    // Least-appearing digit — ascending count, numerically smaller digit
    // on a tie (spec §6.1).
    let leastDigit = 0;
    let leastCount = safeCounts[0];
    let leastIsTied = false;
    for (let digit = 1; digit < 10; digit += 1) {
        if (safeCounts[digit] < leastCount) {
            leastDigit = digit;
            leastCount = safeCounts[digit];
            leastIsTied = false;
        } else if (safeCounts[digit] === leastCount) {
            leastIsTied = true;
        }
    }
    const [rank1, rank2, rank3] = ranks;
    const c1 = safeCounts[rank1];
    const c2 = safeCounts[rank2];
    const c3 = safeCounts[rank3];
    const patternsValid = {
        A: c1 === c2,
        B: c1 === c2 && c2 === c3,
        C: c2 === c3,
    };
    const equalityGap = patternsValid.A || patternsValid.C ? 0 : Math.min(c1 - c2, c2 - c3);
    return {
        counts: safeCounts,
        percentages,
        sampleSize,
        ranks,
        leastDigit,
        leastCount,
        leastIsTied,
        patternsValid,
        equalityGap,
    };
};

// ───────────── Over / Under detection (editable digit sets) ─────────────

/** One side's detection rule: the streak digit set, the inclusive minimum
 * consecutive count and the breakout digit set. All three are standalone
 * editable fields — a prediction edit NEVER rewrites them (spec §4.3). */
export interface Dtv2Detection {
    streakDigits: number[];
    minStreak: number;
    breakoutDigits: number[];
}

/** Factory Over 2 rule (spec §7.1): ≥3 consecutive digits in {0,1,2},
 * breakout into {4,5,6,7,8} (a 3 or a 9 is rejected). */
export const DTV2_OVER_DETECTION_DEFAULT: Dtv2Detection = {
    streakDigits: [0, 1, 2],
    minStreak: 3,
    breakoutDigits: [4, 5, 6, 7, 8],
};

/** Factory Under 7 rule (spec §7.2): ≥2 consecutive digits in {8,9},
 * breakout into {1,2,3,4,5,6} (a 0 or a 7 is rejected). Under 7 is the
 * confirmed factory default — NOT Under 8 or Under 6. */
export const DTV2_UNDER_DETECTION_DEFAULT: Dtv2Detection = {
    streakDigits: [8, 9],
    minStreak: 2,
    breakoutDigits: [1, 2, 3, 4, 5, 6],
};

export const DTV2_MIN_STREAK_MIN = 1;
export const DTV2_MIN_STREAK_MAX = 10;

const sanitizeDigitSet = (raw: unknown, fallback: number[]): number[] => {
    if (!Array.isArray(raw)) return [...fallback];
    const digits = Array.from(
        new Set(
            raw
                .map(value => Math.round(Number(value)))
                .filter(value => Number.isInteger(value) && value >= 0 && value <= 9)
        )
    ).sort((left, right) => left - right);
    return digits.length ? digits : [...fallback];
};

/** Normalize a stored detection rule. Invalid/empty sets fall back to the
 * factory sets for that side — never to an unexpected strategy. */
export const normalizeDtv2Detection = (raw: unknown, side: 'over' | 'under'): Dtv2Detection => {
    const fallback = side === 'over' ? DTV2_OVER_DETECTION_DEFAULT : DTV2_UNDER_DETECTION_DEFAULT;
    const source = (raw ?? {}) as Record<string, unknown>;
    const minRaw = Math.round(Number(source.minStreak));
    const minStreak = Number.isFinite(minRaw)
        ? Math.min(DTV2_MIN_STREAK_MAX, Math.max(DTV2_MIN_STREAK_MIN, minRaw))
        : fallback.minStreak;
    return {
        streakDigits: sanitizeDigitSet(source.streakDigits, fallback.streakDigits),
        minStreak,
        breakoutDigits: sanitizeDigitSet(source.breakoutDigits, fallback.breakoutDigits),
    };
};

/** Coherence validation for the configured detection rules: each side
 * needs at least one breakout digit that can actually WIN its factory
 * contract family on at least one sequence row of that kind (checked by
 * the controller against the sequence), and the streak and breakout sets
 * must not overlap (an overlapping digit would both continue the streak
 * and end it). */
export const dtv2DetectionProblems = (
    side: 'over' | 'under',
    detection: Dtv2Detection,
    sequence: Dtv2SequenceEntry[]
): string[] => {
    const problems: string[] = [];
    const rows = sequence.filter(entry => entry.kind === side);
    if (!rows.length) return problems;
    const winningBreakouts = detection.breakoutDigits.filter(digit =>
        rows.some(row =>
            row.kind !== 'over' && row.kind !== 'under'
                ? false
                : row.kind === 'over'
                  ? digit > (row.barrier ?? -1)
                  : digit < (row.barrier ?? 10)
        )
    );
    if (!winningBreakouts.length) {
        problems.push(
            `${side === 'over' ? 'Over' : 'Under'} breakout digits never win any ${side === 'over' ? 'Over' : 'Under'} row's contract — adjust the breakout set or the row prediction.`
        );
    }
    const overlap = detection.streakDigits.filter(digit => detection.breakoutDigits.includes(digit));
    if (overlap.length) {
        problems.push(
            `${side === 'over' ? 'Over' : 'Under'} streak and breakout digit sets overlap at ${overlap.join(', ')} — a digit cannot both continue and break the streak.`
        );
    }
    return problems;
};

// ───────────── Recovery completion policy ─────────────

/** Recovery completion (spec §7.3): `first_win` is the FACTORY policy —
 * the first confirmed winning recovery trade returns to Differs. `manual`
 * and `full` reuse the EXISTING Hybrid Automation definitions unchanged
 * (manual: N completed recovery trades; full: cycle net P/L ≥ 0). */
export type Dtv2RecoveryPolicy = 'first_win' | 'manual' | 'full';

export const DTV2_RECOVERY_POLICY_OPTIONS: Array<{ value: Dtv2RecoveryPolicy; label: string }> = [
    { value: 'first_win', label: 'First recovery win (default)' },
    { value: 'manual', label: 'Manual — fixed attempts' },
    { value: 'full', label: 'Full — break-even' },
];

export const DTV2_RECOVERY_POLICY_DEFAULT: Dtv2RecoveryPolicy = 'first_win';

export const normalizeDtv2RecoveryPolicy = (value: unknown): Dtv2RecoveryPolicy =>
    value === 'manual' || value === 'full' ? value : DTV2_RECOVERY_POLICY_DEFAULT;

export const DTV2_RECOVERY_ATTEMPTS_MIN = 1;
export const DTV2_RECOVERY_ATTEMPTS_MAX = 20;
/** The manual-attempts default mirrors the existing Hybrid tool's Manual
 * default of one completed attempt. */
export const DTV2_RECOVERY_ATTEMPTS_DEFAULT = 1;

export const clampDtv2RecoveryAttempts = (value: unknown): number =>
    Math.min(
        DTV2_RECOVERY_ATTEMPTS_MAX,
        Math.max(DTV2_RECOVERY_ATTEMPTS_MIN, Math.round(Number(value) || DTV2_RECOVERY_ATTEMPTS_DEFAULT))
    );

/** Half-cent epsilon — monetary comparisons never use float equality
 * (the same convention the existing recovery cycle model uses). */
export const DTV2_RECOVERY_PL_EPSILON = 0.005;

export type Dtv2RecoveryDecision = 'return_to_differs' | 'continue_recovery';

export interface Dtv2RecoveryCycle {
    policy: Dtv2RecoveryPolicy;
    attemptsTotal: number;
    attemptsCompleted: number;
    triggerPl: number;
    cycleNetPl: number;
    /** Outcome of the MOST RECENT settled recovery trade in the cycle —
     * the first_win policy keys on a confirmed winning trade. */
    lastOutcome: Dtv2Outcome | null;
}

/** One recovery cycle, captured at INITIALIZATION (the confirmed Differs
 * loss): the policy and the attempt limit are FROZEN for the cycle —
 * settings changes apply from the next cycle (the existing convention). */
export const createDtv2RecoveryCycle = (
    policy: Dtv2RecoveryPolicy,
    attemptsTotal: number,
    triggerPl: number
): Dtv2RecoveryCycle => ({
    policy: normalizeDtv2RecoveryPolicy(policy),
    attemptsTotal: clampDtv2RecoveryAttempts(attemptsTotal),
    attemptsCompleted: 0,
    triggerPl: Math.round(triggerPl * 100) / 100,
    cycleNetPl: Math.round(triggerPl * 100) / 100,
    lastOutcome: null,
});

export const recordDtv2RecoverySettlement = (
    cycle: Dtv2RecoveryCycle,
    profit: number,
    outcome: Dtv2Outcome
): Dtv2RecoveryCycle => ({
    ...cycle,
    attemptsCompleted: cycle.attemptsCompleted + 1,
    cycleNetPl: Math.round((cycle.cycleNetPl + profit) * 100) / 100,
    lastOutcome: outcome,
});

/** The recovery decision after ONE confirmed recovery settlement:
 *  • first_win — the FIRST confirmed winning recovery trade returns to
 *    Differs; a losing recovery trade continues in recovery (factory §7.3).
 *  • manual — the configured attempt count completes before returning
 *    (win or loss), exactly like the existing Manual mode.
 *  • full — the cumulative cycle P/L reaching break-even or positive
 *    returns, exactly like the existing Full mode. */
export const dtv2RecoveryDecision = (cycle: Dtv2RecoveryCycle): Dtv2RecoveryDecision => {
    if (cycle.policy === 'first_win') return cycle.lastOutcome === 'WIN' ? 'return_to_differs' : 'continue_recovery';
    if (cycle.policy === 'manual')
        return cycle.attemptsCompleted >= Math.max(DTV2_RECOVERY_ATTEMPTS_MIN, Math.round(cycle.attemptsTotal))
            ? 'return_to_differs'
            : 'continue_recovery';
    return cycle.cycleNetPl >= -DTV2_RECOVERY_PL_EPSILON ? 'return_to_differs' : 'continue_recovery';
};

// ───────────── Per-market tracker (window + arm + streaks) ─────────────

/** A fired Differs breakout event. The captured snapshot travels with the
 * signal — the purchase uses THESE values even if the window keeps
 * moving (spec §6.1: the breakout evaluates against the snapshot of the
 * PRECEDING tick, never a re-ranked present). */
export interface Dtv2DiffersSignal {
    kind: 'differs';
    tickId: number;
    armedTickId: number;
    symbol: string;
    /** The strongest ENABLED pattern that qualified this signal. */
    pattern: Dtv2DiffersPattern;
    /** Every enabled pattern that independently qualified (overlap
     * honesty — the signal itself is still ONE event, SIG-01). */
    patterns: Dtv2DiffersPattern[];
    /** The captured least-appearing digit = the DIGITDIFF barrier. */
    leastDigit: number;
    topThree: number[];
    counts: number[];
}

/** A fired recovery breakout event (spec §7). */
export interface Dtv2RecoverySignal {
    kind: 'recovery';
    tickId: number;
    symbol: string;
    side: 'over' | 'under';
    contractType: 'DIGITOVER' | 'DIGITUNDER';
    streakLength: number;
    minStreak: number;
}

export type Dtv2Signal = Dtv2DiffersSignal | Dtv2RecoverySignal;

interface Dtv2DiffersArm {
    armedTickId: number;
    leastDigit: number;
    /** ENABLED patterns that were valid in the captured snapshot. */
    patterns: Dtv2DiffersPattern[];
    topThree: number[];
    counts: number[];
}

export interface Dtv2MarketTracker {
    symbol: string;
    window: number[];
    /** Incremental digit counts of the CURRENT window (O(1) analysis). */
    counts: number[];
    windowLimit: number;
    revision: number;
    lastTickId: number | null;
    lastDigit: number | null;
    observedAt: number;
    differsArm: Dtv2DiffersArm | null;
    overStreak: number;
    underStreak: number;
    enabledPatterns: Dtv2EnabledPatterns;
    overDetection: Dtv2Detection;
    underDetection: Dtv2Detection;
}

const cloneDetection = (detection: Dtv2Detection): Dtv2Detection => ({
    streakDigits: [...detection.streakDigits],
    minStreak: detection.minStreak,
    breakoutDigits: [...detection.breakoutDigits],
});

export const createDtv2MarketTracker = (
    symbol: string,
    windowLimit = 1000,
    enabledPatterns: Dtv2EnabledPatterns = DTV2_PATTERNS_ALL_ENABLED,
    overDetection: Dtv2Detection = DTV2_OVER_DETECTION_DEFAULT,
    underDetection: Dtv2Detection = DTV2_UNDER_DETECTION_DEFAULT
): Dtv2MarketTracker => ({
    symbol,
    window: [],
    counts: [...EMPTY_COUNTS],
    windowLimit: Math.max(1, Math.round(windowLimit)),
    revision: 0,
    lastTickId: null,
    lastDigit: null,
    observedAt: 0,
    differsArm: null,
    overStreak: 0,
    underStreak: 0,
    enabledPatterns: { ...enabledPatterns },
    overDetection: cloneDetection(overDetection),
    underDetection: cloneDetection(underDetection),
});

/** Adopt newly configured detection/patterns WITHOUT resetting the
 * analysis: streak counters are recomputed from the market's OWN window
 * under the new sets; a pattern-flag change invalidates a differs arm
 * captured under the old flags (a disabled pattern must never fire). */
export const setDtv2TrackerDetection = (
    tracker: Dtv2MarketTracker,
    enabledPatterns: Dtv2EnabledPatterns,
    overDetection: Dtv2Detection,
    underDetection: Dtv2Detection
): Dtv2MarketTracker => {
    const detectionChanged =
        JSON.stringify(tracker.overDetection) !== JSON.stringify(overDetection) ||
        JSON.stringify(tracker.underDetection) !== JSON.stringify(underDetection);
    const patternsChanged =
        tracker.enabledPatterns.A !== enabledPatterns.A ||
        tracker.enabledPatterns.B !== enabledPatterns.B ||
        tracker.enabledPatterns.C !== enabledPatterns.C;
    if (!detectionChanged && !patternsChanged) return tracker;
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
        enabledPatterns: { ...enabledPatterns },
        overDetection: cloneDetection(overDetection),
        underDetection: cloneDetection(underDetection),
        overStreak: detectionChanged ? trailingRun(overDetection.streakDigits) : tracker.overStreak,
        underStreak: detectionChanged ? trailingRun(underDetection.streakDigits) : tracker.underStreak,
        // A pattern disabled AFTER an arm was captured must not fire on
        // it: keep only the still-enabled patterns; drop the arm when
        // none survive.
        differsArm:
            tracker.differsArm && patternsChanged
                ? (() => {
                      const surviving = tracker.differsArm.patterns.filter(
                          pattern => enabledPatterns[pattern] && tracker.differsArm!.patterns.includes(pattern)
                      );
                      return surviving.length ? { ...tracker.differsArm, patterns: surviving } : null;
                  })()
                : tracker.differsArm,
    };
};

/** Reset a tracker's sequence-sensitive state (selection change, window
 * change, reconnect rebuild). Settings (detections/patterns) survive. */
export const resetDtv2MarketTracker = (tracker: Dtv2MarketTracker, windowLimit?: number): Dtv2MarketTracker => ({
    ...tracker,
    window: [],
    counts: [...EMPTY_COUNTS],
    revision: 0,
    lastTickId: null,
    lastDigit: null,
    observedAt: 0,
    differsArm: null,
    overStreak: 0,
    underStreak: 0,
    ...(windowLimit !== undefined ? { windowLimit: Math.max(1, Math.round(windowLimit)) } : {}),
});

/** Observe ONE settled last-digit tick. Returns every signal the tick
 * completes; dedupes by tick id so a replayed or duplicated feed event
 * can never fire twice (spec §9: idempotent processing). Seed/history
 * ticks use negative cursor ids — they build the window, streaks and a
 * legitimate arm for a FUTURE live breakout, but their breakouts are
 * never returned (spec §6.1: historical ticks must not replay as new
 * executable events — the controller filters on the tick sign). */
export const observeDtv2Tick = (
    tracker: Dtv2MarketTracker,
    digit: number,
    tickId: number,
    observedAt: number = Date.now()
): { tracker: Dtv2MarketTracker; signals: Dtv2Signal[] } => {
    if (tracker.lastTickId !== null && tickId <= tracker.lastTickId) {
        return { tracker, signals: [] };
    }
    const signals: Dtv2Signal[] = [];
    // 1. DIFFERS — the breakout completes against the CAPTURED snapshot
    //    (arm), not a re-ranked present (spec §6.1/SIG-02). Patterns C
    //    additionally requires the breakout to land on one of the
    //    captured top-three digits; A/B accept any digit ≠ L.
    const arm = tracker.differsArm;
    if (arm && digit !== arm.leastDigit) {
        const matching = arm.patterns.filter(pattern => (pattern === 'C' ? arm.topThree.includes(digit) : true));
        if (matching.length) {
            const strongest = [...matching].sort(
                (left, right) => DIFFERS_PATTERN_SCORE[right] - DIFFERS_PATTERN_SCORE[left]
            )[0];
            signals.push({
                kind: 'differs',
                tickId,
                armedTickId: arm.armedTickId,
                symbol: tracker.symbol,
                pattern: strongest,
                patterns: matching,
                leastDigit: arm.leastDigit,
                topThree: [...arm.topThree],
                counts: [...arm.counts],
            });
        }
    }
    // 2. RECOVERY — the PRE-tick streak qualified and this tick is a
    //    qualifying breakout of the CONFIGURED set (spec §7: insufficient
    //    streaks and streak-side continuations never fire; each breakout
    //    event fires once).
    if (tracker.overStreak >= tracker.overDetection.minStreak && tracker.overDetection.breakoutDigits.includes(digit)) {
        signals.push({
            kind: 'recovery',
            tickId,
            symbol: tracker.symbol,
            side: 'over',
            contractType: 'DIGITOVER',
            streakLength: tracker.overStreak,
            minStreak: tracker.overDetection.minStreak,
        });
    }
    if (
        tracker.underStreak >= tracker.underDetection.minStreak &&
        tracker.underDetection.breakoutDigits.includes(digit)
    ) {
        signals.push({
            kind: 'recovery',
            tickId,
            symbol: tracker.symbol,
            side: 'under',
            contractType: 'DIGITUNDER',
            streakLength: tracker.underStreak,
            minStreak: tracker.underDetection.minStreak,
        });
    }
    // 3. Advance window/counts/streaks with THIS tick, then re-arm the
    //    Differs snapshot from the POST-tick state when the observed
    //    digit is the least-appearing one and an ENABLED pattern is
    //    valid (the arm the NEXT tick must break out of). The window
    //    eviction decrements the incremental counts so they always sum
    //    to the bounded window length (O(1) per tick — never a full
    //    window recount).
    const window = [...tracker.window, digit];
    const overflow = window.length - tracker.windowLimit;
    const counts = [...tracker.counts];
    if (Number.isInteger(digit) && digit >= 0 && digit <= 9) counts[digit] += 1;
    if (overflow > 0) {
        for (const removed of window.slice(0, overflow)) {
            if (Number.isInteger(removed) && removed >= 0 && removed <= 9) {
                counts[removed] = Math.max(0, counts[removed] - 1);
            }
        }
    }
    const boundedWindow = overflow > 0 ? window.slice(overflow) : window;
    const distribution = analyzeDtv2Window(boundedWindow, counts);
    let differsArm: Dtv2DiffersArm | null = null;
    if (distribution.sampleSize > 0 && digit === distribution.leastDigit) {
        const patterns = (['B', 'A', 'C'] as Dtv2DiffersPattern[]).filter(
            pattern => tracker.enabledPatterns[pattern] && distribution.patternsValid[pattern]
        );
        if (patterns.length) {
            differsArm = {
                armedTickId: tickId,
                leastDigit: distribution.leastDigit,
                patterns,
                topThree: distribution.ranks.slice(0, 3),
                counts: [...distribution.counts],
            };
        }
    }
    const overStreak = tracker.overDetection.streakDigits.includes(digit) ? tracker.overStreak + 1 : 0;
    const underStreak = tracker.underDetection.streakDigits.includes(digit) ? tracker.underStreak + 1 : 0;
    const next: Dtv2MarketTracker = {
        ...tracker,
        window: boundedWindow,
        counts,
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

// ───────────── State machine + recovery policy (spec §8) ─────────────

export type Dtv2Phase = 'STOPPED' | 'SCANNING_DIFFERS' | 'DIFFERS_OPEN' | 'SCANNING_RECOVERY' | 'RECOVERY_OPEN';

export type Dtv2RunStateLabel =
    | 'Stopped'
    | 'Scanning Differs'
    | 'Differs Running'
    | 'Scanning Recovery'
    | 'Recovery Running';

export const dtv2RunStateLabel = (phase: Dtv2Phase): Dtv2RunStateLabel => {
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

export type Dtv2Outcome = 'WIN' | 'LOSS';

/** Exactly ONE transition per CONFIRMED settlement (spec §8 diagram):
 * Break-even/refund/zero-profit outcomes never reach this table — the
 * controller classifies them through the existing settlement policy. */
export const transitionDtv2 = (kind: 'differs' | 'recovery', outcome: Dtv2Outcome): Dtv2Phase => {
    if (kind === 'differs') {
        // A Differs WIN must never advance into recovery (spec §4.1).
        return outcome === 'WIN' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
    }
    return outcome === 'WIN' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
};

// ───────────── Candidate ranking (spec §5/§8.1) ─────────────

/** A rotation-filtered, purchase-ready candidate. `rowIndex` is the
 * sequence priority of the row the signal executes on (lower = higher
 * priority) — the editable order the user configured, honored BEFORE any
 * signal-strength tie-break (spec §4.2/§8.1). */
export interface Dtv2Candidate {
    signal: Dtv2Signal;
    rowIndex: number;
    entryId: string;
    patternScore: number;
    /** Streak surplus for recovery (0 for differs). */
    gap: number;
}

export const dtv2CandidateFor = (signal: Dtv2Signal, rowIndex: number, entryId: string): Dtv2Candidate => {
    if (signal.kind === 'differs') {
        return {
            signal,
            rowIndex,
            entryId,
            patternScore: DIFFERS_PATTERN_SCORE[signal.pattern],
            gap: 0,
        };
    }
    return {
        signal,
        rowIndex,
        entryId,
        patternScore: signal.side === 'over' ? 2 : 1,
        gap: signal.streakLength - signal.minStreak,
    };
};

/** Deterministic ordering among simultaneously-qualified candidates:
 * sequence row priority first, then the stronger valid three-way
 * equality (B > A > C / Over > Under), then the smallest remaining gap,
 * then symbol — stable and replayable (spec §5/§8.1). */
export const rankDtv2Candidates = (candidates: Dtv2Candidate[]): Dtv2Candidate[] =>
    [...candidates].sort(
        (left, right) =>
            left.rowIndex - right.rowIndex ||
            right.patternScore - left.patternScore ||
            left.gap - right.gap ||
            left.signal.symbol.localeCompare(right.signal.symbol)
    );

// ───────────── Live monitor model (spec §5) ─────────────

export type Dtv2BreakoutState = 'ready' | 'in_progress' | 'absent';

export type Dtv2MonitorStatus = 'qualified' | 'near' | 'not_qualified' | 'insufficient' | 'disconnected';

export const DTV2_MONITOR_STATUS_LABELS: Record<Dtv2MonitorStatus, string> = {
    qualified: 'Qualified',
    near: 'Near Qualification',
    not_qualified: 'Not Qualified',
    insufficient: 'Insufficient Data',
    disconnected: 'Disconnected',
};

/** A market whose freshest tick is older than this MIGHT be stale —
 * reported as Disconnected only with failure evidence (the same policy
 * as the existing monitor: silence on an owned stream is not a drop). */
export const DTV2_STALE_MS = 30_000;
export const DTV2_REOWN_REARM_MS = 60_000;
/** Below this sample size a market has Insufficient Data. */
export const DTV2_MIN_SAMPLE = 50;
export const DTV2_INIT_BACKOFF_MAX_MS = 30_000;
export const dtv2InitBackoffMs = (attempts: number): number =>
    Math.min(DTV2_INIT_BACKOFF_MAX_MS, 1000 * 2 ** Math.max(1, Math.round(attempts)));

/** The monitor's authoritative history request shape — EXACTLY the proven
 * shared scanner seed shape (end:'latest' + style:'ticks' +
 * adjust_start_time:1). */
export const DTV2_HISTORY_REQUEST_SHAPE = {
    end: 'latest',
    style: 'ticks',
    adjust_start_time: 1,
} as const;

/** Freshness re-own predicate (the existing scanner convention): an OWNED
 * feed silent past the stale threshold is probed once per silent period. */
export interface Dtv2FeedFreshness {
    owned: boolean;
    subscriptionId: string | null;
    seq: number;
    observedAt: number;
    reownedAt: number;
    ticksSinceReown: number;
}

export const dtv2NeedsFreshnessReown = (feed: Dtv2FeedFreshness, now: number): boolean =>
    feed.owned &&
    !!feed.subscriptionId &&
    feed.seq > 0 &&
    feed.observedAt > 0 &&
    now - feed.observedAt > DTV2_STALE_MS &&
    (feed.reownedAt === 0 || feed.ticksSinceReown > 0 || now - feed.reownedAt > DTV2_REOWN_REARM_MS);

/** Ownership-rescue grace: how long an owned-but-still-unsubscribed feed
 * is left alone before the watchdog assumes its in-flight own is orphaned
 * (connection swap mid-own, an effect re-run racing the epoch bump) and
 * drops ownership so ensureFeed re-subscribes under the SAME bounded
 * backoff as any first own. Without this rescue the feed has NO recovery
 * path at all — ensureFeed only owns feeds whose `owned` flag is false,
 * and the freshness re-own above requires a subscriptionId — so the
 * market would keep frozen digits forever ("missing live updates"). */
export const DTV2_OWNERSHIP_RESCUE_MS = 15_000;

export const dtv2NeedsOwnershipRescue = (feed: Dtv2FeedFreshness, now: number): boolean =>
    feed.owned && !feed.subscriptionId && feed.reownedAt > 0 && now - feed.reownedAt > DTV2_OWNERSHIP_RESCUE_MS;

/** Merge authoritative history with live ticks accepted during
 * initialization WITHOUT losing updates (the existing convention). */
export interface Dtv2PendingLiveTick {
    digit: number;
    epoch: number;
}

export const dtv2MergeHistoryWithLive = (
    historyDigits: number[],
    historyLastEpoch: number | null,
    pendingLive: Dtv2PendingLiveTick[],
    windowLimit: number
): { digits: number[]; lastEpoch: number | null } => {
    const limit = Math.max(1, Math.round(windowLimit));
    const pending = pendingLive.filter(entry => historyLastEpoch === null || entry.epoch > historyLastEpoch);
    const digits = [...historyDigits, ...pending.map(entry => entry.digit)].slice(-limit);
    const lastEpoch = pending.length ? pending[pending.length - 1].epoch : historyLastEpoch;
    return { digits, lastEpoch };
};

export interface Dtv2MonitorEntry {
    symbol: string;
    displayName: string;
    enabled: boolean;
    status: Dtv2MonitorStatus;
    ready: boolean;
    lastDigit: number | null;
    observedAt: number;
    sampleSize: number;
    topThree: Array<{ digit: number; count: number; percentage: number }>;
    leastDigit: number | null;
    leastPercentage: number;
    pattern: Dtv2DiffersPattern | null;
    breakoutState: Dtv2BreakoutState;
    overStreak: number;
    underStreak: number;
    differsEligible: boolean;
    recoveryEligible: boolean;
    reason: string;
}

/** True ONLY when tick silence is backed by failure evidence (the
 * existing disconnection policy — silence on an owned stream is never a
 * drop; quiet markets must not flash Disconnected). */
export interface Dtv2FeedLiveState {
    everLive: boolean;
    loading: boolean;
    owned?: boolean;
    subscribed?: boolean;
    ownAttempts?: number;
    probePending?: boolean;
}

export const dtv2StaleFeedDisconnected = (feed: Dtv2FeedLiveState | undefined): boolean => {
    if (!feed || feed.everLive !== true) return false;
    if ((feed.ownAttempts ?? 0) > 0) return true;
    const evidenceProvided =
        feed.owned !== undefined || feed.subscribed !== undefined || feed.probePending !== undefined;
    if (!evidenceProvided) return true;
    return feed.owned !== true && feed.probePending !== true;
};

/** Build one monitor row from a tracker (or a disabled placeholder). */
export const buildDtv2MonitorEntry = (
    symbol: string,
    displayName: string,
    enabled: boolean,
    tracker: Dtv2MarketTracker | undefined,
    distribution: Dtv2Distribution | undefined,
    feed?: Dtv2FeedLiveState
): Dtv2MonitorEntry => {
    if (!enabled || !tracker || !distribution || distribution.sampleSize === 0) {
        const stale =
            enabled &&
            feed?.everLive === true &&
            (tracker?.observedAt ?? 0) > 0 &&
            Date.now() - (tracker?.observedAt ?? 0) > DTV2_STALE_MS;
        const disconnected = stale && dtv2StaleFeedDisconnected(feed);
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
        percentage: Math.round(distribution.percentages[digit] * 10) / 10,
    }));
    let breakoutState: Dtv2BreakoutState = 'absent';
    if (tracker.differsArm) breakoutState = 'ready';
    else if (
        tracker.overStreak >= tracker.overDetection.minStreak ||
        tracker.underStreak >= tracker.underDetection.minStreak
    )
        breakoutState = 'ready';
    else if (
        Object.values(distribution.patternsValid).some(Boolean) ||
        tracker.overStreak > 0 ||
        tracker.underStreak > 0 ||
        distribution.equalityGap <= 2
    )
        breakoutState = 'in_progress';
    const recoveryEligible =
        tracker.overStreak >= tracker.overDetection.minStreak ||
        tracker.underStreak >= tracker.underDetection.minStreak;
    const enabledValidPatterns = (['B', 'A', 'C'] as Dtv2DiffersPattern[]).filter(
        pattern => tracker.enabledPatterns[pattern] && distribution.patternsValid[pattern]
    );
    const reasonParts: string[] = [];
    if (enabledValidPatterns.length) {
        reasonParts.push(
            `${enabledValidPatterns.join('/')} valid — awaiting a breakout from least digit ${distribution.leastDigit}`
        );
    }
    if (tracker.overStreak >= tracker.overDetection.minStreak)
        reasonParts.push(
            `Over streak ${tracker.overStreak}× — awaiting ${tracker.overDetection.breakoutDigits.join(',')} breakout`
        );
    if (tracker.underStreak >= tracker.underDetection.minStreak)
        reasonParts.push(
            `Under streak ${tracker.underStreak}× — awaiting ${tracker.underDetection.breakoutDigits.join(',')} breakout`
        );
    if (!reasonParts.length && distribution.equalityGap > 0)
        reasonParts.push(`Top-three gap ${distribution.equalityGap} count(s) from a tie`);
    const stale = feed?.everLive === true && Date.now() - tracker.observedAt > DTV2_STALE_MS;
    let status: Dtv2MonitorStatus;
    if (stale && dtv2StaleFeedDisconnected(feed)) {
        status = 'disconnected';
    } else if (distribution.sampleSize < DTV2_MIN_SAMPLE) {
        status = 'insufficient';
    } else if (tracker.differsArm || enabledValidPatterns.length || recoveryEligible) {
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
        leastPercentage: Math.round(distribution.percentages[distribution.leastDigit] * 10) / 10,
        pattern: enabledValidPatterns[0] ?? null,
        breakoutState,
        overStreak: tracker.overStreak,
        underStreak: tracker.underStreak,
        differsEligible: enabledValidPatterns.length > 0,
        recoveryEligible,
        reason: reasonParts.length ? reasonParts.join(' · ') : 'No qualifying pattern yet',
    };
};

/** Monitor ordering: qualified actionable first, then closest-to-
 * qualifying, disabled rows last (display order only — never a
 * permission to bypass the entry gate, spec §5). */
export const sortDtv2MonitorEntries = (entries: Dtv2MonitorEntry[]): Dtv2MonitorEntry[] =>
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

// ═══════════════════════════════════════════════════════════════════════
// Digit Trading Automation — PURE ENGINE (zero React, zero API access)
//
// The deterministic logic for the Digit Trading Automation tool:
//   1. The user-customizable normal contract sequence (Matches / Differs /
//      Over / Under — each entry independent, stable ids, any practical
//      length, minimum one entry).
//   2. Barrier validation against the actual Deriv digit-contract
//      definitions (per-kind permitted digit ranges).
//   3. Even/Odd dominance + three-opposite-digit breakout evaluation
//      (recovery analysis).
//   4. Rise/Fall dominance + three-opposite-tick breakout evaluation
//      (recovery analysis), using the SAME tick-direction definitions as
//      the existing Rise/Fall implementation (strictly up = rise, strictly
//      down = fall, unchanged = neither).
//   5. Sequence-position resolution by stable entry id (safe recalculation
//      when the user edits the sequence mid-run — a deleted entry is never
//      executed unexpectedly).
//
// Purchase execution, settlement and money management live in
// digit-trading-automation-runtime.ts, which drives the EXISTING shared
// pipeline (purchaseDigitContract / subscribeToContractSettlement /
// calculateNextStake / processTradeResult) — never a new broker contract.
// ═══════════════════════════════════════════════════════════════════════

// ───────────── Normal sequence ─────────────

/** The four supported NORMAL sequence contract kinds. Even/Odd and
 * Rise/Fall belong to the dedicated recovery engine only — they are never
 * normal sequence entries. */
export type DtaSequenceKind = 'matches' | 'differs' | 'over' | 'under';

/** A normal sequence entry. `id` is STABLE and persisted — repeated
 * contracts are independent entries and editing one entry's barrier never
 * affects another. */
export interface DtaSequenceEntry {
    id: string;
    kind: DtaSequenceKind;
    barrier: number;
}

export const DTA_SEQUENCE_KIND_OPTIONS: Array<{ value: DtaSequenceKind; label: string }> = [
    { value: 'differs', label: 'Differs' },
    { value: 'under', label: 'Under' },
    { value: 'over', label: 'Over' },
    { value: 'matches', label: 'Matches' },
];

/** Deriv contract type for each normal sequence kind — the EXISTING
 * broker codes only (never a new contract type). */
export const DTA_KIND_TO_DERIV_TYPE: Record<DtaSequenceKind, string> = {
    matches: 'DIGITMATCH',
    differs: 'DIGITDIFF',
    over: 'DIGITOVER',
    under: 'DIGITUNDER',
};

/**
 * Permitted barrier digit ranges per normal contract kind, from the Deriv
 * digit-contract definitions:
 *   Matches / Differs — the last digit must equal / not equal the barrier → 0–9.
 *   Over  — last digit strictly greater than the barrier → 0–8 (Over 9 can never win).
 *   Under — last digit strictly less than the barrier → 1–9 (Under 0 can never win).
 */
export const DTA_BARRIER_RANGE: Record<DtaSequenceKind, { min: number; max: number }> = {
    matches: { min: 0, max: 9 },
    differs: { min: 0, max: 9 },
    over: { min: 0, max: 8 },
    under: { min: 1, max: 9 },
};

/** The exact default sequence on initial configuration:
 * Differs 9 → Under 9 → Under 8 → Differs 0 → Over 0 → Over 1 → repeat. */
export const DTA_DEFAULT_SEQUENCE: DtaSequenceEntry[] = [
    { id: 'dta-seq-default-1', kind: 'differs', barrier: 9 },
    { id: 'dta-seq-default-2', kind: 'under', barrier: 9 },
    { id: 'dta-seq-default-3', kind: 'under', barrier: 8 },
    { id: 'dta-seq-default-4', kind: 'differs', barrier: 0 },
    { id: 'dta-seq-default-5', kind: 'over', barrier: 0 },
    { id: 'dta-seq-default-6', kind: 'over', barrier: 1 },
];

/** Genuine system bound on the sequence length (persistence + rendering
 * safety) — far above any practical trading sequence. */
export const DTA_SEQUENCE_MAX_ENTRIES = 200;

let dtaSequenceIdCounter = 0;

/** Fresh stable id for a newly added sequence entry (unique per browser
 * session; persisted with the entry afterwards). */
export const createDtaSequenceEntryId = (): string => {
    dtaSequenceIdCounter += 1;
    return `dta-seq-${Date.now().toString(36)}-${dtaSequenceIdCounter.toString(36)}`;
};

export const clampDtaBarrier = (kind: DtaSequenceKind, value: number): number => {
    const range = DTA_BARRIER_RANGE[kind];
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return range.min;
    return Math.min(range.max, Math.max(range.min, Math.round(numeric)));
};

/** Sanitize a stored sequence: valid kinds, per-kind barrier ranges,
 * non-empty stable ids. An empty/invalid stored sequence falls back to the
 * exact default six. The minimum length is ONE entry — a single remaining
 * entry can never be removed below that (the UI enforces it and this
 * normalizer restores the default only for an EMPTY/invalid list, never
 * for a deliberate one-entry sequence). */
export const normalizeDtaSequence = (raw: unknown): DtaSequenceEntry[] => {
    if (!Array.isArray(raw)) return DTA_DEFAULT_SEQUENCE.map(entry => ({ ...entry }));
    const normalized: DtaSequenceEntry[] = [];
    for (const item of raw) {
        if (typeof item !== 'object' || item === null) continue;
        const candidate = item as { id?: unknown; kind?: unknown; barrier?: unknown };
        const kind = DTA_SEQUENCE_KIND_OPTIONS.some(option => option.value === candidate.kind)
            ? (candidate.kind as DtaSequenceKind)
            : null;
        if (!kind) continue;
        const id =
            typeof candidate.id === 'string' && candidate.id.length > 0 ? candidate.id : createDtaSequenceEntryId();
        normalized.push({
            id,
            kind,
            barrier: clampDtaBarrier(kind, Number(candidate.barrier)),
        });
        if (normalized.length >= DTA_SEQUENCE_MAX_ENTRIES) break;
    }
    if (normalized.length === 0) return DTA_DEFAULT_SEQUENCE.map(entry => ({ ...entry }));
    return normalized;
};

// ───────────── Sequence-position resolution (stable ids) ─────────────

/** Resolve the next normal sequence position after a settled trade on
 * `lastEntryId`. Uses the stable entry id first so a mid-run reorder
 * (insert/remove) keeps the intent; when the entry was deleted mid-run the
 * position collapses to the saved fallback index (clamped) instead of
 * ever executing an unexpected deleted entry. */
export const resolveNextDtaSequenceIndex = (
    sequence: DtaSequenceEntry[],
    lastEntryId: string | null,
    fallbackIndex: number
): number => {
    if (!Array.isArray(sequence) || sequence.length === 0) return 0;
    const lastIndex = lastEntryId ? sequence.findIndex(entry => entry.id === lastEntryId) : -1;
    if (lastIndex >= 0) return (lastIndex + 1) % sequence.length;
    const clamped = Math.min(sequence.length - 1, Math.max(0, Math.round(fallbackIndex)));
    return (clamped + 1) % sequence.length;
};

// ───────────── Recovery ─────────────

/** Exactly two recovery contract families — Rise/Fall (default) and
 * Even/Odd. Neither belongs to the normal sequence. */
export type DtaRecoveryMethod = 'rise_fall' | 'even_odd';

export type DtaRecoverySide = 'rise' | 'fall' | 'even' | 'odd';

export const DTA_RECOVERY_METHOD_OPTIONS: Array<{ value: DtaRecoveryMethod; label: string }> = [
    { value: 'rise_fall', label: 'Rise/Fall' },
    { value: 'even_odd', label: 'Even/Odd' },
];

export const DTA_RECOVERY_DERIV_TYPE: Record<Exclude<DtaRecoverySide, never>, string> = {
    rise: 'CALL',
    fall: 'PUT',
    even: 'DIGITEVEN',
    odd: 'DIGITODD',
};

/** Valid manual sides per recovery family (Analysis OFF — the side must
 * still be explicit; never guessed). */
export const DTA_RECOVERY_SIDE_OPTIONS: Record<DtaRecoveryMethod, Array<{ value: DtaRecoverySide; label: string }>> = {
    rise_fall: [
        { value: 'rise', label: 'Rise' },
        { value: 'fall', label: 'Fall' },
    ],
    even_odd: [
        { value: 'even', label: 'Even' },
        { value: 'odd', label: 'Odd' },
    ],
};

export const isDtaRecoverySideValidForMethod = (method: DtaRecoveryMethod, side: DtaRecoverySide): boolean =>
    DTA_RECOVERY_SIDE_OPTIONS[method].some(option => option.value === side);

/** Three consecutive opposite digits/ticks minimum before the breakout. */
export const DTA_BREAKOUT_MIN_RUN = 3;

// ───────────── Even/Odd dominance + breakout ─────────────

export interface DtaEvenOddDominance {
    evenPct: number;
    oddPct: number;
    /** The strictly dominant side — null when tied (never invent a side). */
    dominant: 'even' | 'odd' | null;
    sampleSize: number;
}

const isEvenDigit = (digit: number): boolean => digit % 2 === 0;

/** Major-histogram dominance over the analysis window: even/odd
 * percentages with a strict-winner rule (a tie has no dominant side). */
export const computeEvenOddDominance = (digits: number[]): DtaEvenOddDominance => {
    let even = 0;
    let odd = 0;
    for (const digit of digits) {
        if (!Number.isInteger(digit) || digit < 0 || digit > 9) continue;
        if (isEvenDigit(digit)) even += 1;
        else odd += 1;
    }
    const sampleSize = even + odd;
    const evenPct = sampleSize > 0 ? (even * 100) / sampleSize : 0;
    const oddPct = sampleSize > 0 ? (odd * 100) / sampleSize : 0;
    return {
        evenPct,
        oddPct,
        dominant: sampleSize > 0 && evenPct > oddPct ? 'even' : sampleSize > 0 && oddPct > evenPct ? 'odd' : null,
        sampleSize,
    };
};

export interface DtaSignalEvaluation {
    /** Current dominant side from the major window (null on tie). */
    dominant: 'even' | 'odd' | 'rise' | 'fall' | null;
    /** The required side is the currently dominant one. */
    dominantOk: boolean;
    /** Trailing run of OPPOSITE digits/ticks immediately before the last one. */
    consecutiveOpposite: number;
    /** The LAST digit/tick is the required side (the breakout itself). */
    breakout: boolean;
    /** Full entry qualification (dominance + breakout run + breakout tick). */
    ready: boolean;
    /** Enough data to evaluate at all. */
    hasData: boolean;
}

/** Even/Odd recovery entry qualification (spec §8):
 *  1. The required side must dominate the major histogram (strict; tie → no signal).
 *  2. At least DTA_BREAKOUT_MIN_RUN consecutive OPPOSITE last digits observed.
 *  3. The FIRST subsequent required-side digit is the breakout signal.
 * The evaluation is stateless over the trailing window — the breakout is
 * by definition the most recent digit, so a "stale" breakout cannot exist;
 * the runtime de-duplicates by tick revision. */
export const evaluateEvenOddEntry = (
    digits: number[],
    side: 'even' | 'odd',
    minRun: number = DTA_BREAKOUT_MIN_RUN
): DtaSignalEvaluation => {
    const dominance = computeEvenOddDominance(digits);
    const hasData = digits.length >= minRun + 1 && dominance.sampleSize > 0;
    if (!hasData) {
        return {
            dominant: dominance.dominant,
            dominantOk: false,
            consecutiveOpposite: 0,
            breakout: false,
            ready: false,
            hasData: false,
        };
    }
    const last = digits[digits.length - 1];
    const lastIsSide = isEvenDigit(last) === (side === 'even');
    let consecutiveOpposite = 0;
    for (let index = digits.length - 2; index >= 0; index -= 1) {
        const isSide = isEvenDigit(digits[index]) === (side === 'even');
        if (isSide) break;
        consecutiveOpposite += 1;
    }
    const dominantOk = dominance.dominant === side;
    const breakout = lastIsSide && consecutiveOpposite >= minRun;
    return {
        dominant: dominance.dominant,
        dominantOk,
        consecutiveOpposite,
        breakout,
        ready: dominantOk && breakout,
        hasData: true,
    };
};

// ───────────── Rise/Fall dominance + breakout ─────────────

export interface DtaRiseFallDominance {
    risePct: number;
    fallPct: number;
    rises: number;
    falls: number;
    equals: number;
    /** Strictly dominant direction — null when tied (never invent one). */
    dominant: 'rise' | 'fall' | null;
    sampleSize: number;
}

/** Tick-direction definitions IDENTICAL to the existing Rise/Fall
 * implementation (RiseFallHistogramCard): quote[i] > quote[i-1] = rise,
 * quote[i] < quote[i-1] = fall, unchanged = equal (counts in the histogram,
 * breaks a consecutive run). */
export const computeDtaTickDirections = (quotes: number[]): Array<'rise' | 'fall' | 'equal'> => {
    const directions: Array<'rise' | 'fall' | 'equal'> = [];
    for (let index = 1; index < quotes.length; index += 1) {
        const previous = quotes[index - 1];
        const current = quotes[index];
        if (!Number.isFinite(previous) || !Number.isFinite(current)) continue;
        if (current > previous) directions.push('rise');
        else if (current < previous) directions.push('fall');
        else directions.push('equal');
    }
    return directions;
};

export const computeRiseFallDominance = (quotes: number[]): DtaRiseFallDominance => {
    const directions = computeDtaTickDirections(quotes);
    const rises = directions.filter(direction => direction === 'rise').length;
    const falls = directions.filter(direction => direction === 'fall').length;
    const equals = directions.filter(direction => direction === 'equal').length;
    const sampleSize = directions.length;
    const risePct = sampleSize > 0 ? (rises * 100) / sampleSize : 0;
    const fallPct = sampleSize > 0 ? (falls * 100) / sampleSize : 0;
    return {
        risePct,
        fallPct,
        rises,
        falls,
        equals,
        dominant: sampleSize > 0 && risePct > fallPct ? 'rise' : sampleSize > 0 && fallPct > risePct ? 'fall' : null,
        sampleSize,
    };
};

/** Rise/Fall recovery entry qualification (spec §9): required side
 * dominates the major distribution, DTA_BREAKOUT_MIN_RUN+ consecutive
 * OPPOSITE ticks, then the FIRST subsequent required-side tick is the
 * breakout. Equal ticks break a consecutive run (same semantics as the
 * existing Rise/Fall consecutive counting). */
export const evaluateRiseFallEntry = (
    quotes: number[],
    side: 'rise' | 'fall',
    minRun: number = DTA_BREAKOUT_MIN_RUN
): DtaSignalEvaluation => {
    const dominance = computeRiseFallDominance(quotes);
    const directions = computeDtaTickDirections(quotes);
    const hasData = directions.length >= minRun + 1 && dominance.sampleSize > 0;
    if (!hasData) {
        return {
            dominant: dominance.dominant,
            dominantOk: false,
            consecutiveOpposite: 0,
            breakout: false,
            ready: false,
            hasData: false,
        };
    }
    const last = directions[directions.length - 1];
    const lastIsSide = last === side;
    let consecutiveOpposite = 0;
    for (let index = directions.length - 2; index >= 0; index -= 1) {
        if (directions[index] === side) break;
        if (directions[index] === 'equal') break;
        consecutiveOpposite += 1;
    }
    const dominantOk = dominance.dominant === side;
    const breakout = lastIsSide && consecutiveOpposite >= minRun;
    return {
        dominant: dominance.dominant,
        dominantOk,
        consecutiveOpposite,
        breakout,
        ready: dominantOk && breakout,
        hasData: true,
    };
};

// ───────────── Live config-edit guards ─────────────

/** Normalize a recovery method from storage/UI. */
export const normalizeDtaRecoveryMethod = (value: unknown): DtaRecoveryMethod =>
    value === 'even_odd' ? 'even_odd' : 'rise_fall';

/** Normalize a manual recovery side for the given method — invalid or
 * cross-family sides fall back to the family default (Rise/Fall → Rise,
 * Even/Odd → Even). */
export const normalizeDtaRecoverySide = (method: DtaRecoveryMethod, value: unknown): DtaRecoverySide => {
    if (typeof value === 'string' && isDtaRecoverySideValidForMethod(method, value as DtaRecoverySide)) {
        return value as DtaRecoverySide;
    }
    return method === 'even_odd' ? 'even' : 'rise';
};

/** Build a purchase barrier for a recovery side — Even/Odd and Rise/Fall
 * carry NO digit barrier (parity / direction contracts). */
export const dtaRecoverySideNeedsBarrier = (_side: DtaRecoverySide): boolean => false;

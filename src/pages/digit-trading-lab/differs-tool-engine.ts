/**
 * Differs Tool — standalone Trading Lab tool that ranks all monitored
 * markets by the Differs four-rank qualification rule, then executes
 * back-to-back DIGITDIFF contracts on the unique least-appearing digit
 * after a Rank1 → next-tick Rank2 entry trigger.
 *
 * Reuses the Matches Tool distribution snapshot format
 * (`MatchesDistributionSnapshot`) so the live scanner can share the same
 * history-fetch + tick-subscription infrastructure.
 *
 * Qualification rule (Phase 4 of spec):
 *   - Sort digits 0–9 by percentage descending.
 *   - Take Ranks 1–4.
 *   - All three adjacent gaps (R1→R2, R2→R3, R3→R4) must be ≤ 0.3 pp.
 *   - Ranks 5–10 are irrelevant to qualification.
 *
 * Purchase target (Phase 6):
 *   - The unique least-appearing digit among 0–9.
 *   - If two or more digits tie for the lowest count, WAIT (do not execute).
 *
 * Entry trigger (Phase 8):
 *   - previousTick === Rank1 digit AND latestTick === Rank2 digit
 *   - (i.e. Rank1 then immediate-next-tick Rank2)
 */
import {
    MatchesDistributionSnapshot,
    MatchesRank,
    MatchesScannerResult,
} from './matches-tool-engine';

// ───────────── Types ─────────────

/** Configuration for the Differs Tool's qualification threshold. */
export type DiffersQualificationConfig = {
    /** Maximum allowed percentage-point gap between adjacent top-4 ranks. Default 0.3. */
    differsMaximumGap: number;
};

/** Result of evaluating one market's snapshot against the four-rank rule. */
export type DiffersQualificationResult = {
    qualified: boolean;
    rank1: { digit: number; percentage: number };
    rank2: { digit: number; percentage: number };
    rank3: { digit: number; percentage: number };
    rank4: { digit: number; percentage: number };
    gap1To2: number; // R1% − R2% (percentage points, rounded to 2 decimals)
    gap2To3: number; // R2% − R3%
    gap3To4: number; // R3% − R4%
    totalGap: number; // gap1To2 + gap2To3 + gap3To4 (used for ranking)
    leastDigit: number | null; // unique least-appearing digit, or null when tied
    leastPercentage: number;
    leastIsTied: boolean; // true if two or more digits share the minimum count
};

/**
 * Scanner result — pairs a market symbol with its Differs qualification.
 * The UI sorts these via `sortDiffersScannerResults`.
 */
export type DiffersScannerResult = {
    symbol: string;
    displayName: string;
    qualified: boolean;
    rank1: { digit: number; percentage: number };
    rank2: { digit: number; percentage: number };
    rank3: { digit: number; percentage: number };
    rank4: { digit: number; percentage: number };
    gap1To2: number;
    gap2To3: number;
    gap3To4: number;
    totalGap: number;
    leastDigit: number | null;
    leastPercentage: number;
    leastIsTied: boolean;
    revision: number;
};

// ───────────── Internal helpers ─────────────

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * Sort digits 0–9 by their count descending. Ties are broken by digit
 * ascending for deterministic ordering. Mirrors the `resolveMatchesRank`
 * tie-break, so the Differs Tool sees the same rank assignment the Matches
 * Tool sees for the same snapshot.
 */
const rankDigitsByCount = (counts: number[]): number[] =>
    Array.from({ length: 10 }, (_, i) => i)
        .sort((a, b) => counts[b] - counts[a] || a - b);

/**
 * Floating-point safe "≤ max" check. Exactly `max` is valid; any value
 * strictly greater than `max` (by more than 1e-9 to absorb FP error) is
 * rejected. This honors Phase 4's strict-boundary rule: 0.3 is valid,
 * 0.3001 is invalid.
 */
const isGapWithinMax = (gap: number, max: number): boolean =>
    Number.isFinite(gap) && gap <= Number(max || 0) + 1e-9;

// ───────────── Qualification ─────────────

/**
 * Evaluate a single market's digit distribution against the four-rank
 * Differs qualification rule. Returns null when the snapshot is not yet
 * ready (no samples) — the scanner should treat this market as not
 * qualified.
 */
export const evaluateDiffersQualification = (
    snapshot: MatchesDistributionSnapshot,
    maxGap: number,
): DiffersQualificationResult | null => {
    if (!snapshot.sampleSize || snapshot.counts.length !== 10) return null;

    const ranked = rankDigitsByCount(snapshot.counts);
    const top4 = ranked.slice(0, 4);
    if (top4.length < 4) return null;

    const r1 = { digit: top4[0], percentage: snapshot.percentages[top4[0]] };
    const r2 = { digit: top4[1], percentage: snapshot.percentages[top4[1]] };
    const r3 = { digit: top4[2], percentage: snapshot.percentages[top4[2]] };
    const r4 = { digit: top4[3], percentage: snapshot.percentages[top4[3]] };

    const rawGap1To2 = r1.percentage - r2.percentage;
    const rawGap2To3 = r2.percentage - r3.percentage;
    const rawGap3To4 = r3.percentage - r4.percentage;
    const gap1To2 = round2(rawGap1To2);
    const gap2To3 = round2(rawGap2To3);
    const gap3To4 = round2(rawGap3To4);

    // Use the raw (unrounded) gaps for the ≤ max check so a true 0.3000
    // is accepted but a true 0.3001 is rejected — rounding to 2 dp would
    // turn 0.3001 into 0.30 and incorrectly admit it.
    const pass1 = isGapWithinMax(rawGap1To2, maxGap);
    const pass2 = isGapWithinMax(rawGap2To3, maxGap);
    const pass3 = isGapWithinMax(rawGap3To4, maxGap);
    const qualified = pass1 && pass2 && pass3;

    // Least-appearing digit — the unique minimum count, or tied.
    const counts = snapshot.counts;
    let minCount = Infinity;
    let minDigit: number | null = null;
    let tieCount = 0;
    for (let digit = 0; digit < 10; digit++) {
        const count = counts[digit];
        if (count < minCount) {
            minCount = count;
            minDigit = digit;
            tieCount = 1;
        } else if (count === minCount) {
            tieCount += 1;
        }
    }
    const leastIsTied = tieCount > 1;
    const leastDigit = leastIsTied ? null : minDigit;
    const leastPercentage = snapshot.sampleSize
        ? (minCount * 100) / snapshot.sampleSize
        : 0;

    return {
        qualified,
        rank1: r1,
        rank2: r2,
        rank3: r3,
        rank4: r4,
        gap1To2,
        gap2To3,
        gap3To4,
        totalGap: round2(gap1To2 + gap2To3 + gap3To4),
        leastDigit,
        leastPercentage,
        leastIsTied,
    };
};

// ───────────── Entry trigger ─────────────

/**
 * Detect the Differs entry trigger:
 *   - previousTick === rank1 digit
 *   - latestTick === rank2 digit
 *   - (immediate two-tick sequence, no intermediate ticks allowed)
 *
 * `previousDigit` is the digit observed on the tick BEFORE `latestDigit`.
 * The caller is responsible for tracking the previous digit — the engine
 * only does the comparison.
 */
export const detectDiffersTrigger = (
    latestDigit: number | null,
    previousDigit: number | null,
    rank1Digit: number | null,
    rank2Digit: number | null,
): boolean => {
    if (latestDigit === null || previousDigit === null) return false;
    if (rank1Digit === null || rank2Digit === null) return false;
    return previousDigit === rank1Digit && latestDigit === rank2Digit;
};

// ───────────── Scanner result ─────────────

/**
 * Build a `DiffersScannerResult` from a snapshot. Returns null when the
 * snapshot has not yet reached the required sample size (the scanner
 * should treat the market as not-ready rather than not-qualified).
 */
export const buildDiffersScannerResult = (
    symbol: string,
    displayName: string,
    snapshot: MatchesDistributionSnapshot,
    maxGap: number,
    requiredSampleSize: number,
): DiffersScannerResult | null => {
    if (snapshot.sampleSize < Math.max(1, requiredSampleSize)) return null;
    const evaluation = evaluateDiffersQualification(snapshot, maxGap);
    if (!evaluation) return null;
    return {
        symbol,
        displayName,
        qualified: evaluation.qualified,
        rank1: evaluation.rank1,
        rank2: evaluation.rank2,
        rank3: evaluation.rank3,
        rank4: evaluation.rank4,
        gap1To2: evaluation.gap1To2,
        gap2To3: evaluation.gap2To3,
        gap3To4: evaluation.gap3To4,
        totalGap: evaluation.totalGap,
        leastDigit: evaluation.leastDigit,
        leastPercentage: evaluation.leastPercentage,
        leastIsTied: evaluation.leastIsTied,
        revision: snapshot.revision,
    };
};

/**
 * Sort all evaluated markets. Qualified markets first (in ascending
 * total-gap order — tighter four-rank clustering is stronger), then
 * unqualified markets (in ascending total-gap order, so the closest
 * near-misses surface next). Ties broken by symbol alphabetically for
 * deterministic ordering. Mirrors `sortMatchesScannerResults` shape.
 */
export const sortDiffersScannerResults = (
    results: DiffersScannerResult[],
): DiffersScannerResult[] =>
    [...results].sort((left, right) =>
        Number(right.qualified) - Number(left.qualified)
        || (left.qualified ? left.totalGap - right.totalGap : left.totalGap - right.totalGap)
        || left.symbol.localeCompare(right.symbol));

/**
 * Convenience: extract just the `DiffersScannerResult`-shaped fields a
 * scanner UI cares about from a `DiffersQualificationResult` plus a
 * symbol/displayName. Kept for tests that want to construct scanner
 * results directly without going through `buildDiffersScannerResult`.
 */
export const toDiffersScannerResultFromEvaluation = (
    symbol: string,
    displayName: string,
    evaluation: DiffersQualificationResult,
    revision: number,
): DiffersScannerResult => ({
    symbol,
    displayName,
    qualified: evaluation.qualified,
    rank1: evaluation.rank1,
    rank2: evaluation.rank2,
    rank3: evaluation.rank3,
    rank4: evaluation.rank4,
    gap1To2: evaluation.gap1To2,
    gap2To3: evaluation.gap2To3,
    gap3To4: evaluation.gap3To4,
    totalGap: evaluation.totalGap,
    leastDigit: evaluation.leastDigit,
    leastPercentage: evaluation.leastPercentage,
    leastIsTied: evaluation.leastIsTied,
    revision,
});

// ───────────── Re-exports for Differs Tool UI ─────────────
// The Differs Tool's UI/scanner reuses these Matches Tool exports
// directly because they are pure data helpers with no Matches-specific
// coupling. Re-exporting keeps the import site self-documenting.

export type {
    MatchesDistributionSnapshot,
    MatchesRank,
    MatchesScannerResult,
};

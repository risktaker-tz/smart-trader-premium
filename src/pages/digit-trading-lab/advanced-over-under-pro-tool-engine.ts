/**
 * Advanced Over & Under Pro Tool — standalone Trading Lab tool that ranks
 * monitored markets by the OUP qualification rule, then executes back-to-back
 * DIGITOVER / DIGITUNDER contracts on the rank1 digit after a directional
 * reappearance entry trigger.
 *
 * Reuses the Matches Tool distribution snapshot format
 * (`MatchesDistributionSnapshot`) so the live scanner can share the same
 * history-fetch + tick-subscription infrastructure.
 *
 * Qualification rule (Strong Over):
 *   - Sort digits 0–9 by percentage descending.
 *   - Take Ranks 1–3. All three must be upper-side digits (5–9).
 *   - All three adjacent gaps (R1→R2, R2→R3, R3→R4) must be ≤ maxGap pp.
 *
 * Qualification rule (Strong Under):
 *   - Sort digits 0–9 by percentage descending.
 *   - Take Ranks 1–3. All three must be lower-side digits (0–4).
 *   - All three adjacent gaps (R1→R2, R2→R3, R3→R4) must be ≤ maxGap pp.
 *
 * Side resolution:
 *   - Strong Over → qualified side 'over' (purchase DIGITOVER at oupOverBarrier)
 *   - Strong Under → qualified side 'under' (purchase DIGITUNDER at oupUnderBarrier)
 *   - If Ranks 1–3 mix upper-side and lower-side digits → not qualified.
 *
 * Entry trigger (simplified — see implementation note #7):
 *   - For Over: previousTick < 5 (lower-side setup) AND latestTick === rank1.digit
 *     (reappearance at the 1st-most digit).
 *   - For Under: previousTick > 4 (upper-side setup) AND latestTick === rank1.digit.
 *
 * Execution:
 *   - Back-to-back trades (default 4 runs). Take-profit can stop early.
 *   - Uses existing DIGITOVER/DIGITUNDER contracts.
 *   - Same back-to-back lifecycle + recovery rules as the Differs Tool.
 */
import {
    MatchesDistributionSnapshot,
    MatchesRank,
    MatchesScannerResult,
} from './matches-tool-engine';

// ───────────── Types ─────────────

/**
 * Side-specific gap configuration for a single rank pair.
 * Applies only when the market qualifies as the specified side
 * (Strong Over or Strong Under).
 */
export type OupGapSideConfig = {
    enabled: boolean;
    maxGap: number;
    directionCheck: 'none' | 'above' | 'below';
    directionBoundary: number;
};

/**
 * Configuration for a single rank-pair gap in Advanced mode.
 * Each pair (e.g. R1-R2, R2-R3, ..., R8-R9) has SEPARATE settings
 * for the Over side and the Under side. When a market qualifies as
 * Strong Over, only the `over` settings are checked. When it
 * qualifies as Strong Under, only the `under` settings are checked.
 * This lets the user define different boundaries for each direction
 * (e.g. R4-R5 must be "below 4" for Over, but "above 5" for Under).
 */
export type OupAdvancedGapConfig = {
    over: OupGapSideConfig;
    under: OupGapSideConfig;
};

/**
 * The default advanced gap configs — 3 pairs (R1-R2, R2-R3, R3-R4),
 * each with gap 0.3, no directional check, for both Over and Under
 * sides. This mirrors the 'auto' mode behavior.
 */
export const DEFAULT_OUP_ADVANCED_GAPS: OupAdvancedGapConfig[] = [
    { over: { enabled: true, maxGap: 0.3, directionCheck: 'none', directionBoundary: 4 },
      under: { enabled: true, maxGap: 0.3, directionCheck: 'none', directionBoundary: 5 } },
    { over: { enabled: true, maxGap: 0.3, directionCheck: 'none', directionBoundary: 4 },
      under: { enabled: true, maxGap: 0.3, directionCheck: 'none', directionBoundary: 5 } },
    { over: { enabled: true, maxGap: 0.3, directionCheck: 'none', directionBoundary: 4 },
      under: { enabled: true, maxGap: 0.3, directionCheck: 'none', directionBoundary: 5 } },
];

/** Configuration for the OUP Tool's qualification threshold. */
export type OupQualificationConfig = {
    /** Maximum allowed percentage-point gap between adjacent top-4 ranks. Default 0.3. */
    oupMaximumGap: number;
};

/** Result of evaluating one market's snapshot against the OUP rule. */
export type OupQualificationResult = {
    qualified: boolean;
    /** 'over' for Strong Over, 'under' for Strong Under. null when not qualified. */
    side: 'over' | 'under' | null;
    rank1: { digit: number; percentage: number };
    rank2: { digit: number; percentage: number };
    rank3: { digit: number; percentage: number };
    rank4: { digit: number; percentage: number };
    gap1To2: number; // R1% − R2% (percentage points, rounded to 2 decimals)
    gap2To3: number; // R2% − R3%
    gap3To4: number; // R3% − R4%
    totalGap: number; // gap1To2 + gap2To3 + gap3To4 (used for ranking)
};

/**
 * Scanner result — pairs a market symbol with its OUP qualification.
 * The UI sorts these via `sortOupScannerResults`.
 */
export type OupScannerResult = {
    symbol: string;
    displayName: string;
    qualified: boolean;
    side: 'over' | 'under' | null;
    rank1: { digit: number; percentage: number };
    rank2: { digit: number; percentage: number };
    rank3: { digit: number; percentage: number };
    rank4: { digit: number; percentage: number };
    gap1To2: number;
    gap2To3: number;
    gap3To4: number;
    totalGap: number;
    revision: number;
};

/**
 * Locked execution plan — set when the first trade fires in continuous mode.
 * Locks the symbol, barrier digit, and prediction side for the back-to-back
 * sequence. Mirrors the Matches/Differs `*SequencePlan` shape with the
 * addition of the OUP-specific `prediction` field ('over' | 'under').
 */
export type OupSequencePlan = {
    symbol: string;
    barrierDigit: number;
    rankedBarrierResolved: boolean;
    prediction: 'over' | 'under';
};

// ───────────── Internal helpers ─────────────

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * Sort digits 0–9 by their count descending. Ties are broken by digit
 * ascending for deterministic ordering. Mirrors the `resolveMatchesRank`
 * tie-break, so the OUP Tool sees the same rank assignment the Matches
 * Tool sees for the same snapshot.
 */
const rankDigitsByCount = (counts: number[]): number[] =>
    Array.from({ length: 10 }, (_, i) => i)
        .sort((a, b) => counts[b] - counts[a] || a - b);

/**
 * Floating-point safe "≤ max" check. Exactly `max` is valid; any value
 * strictly greater than `max` (by more than 1e-9 to absorb FP error) is
 * rejected. This honors the strict-boundary rule: 0.3 is valid, 0.3001
 * is invalid.
 */
const isGapWithinMax = (gap: number, max: number): boolean =>
    Number.isFinite(gap) && gap <= Number(max || 0) + 1e-9;

/** A digit is "upper-side" (Over territory) when it is 5–9. */
const isUpperSideDigit = (digit: number): boolean => digit >= 5 && digit <= 9;
/** A digit is "lower-side" (Under territory) when it is 0–4. */
const isLowerSideDigit = (digit: number): boolean => digit >= 0 && digit <= 4;

// ───────────── Qualification ─────────────

/**
 * Evaluate a single market's digit distribution against the OUP rule.
 * Returns null when the snapshot is not yet ready (no samples) — the
 * scanner should treat this market as not qualified.
 *
 * Strong Over: Ranks 1–3 are all in 5–9 (upper-side digits).
 * Strong Under: Ranks 1–3 are all in 0–4 (lower-side digits).
 * Mixed Ranks 1–3 (some upper, some lower) → not qualified.
 *
 * The gap check uses all 3 adjacent top-4 gaps (R1→R2, R2→R3, R3→R4)
 * exactly like the Differs Tool — a tight four-rank cluster is required,
 * not just three ranks. Rank 4 itself does NOT participate in the
 * directional check (it can be either side), but its gap from Rank 3
 * still must be ≤ maxGap.
 */
export const evaluateOupQualification = (
    snapshot: MatchesDistributionSnapshot,
    maxGap: number,
): OupQualificationResult | null => {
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
    const gapsAllWithinMax = pass1 && pass2 && pass3;

    // Directional check: Ranks 1–3 must ALL be upper-side (Strong Over)
    // OR ALL be lower-side (Strong Under). Mixed Ranks 1–3 disqualify.
    const top3AllUpper = isUpperSideDigit(r1.digit) && isUpperSideDigit(r2.digit) && isUpperSideDigit(r3.digit);
    const top3AllLower = isLowerSideDigit(r1.digit) && isLowerSideDigit(r2.digit) && isLowerSideDigit(r3.digit);
    const side: 'over' | 'under' | null = top3AllUpper
        ? 'over'
        : top3AllLower
            ? 'under'
            : null;

    const qualified = gapsAllWithinMax && side !== null;

    return {
        qualified,
        side,
        rank1: r1,
        rank2: r2,
        rank3: r3,
        rank4: r4,
        gap1To2,
        gap2To3,
        gap3To4,
        totalGap: round2(gap1To2 + gap2To3 + gap3To4),
    };
};

// ───────────── Advanced qualification ─────────────

/**
 * Evaluate a market using the Advanced Maximum Adjacent Gap mode.
 *
 * Instead of a single `maxGap` applied to all 3 gaps, the user can
 * configure each gap pair individually with its own max gap and an
 * optional directional constraint on the lower-ranked digit.
 *
 * Pairs beyond the first 3 (R4-R5, R5-R6, ..., R8-R9) are optional —
 * the user can add them with a + button in the UI. Each pair can:
 *   - be enabled/disabled (disabled pairs are skipped)
 *   - have its own max gap value (pp)
 *   - optionally require the lower-ranked digit to be 'above' or
 *     'below' a boundary digit (0-9)
 *
 * The Strong Over/Under directional check for Ranks 1-3 is ALWAYS
 * applied (same as auto mode) — the advanced gaps are ADDITIONAL
 * constraints on top of the base directional check.
 *
 * If the user has fewer than 3 advanced gap configs, the missing
 * pairs default to enabled with `oupMaximumGap` (the auto mode value)
 * so the base 3-pair check always runs.
 */
export const evaluateOupQualificationAdvanced = (
    snapshot: MatchesDistributionSnapshot,
    advancedGaps: OupAdvancedGapConfig[],
    fallbackMaxGap: number,
): OupQualificationResult | null => {
    if (!snapshot.sampleSize || snapshot.counts.length !== 10) return null;

    const ranked = rankDigitsByCount(snapshot.counts);
    // We need at least 4 ranks for the base 3-pair check.
    const topCount = Math.max(4, advancedGaps.length + 1);
    const top = ranked.slice(0, Math.min(10, topCount));
    if (top.length < 4) return null;

    const ranks = top.map((digit, _i) => ({
        digit,
        percentage: snapshot.percentages[digit],
    }));

    // Base directional check: Ranks 1-3 must all be upper-side or all lower-side.
    const r1 = ranks[0];
    const r2 = ranks[1];
    const r3 = ranks[2];
    const r4 = ranks[3];

    const top3AllUpper = isUpperSideDigit(r1.digit) && isUpperSideDigit(r2.digit) && isUpperSideDigit(r3.digit);
    const top3AllLower = isLowerSideDigit(r1.digit) && isLowerSideDigit(r2.digit) && isLowerSideDigit(r3.digit);
    const side: 'over' | 'under' | null = top3AllUpper ? 'over' : top3AllLower ? 'under' : null;

    // Compute all gaps up to the number of configured pairs.
    const rawGaps: number[] = [];
    const roundedGaps: number[] = [];
    for (let i = 0; i < ranks.length - 1; i++) {
        const raw = ranks[i].percentage - ranks[i + 1].percentage;
        rawGaps.push(raw);
        roundedGaps.push(round2(raw));
    }

    // Check each configured gap pair using the SIDE-SPECIFIC config.
    // When the market is Strong Over, only the `over` settings are
    // checked. When Strong Under, only `under`. This lets the user
    // define different boundaries for each direction.
    let allGapsPass = true;
    const sideConfig = side === 'over' ? 'over' : side === 'under' ? 'under' : null;

    if (sideConfig) {
        for (let i = 0; i < advancedGaps.length; i++) {
            const pair = advancedGaps[i];
            // Select the side-specific config for this pair.
            const cfg = sideConfig === 'over' ? pair.over : pair.under;
            if (!cfg.enabled) continue;

            if (i >= rawGaps.length) continue;

            const gap = rawGaps[i];
            const maxGap = cfg.maxGap > 0 ? cfg.maxGap : fallbackMaxGap;

            if (!isGapWithinMax(gap, maxGap)) {
                allGapsPass = false;
                break;
            }

            // Directional check on the lower-ranked digit (ranks[i+1]).
            if (cfg.directionCheck !== 'none' && i + 1 < ranks.length) {
                const lowerRankedDigit = ranks[i + 1].digit;
                const boundary = cfg.directionBoundary;
                if (cfg.directionCheck === 'above' && lowerRankedDigit < boundary) {
                    allGapsPass = false;
                    break;
                }
                if (cfg.directionCheck === 'below' && lowerRankedDigit > boundary) {
                    allGapsPass = false;
                    break;
                }
            }
        }

        // If no side-specific gaps are enabled, fall back to auto mode.
        const anyEnabled = advancedGaps.some(g => {
            const s = sideConfig === 'over' ? g.over : g.under;
            return s.enabled;
        });
        if (!anyEnabled) {
            const pass1 = isGapWithinMax(rawGaps[0], fallbackMaxGap);
            const pass2 = isGapWithinMax(rawGaps[1], fallbackMaxGap);
            const pass3 = isGapWithinMax(rawGaps[2], fallbackMaxGap);
            allGapsPass = pass1 && pass2 && pass3;
        }
    } else {
        // side is null (mixed ranks 1-3) — already disqualified by the
        // directional check above, but still compute gaps for display.
        const pass1 = isGapWithinMax(rawGaps[0], fallbackMaxGap);
        const pass2 = isGapWithinMax(rawGaps[1], fallbackMaxGap);
        const pass3 = isGapWithinMax(rawGaps[2], fallbackMaxGap);
        allGapsPass = pass1 && pass2 && pass3;
    }

    const qualified = allGapsPass && side !== null;

    const gap1To2 = roundedGaps[0] ?? 0;
    const gap2To3 = roundedGaps[1] ?? 0;
    const gap3To4 = roundedGaps[2] ?? 0;
    const totalGap = round2(roundedGaps.slice(0, Math.max(3, advancedGaps.length)).reduce((sum, g) => sum + g, 0));

    return {
        qualified,
        side,
        rank1: r1,
        rank2: r2,
        rank3: r3,
        rank4: r4,
        gap1To2,
        gap2To3,
        gap3To4,
        totalGap,
    };
};

// ───────────── Entry trigger ─────────────

/**
 * Detect the OUP entry trigger.
 *
 * For Over (Strong Over qualified): the prior tick was a lower-side digit
 * (0–4), and the latest tick reappears at the 1st-most digit (rank1.digit,
 * which is the most-appearing upper-side digit). This signals the
 * directional setup → qualified-side reappearance the spec describes.
 *
 * For Under (Strong Under qualified): the prior tick was an upper-side
 * digit (5–9), and the latest tick reappears at the 1st-most digit
 * (rank1.digit, which is the most-appearing lower-side digit).
 *
 * `previousDigit` is the digit observed on the tick BEFORE `latestDigit`.
 * `side` must match the qualified side ('over' | 'under'); 'null' never
 * triggers. The caller is responsible for tracking the previous digit —
 * the engine only does the comparison.
 */
export const detectOupEntryTrigger = (
    latestDigit: number | null,
    previousDigit: number | null,
    rank1Digit: number | null,
    side: 'over' | 'under' | null,
): boolean => {
    if (latestDigit === null || previousDigit === null) return false;
    if (rank1Digit === null || side === null) return false;
    if (latestDigit !== rank1Digit) return false;
    if (side === 'over') {
        // Lower-side setup: previous tick must be 0–4 (strictly below 5).
        return previousDigit < 5;
    }
    if (side === 'under') {
        // Upper-side setup: previous tick must be 5–9 (strictly above 4).
        return previousDigit > 4;
    }
    return false;
};

// ───────────── Scanner result ─────────────

/**
 * Build an `OupScannerResult` from a snapshot. Returns null when the
 * snapshot has not yet reached the required sample size (the scanner
 * should treat the market as not-ready rather than not-qualified).
 */
export const buildOupScannerResult = (
    symbol: string,
    displayName: string,
    snapshot: MatchesDistributionSnapshot,
    maxGap: number,
    requiredSampleSize: number,
): OupScannerResult | null => {
    if (snapshot.sampleSize < Math.max(1, requiredSampleSize)) return null;
    const evaluation = evaluateOupQualification(snapshot, maxGap);
    if (!evaluation) return null;
    return {
        symbol,
        displayName,
        qualified: evaluation.qualified,
        side: evaluation.side,
        rank1: evaluation.rank1,
        rank2: evaluation.rank2,
        rank3: evaluation.rank3,
        rank4: evaluation.rank4,
        gap1To2: evaluation.gap1To2,
        gap2To3: evaluation.gap2To3,
        gap3To4: evaluation.gap3To4,
        totalGap: evaluation.totalGap,
        revision: snapshot.revision,
    };
};

/**
 * Build an `OupScannerResult` using the Advanced gap mode. Same as
 * `buildOupScannerResult` but uses `evaluateOupQualificationAdvanced`
 * instead of the auto-mode `evaluateOupQualification`.
 */
export const buildOupScannerResultAdvanced = (
    symbol: string,
    displayName: string,
    snapshot: MatchesDistributionSnapshot,
    advancedGaps: OupAdvancedGapConfig[],
    fallbackMaxGap: number,
    requiredSampleSize: number,
): OupScannerResult | null => {
    if (snapshot.sampleSize < Math.max(1, requiredSampleSize)) return null;
    const evaluation = evaluateOupQualificationAdvanced(snapshot, advancedGaps, fallbackMaxGap);
    if (!evaluation) return null;
    return {
        symbol,
        displayName,
        qualified: evaluation.qualified,
        side: evaluation.side,
        rank1: evaluation.rank1,
        rank2: evaluation.rank2,
        rank3: evaluation.rank3,
        rank4: evaluation.rank4,
        gap1To2: evaluation.gap1To2,
        gap2To3: evaluation.gap2To3,
        gap3To4: evaluation.gap3To4,
        totalGap: evaluation.totalGap,
        revision: snapshot.revision,
    };
};

/**
 * Convenience: extract just the `OupScannerResult`-shaped fields a scanner
 * UI cares about from an `OupQualificationResult` plus a symbol/
 * displayName. Kept for tests that want to construct scanner results
 * directly without going through `buildOupScannerResult`.
 */
export const toOupScannerResultFromEvaluation = (
    symbol: string,
    displayName: string,
    evaluation: OupQualificationResult,
    revision: number,
): OupScannerResult => ({
    symbol,
    displayName,
    qualified: evaluation.qualified,
    side: evaluation.side,
    rank1: evaluation.rank1,
    rank2: evaluation.rank2,
    rank3: evaluation.rank3,
    rank4: evaluation.rank4,
    gap1To2: evaluation.gap1To2,
    gap2To3: evaluation.gap2To3,
    gap3To4: evaluation.gap3To4,
    totalGap: evaluation.totalGap,
    revision,
});

/**
 * Sort all evaluated markets. Qualified markets first (in ascending
 * total-gap order — tighter four-rank clustering is stronger), then
 * unqualified markets (in ascending total-gap order, so the closest
 * near-misses surface next). Ties broken by symbol alphabetically for
 * deterministic ordering. Mirrors `sortDiffersScannerResults` shape.
 */
export const sortOupScannerResults = (
    results: OupScannerResult[],
): OupScannerResult[] =>
    [...results].sort((left, right) =>
        Number(right.qualified) - Number(left.qualified)
        || (left.qualified ? left.totalGap - right.totalGap : left.totalGap - right.totalGap)
        || left.symbol.localeCompare(right.symbol));

// ───────────── Re-exports for OUP Tool UI ─────────────
// The OUP Tool's UI/scanner reuses these Matches Tool exports directly
// because they are pure data helpers with no Matches-specific coupling.
// Re-exporting keeps the import site self-documenting.

export type {
    MatchesDistributionSnapshot,
    MatchesRank,
    MatchesScannerResult,
};

// ═══════════════════════════════════════════════════════════════════════
// Digit Trading Automation — Auto Market Monitor ENGINE (pure, zero React)
//
// The simplified monitor ranks the monitored markets by the percentage
// distribution of digits 0–9. The four IMPORTANT digits are 0, 1, 8 and 9.
//
// Qualification (all four conditions must hold — digit 0, 1, 8 AND 9 all
// outside the top three most frequent digits):
//   A market qualifies only when NONE of {0, 1, 8, 9} sits among the top
//   three most frequent digits of its live digit distribution.
//
// Conservative + deterministic boundary policy: a digit counts as INSIDE
// the top three whenever its count is >= the third-highest count (a tie at
// the boundary is treated as occupying the top three). Digit ordering for
// equal counts is digit value ascending, so the computed ranks are fully
// deterministic.
//
// Ranking priority (deterministic):
//   1. Qualifying markets above non-qualifying ones.
//   2. Among equals, the market whose NEAREST of the four key digits sits
//      farther from the top three ranks higher (rank 1 = most frequent
//      digit, so a larger nearest-rank = farther away = better).
//   3. Tie → larger AVERAGE rank of the four key digits.
//   4. Final stable tie-breaker: symbol, then display name (prevents list
//      jumping when the underlying counts are otherwise equal).
// ═══════════════════════════════════════════════════════════════════════

/** The four digits the qualification is built around. */
export const DTA_MONITOR_KEY_DIGITS = [0, 1, 8, 9] as const;

export interface DtaMonitorKeyDigitStat {
    digit: number;
    rank: number;
    percentage: number;
}

export interface DtaMonitorEvaluation {
    /** All four key digits are outside the top three on a READY sample. */
    qualifies: boolean;
    /** Enough data to evaluate (complete sample + fresh live tick). */
    ready: boolean;
    /** Deterministic rank per digit 0..9 (1 = most frequent). */
    digitRanks: number[];
    /** The per-key-digit statistics (digits 0, 1, 8, 9). */
    keyStats: DtaMonitorKeyDigitStat[];
    /** Smallest (nearest to the top three) rank among the key digits. */
    nearestRank: number;
    /** Average rank of the four key digits. */
    averageRank: number;
    /** Third-highest count — the conservative top-three boundary. */
    thirdHighestCount: number;
    sampleSize: number;
}

/** Deterministic digit ranks from raw counts: count descending, digit
 * value ascending for equal counts. rank = 1 for the most frequent digit. */
export const computeDtaDigitRanks = (counts: number[]): number[] => {
    const safe = Array.from({ length: 10 }, (_, digit) => Math.max(0, Math.round(Number(counts[digit]) || 0)));
    const order = Array.from({ length: 10 }, (_, digit) => digit).sort((left, right) => {
        if (safe[right] !== safe[left]) return safe[right] - safe[left];
        return left - right;
    });
    const ranks = Array.from({ length: 10 }, () => 0);
    order.forEach((digit, position) => {
        ranks[digit] = position + 1;
    });
    return ranks;
};

/** Evaluate one market's digit distribution against the qualification and
 * ranking model. `ready` mirrors the shared scanner semantics: a complete
 * sample that exactly fills the required window AND at least one fresh
 * live tick — a market is NEVER shown as qualified on stale/short data. */
export const evaluateDtaMonitorMarket = (
    counts: number[],
    sampleSize: number,
    requiredSampleSize: number,
    hasFreshLiveTick: boolean
): DtaMonitorEvaluation => {
    const safe = Array.from({ length: 10 }, (_, digit) => Math.max(0, Math.round(Number(counts[digit]) || 0)));
    const total = safe.reduce((sum, count) => sum + count, 0);
    const size = Math.max(0, Math.round(Number(sampleSize) || 0));
    const required = Math.max(1, Math.round(Number(requiredSampleSize) || 1));
    const ready = hasFreshLiveTick && total === required && size === required;
    const sorted = [...safe].sort((left, right) => right - left);
    const thirdHighestCount = sorted.length >= 3 ? sorted[2] : sorted.length > 0 ? sorted[sorted.length - 1] : 0;
    const digitRanks = computeDtaDigitRanks(safe);
    const keyStats: DtaMonitorKeyDigitStat[] = DTA_MONITOR_KEY_DIGITS.map(digit => ({
        digit,
        rank: digitRanks[digit],
        percentage: total > 0 ? (safe[digit] * 100) / total : 0,
    }));
    const nearestRank = keyStats.reduce((min, stat) => Math.min(min, stat.rank), 10);
    const averageRank = keyStats.reduce((sum, stat) => sum + stat.rank, 0) / keyStats.length;
    // Conservative boundary: a key digit is "among the top three" whenever
    // its count reaches the third-highest count — ties do NOT qualify.
    const qualifies = ready && keyStats.every(stat => safe[stat.digit] < thirdHighestCount);
    return {
        qualifies,
        ready,
        digitRanks,
        keyStats,
        nearestRank,
        averageRank,
        thirdHighestCount,
        sampleSize: total,
    };
};

export interface DtaMonitorRow {
    symbol: string;
    displayName: string;
    group: string;
    groupName: string;
    qualifies: boolean;
    ready: boolean;
    /** Display position (1-based) assigned by rankDtaMonitorMarkets. */
    rank: number;
    nearestRank: number;
    averageRank: number;
    keyStats: DtaMonitorKeyDigitStat[];
    sampleSize: number;
    requiredSampleSize: number;
    /** Monotonic data revision — bumped on every accepted sample update. */
    revision: number;
}

/** Deterministic ranking of the monitor rows (see the header comment for
 * the exact priority chain). */
export const rankDtaMonitorMarkets = (rows: DtaMonitorRow[]): DtaMonitorRow[] => {
    const sorted = [...rows].sort(
        (left, right) =>
            Number(right.qualifies) - Number(left.qualifies) ||
            right.nearestRank - left.nearestRank ||
            right.averageRank - left.averageRank ||
            left.symbol.localeCompare(right.symbol) ||
            left.displayName.localeCompare(right.displayName)
    );
    return sorted.map((row, index) => ({ ...row, rank: index + 1 }));
};

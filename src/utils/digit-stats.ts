export type DigitCounts = readonly number[];

export type DigitRankLabel = 'max' | 'second' | 'third' | 'min' | 'secondMin';

export type DigitStat = {
    digit: number;
    count: number;
    percentage: number;
    isMax: boolean;
    isMin: boolean;
};

export type RankedDigitStat = DigitStat & {
    rankLabel?: DigitRankLabel;
};

type RankedDigits = {
    max: number[];
    second: number[];
    third: number[];
    min: number[];
    secondMin: number[];
};

const EXPECTED_DIGIT_COUNT = 10;

/**
 * Normalises and validates the digit counts input.
 */
export const normaliseDigitCounts = (digitCounts: DigitCounts): number[] => {
    if (!Array.isArray(digitCounts) || digitCounts.length !== EXPECTED_DIGIT_COUNT) {
        throw new Error(`digitCounts must contain exactly ${EXPECTED_DIGIT_COUNT} elements (for digits 0-9)`);
    }
    return digitCounts.map(count => (Number.isFinite(count) && count >= 0 ? Number(count) : 0));
};

export const calculateDigitPercentages = (digitCounts: DigitCounts, totalTicks = 1000): DigitStat[] => {
    const normalisedCounts = normaliseDigitCounts(digitCounts);
    const actualTotal = normalisedCounts.reduce((sum, count) => sum + count, 0) || totalTicks;
    const maxCount = Math.max(...normalisedCounts);
    const minCount = Math.min(...normalisedCounts);
    const hasAnyCount = normalisedCounts.some(count => count > 0);

    return normalisedCounts.map((count, digit) => ({
        digit,
        count,
        percentage: parseFloat(((count * 100) / actualTotal).toFixed(1)),
        isMax: hasAnyCount ? count === maxCount && count > 0 : false,
        isMin: hasAnyCount ? count === minCount : false,
    }));
};

const findRankedDigits = (stats: DigitStat[]): RankedDigits => {
    if (!stats.length) return { max: [], second: [], third: [], min: [], secondMin: [] };

    // Sort by count descending, then by digit ascending for consistent ordering
    const sortedByCount = [...stats].sort((a, b) => b.count - a.count || a.digit - b.digit);
    
    // Get unique count values in descending order
    const uniqueCounts = [...new Set(sortedByCount.map(stat => stat.count))].sort((a, b) => b - a);
    
    // Initialize result arrays
    const result: RankedDigits = { max: [], second: [], third: [], min: [], secondMin: [] };
    
    // Assign top 3 ranks (max, second, third)
    if (uniqueCounts.length >= 1) {
        result.max = sortedByCount.filter(stat => stat.count === uniqueCounts[0]).map(stat => stat.digit);
    }
    if (uniqueCounts.length >= 2) {
        result.second = sortedByCount.filter(stat => stat.count === uniqueCounts[1]).map(stat => stat.digit);
    }
    if (uniqueCounts.length >= 3) {
        result.third = sortedByCount.filter(stat => stat.count === uniqueCounts[2]).map(stat => stat.digit);
    }
    
    // Find bottom 2 ranks (min, secondMin) - include 0 counts
    const sortedByCountAsc = [...stats].sort((a, b) => a.count - b.count || a.digit - b.digit);
    const uniqueCountsAsc = [...new Set(sortedByCountAsc.map(stat => stat.count))].sort((a, b) => a - b);
    
    if (uniqueCountsAsc.length >= 1) {
        result.min = sortedByCountAsc.filter(stat => stat.count === uniqueCountsAsc[0]).map(stat => stat.digit);
    }
    if (uniqueCountsAsc.length >= 2) {
        result.secondMin = sortedByCountAsc.filter(stat => stat.count === uniqueCountsAsc[1]).map(stat => stat.digit);
    }

    return result;
};

export const applyDigitRanking = (stats: DigitStat[]): RankedDigitStat[] => {
    const { max, second, third, min, secondMin } = findRankedDigits(stats);

    return stats.map(stat => {
        let rankLabel: DigitRankLabel | undefined;

        if (max.includes(stat.digit)) {
            rankLabel = 'max';
        } else if (second.includes(stat.digit)) {
            rankLabel = 'second';
        } else if (third.includes(stat.digit)) {
            rankLabel = 'third';
        } else if (min.includes(stat.digit)) {
            rankLabel = 'min';
        } else if (secondMin.includes(stat.digit)) {
            rankLabel = 'secondMin';
        }

        return {
            ...stat,
            rankLabel,
        };
    });
};

export const buildDigitStats = (digitCounts: DigitCounts, totalTicks = 1000): RankedDigitStat[] => {
    const stats = calculateDigitPercentages(digitCounts, totalTicks);
    return applyDigitRanking(stats);
};

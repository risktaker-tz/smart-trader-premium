export type DigitDistributionInsights = {
    gainingDigit: number | null;
    gainingFrom: number | null;
    gainingTo: number | null;
    gainingDelta: number | null;
    stableDigit: number | null;
    stablePercentage: number | null;
    stableDeviation: number | null;
};

const EMPTY_INSIGHTS: DigitDistributionInsights = {
    gainingDigit: null,
    gainingFrom: null,
    gainingTo: null,
    gainingDelta: null,
    stableDigit: null,
    stablePercentage: null,
    stableDeviation: null,
};

const countDigits = (digits: number[]) => {
    const counts = new Array(10).fill(0) as number[];
    digits.forEach(digit => {
        if (Number.isInteger(digit) && digit >= 0 && digit <= 9) counts[digit] += 1;
    });
    return counts;
};

export const extractLastDigits = (quotes: number[], decimalPlaces: number): number[] =>
    quotes.filter(Number.isFinite).map(quote => Number(quote.toFixed(decimalPlaces).slice(-1)));

/**
 * Uses the same live-window semantics throughout the Analysis Tool:
 * gaining compares the recent half with the older half, while maintaining
 * distribution is the digit currently closest to the theoretical 10% share.
 */
export const computeDigitDistributionInsights = (digits: number[]): DigitDistributionInsights => {
    if (digits.length < 10) return { ...EMPTY_INSIGHTS };

    const allCounts = countDigits(digits);
    let stableDigit = 0;
    let stablePercentage = (allCounts[0] / digits.length) * 100;
    let stableDeviation = Math.abs(stablePercentage - 10);

    for (let digit = 1; digit <= 9; digit += 1) {
        const percentage = (allCounts[digit] / digits.length) * 100;
        const deviation = Math.abs(percentage - 10);
        if (deviation < stableDeviation) {
            stableDigit = digit;
            stablePercentage = percentage;
            stableDeviation = deviation;
        }
    }

    if (digits.length < 20) {
        return {
            ...EMPTY_INSIGHTS,
            stableDigit,
            stablePercentage,
            stableDeviation,
        };
    }

    const midpoint = Math.floor(digits.length / 2);
    const olderDigits = digits.slice(0, midpoint);
    const recentDigits = digits.slice(midpoint);
    const olderCounts = countDigits(olderDigits);
    const recentCounts = countDigits(recentDigits);

    let gainingDigit = 0;
    let gainingFrom = (olderCounts[0] / olderDigits.length) * 100;
    let gainingTo = (recentCounts[0] / recentDigits.length) * 100;
    let gainingDelta = gainingTo - gainingFrom;

    for (let digit = 1; digit <= 9; digit += 1) {
        const from = (olderCounts[digit] / olderDigits.length) * 100;
        const to = (recentCounts[digit] / recentDigits.length) * 100;
        const delta = to - from;
        if (delta > gainingDelta) {
            gainingDigit = digit;
            gainingFrom = from;
            gainingTo = to;
            gainingDelta = delta;
        }
    }

    return {
        gainingDigit,
        gainingFrom,
        gainingTo,
        gainingDelta,
        stableDigit,
        stablePercentage,
        stableDeviation,
    };
};

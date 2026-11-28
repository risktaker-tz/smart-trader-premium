import { applyDigitRanking, buildDigitStats, calculateDigitPercentages, normaliseDigitCounts } from '../digit-stats';

describe('digit-stats utilities', () => {
    it('normaliseDigitCounts cleans invalid values', () => {
        expect(normaliseDigitCounts([1, 2, -3, Number.NaN, 4, 5, 6, 7, 8, 9])).toEqual([1, 2, 0, 0, 4, 5, 6, 7, 8, 9]);
    });

    it('throws when counts array length is invalid', () => {
        expect(() => normaliseDigitCounts([1, 2])).toThrow('digitCounts must contain exactly 10 elements');
    });

    it('calculateDigitPercentages computes percentages and flags', () => {
        const stats = calculateDigitPercentages([90, 107, 105, 94, 100, 96, 96, 101, 105, 97]);

        const maxStat = stats.find(stat => stat.digit === 1);
        const minStat = stats.find(stat => stat.digit === 0);

        expect(maxStat?.isMax).toBe(true);
        expect(minStat?.isMin).toBe(true);
        // Display contract: each bucket's share is independently rounded to 1 decimal
        // (toFixed(1) in calculateDigitPercentages), so the ten rounded values can sum
        // to 100.1 instead of exactly 100.0. Rankings and trading decisions consume the
        // raw integer counts, never these rounded percentages — the assertion tolerance
        // below covers the one-rounding-step drift (0.1) documented in the audit (ERR-004).
        expect(Math.abs(stats.reduce((sum, stat) => sum + stat.percentage, 0) - 100)).toBeLessThanOrEqual(0.15);
    });

    it('applyDigitRanking assigns rank labels', () => {
        const stats = calculateDigitPercentages([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
        const ranked = applyDigitRanking(stats);

        expect(ranked.find(stat => stat.digit === 0)?.rankLabel).toBe('max');
        expect(ranked.find(stat => stat.digit === 1)?.rankLabel).toBe('second');
        expect(ranked.find(stat => stat.digit === 2)?.rankLabel).toBe('third');
        expect(ranked.find(stat => stat.digit === 9)?.rankLabel).toBe('min');
        expect(ranked.find(stat => stat.digit === 8)?.rankLabel).toBe('secondMin');
    });

    it('handles ties in ranking correctly', () => {
        // Test case with ties: [5, 5, 5, 3, 3, 2, 2, 1, 0, 0]
        const stats = calculateDigitPercentages([5, 5, 5, 3, 3, 2, 2, 1, 0, 0]);
        const ranked = applyDigitRanking(stats);

        // All three digits with count 5 should be 'max'
        expect(ranked.find(stat => stat.digit === 0)?.rankLabel).toBe('max');
        expect(ranked.find(stat => stat.digit === 1)?.rankLabel).toBe('max');
        expect(ranked.find(stat => stat.digit === 2)?.rankLabel).toBe('max');

        // Both digits with count 3 should be 'second'
        expect(ranked.find(stat => stat.digit === 3)?.rankLabel).toBe('second');
        expect(ranked.find(stat => stat.digit === 4)?.rankLabel).toBe('second');

        // Both digits with count 2 should be 'third'
        expect(ranked.find(stat => stat.digit === 5)?.rankLabel).toBe('third');
        expect(ranked.find(stat => stat.digit === 6)?.rankLabel).toBe('third');

        // Both digits with count 0 should be 'min'
        expect(ranked.find(stat => stat.digit === 8)?.rankLabel).toBe('min');
        expect(ranked.find(stat => stat.digit === 9)?.rankLabel).toBe('min');

        // Digit with count 1 should be 'secondMin'
        expect(ranked.find(stat => stat.digit === 7)?.rankLabel).toBe('secondMin');
    });

    it('buildDigitStats produces ranked stats from counts', () => {
        const ranked = buildDigitStats([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
        expect(ranked).toHaveLength(10);
        expect(ranked[0].rankLabel).toBe('max');
    });
});

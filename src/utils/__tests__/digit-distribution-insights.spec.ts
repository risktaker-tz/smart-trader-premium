import { computeDigitDistributionInsights, extractLastDigits } from '../digit-distribution-insights';

describe('digit distribution insights', () => {
    it('selects the digit gaining most between the older and recent halves', () => {
        const older = [0, 0, 0, 1, 1, 2, 3, 4, 5, 6];
        const recent = [7, 7, 7, 7, 1, 2, 3, 4, 5, 6];

        const insight = computeDigitDistributionInsights([...older, ...recent]);

        expect(insight.gainingDigit).toBe(7);
        expect(insight.gainingFrom).toBe(0);
        expect(insight.gainingTo).toBe(40);
        expect(insight.gainingDelta).toBe(40);
    });

    it('selects the digit closest to the ideal ten percent distribution', () => {
        const digits = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 9, 9];

        const insight = computeDigitDistributionInsights(digits);

        expect(insight.stableDigit).toBe(1);
        expect(insight.stablePercentage).toBe(10);
        expect(insight.stableDeviation).toBe(0);
    });

    it('extracts digits using the market decimal precision', () => {
        expect(extractLastDigits([100.01, 100.1, 99.99], 2)).toEqual([1, 0, 9]);
    });

    it('waits until each insight has its statistically useful sample', () => {
        const insight = computeDigitDistributionInsights(new Array(19).fill(5));

        expect(insight.gainingDigit).toBeNull();
        expect(insight.stableDigit).not.toBeNull();
        expect(computeDigitDistributionInsights(new Array(9).fill(5)).stableDigit).toBeNull();
    });
});

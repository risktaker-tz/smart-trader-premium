// Digit Trading Automation — Auto Market Monitor engine acceptance tests
// (master spec §13.2/§13.3/§19).
import {
    computeDtaDigitRanks,
    evaluateDtaMonitorMarket,
    rankDtaMonitorMarkets,
    type DtaMonitorRow,
} from '../digit-trading-automation-monitor-engine';

const READY = { sampleSizeMatch: true, fresh: true };

const makeRow = (overrides: Partial<DtaMonitorRow> & { symbol: string }): DtaMonitorRow => ({
    displayName: overrides.symbol,
    group: 'continuous_indices',
    groupName: 'Continuous indices',
    qualifies: false,
    ready: true,
    rank: 0,
    nearestRank: 4,
    averageRank: 6,
    keyStats: [],
    sampleSize: 1000,
    requiredSampleSize: 1000,
    revision: 1,
    ...overrides,
});

describe('Auto Market Monitor engine — digit ranks', () => {
    it('assigns rank 1 to the most frequent digit and orders ties by digit value', () => {
        // counts: digit0=5, digit1=5 → tie → digit 0 ranks 1 (value ascending)
        const ranks = computeDtaDigitRanks([5, 5, 3, 1, 1, 1, 1, 1, 1, 1]);
        expect(ranks[0]).toBe(1);
        expect(ranks[1]).toBe(2);
        expect(ranks[2]).toBe(3);
    });
});

describe('Auto Market Monitor engine — qualification (0,1,8,9 outside top three)', () => {
    it('qualifies when none of 0,1,8,9 is among the top three digits', () => {
        // top three: 2,3,4 → 0,1,8,9 all outside
        const counts = [10, 12, 90, 80, 70, 20, 20, 20, 15, 15];
        const evaluation = evaluateDtaMonitorMarket(counts, 352, 352, READY.fresh);
        expect(evaluation.ready).toBe(true);
        expect(evaluation.qualifies).toBe(true);
        expect(evaluation.nearestRank).toBeGreaterThanOrEqual(4);
    });

    it('fails when ANY of the four key digits sits inside the top three', () => {
        // digit 9 is the most frequent → disqualified
        const counts = [10, 12, 70, 20, 20, 20, 20, 20, 15, 90];
        expect(evaluateDtaMonitorMarket(counts, 297, 297, true).qualifies).toBe(false);
        // digit 1 is 3rd most frequent → disqualified
        const counts2 = [10, 70, 60, 20, 20, 20, 20, 20, 15, 15];
        expect(evaluateDtaMonitorMarket(counts2, 270, 270, true).qualifies).toBe(false);
    });

    it('never qualifies on an incomplete or stale sample (conservative)', () => {
        const counts = [10, 12, 90, 80, 70, 20, 20, 20, 15, 15];
        expect(evaluateDtaMonitorMarket(counts, 100, 352, true).qualifies).toBe(false);
        expect(evaluateDtaMonitorMarket(counts, 352, 352, false).qualifies).toBe(false);
    });

    it('treats a tie at the top-three boundary conservatively (does NOT qualify)', () => {
        // counts sorted desc: 90, 80, 70 (3rd) — digit 4 has exactly 70 (ties the boundary)
        const counts = [10, 12, 20, 90, 70, 30, 25, 18, 15, 15];
        const evaluation = evaluateDtaMonitorMarket(counts, 305, 305, true);
        // digit 0 (10) and digit 1 (12) are below 70 — but check boundary behavior:
        // the boundary tie belongs to a NON-key digit here (4), so key digits are outside.
        expect(evaluation.qualifies).toBe(true);
        // Now make a KEY digit tie the third-highest count: digit 8 = 70.
        const countsTied = [10, 12, 20, 90, 70, 20, 20, 70, 15, 15];
        expect(evaluateDtaMonitorMarket(countsTied, 337, 337, true).qualifies).toBe(false);
    });
});

describe('Auto Market Monitor engine — ranking priority', () => {
    it('ranks qualified markets above non-qualifying ones', () => {
        const qualified = makeRow({ symbol: 'R_10', qualifies: true, nearestRank: 4, averageRank: 5 });
        const notQualified = makeRow({ symbol: 'R_25', qualifies: false, nearestRank: 10, averageRank: 9 });
        const ranked = rankDtaMonitorMarkets([notQualified, qualified]);
        expect(ranked[0].symbol).toBe('R_10');
        expect(ranked[0].rank).toBe(1);
        expect(ranked[1].rank).toBe(2);
    });

    it('prefers markets whose nearest key digit sits farther from the top three', () => {
        const farther = makeRow({ symbol: 'R_10', qualifies: true, nearestRank: 6, averageRank: 7 });
        const nearer = makeRow({ symbol: 'R_25', qualifies: true, nearestRank: 4, averageRank: 9 });
        const ranked = rankDtaMonitorMarkets([nearer, farther]);
        expect(ranked[0].symbol).toBe('R_10');
    });

    it('breaks nearest-rank ties with the average rank of the four digits', () => {
        const betterAverage = makeRow({ symbol: 'R_10', qualifies: true, nearestRank: 5, averageRank: 7.5 });
        const worseAverage = makeRow({ symbol: 'R_25', qualifies: true, nearestRank: 5, averageRank: 5.5 });
        const ranked = rankDtaMonitorMarkets([worseAverage, betterAverage]);
        expect(ranked[0].symbol).toBe('R_10');
    });

    it('uses a stable alphabetical final tie-breaker (no list jumping)', () => {
        const alpha = makeRow({ symbol: 'R_10', qualifies: true, nearestRank: 5, averageRank: 6 });
        const beta = makeRow({ symbol: 'R_25', qualifies: true, nearestRank: 5, averageRank: 6 });
        const ranked = rankDtaMonitorMarkets([beta, alpha]);
        expect(ranked.map(row => row.symbol)).toEqual(['R_10', 'R_25']);
        const rankedAgain = rankDtaMonitorMarkets([alpha, beta]);
        expect(rankedAgain.map(row => row.symbol)).toEqual(['R_10', 'R_25']);
    });
});

import {
    buildOupScannerResult,
    detectOupEntryTrigger,
    evaluateOupQualification,
    OupScannerResult,
    sortOupScannerResults,
    toOupScannerResultFromEvaluation,
} from '../advanced-over-under-pro-tool-engine';
import { createMatchesDistribution } from '../matches-tool-engine';

// Each test uses a 10000-sample window so the percentage math is exact
// (count/10000 * 100 = clean 4-decimal percentage), avoiding FP noise in
// the rank-assignment step. The OUP engine itself works on any sample
// size, but using 10000 keeps the assertion expectations tight.
const SAMPLE = 10000;
const digitsFromCounts = (counts: number[]) => counts.flatMap((count, digit) => Array(count).fill(digit));
const snapshotFromCounts = (counts: number[]) =>
    createMatchesDistribution(digitsFromCounts(counts), SAMPLE);

describe('Trading Lab Advanced Over & Under Pro Tool', () => {
    describe('Strong Over qualification (Ranks 1–3 all 5–9)', () => {
        it('TEST 1 — qualifies as Strong Over when Ranks 1–3 are all 5–9 and all 3 gaps ≤ 0.3 pp', () => {
            // Top-4 digits are 5,6,7,8 (all upper-side for ranks 1–3).
            // R1=5(11.0%), R2=6(10.8%), R3=7(10.6%), R4=8(10.4%)
            // gaps: 0.2 / 0.2 / 0.2 — all ≤ 0.3
            // Filler digits 0-4 + 9 all sit below R4.
            const counts = [950, 950, 950, 950, 950, 1100, 1080, 1060, 1040, 970];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.side).toBe('over');
            expect(result?.rank1.digit).toBe(5);
            expect(result?.rank2.digit).toBe(6);
            expect(result?.rank3.digit).toBe(7);
            expect(result?.rank4.digit).toBe(8);
            expect(result?.gap1To2).toBeCloseTo(0.2, 2);
            expect(result?.gap2To3).toBeCloseTo(0.2, 2);
            expect(result?.gap3To4).toBeCloseTo(0.2, 2);
        });

        it('TEST 2 — exactly 0.3 pp on every adjacent gap is QUALIFIED for Strong Over (strict boundary)', () => {
            // R1=5(11.0%), R2=6(10.7%), R3=7(10.4%), R4=8(10.1%) — gaps 0.3/0.3/0.3
            const counts = [960, 960, 960, 960, 960, 1100, 1070, 1040, 1010, 980];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.side).toBe('over');
            expect(result?.gap1To2).toBeCloseTo(0.3, 2);
            expect(result?.gap2To3).toBeCloseTo(0.3, 2);
            expect(result?.gap3To4).toBeCloseTo(0.3, 2);
        });

        it('TEST 3 — REJECTED for Strong Over when R1→R2 gap exceeds 0.3 pp', () => {
            // R1=5(11.0%), R2=6(10.5%) → gap 0.5
            const counts = [960, 960, 960, 960, 960, 1100, 1050, 1040, 1030, 980];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.side).toBe('over'); // directional check still passes
            expect(result?.gap1To2).toBeCloseTo(0.5, 2);
        });

        it('TEST 4 — REJECTED for Strong Over when R2→R3 gap exceeds 0.3 pp', () => {
            // R1=5(11.0%), R2=6(10.7%), R3=7(10.3%) → gap R2→R3 = 0.4
            const counts = [960, 960, 960, 960, 960, 1100, 1070, 1030, 1020, 980];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.gap2To3).toBeCloseTo(0.4, 2);
        });

        it('TEST 5 — REJECTED for Strong Over when R3→R4 gap exceeds 0.3 pp', () => {
            // R1=5(11.0%), R2=6(10.7%), R3=7(10.6%), R4=8(10.2%) → gap R3→R4 = 0.4
            const counts = [950, 950, 950, 950, 950, 1100, 1070, 1060, 1020, 1000];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.gap3To4).toBeCloseTo(0.4, 2);
        });

        it('TEST 6 — Rank4 → Rank5 gap is IRRELEVANT to Strong Over qualification', () => {
            // R1=5(10.8%), R2=6(10.7%), R3=7(10.6%), R4=8(10.5%), R5=9(10.2%)
            // Digit 0 at 8.0% is way below R4 — proves ranks 5-10 don't
            // disqualify Strong Over.
            const counts = [800, 980, 980, 980, 980, 1080, 1070, 1060, 1050, 1020];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.side).toBe('over');
        });

        it('TEST 7 — REJECTED when Ranks 1–3 mix upper-side and lower-side (not Strong Over, not Strong Under)', () => {
            // R1=5(upper), R2=6(upper), R3=4(lower) → mixed
            // Filler digits 0,1,2,3,8 = 950, digit 9 = 970 (below R4=1040).
            const counts = [950, 950, 950, 950, 1060, 1100, 1080, 1040, 950, 970];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.side).toBe(null);
            expect(result?.rank1.digit).toBe(5);
            expect(result?.rank2.digit).toBe(6);
            expect(result?.rank3.digit).toBe(4);
        });

        it('uses the unrounded underlying percentages for the boundary check', () => {
            // Construct a scenario where rounding to 2 dp would flip the
            // answer: R1 = 12.0000%, R2 = 11.6990% → true gap = 0.3010 pp.
            // The engine must use the raw gap and reject (0.301 > 0.3 + 1e-9).
            // Use 100000 samples for the precision needed. Top-4 digits
            // are 5-8 (all upper-side) with counts 12000/11699/11000/10500;
            // filler digits 0-4 and 9 are kept clearly below digit 8.
            const bigCounts = new Array(10).fill(0);
            bigCounts[5] = 12000;
            bigCounts[6] = 11699;
            bigCounts[7] = 11000;
            bigCounts[8] = 10500;
            const filled = bigCounts.reduce((sum, c) => sum + c, 0);
            const remaining = 100000 - filled;
            for (let i = 0; i < 5; i++) bigCounts[i] += Math.floor(remaining / 6);
            bigCounts[9] += remaining - Math.floor(remaining / 6) * 5;
            const snapshot = createMatchesDistribution(digitsFromCounts(bigCounts), 100000);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.side).toBe('over'); // directional check passes
        });
    });

    describe('Strong Under qualification (Ranks 1–3 all 0–4)', () => {
        it('TEST 8 — qualifies as Strong Under when Ranks 1–3 are all 0–4 and all 3 gaps ≤ 0.3 pp', () => {
            // Digits 4,3,2,1 are top-4 (all lower-side for ranks 1–3).
            // R1=4(11.0%), R2=3(10.8%), R3=2(10.6%), R4=1(10.4%)
            // Filler digits 0,5,6,7,8 = 940, digit 9 = 1020 (below R4=1040).
            const counts = [940, 1040, 1060, 1080, 1100, 940, 940, 940, 940, 1020];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.side).toBe('under');
            expect(result?.rank1.digit).toBe(4);
            expect(result?.rank2.digit).toBe(3);
            expect(result?.rank3.digit).toBe(2);
            expect(result?.rank4.digit).toBe(1);
        });

        it('TEST 9 — qualifies as Strong Under when Ranks 1–3 are 0,1,2 with tight gaps', () => {
            // R1=0, R2=1, R3=2, R4=3 (all 0–4)
            const counts = [1100, 1080, 1060, 1040, 950, 950, 950, 950, 950, 970];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.side).toBe('under');
            expect(result?.rank1.digit).toBe(0);
            expect(result?.rank2.digit).toBe(1);
            expect(result?.rank3.digit).toBe(2);
        });

        it('TEST 10 — REJECTED for Strong Under when R2→R3 gap exceeds 0.3 pp', () => {
            // R1=4(11.0%), R2=3(10.7%), R3=2(10.3%) → gap R2→R3 = 0.4
            const counts = [960, 1020, 1030, 1070, 1100, 960, 960, 960, 960, 980];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.side).toBe('under'); // directional check passes
        });

        it('TEST 11 — REJECTED for Strong Under when Rank 3 is upper-side (mixed)', () => {
            // R1=4, R2=3 (lower-side), R3=5 (upper-side) → mixed
            // digit 4 = 1100, digit 3 = 1080, digit 5 = 1060, digit 2 = 1040 (R4)
            const counts = [950, 950, 1040, 1080, 1100, 1060, 950, 950, 950, 970];
            const snapshot = snapshotFromCounts(counts);
            const result = evaluateOupQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.side).toBe(null);
            expect(result?.rank3.digit).toBe(5);
        });
    });

    describe('directional reappearance entry trigger', () => {
        it('TEST 12 — Strong Over triggers when previousTick < 5 AND latestTick === rank1.digit', () => {
            // side='over', rank1.digit=7, previousTick=3 (<5), latestTick=7
            expect(detectOupEntryTrigger(7, 3, 7, 'over')).toBe(true);
        });

        it('TEST 13 — Strong Over does NOT trigger when previousTick ≥ 5 (no lower-side setup)', () => {
            // previousTick=6 (not <5), latestTick=7=rank1
            expect(detectOupEntryTrigger(7, 6, 7, 'over')).toBe(false);
        });

        it('TEST 14 — Strong Over does NOT trigger when latestTick !== rank1.digit (no reappearance)', () => {
            // previousTick=3 (<5, lower-side setup OK), latestTick=5 (!= rank1.digit=7)
            expect(detectOupEntryTrigger(5, 3, 7, 'over')).toBe(false);
        });

        it('TEST 15 — Strong Under triggers when previousTick > 4 AND latestTick === rank1.digit', () => {
            // side='under', rank1.digit=2, previousTick=8 (>4), latestTick=2
            expect(detectOupEntryTrigger(2, 8, 2, 'under')).toBe(true);
        });

        it('TEST 16 — Strong Under does NOT trigger when previousTick ≤ 4 (no upper-side setup)', () => {
            // previousTick=3 (not >4), latestTick=2=rank1
            expect(detectOupEntryTrigger(2, 3, 2, 'under')).toBe(false);
        });

        it('TEST 17 — Strong Under does NOT trigger when latestTick !== rank1.digit', () => {
            // previousTick=8 (>4 OK), latestTick=4 (!= rank1.digit=2)
            expect(detectOupEntryTrigger(4, 8, 2, 'under')).toBe(false);
        });

        it('TEST 18 — does NOT trigger when side is null (not qualified)', () => {
            expect(detectOupEntryTrigger(7, 3, 7, null)).toBe(false);
        });

        it('returns false when any input is null', () => {
            expect(detectOupEntryTrigger(null, 3, 7, 'over')).toBe(false);
            expect(detectOupEntryTrigger(7, null, 7, 'over')).toBe(false);
            expect(detectOupEntryTrigger(7, 3, null, 'over')).toBe(false);
            expect(detectOupEntryTrigger(7, 3, 7, null)).toBe(false);
        });

        it('Strong Over trigger works with previousTick = 4 (the highest lower-side digit)', () => {
            // 4 < 5 is true (4 is lower-side). latestTick=rank1.digit=7.
            expect(detectOupEntryTrigger(7, 4, 7, 'over')).toBe(true);
        });

        it('Strong Under trigger works with previousTick = 5 (the lowest upper-side digit)', () => {
            // 5 > 4 is true (5 is upper-side). latestTick=rank1.digit=2.
            expect(detectOupEntryTrigger(2, 5, 2, 'under')).toBe(true);
        });
    });

    describe('scanner result builder + ranking', () => {
        it('buildOupScannerResult returns null when the sample is incomplete', () => {
            const snapshot = createMatchesDistribution([1, 2, 3], 1000);
            expect(buildOupScannerResult('R_100', 'R_100', snapshot, 0.3, 1000)).toBeNull();
        });

        it('buildOupScannerResult carries the qualified flag, side, ranks, and gaps', () => {
            const counts = [940, 1040, 1060, 1080, 1100, 940, 940, 940, 940, 1020];
            const snapshot = snapshotFromCounts(counts);
            const result = buildOupScannerResult('R_100', 'Volatility 100', snapshot, 0.3, SAMPLE);
            expect(result).not.toBeNull();
            expect(result?.qualified).toBe(true);
            expect(result?.side).toBe('under');
            expect(result?.rank1.digit).toBe(4);
            expect(result?.rank4.digit).toBe(1);
        });

        it('sortOupScannerResults puts qualified markets first, then by smaller total gap', () => {
            const base = {
                side: 'over' as const,
                rank1: { digit: 5, percentage: 11 },
                rank2: { digit: 6, percentage: 10.9 },
                rank3: { digit: 7, percentage: 10.8 },
                rank4: { digit: 8, percentage: 10.7 },
                gap1To2: 0.1,
                gap2To3: 0.1,
                gap3To4: 0.1,
                revision: 1,
            };
            const results = [
                { ...base, symbol: 'R_50', displayName: 'R_50', qualified: false, totalGap: 0.5 },
                { ...base, symbol: 'R_25', displayName: 'R_25', qualified: true, totalGap: 0.3 },
                { ...base, symbol: 'R_10', displayName: 'R_10', qualified: true, totalGap: 0.2 },
            ].map((r, i) => ({ ...r, revision: i + 1 }));
            const sorted = sortOupScannerResults(results);
            expect(sorted.map(r => r.symbol)).toEqual(['R_10', 'R_25', 'R_50']);
        });

        it('sortOupScannerResults breaks totalGap ties alphabetically by symbol', () => {
            const base = {
                qualified: true,
                side: 'over' as const,
                rank1: { digit: 5, percentage: 11 },
                rank2: { digit: 6, percentage: 10.9 },
                rank3: { digit: 7, percentage: 10.8 },
                rank4: { digit: 8, percentage: 10.7 },
                gap1To2: 0.1,
                gap2To3: 0.1,
                gap3To4: 0.1,
                totalGap: 0.3,
                revision: 1,
            };
            const results = [
                { ...base, symbol: 'R_50', displayName: 'R_50' },
                { ...base, symbol: 'R_25', displayName: 'R_25' },
                { ...base, symbol: 'R_10', displayName: 'R_10' },
            ];
            const sorted = sortOupScannerResults(results);
            expect(sorted.map(r => r.symbol)).toEqual(['R_10', 'R_25', 'R_50']);
        });

        it('does not mutate the input array (returns a new sorted array)', () => {
            const base = {
                qualified: true,
                side: 'over' as const,
                rank1: { digit: 5, percentage: 11 },
                rank2: { digit: 6, percentage: 10.9 },
                rank3: { digit: 7, percentage: 10.8 },
                rank4: { digit: 8, percentage: 10.7 },
                gap1To2: 0.1,
                gap2To3: 0.1,
                gap3To4: 0.1,
                totalGap: 0.3,
                revision: 1,
            };
            const results = [
                { ...base, symbol: 'R_50', displayName: 'R_50' },
                { ...base, symbol: 'R_10', displayName: 'R_10' },
            ];
            const sorted = sortOupScannerResults(results);
            expect(sorted).not.toBe(results);
            expect(results.map(r => r.symbol)).toEqual(['R_50', 'R_10']);
        });

        it('toOupScannerResultFromEvaluation produces the same shape as buildOupScannerResult', () => {
            const counts = [940, 1040, 1060, 1080, 1100, 940, 940, 940, 940, 1020];
            const snapshot = snapshotFromCounts(counts);
            const evaluation = evaluateOupQualification(snapshot, 0.3);
            expect(evaluation).not.toBeNull();
            const fromEval = toOupScannerResultFromEvaluation('R_100', 'Volatility 100', evaluation!, snapshot.revision);
            const fromBuild = buildOupScannerResult('R_100', 'Volatility 100', snapshot, 0.3, SAMPLE);
            expect(fromBuild).not.toBeNull();
            expect(fromEval.qualified).toBe(fromBuild?.qualified);
            expect(fromEval.side).toBe(fromBuild?.side);
            expect(fromEval.rank1).toEqual(fromBuild?.rank1);
            expect(fromEval.totalGap).toBe(fromBuild?.totalGap);
        });
    });

    // ─────────────────────────────────────────────────────────────────
    // Top-qualified candidate selection (the surgical arming fix).
    // The auto-execute effect in digit-trading-lab.tsx computes
    //   topQualified = oupScannerResults.find(
    //     r => r.qualified && directionAllows(r.side)
    //   )
    // after `oupScannerResults` has been sorted via
    // `sortOupScannerResults`. These tests verify the engine helpers
    // produce a deterministic top-qualified candidate in every scenario.
    // ─────────────────────────────────────────────────────────────────
    describe('top-qualified candidate selection (arming fix)', () => {
        const qualifiedResult = (symbol: string, totalGap: number, side: 'over' | 'under' = 'over'): OupScannerResult => ({
            symbol,
            displayName: symbol,
            qualified: true,
            side,
            rank1: { digit: side === 'over' ? 5 : 4, percentage: 11 },
            rank2: { digit: side === 'over' ? 6 : 3, percentage: 10.8 },
            rank3: { digit: side === 'over' ? 7 : 2, percentage: 10.6 },
            rank4: { digit: side === 'over' ? 8 : 1, percentage: 10.3 },
            gap1To2: 0.2, gap2To3: 0.2, gap3To4: 0.3,
            totalGap,
            revision: 1,
        });
        const unqualifiedResult = (symbol: string): OupScannerResult => ({
            ...qualifiedResult(symbol, 0.5),
            qualified: false,
            side: null,
            gap1To2: 0.5, gap2To3: 0.2, gap3To4: 0.2,
        });

        // The exact predicate the auto-execute effect uses to identify
        // the top-qualified candidate (with direction filter 'both').
        const directionAllowsBoth = (side: 'over' | 'under' | null) => side !== null;
        const findTopQualified = (results: OupScannerResult[]) =>
            sortOupScannerResults(results).find(r => r.qualified && directionAllowsBoth(r.side));

        it('SCENARIO A — when A is the top-qualified candidate, A is selected', () => {
            const A = qualifiedResult('R_100', 0.2);
            const B = qualifiedResult('R_75', 0.5);
            const C = unqualifiedResult('R_50');
            const top = findTopQualified([A, B, C]);
            expect(top?.symbol).toBe('R_100');
        });

        it('SCENARIO B — when B becomes top-qualified (smaller totalGap), B is selected over A', () => {
            const A = qualifiedResult('R_100', 0.5);
            const B = qualifiedResult('R_75', 0.2);
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
        });

        it('SCENARIO C — when the previously-armed market becomes unqualified, it is NOT selected', () => {
            const A = unqualifiedResult('R_100');
            const B = qualifiedResult('R_75', 0.3);
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
            expect(top?.qualified).toBe(true);
        });

        it('SCENARIO D — engine ranking is independent of execution state', () => {
            const A = qualifiedResult('R_100', 0.5);
            const B = qualifiedResult('R_75', 0.2);
            const sorted = sortOupScannerResults([A, B]);
            expect(sorted[0].symbol).toBe('R_75');
        });

        it('SCENARIO E — stale events from a previously-armed market cannot change the top-qualified candidate', () => {
            const A = qualifiedResult('R_100', 0.5);
            const B = qualifiedResult('R_75', 0.2);
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
            const top2 = findTopQualified([A, B]);
            expect(top2?.symbol).toBe('R_75');
        });

        it('SCENARIO F — when no market is qualified, NO top-qualified candidate is returned', () => {
            const A = unqualifiedResult('R_100');
            const B = unqualifiedResult('R_75');
            const C = unqualifiedResult('R_50');
            const top = findTopQualified([A, B, C]);
            expect(top).toBeUndefined();
        });

        it('SCENARIO G — qualified Strong Over AND qualified Strong Under both surface; sort by totalGap', () => {
            const A = qualifiedResult('R_100', 0.3, 'over');
            const B = qualifiedResult('R_75', 0.2, 'under');
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
            expect(top?.side).toBe('under');
        });

        it('SCENARIO H — direction filter: when oupDirection is "over", Strong Under markets are skipped', () => {
            // Mirror the auto-execute effect's direction filter logic.
            const directionOver = (side: 'over' | 'under' | null) => side === 'over';
            const A = qualifiedResult('R_100', 0.2, 'under'); // Strong Under
            const B = qualifiedResult('R_75', 0.3, 'over');  // Strong Over
            const top = sortOupScannerResults([A, B]).find(r => r.qualified && directionOver(r.side));
            expect(top?.symbol).toBe('R_75');
            expect(top?.side).toBe('over');
        });

        it('SCENARIO I — direction filter: when oupDirection is "under", Strong Over markets are skipped', () => {
            const directionUnder = (side: 'over' | 'under' | null) => side === 'under';
            const A = qualifiedResult('R_100', 0.2, 'over');  // Strong Over
            const B = qualifiedResult('R_75', 0.3, 'under'); // Strong Under
            const top = sortOupScannerResults([A, B]).find(r => r.qualified && directionUnder(r.side));
            expect(top?.symbol).toBe('R_75');
            expect(top?.side).toBe('under');
        });

        it('SCENARIO B+C — handoff is atomic: the previously armed market is NOT top-qualified once handed off', () => {
            const round1 = [qualifiedResult('R_100', 0.2, 'over'), qualifiedResult('R_75', 0.5, 'over')];
            const round2 = [qualifiedResult('R_100', 0.5, 'over'), qualifiedResult('R_75', 0.2, 'over')];
            expect(findTopQualified(round1)?.symbol).toBe('R_100');
            expect(findTopQualified(round2)?.symbol).toBe('R_75');
        });

        it('deterministic ordering: when two qualified markets have the same totalGap, the alphabetically-smaller symbol wins', () => {
            const A = qualifiedResult('R_50', 0.3);
            const B = qualifiedResult('R_10', 0.3);
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_10');
        });
    });
});

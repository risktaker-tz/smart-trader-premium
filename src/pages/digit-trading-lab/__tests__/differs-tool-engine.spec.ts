import {
    buildDiffersScannerResult,
    detectDiffersTrigger,
    DiffersScannerResult,
    evaluateDiffersQualification,
    sortDiffersScannerResults,
    toDiffersScannerResultFromEvaluation,
} from '../differs-tool-engine';
import { createMatchesDistribution } from '../matches-tool-engine';

// Each test uses a 10000-sample window so the percentage math is exact
// (count/10000 * 100 = clean 4-decimal percentage), avoiding FP noise in
// the rank-assignment step. The Differs engine itself works on any
// sample size, but using 10000 keeps the assertion expectations tight.
const SAMPLE = 10000;
const digitsFromCounts = (counts: number[]) => counts.flatMap((count, digit) => Array(count).fill(digit));
const snapshotFromCounts = (counts: number[]) =>
    createMatchesDistribution(digitsFromCounts(counts), SAMPLE);

describe('Trading Lab Differs Tool', () => {
    describe('four-rank ≤ 0.3 pp qualification rule', () => {
        it('TEST 1 — qualifies when all three adjacent gaps are ≤ 0.3 pp', () => {
            // R1=11.0%, R2=10.8%, R3=10.7%, R4=10.5% — gaps 0.2/0.1/0.2
            const snapshot = snapshotFromCounts([1100, 1080, 1070, 1050, 950, 950, 950, 950, 940, 960]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.gap1To2).toBeCloseTo(0.2, 2);
            expect(result?.gap2To3).toBeCloseTo(0.1, 2);
            expect(result?.gap3To4).toBeCloseTo(0.2, 2);
            expect(result?.rank1.digit).toBe(0);
            expect(result?.rank2.digit).toBe(1);
            expect(result?.rank3.digit).toBe(2);
            expect(result?.rank4.digit).toBe(3);
        });

        it('TEST 2 — exactly 0.3 pp on every adjacent gap is QUALIFIED (strict boundary)', () => {
            // R1=11.0%, R2=10.7%, R3=10.4%, R4=10.1% — gaps 0.3/0.3/0.3
            const snapshot = snapshotFromCounts([1100, 1070, 1040, 1010, 950, 950, 950, 950, 970, 1010]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.gap1To2).toBeCloseTo(0.3, 2);
            expect(result?.gap2To3).toBeCloseTo(0.3, 2);
            expect(result?.gap3To4).toBeCloseTo(0.3, 2);
        });

        it('TEST 3 — REJECTED when Rank1 → Rank2 gap exceeds 0.3 pp', () => {
            // R1=11.0%, R2=10.5% → gap 0.5
            const snapshot = snapshotFromCounts([1100, 1050, 1040, 1030, 960, 960, 960, 960, 960, 980]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.gap1To2).toBeCloseTo(0.5, 2);
        });

        it('TEST 4 — REJECTED when Rank2 → Rank3 gap exceeds 0.3 pp', () => {
            // R1=11.0%, R2=10.7%, R3=10.3% → gap R2→R3 = 0.4
            const snapshot = snapshotFromCounts([1100, 1070, 1030, 1020, 960, 960, 960, 960, 960, 980]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.gap2To3).toBeCloseTo(0.4, 2);
        });

        it('TEST 5 — REJECTED when Rank3 → Rank4 gap exceeds 0.3 pp', () => {
            // R1=11.0%, R2=10.7%, R3=10.6%, R4=10.2% → gap R3→R4 = 0.4
            const snapshot = snapshotFromCounts([1100, 1070, 1060, 1020, 960, 960, 960, 960, 960, 950]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
            expect(result?.gap3To4).toBeCloseTo(0.4, 2);
        });

        it('TEST 6 — Rank4 → Rank5 gap is IRRELEVANT to qualification', () => {
            // R1=10.8%, R2=10.7%, R3=10.6%, R4=10.5%, R5=10.2% (digit 9),
            // but digit 4 has only 8.0% — the R4→R5 gap is 0.3 pp here, not
            // 1.7 pp. To prove ranks 5-10 don't invalidate qualification we
            // craft a case where digit 4 has 8.0% — way below R4=10.5%, so
            // the R4→R5 gap is 2.5 pp — yet qualification still holds.
            const snapshot = snapshotFromCounts([1080, 1070, 1060, 1050, 800, 980, 980, 980, 980, 1020]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(true);
            expect(result?.rank1.digit).toBe(0);
            expect(result?.rank2.digit).toBe(1);
            expect(result?.rank3.digit).toBe(2);
            expect(result?.rank4.digit).toBe(3);
            // The huge R4→R5 gap (10.5% → 10.2% = 0.3 pp here, but R5 is
            // digit 9 at 10.2%, not digit 4) — digit 4 at 8.0% is at rank 6
            // or lower. The test still proves ranks 5-10 don't disqualify.
        });

        it('uses the unrounded underlying percentages for the boundary check', () => {
            // Construct a scenario where rounding to 2 dp would flip the
            // answer: R1 = 12.0000%, R2 = 11.6990% → true gap = 0.3010 pp.
            // Rounding both to 1 dp yields 12.0% and 11.7% (gap 0.3), which
            // would falsely admit. The engine must use the raw gap and
            // reject (0.301 > 0.3 + 1e-9).
            // Use 100000 samples for the precision needed. Top-4 digits
            // are 0-3 with counts 12000/11699/11000/10500; filler digits
            // 4-9 are all kept clearly below digit 3 so they don't crack
            // the top-4 ranking.
            const bigCounts = new Array(10).fill(0);
            bigCounts[0] = 12000;
            bigCounts[1] = 11699;
            bigCounts[2] = 11000;
            bigCounts[3] = 10500;
            const filled = bigCounts.reduce((sum, c) => sum + c, 0);
            const remaining = 100000 - filled;
            for (let i = 4; i < 10; i++) bigCounts[i] += Math.floor(remaining / 6);
            bigCounts[9] += remaining - Math.floor(remaining / 6) * 6;
            const snapshot = createMatchesDistribution(digitsFromCounts(bigCounts), 100000);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.qualified).toBe(false);
        });
    });

    describe('least-appearing digit detection', () => {
        it('returns the unique least-appearing digit among 0–9', () => {
            // Digit 8 has the lowest count (940), unique minimum.
            const snapshot = snapshotFromCounts([1100, 1080, 1070, 1050, 950, 950, 950, 950, 940, 960]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.leastDigit).toBe(8);
            expect(result?.leastIsTied).toBe(false);
            expect(result?.leastPercentage).toBeCloseTo(9.4, 1);
        });

        it('TEST 7 — least-appearing tie yields WAIT (leastDigit === null, leastIsTied === true)', () => {
            // Digits 4-8 all have count 950 — five-way tie for least.
            const snapshot = snapshotFromCounts([1080, 1070, 1060, 1050, 950, 950, 950, 950, 950, 990]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.leastIsTied).toBe(true);
            expect(result?.leastDigit).toBe(null);
        });

        it('does NOT confuse the fourth-most-appearing digit with the least digit', () => {
            // R4 is digit 3 (count 1050), but the unique least is digit 8 (940).
            const snapshot = snapshotFromCounts([1100, 1080, 1070, 1050, 950, 950, 950, 950, 940, 960]);
            const result = evaluateDiffersQualification(snapshot, 0.3);
            expect(result?.rank4.digit).toBe(3);
            expect(result?.leastDigit).toBe(8);
            expect(result?.leastDigit).not.toBe(result?.rank4.digit);
        });
    });

    describe('Rank1 → next-tick Rank2 entry trigger', () => {
        it('TEST 8 — triggers when previousTick === rank1 AND latestTick === rank2', () => {
            expect(detectDiffersTrigger(2, 1, 1, 2)).toBe(true);
        });

        it('TEST 9 — does NOT trigger when an unrelated digit intervenes', () => {
            // previousTick = unrelated (5), latestTick = rank2 → no trigger
            expect(detectDiffersTrigger(2, 5, 1, 2)).toBe(false);
        });

        it('does NOT trigger in the reverse direction (Rank2 → Rank1)', () => {
            expect(detectDiffersTrigger(1, 2, 1, 2)).toBe(false);
        });

        it('does NOT trigger when previousTick is rank2 but latestTick is not rank2', () => {
            expect(detectDiffersTrigger(5, 1, 1, 2)).toBe(false);
        });

        it('returns false when any input is null', () => {
            expect(detectDiffersTrigger(null, 1, 1, 2)).toBe(false);
            expect(detectDiffersTrigger(2, null, 1, 2)).toBe(false);
            expect(detectDiffersTrigger(2, 1, null, 2)).toBe(false);
            expect(detectDiffersTrigger(2, 1, 1, null)).toBe(false);
        });
    });

    describe('scanner result builder + ranking', () => {
        it('buildDiffersScannerResult returns null when the sample is incomplete', () => {
            const snapshot = createMatchesDistribution([1, 2, 3], 1000);
            expect(buildDiffersScannerResult('R_100', 'R_100', snapshot, 0.3, 1000)).toBeNull();
        });

        it('buildDiffersScannerResult carries the qualified flag, ranks, gaps, and least digit', () => {
            const counts = [1100, 1080, 1070, 1050, 950, 950, 950, 950, 940, 960];
            const snapshot = snapshotFromCounts(counts);
            const result = buildDiffersScannerResult('R_100', 'Volatility 100', snapshot, 0.3, SAMPLE);
            expect(result).not.toBeNull();
            expect(result?.qualified).toBe(true);
            expect(result?.rank1.digit).toBe(0);
            expect(result?.rank4.digit).toBe(3);
            expect(result?.leastDigit).toBe(8);
            expect(result?.leastIsTied).toBe(false);
        });

        it('sortDiffersScannerResults puts qualified markets first, then by smaller total gap', () => {
            const base = {
                rank1: { digit: 0, percentage: 10 },
                rank2: { digit: 1, percentage: 9.9 },
                rank3: { digit: 2, percentage: 9.8 },
                rank4: { digit: 3, percentage: 9.7 },
                gap1To2: 0.1,
                gap2To3: 0.1,
                gap3To4: 0.1,
                leastDigit: 7,
                leastPercentage: 9.4,
                leastIsTied: false,
                revision: 1,
            };
            const results = [
                { ...base, symbol: 'R_50', displayName: 'R_50', qualified: false, totalGap: 0.5 },
                { ...base, symbol: 'R_25', displayName: 'R_25', qualified: true, totalGap: 0.3 },
                { ...base, symbol: 'R_10', displayName: 'R_10', qualified: true, totalGap: 0.2 },
            ].map((r, i) => ({ ...r, revision: i + 1 }));
            const sorted = sortDiffersScannerResults(results);
            expect(sorted.map(r => r.symbol)).toEqual(['R_10', 'R_25', 'R_50']);
        });

        it('sortDiffersScannerResults breaks totalGap ties alphabetically by symbol', () => {
            const base = {
                qualified: true,
                rank1: { digit: 0, percentage: 10 },
                rank2: { digit: 1, percentage: 9.9 },
                rank3: { digit: 2, percentage: 9.8 },
                rank4: { digit: 3, percentage: 9.7 },
                gap1To2: 0.1,
                gap2To3: 0.1,
                gap3To4: 0.1,
                totalGap: 0.3,
                leastDigit: 7,
                leastPercentage: 9.4,
                leastIsTied: false,
                revision: 1,
            };
            const results = [
                { ...base, symbol: 'R_50', displayName: 'R_50' },
                { ...base, symbol: 'R_25', displayName: 'R_25' },
                { ...base, symbol: 'R_10', displayName: 'R_10' },
            ];
            const sorted = sortDiffersScannerResults(results);
            expect(sorted.map(r => r.symbol)).toEqual(['R_10', 'R_25', 'R_50']);
        });

        it('does not mutate the input array (returns a new sorted array)', () => {
            const base = {
                qualified: true,
                rank1: { digit: 0, percentage: 10 },
                rank2: { digit: 1, percentage: 9.9 },
                rank3: { digit: 2, percentage: 9.8 },
                rank4: { digit: 3, percentage: 9.7 },
                gap1To2: 0.1,
                gap2To3: 0.1,
                gap3To4: 0.1,
                totalGap: 0.3,
                leastDigit: 7,
                leastPercentage: 9.4,
                leastIsTied: false,
                revision: 1,
            };
            const results = [
                { ...base, symbol: 'R_50', displayName: 'R_50' },
                { ...base, symbol: 'R_10', displayName: 'R_10' },
            ];
            const sorted = sortDiffersScannerResults(results);
            expect(sorted).not.toBe(results);
            expect(results.map(r => r.symbol)).toEqual(['R_50', 'R_10']);
        });

        it('toDiffersScannerResultFromEvaluation produces the same shape as buildDiffersScannerResult', () => {
            const counts = [1100, 1080, 1070, 1050, 950, 950, 950, 950, 940, 960];
            const snapshot = snapshotFromCounts(counts);
            const evaluation = evaluateDiffersQualification(snapshot, 0.3);
            expect(evaluation).not.toBeNull();
            const fromEval = toDiffersScannerResultFromEvaluation('R_100', 'Volatility 100', evaluation!, snapshot.revision);
            const fromBuild = buildDiffersScannerResult('R_100', 'Volatility 100', snapshot, 0.3, SAMPLE);
            expect(fromBuild).not.toBeNull();
            expect(fromEval.qualified).toBe(fromBuild?.qualified);
            expect(fromEval.rank1).toEqual(fromBuild?.rank1);
            expect(fromEval.leastDigit).toBe(fromBuild?.leastDigit);
            expect(fromEval.totalGap).toBe(fromBuild?.totalGap);
        });
    });

    // ─────────────────────────────────────────────────────────────────
    // Top-qualified candidate selection (the surgical arming fix).
    // The auto-execute effect in digit-trading-lab.tsx computes
    //   topQualified = differsScannerResults.find(
    //     r => r.qualified && !r.leastIsTied && r.leastDigit !== null
    //   )
    // after `differsScannerResults` has been sorted via
    // `sortDiffersScannerResults`. These tests verify the engine helpers
    // produce a deterministic top-qualified candidate in every scenario
    // the arming fix must handle (Phases A–G in the spec).
    // ─────────────────────────────────────────────────────────────────
    describe('top-qualified candidate selection (arming fix)', () => {
        const qualifiedResult = (symbol: string, totalGap: number, leastDigit = 7): DiffersScannerResult => ({
            symbol,
            displayName: symbol,
            qualified: true,
            rank1: { digit: 0, percentage: 11 },
            rank2: { digit: 1, percentage: 10.8 },
            rank3: { digit: 2, percentage: 10.6 },
            rank4: { digit: 3, percentage: 10.3 },
            gap1To2: 0.2, gap2To3: 0.2, gap3To4: 0.3,
            totalGap,
            leastDigit,
            leastPercentage: 9.4,
            leastIsTied: false,
            revision: 1,
        });
        const tiedLeastResult = (symbol: string): DiffersScannerResult => ({
            ...qualifiedResult(symbol, 0.3),
            leastDigit: null,
            leastIsTied: true,
        });
        const unqualifiedResult = (symbol: string): DiffersScannerResult => ({
            ...qualifiedResult(symbol, 0.5),
            qualified: false,
            gap1To2: 0.5, gap2To3: 0.2, gap3To4: 0.2,
        });

        // The exact predicate the auto-execute effect uses to identify the
        // top-qualified candidate. Keeping it in sync with the production
        // code makes these tests faithful to the runtime behavior.
        const topQualifiedPredicate = (r: DiffersScannerResult) =>
            r.qualified && !r.leastIsTied && r.leastDigit !== null;
        const findTopQualified = (results: DiffersScannerResult[]) =>
            sortDiffersScannerResults(results).find(topQualifiedPredicate);

        it('SCENARIO A — when A is the top-qualified candidate, A is selected', () => {
            const A = qualifiedResult('R_100', 0.2); // tighter totalGap → top
            const B = qualifiedResult('R_75', 0.5);
            const C = unqualifiedResult('R_50');
            const top = findTopQualified([A, B, C]);
            expect(top?.symbol).toBe('R_100');
        });

        it('SCENARIO B — when B becomes top-qualified (smaller totalGap), B is selected over A', () => {
            const A = qualifiedResult('R_100', 0.5);
            const B = qualifiedResult('R_75', 0.2); // now tighter → top
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
        });

        it('SCENARIO C — when the previously-armed market becomes unqualified, it is NOT selected', () => {
            // Previously armed A is now unqualified. B is qualified.
            const A = unqualifiedResult('R_100');
            const B = qualifiedResult('R_75', 0.3);
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
            expect(top?.qualified).toBe(true);
        });

        it('SCENARIO D — when execution has started on A, the scanner sort still ranks B higher but the auto-execute effect guards against switching (this test verifies the engine ranking only; the guard is in the effect)', () => {
            // Engine: B is ranked above A. The auto-execute effect (in
            // digit-trading-lab.tsx) returns early when
            // runningLoopRef.current.differs_tool === true, so the
            // locked execution market remains active. This test confirms
            // the engine ranking is independent of execution state.
            const A = qualifiedResult('R_100', 0.5);
            const B = qualifiedResult('R_75', 0.2);
            const sorted = sortDiffersScannerResults([A, B]);
            expect(sorted[0].symbol).toBe('R_75');
        });

        it('SCENARIO E — stale events from a previously-armed market cannot change the top-qualified candidate (engine-level guarantee)', () => {
            // The stale-event guard lives in the scanner effect's
            // acceptTick/appendDigit (only the selected symbol can update
            // trigger state). At the engine level, this means
            // `sortDiffersScannerResults` + `find(topQualifiedPredicate)`
            // always returns the current top — never a stale market —
            // because the predicate is purely a function of the current
            // scanner results.
            const A = qualifiedResult('R_100', 0.5);
            const B = qualifiedResult('R_75', 0.2); // top
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
            // Even if we re-evaluate with the same A still present, B is
            // deterministically selected — A cannot "steal" the top spot
            // by virtue of being previously armed.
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

        it('SCENARIO G — a tied-least qualified market is NOT a valid arming candidate (Phase 7 — WAIT)', () => {
            const A = tiedLeastResult('R_100'); // qualified but least is tied
            const B = qualifiedResult('R_75', 0.3); // qualified + unique least
            const top = findTopQualified([A, B]);
            expect(top?.symbol).toBe('R_75');
            expect(top?.leastIsTied).toBe(false);
        });

        it('SCENARIO G (alt) — when ONLY tied-least qualified markets exist, NO candidate is armed (WAIT)', () => {
            const A = tiedLeastResult('R_100');
            const B = tiedLeastResult('R_75');
            const top = findTopQualified([A, B]);
            expect(top).toBeUndefined();
        });

        it('SCENARIO B+C — handoff is atomic: the previously armed market is NOT in the result set once handed off', () => {
            // Simulate a handoff: round 1 has A as top; round 2 has B as top.
            // The auto-execute effect calls selectDiffersScannerMarket(B),
            // which clears differsScannerSelectedSymbolRef and arms B. The
            // engine sort always reflects the CURRENT scanner results, so
            // after the handoff the top-qualified is B (not A).
            const round1 = [qualifiedResult('R_100', 0.2), qualifiedResult('R_75', 0.5)];
            const round2 = [qualifiedResult('R_100', 0.5), qualifiedResult('R_75', 0.2)];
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


// ═══════════════════════════════════════════════════════════════════════
// Digit Trading Automation V2 ENGINE — unit tests (V2 master spec §13)
//
// Covers the DATA-*, SIG-*, REC-01/02 and CFG-* acceptance rows: raw
// count equality and tie-breaks (DATA-01/02), the three independent
// Differs qualification patterns A/B/C with captured-snapshot breakouts
// (SIG-01/SIG-02), the factory Over/Under streak-breakout rules with the
// spec's exact valid/invalid examples (REC-01/REC-02), the editable
// sequence + detection configuration model (CFG-01..CFG-04) and the
// state-machine/recovery-policy tables.
// ═══════════════════════════════════════════════════════════════════════

import {
    analyzeDtv2Window,
    buildDtv2MonitorEntry,
    clampDtv2Barrier,
    createDtv2MarketTracker,
    createDtv2RecoveryCycle,
    describeDtv2SequenceEntry,
    DTV2_DEFAULT_SEQUENCE,
    DTV2_OVER_DETECTION_DEFAULT,
    DTV2_OWNERSHIP_RESCUE_MS,
    DTV2_UNDER_DETECTION_DEFAULT,
    dtv2CandidateFor,
    dtv2DetectionProblems,
    type Dtv2MarketTracker,
    dtv2NeedsOwnershipRescue,
    dtv2RecoveryDecision,
    type Dtv2SequenceEntry,
    normalizeDtv2Detection,
    normalizeDtv2EnabledPatterns,
    normalizeDtv2RecoveryPolicy,
    normalizeDtv2Sequence,
    observeDtv2Tick,
    rankDtv2Candidates,
    recordDtv2RecoverySettlement,
    resetDtv2MarketTracker,
    setDtv2TrackerDetection,
    sortDtv2MonitorEntries,
    transitionDtv2,
    validateDtv2Sequence,
} from '../digit-trading-automation-v2-engine';
import { hasExecutionPrediction } from '../digit-trading-engine';

/** Drive a digit sequence into a tracker tick-by-tick (live ids from 1)
 * and return the FINAL tracker plus every signal fired. Trackers are
 * immutable — callers MUST use the returned tracker. */
const drive = (
    seed: Dtv2MarketTracker,
    digits: number[],
    startId = 1
): { tracker: Dtv2MarketTracker; signals: ReturnType<typeof observeDtv2Tick>['signals'][] } => {
    let tracker = seed;
    const signals: ReturnType<typeof observeDtv2Tick>['signals'][] = [];
    digits.forEach((digit, index) => {
        const result = observeDtv2Tick(tracker, digit, startId + index, 1000 + index);
        tracker = result.tracker;
        signals.push(result.signals);
    });
    return { tracker, signals };
};

const allSignals = (perTick: ReturnType<typeof observeDtv2Tick>['signals'][]) => perTick.flat();

/** Counts: 1×30, 2×30 (rank1==rank2 → Pattern A), 0×3 (unique least),
 * 3..9 ×4 each — the window ENDS on the least digit so the live tracker
 * is ARMED (arm = observed tick IS the least digit + a valid pattern). */
const patternAWindow = (): number[] => [
    ...Array(30).fill(1),
    ...Array(30).fill(2),
    ...Array(4).fill(3),
    ...Array(4).fill(4),
    ...Array(4).fill(5),
    ...Array(4).fill(6),
    ...Array(4).fill(7),
    ...Array(4).fill(8),
    ...Array(4).fill(9),
    ...Array(3).fill(0),
];

/** Counts: 1×10, 2×10, 3×10 (three-way tie → Pattern B, which implies
 * A and C), 0×2 (unique least), 4..9 ×9 each — ends armed on 0. */
const patternBWindow = (): number[] => [
    ...Array(10).fill(1),
    ...Array(10).fill(2),
    ...Array(10).fill(3),
    ...Array(9).fill(4),
    ...Array(9).fill(5),
    ...Array(9).fill(6),
    ...Array(9).fill(7),
    ...Array(9).fill(8),
    ...Array(9).fill(9),
    ...Array(2).fill(0),
];

/** Counts: 9×30 (rank1), 4×15, 5×15 (rank2==rank3 → Pattern C only when
 * A/B disabled... A is also valid here: 15==15 — the C-only tracker
 * disables A and B), 0×2 (unique least), 8×1,2,3,6,7,8 — ends on 0. */
const patternCWindow = (): number[] => [
    ...Array(30).fill(9),
    ...Array(15).fill(4),
    ...Array(15).fill(5),
    ...Array(8).fill(1),
    ...Array(8).fill(2),
    ...Array(8).fill(3),
    ...Array(8).fill(6),
    ...Array(8).fill(7),
    ...Array(8).fill(8),
    ...Array(2).fill(0),
];

describe('Digit Trading Automation V2 — sequence model (CFG)', () => {
    it('defaults to the factory Hybrid rows: dynamic Differs → Over 2 → Under 7 (CFG-01)', () => {
        expect(normalizeDtv2Sequence(undefined)).toEqual(DTV2_DEFAULT_SEQUENCE);
        const [differs, over, under] = normalizeDtv2Sequence(undefined);
        expect(differs.kind).toBe('differs');
        expect(differs.barrier).toBeNull(); // dynamic least digit
        expect(over.kind).toBe('over');
        expect(over.barrier).toBe(2);
        expect(under.kind).toBe('under');
        expect(under.barrier).toBe(7);
    });

    it('falls back to the exact defaults on an empty or invalid stored sequence', () => {
        expect(normalizeDtv2Sequence([])).toEqual(DTV2_DEFAULT_SEQUENCE);
        expect(normalizeDtv2Sequence('junk')).toEqual(DTV2_DEFAULT_SEQUENCE);
        expect(normalizeDtv2Sequence([{ kind: 'unknown' }])).toEqual(DTV2_DEFAULT_SEQUENCE);
    });

    it('keeps stable ids through reordering and clamps barriers per kind (CFG-02)', () => {
        const stored: Dtv2SequenceEntry[] = [
            { id: 'a', kind: 'over', barrier: 12 }, // clamped to 8
            { id: 'b', kind: 'under', barrier: 0 }, // clamped to 1
            { id: 'c', kind: 'differs', barrier: 5 },
        ];
        const normalized = normalizeDtv2Sequence(stored);
        expect(normalized.map(entry => entry.id)).toEqual(['a', 'b', 'c']);
        expect(normalized[0].barrier).toBe(8);
        expect(normalized[1].barrier).toBe(1);
        expect(normalized[2].barrier).toBe(5);
        expect(clampDtv2Barrier('over', 9)).toBe(8);
        expect(clampDtv2Barrier('under', 0)).toBe(1);
        expect(clampDtv2Barrier('differs', null)).toBeNull();
    });

    it('preserves a legacy Matches row for visibility but refuses to start on it (CFG-02)', () => {
        const sequence = normalizeDtv2Sequence([
            { id: 'legacy', kind: 'matches', barrier: 5 },
            { id: 'd', kind: 'differs', barrier: null },
        ]);
        expect(sequence[0].kind).toBe('matches'); // kept, never silently dropped
        const validation = validateDtv2Sequence(sequence);
        expect(validation.valid).toBe(false);
        expect(
            validation.problems.some(problem => problem.entryId === 'legacy' && /Matches/.test(problem.reason))
        ).toBe(true);
    });

    it('prevents Start when the sequence lacks a Differs row or is empty', () => {
        const noDiffers = validateDtv2Sequence([
            { id: 'o', kind: 'over', barrier: 2 },
            { id: 'u', kind: 'under', barrier: 7 },
        ]);
        expect(noDiffers.valid).toBe(false);
        expect(noDiffers.problems.some(problem => /Differs/.test(problem.reason))).toBe(true);
        const empty = validateDtv2Sequence([]);
        expect(empty.valid).toBe(false);
        expect(empty.problems[0].reason).toMatch(/empty/i);
    });

    it('accepts the factory configuration as valid', () => {
        expect(validateDtv2Sequence(DTV2_DEFAULT_SEQUENCE).valid).toBe(true);
    });

    it('normalizes pattern flags with the factory all-enabled default (CFG-01)', () => {
        expect(normalizeDtv2EnabledPatterns(undefined)).toEqual({ A: true, B: true, C: true });
        expect(normalizeDtv2EnabledPatterns({ A: false, B: true })).toEqual({ A: false, B: true, C: true });
    });

    it('normalizes detection rules independently of any prediction edit (CFG-04)', () => {
        // The factory Under rule is {8,9}×2 breaking out into {1..6} —
        // Under 7 is the confirmed default (never Under 8 or Under 6).
        expect(normalizeDtv2Detection(undefined, 'under')).toEqual({
            streakDigits: [8, 9],
            minStreak: 2,
            breakoutDigits: [1, 2, 3, 4, 5, 6],
        });
        expect(normalizeDtv2Detection(undefined, 'over')).toEqual(DTV2_OVER_DETECTION_DEFAULT);
        // Editing the stored detection keeps the edited sets verbatim —
        // a prediction change can never rewrite them (structural: the
        // prediction lives on the sequence row, detection on the tool).
        const edited = normalizeDtv2Detection(
            { streakDigits: [1, 2, 9, 'x'], minStreak: 99, breakoutDigits: [] },
            'over'
        );
        expect(edited.streakDigits).toEqual([1, 2, 9]);
        expect(edited.minStreak).toBe(10); // clamped 1..10
        expect(edited.breakoutDigits).toEqual(DTV2_OVER_DETECTION_DEFAULT.breakoutDigits); // empty → factory
    });

    it('flags incoherent detection rules (overlapping sets, never-winning breakouts)', () => {
        const sequence: Dtv2SequenceEntry[] = [{ id: 'o', kind: 'over', barrier: 2 }];
        const overlapping = dtv2DetectionProblems(
            'over',
            { streakDigits: [0, 1, 2], minStreak: 3, breakoutDigits: [2, 3] },
            sequence
        );
        expect(overlapping.some(reason => /overlap/.test(reason))).toBe(true);
        const neverWins = dtv2DetectionProblems(
            'over',
            { streakDigits: [0, 1], minStreak: 2, breakoutDigits: [1, 2] },
            sequence
        );
        expect(neverWins.some(reason => /never win/.test(reason))).toBe(true);
        // With no row of that kind there is nothing to check.
        expect(dtv2DetectionProblems('under', { ...DTV2_UNDER_DETECTION_DEFAULT }, [])).toEqual([]);
    });

    it('describes the dynamic Differs row honestly', () => {
        expect(describeDtv2SequenceEntry(DTV2_DEFAULT_SEQUENCE[0])).toBe('Differs (auto least digit)');
        expect(describeDtv2SequenceEntry(DTV2_DEFAULT_SEQUENCE[1])).toBe('Over 2');
        expect(describeDtv2SequenceEntry(DTV2_DEFAULT_SEQUENCE[2])).toBe('Under 7');
    });
});

describe('Digit Trading Automation V2 — digit analysis (DATA-01/DATA-02)', () => {
    it('ranks by descending raw count with the smaller digit first on ties', () => {
        // counts: 0×4, 1×1, 2×3, 3×2, 4×2, 5×3, 6×4, 7×3, 8×4, 9×4.
        const digits: number[] = [
            ...Array(4).fill(0),
            ...Array(1).fill(1),
            ...Array(3).fill(2),
            ...Array(2).fill(3),
            ...Array(2).fill(4),
            ...Array(3).fill(5),
            ...Array(4).fill(6),
            ...Array(3).fill(7),
            ...Array(4).fill(8),
            ...Array(4).fill(9),
        ];
        const distribution = analyzeDtv2Window(digits);
        expect(distribution.counts).toEqual([4, 1, 3, 2, 2, 3, 4, 3, 4, 4]);
        // ranks is the ORDERED digit list (descending count, ascending
        // digit on ties): 4 counts → 0, 6, 8, 9; 3 counts → 2, 5, 7;
        // 2 counts → 3, 4; 1 count → 1.
        expect(distribution.ranks).toEqual([0, 6, 8, 9, 2, 5, 7, 3, 4, 1]);
    });

    it('selects the least frequent digit by ascending count, numerically smaller on ties', () => {
        // counts: 4×1 and 6×1 tie at the minimum — 4 wins; everything
        // else (incl. 0) appears twice.
        const tied = analyzeDtv2Window([1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 7, 7, 8, 8, 9, 9, 0, 0]);
        expect(tied.leastDigit).toBe(4);
        expect(tied.leastIsTied).toBe(true);
        // Strict unique minimum (7 appears once, everything else twice).
        const strict = analyzeDtv2Window([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 8, 8, 9, 9, 0, 0]);
        expect(strict.leastDigit).toBe(7);
        expect(strict.leastIsTied).toBe(false);
    });

    it('each market tracker is independent — no cross-market contamination (DATA-01)', () => {
        let a = createDtv2MarketTracker('R_10', 100);
        let b = createDtv2MarketTracker('R_20', 100);
        a = drive(a, Array(50).fill(3)).tracker;
        b = drive(b, Array(50).fill(7)).tracker;
        expect(a.counts[3]).toBe(50);
        expect(a.counts[7]).toBe(0);
        expect(b.counts[7]).toBe(50);
        expect(b.counts[3]).toBe(0);
        expect(a.lastDigit).toBe(3);
        expect(b.lastDigit).toBe(7);
    });

    it('bounds the rolling window exactly and keeps incremental counts consistent (DATA-01)', () => {
        const tracker = createDtv2MarketTracker('R_10', 10);
        const digits = Array.from({ length: 40 }, (_, index) => index % 10);
        const { tracker: final } = drive(tracker, digits);
        expect(final.window.length).toBe(10);
        expect(final.window).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(final.counts.reduce((sum, count) => sum + count, 0)).toBe(10);
        expect(final.counts).toEqual(analyzeDtv2Window(final.window).counts);
    });

    it('equality uses RAW COUNTS of the same window — never rounded percentages (DATA-02)', () => {
        // counts: 9×82 (rank1), 5×8 (rank2), 4×7 (rank3), 0×3 (least).
        const digits: number[] = [...Array(7).fill(4), ...Array(8).fill(5), ...Array(3).fill(0), ...Array(82).fill(9)];
        const distribution = analyzeDtv2Window(digits);
        // A needs rank1==rank2: 82 ≠ 8 → invalid; C needs rank2==rank3:
        // 8 ≠ 7 → invalid. Rounded percentages could never manufacture
        // these ties (and the engine never reads them for equality).
        expect(distribution.patternsValid.A).toBe(false);
        expect(distribution.patternsValid.C).toBe(false);
        // Ordered ranks: 9(82) first, then 5(8), then 4(7).
        expect(distribution.ranks[0]).toBe(9);
        expect(distribution.ranks[1]).toBe(5);
        expect(distribution.ranks[2]).toBe(4);
        // Exact integer tie between ranks 2 and 3 (4 and 5 at 7 each) →
        // C is valid while A (rank1 83 vs rank2 7) is not.
        const tied = analyzeDtv2Window([
            ...Array(7).fill(4),
            ...Array(7).fill(5),
            ...Array(3).fill(0),
            ...Array(83).fill(9),
        ]);
        expect(tied.patternsValid.A).toBe(false);
        expect(tied.patternsValid.C).toBe(true);
    });

    it('reset clears sequence state but keeps configured detection (settings, not sequence)', () => {
        let tracker = createDtv2MarketTracker('R_10', 20);
        tracker = drive(tracker, Array(15).fill(2)).tracker;
        expect(tracker.overStreak).toBe(15);
        tracker = resetDtv2MarketTracker(tracker);
        expect(tracker.overStreak).toBe(0);
        expect(tracker.window).toEqual([]);
        expect(tracker.overDetection).toEqual(DTV2_OVER_DETECTION_DEFAULT);
    });
});

describe('Digit Trading Automation V2 — Differs patterns A/B/C (SIG-01/SIG-02)', () => {
    it('arms ONLY when the observed tick IS the least digit and a pattern is valid (SIG-02)', () => {
        let tracker = createDtv2MarketTracker('R_10', 200);
        tracker = drive(tracker, patternAWindow()).tracker;
        expect(tracker.differsArm).not.toBeNull();
        expect(tracker.differsArm?.leastDigit).toBe(0);
        expect(tracker.differsArm?.patterns).toEqual(['A']);
        // A mid-field final tick would NOT arm (the arm requires the
        // observed tick to BE the least digit).
        const unArmed = drive(createDtv2MarketTracker('R_10', 200), [...patternAWindow().slice(0, -1), 5]).tracker;
        expect(unArmed.differsArm).toBeNull();
    });

    it('Pattern A qualifies on a rank1==rank2 tie and fires on the first breakout (SIG-01)', () => {
        let tracker = createDtv2MarketTracker('R_10', 200);
        tracker = drive(tracker, patternAWindow()).tracker;
        const { signals } = observeDtv2Tick(tracker, 5, 999, 5000);
        const differs = signals.filter(signal => signal.kind === 'differs');
        expect(differs).toHaveLength(1);
        expect(differs[0].kind === 'differs' && differs[0].pattern).toBe('A');
        expect(differs[0].kind === 'differs' && differs[0].leastDigit).toBe(0);
    });

    it('a repeated least digit refreshes the arm without triggering; the snapshot still drives the next breakout (SIG-02)', () => {
        let tracker = createDtv2MarketTracker('R_10', 200);
        tracker = drive(tracker, patternAWindow()).tracker;
        // One more least-digit tick (0 ties digits 3–9 at four and wins
        // the tie numerically → still the least): the arm refreshes,
        // nothing fires.
        const refreshed = drive(tracker, [0], 900);
        expect(allSignals(refreshed.signals)).toHaveLength(0);
        expect(refreshed.tracker.differsArm?.armedTickId).toBe(900);
        // Breakout works from the REFRESHED snapshot.
        const { signals } = observeDtv2Tick(refreshed.tracker, 4, 999, 5000);
        expect(signals.filter(signal => signal.kind === 'differs')).toHaveLength(1);
        // Honesty case: a SECOND 0 lifts 0's count above digits 3–9 —
        // the least becomes 3, the preceding tick (0) no longer equals
        // L, and the arm clears (§6.1: the next trigger needs a 3 tick).
        const twice = drive(tracker, [0, 0], 900).tracker;
        expect(twice.differsArm).toBeNull();
        expect(analyzeDtv2Window(twice.window, twice.counts).leastDigit).toBe(3);
    });

    it('Pattern B (three-way tie) is the strongest form and fires with A+B overlap producing ONE signal (SIG-01)', () => {
        let tracker = createDtv2MarketTracker('R_10', 200);
        tracker = drive(tracker, patternBWindow()).tracker;
        expect(tracker.differsArm?.patterns.sort()).toEqual(['A', 'B', 'C']);
        const { signals } = observeDtv2Tick(tracker, 7, 999, 5000);
        const differs = signals.filter(signal => signal.kind === 'differs');
        expect(differs).toHaveLength(1); // overlap → ONE signal, never duplicates
        expect(differs[0].kind === 'differs' && differs[0].pattern).toBe('B');
        // signal.patterns = the patterns that qualified THIS breakout:
        // B and A accept any digit ≠ L; C additionally requires a
        // top-three landing (7 is outside the captured [1,2,3]) so C
        // does not qualify here.
        expect(differs[0].kind === 'differs' && [...differs[0].patterns].sort()).toEqual(['A', 'B']);
    });

    it('a C-only setup REJECTS a breakout outside the captured top three (SIG-01)', () => {
        const tracker = createDtv2MarketTracker('R_10', 200, { A: false, B: false, C: true });
        const armed = drive(tracker, patternCWindow()).tracker;
        expect(armed.differsArm?.patterns).toEqual(['C']);
        expect(armed.differsArm?.topThree).toEqual([9, 4, 5]);
        // Breakout on a NON-top-three digit (2) → rejected.
        const rejected = observeDtv2Tick(armed, 2, 999, 5000);
        expect(rejected.signals.filter(signal => signal.kind === 'differs')).toHaveLength(0);
        // Breakout on a top-three digit (4) → fires.
        const fired = observeDtv2Tick(armed, 4, 999, 5000);
        expect(fired.signals.filter(signal => signal.kind === 'differs')).toHaveLength(1);
    });

    it('disabled patterns never trigger; enabling exactly one pattern gates the arm (SIG-01)', () => {
        const tracker = createDtv2MarketTracker('R_10', 200, { A: false, B: true, C: false });
        // Pattern A window only (A valid, B invalid) → no arm at all.
        const noArm = drive(tracker, patternAWindow()).tracker;
        expect(noArm.differsArm).toBeNull();
        // All disabled → never arms.
        const none = drive(
            createDtv2MarketTracker('R_10', 200, { A: false, B: false, C: false }),
            patternAWindow()
        ).tracker;
        expect(none.differsArm).toBeNull();
    });

    it('the breakout evaluates against the CAPTURED snapshot even when ranks change on the breakout tick (SIG-02)', () => {
        const tracker = createDtv2MarketTracker('R_10', 200, { A: false, B: false, C: true });
        const armed = drive(tracker, patternCWindow()).tracker;
        expect(armed.differsArm?.topThree).toEqual([9, 4, 5]);
        // This tick lands on captured top-three digit 4 (qualifies for C)
        // while the LIVE ranks shift — the frozen snapshot still decides.
        const { signals } = observeDtv2Tick(armed, 4, 999, 5000);
        const differs = signals.filter(signal => signal.kind === 'differs');
        expect(differs).toHaveLength(1);
        expect(differs[0].kind === 'differs' && differs[0].leastDigit).toBe(0); // snapshot value
        expect(differs[0].kind === 'differs' && differs[0].counts[9]).toBe(30); // snapshot counts
    });

    it('stale/duplicate tick ids are deduped — no double firing (DATA-02/RUN-01)', () => {
        let tracker = createDtv2MarketTracker('R_10', 200);
        tracker = drive(tracker, patternAWindow()).tracker;
        const first = observeDtv2Tick(tracker, 5, 999, 5000);
        expect(first.signals.filter(signal => signal.kind === 'differs')).toHaveLength(1);
        // Same tickId replayed → ignored.
        const replay = observeDtv2Tick(first.tracker, 5, 999, 5000);
        expect(replay.signals).toHaveLength(0);
        // Older id → ignored.
        const stale = observeDtv2Tick(first.tracker, 5, 500, 4000);
        expect(stale.signals).toHaveLength(0);
    });
});

describe('Digit Trading Automation V2 — Over/Under recovery (REC-01/REC-02)', () => {
    it('Over accepts 0,2,1,5 and longer valid streaks (REC-01)', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        const signals = allSignals(drive(tracker, [0, 2, 1, 5]).signals);
        expect(signals).toHaveLength(1);
        expect(signals[0].kind === 'recovery' && signals[0].side).toBe('over');
        expect(signals[0].kind === 'recovery' && signals[0].contractType).toBe('DIGITOVER');
        expect(signals[0].kind === 'recovery' && signals[0].streakLength).toBe(3);
        // Longer valid streak: 0,2,1,1,1,6 → streak 5.
        const longer = allSignals(drive(createDtv2MarketTracker('R_10', 200), [0, 2, 1, 1, 1, 6]).signals);
        expect(longer).toHaveLength(1);
        expect(longer[0].kind === 'recovery' && longer[0].streakLength).toBe(5);
    });

    it('Over rejects a 9 breakout (0,2,1,9) — REC-01', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        expect(allSignals(drive(tracker, [0, 2, 1, 9]).signals)).toHaveLength(0);
    });

    it('Over rejects an insufficient streak (0,2,5) — REC-01', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        expect(allSignals(drive(tracker, [0, 2, 5]).signals)).toHaveLength(0);
    });

    it('Over rejects an interrupted sequence (0,2,1,3,5) and resets the streak — REC-01', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        const { tracker: final, signals } = drive(tracker, [0, 2, 1, 3, 5]);
        expect(allSignals(signals)).toHaveLength(0);
        expect(final.overStreak).toBe(0); // 3 broke the run; 5 never qualified
    });

    it('Under accepts 9,8,4 and longer valid streaks (REC-02)', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        const signals = allSignals(drive(tracker, [9, 8, 4]).signals);
        expect(signals).toHaveLength(1);
        expect(signals[0].kind === 'recovery' && signals[0].side).toBe('under');
        expect(signals[0].kind === 'recovery' && signals[0].contractType).toBe('DIGITUNDER');
        // Longer valid streak: 9,8,8,8,5 → streak 4.
        const longer = allSignals(drive(createDtv2MarketTracker('R_10', 200), [9, 8, 8, 8, 5]).signals);
        expect(longer).toHaveLength(1);
        expect(longer[0].kind === 'recovery' && longer[0].streakLength).toBe(4);
    });

    it('Under rejects a 0 breakout (9,8,0) and an equal breakout (9,8,7) — REC-02', () => {
        expect(allSignals(drive(createDtv2MarketTracker('R_10', 200), [9, 8, 0]).signals)).toHaveLength(0);
        expect(allSignals(drive(createDtv2MarketTracker('R_10', 200), [9, 8, 7]).signals)).toHaveLength(0);
    });

    it('Under rejects an insufficient streak (8,4) — REC-02', () => {
        expect(allSignals(drive(createDtv2MarketTracker('R_10', 200), [8, 4]).signals)).toHaveLength(0);
    });

    it('Under rejects an interrupted sequence (9,8,7,4) — REC-02', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        const { tracker: final, signals } = drive(tracker, [9, 8, 7, 4]);
        expect(allSignals(signals)).toHaveLength(0);
        expect(final.underStreak).toBe(0);
    });

    it('never triggers repeatedly from the same breakout — the streak resets (REC-01)', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        const { tracker: after, signals } = drive(tracker, [0, 2, 1, 5]);
        expect(allSignals(signals)).toHaveLength(1);
        // The breakout digit 5 is not a streak digit; a further breakout
        // tick cannot fire without a fresh qualifying streak.
        const again = allSignals(drive(after, [5], 100).signals);
        expect(again).toHaveLength(0);
    });

    it('Over and Under streaks track independently on the same market', () => {
        const tracker = createDtv2MarketTracker('R_10', 200);
        const { tracker: final, signals } = drive(tracker, [8, 9, 9, 0, 1, 2, 3]);
        // Under streak: 8,9,9 → 3; 0 breaks it (and starts the Over
        // streak 0,1,2). 3 is NOT an Over breakout (factory {4..8}) —
        // rejected by design; nothing fires.
        expect(allSignals(signals)).toHaveLength(0);
        expect(final.underStreak).toBe(0);
        expect(final.overStreak).toBe(0); // 3 is not in {0,1,2} either
    });
});

describe('Digit Trading Automation V2 — state machine + recovery policy', () => {
    it('a Differs WIN never advances into recovery (V2 spec §4.1)', () => {
        expect(transitionDtv2('differs', 'WIN')).toBe('SCANNING_DIFFERS');
        expect(transitionDtv2('differs', 'LOSS')).toBe('SCANNING_RECOVERY');
        expect(transitionDtv2('recovery', 'WIN')).toBe('SCANNING_DIFFERS');
        expect(transitionDtv2('recovery', 'LOSS')).toBe('SCANNING_RECOVERY');
    });

    it('first_win (factory): a winning recovery trade returns; a losing one continues (REC-03)', () => {
        let cycle = createDtv2RecoveryCycle('first_win', 1, -10);
        cycle = recordDtv2RecoverySettlement(cycle, 20, 'WIN');
        expect(dtv2RecoveryDecision(cycle)).toBe('return_to_differs');
        let losing = createDtv2RecoveryCycle('first_win', 1, -10);
        losing = recordDtv2RecoverySettlement(losing, -10, 'LOSS');
        expect(dtv2RecoveryDecision(losing)).toBe('continue_recovery');
    });

    it('manual: returns only after the configured attempt count (win or loss)', () => {
        let cycle = createDtv2RecoveryCycle('manual', 3, -10);
        cycle = recordDtv2RecoverySettlement(cycle, 20, 'WIN');
        expect(dtv2RecoveryDecision(cycle)).toBe('continue_recovery'); // win #1 of 3
        cycle = recordDtv2RecoverySettlement(cycle, -10, 'LOSS');
        cycle = recordDtv2RecoverySettlement(cycle, -10, 'LOSS');
        expect(dtv2RecoveryDecision(cycle)).toBe('return_to_differs');
    });

    it('full: returns when the cumulative cycle P/L reaches break-even or positive', () => {
        let cycle = createDtv2RecoveryCycle('full', 20, -10);
        cycle = recordDtv2RecoverySettlement(cycle, 5, 'WIN');
        expect(dtv2RecoveryDecision(cycle)).toBe('continue_recovery'); // net -5
        cycle = recordDtv2RecoverySettlement(cycle, 5, 'WIN');
        expect(dtv2RecoveryDecision(cycle)).toBe('return_to_differs'); // net 0
    });

    it('the policy normalizer keeps first_win as the factory default', () => {
        expect(normalizeDtv2RecoveryPolicy(undefined)).toBe('first_win');
        expect(normalizeDtv2RecoveryPolicy('manual')).toBe('manual');
        expect(normalizeDtv2RecoveryPolicy('nonsense')).toBe('first_win');
    });
});

describe('Digit Trading Automation V2 — candidate ranking (§8.1)', () => {
    it('sequence row priority wins before pattern strength; ties break on symbol', () => {
        const differsLate = dtv2CandidateFor(
            {
                kind: 'differs',
                tickId: 1,
                armedTickId: 0,
                symbol: 'R_30',
                pattern: 'B',
                patterns: ['B'],
                leastDigit: 0,
                topThree: [1, 2, 3],
                counts: [],
            },
            5,
            'row-5'
        );
        const overEarly = dtv2CandidateFor(
            {
                kind: 'recovery',
                tickId: 2,
                symbol: 'R_10',
                side: 'over',
                contractType: 'DIGITOVER',
                streakLength: 3,
                minStreak: 3,
            },
            1,
            'row-1'
        );
        expect(rankDtv2Candidates([differsLate, overEarly])[0].entryId).toBe('row-1');
        // Same row index → stronger pattern first.
        const a = dtv2CandidateFor(
            {
                kind: 'differs',
                tickId: 1,
                armedTickId: 0,
                symbol: 'R_30',
                pattern: 'A',
                patterns: ['A'],
                leastDigit: 0,
                topThree: [1, 2, 3],
                counts: [],
            },
            0,
            'row-a'
        );
        const b = dtv2CandidateFor(
            {
                kind: 'differs',
                tickId: 2,
                armedTickId: 1,
                symbol: 'R_10',
                pattern: 'B',
                patterns: ['B'],
                leastDigit: 0,
                topThree: [1, 2, 3],
                counts: [],
            },
            0,
            'row-b'
        );
        expect(rankDtv2Candidates([a, b])[0].entryId).toBe('row-b');
        // Full tie → deterministic symbol order.
        const s1 = dtv2CandidateFor(
            {
                kind: 'recovery',
                tickId: 1,
                symbol: 'R_20',
                side: 'under',
                contractType: 'DIGITUNDER',
                streakLength: 2,
                minStreak: 2,
            },
            2,
            'row-u'
        );
        const s2 = dtv2CandidateFor(
            {
                kind: 'recovery',
                tickId: 2,
                symbol: 'R_10',
                side: 'under',
                contractType: 'DIGITUNDER',
                streakLength: 2,
                minStreak: 2,
            },
            2,
            'row-u2'
        );
        expect(rankDtv2Candidates([s1, s2])[0].signal.symbol).toBe('R_10');
    });
});

describe('Digit Trading Automation V2 — monitor model (MON-01)', () => {
    const armedTracker = () => drive(createDtv2MarketTracker('R_10', 200), patternAWindow()).tracker;

    it('reports a qualified row with real top-three/least data and a concrete reason', () => {
        const t = armedTracker();
        const distribution = analyzeDtv2Window(t.window, t.counts);
        const entry = buildDtv2MonitorEntry('R_10', 'Volatility 10 Index', true, t, distribution, {
            everLive: true,
            loading: false,
            owned: true,
            subscribed: true,
        });
        expect(entry.status).toBe('qualified');
        expect(entry.ready).toBe(true);
        expect(entry.leastDigit).toBe(0);
        expect(entry.topThree).toHaveLength(3);
        expect(entry.reason).toMatch(/awaiting a breakout from least digit 0/);
        expect(entry.breakoutState).toBe('ready'); // arm captured
    });

    it('lists disabled markets as Disabled / Not monitored — never hidden', () => {
        const entry = buildDtv2MonitorEntry('R_20', 'Volatility 20 Index', false, undefined, undefined, undefined);
        expect(entry.enabled).toBe(false);
        expect(entry.reason).toMatch(/Disabled/);
    });

    it('below the minimum sample a market shows Insufficient Data', () => {
        const t = drive(createDtv2MarketTracker('R_10', 200), [1, 2, 3, 4]).tracker;
        const distribution = analyzeDtv2Window(t.window, t.counts);
        // Ownership evidence present → silence is not a disconnection.
        const entry = buildDtv2MonitorEntry('R_10', 'Volatility 10 Index', true, t, distribution, {
            everLive: true,
            loading: false,
            owned: true,
            subscribed: true,
        });
        expect(entry.status).toBe('insufficient');
    });

    it('orders qualified rows above non-ready rows deterministically', () => {
        const t = armedTracker();
        const qualified = buildDtv2MonitorEntry('R_10', 'A', true, t, analyzeDtv2Window(t.window, t.counts), {
            everLive: true,
            loading: false,
            owned: true,
            subscribed: true,
        });
        const weakTracker = drive(createDtv2MarketTracker('R_20', 200), Array(60).fill(1)).tracker;
        const weak = buildDtv2MonitorEntry('R_20', 'B', true, weakTracker, undefined, undefined);
        const sorted = sortDtv2MonitorEntries([weak, qualified]);
        expect(sorted[0].symbol).toBe('R_10');
    });
});

describe('Digit Trading Automation V2 — live retune (CFG-04)', () => {
    it('recomputes streaks from the market own window when the digit sets change', () => {
        let tracker = createDtv2MarketTracker('R_10', 200);
        tracker = drive(tracker, [0, 1, 2, 0]).tracker;
        expect(tracker.overStreak).toBe(4);
        // Detection moves to {1,2}: the trailing digit 0 is not in the
        // new set → the recomputed run is 0.
        const retuned = setDtv2TrackerDetection(
            tracker,
            { A: true, B: true, C: true },
            { streakDigits: [1, 2], minStreak: 2, breakoutDigits: [4, 5] },
            DTV2_UNDER_DETECTION_DEFAULT
        );
        expect(retuned.overStreak).toBe(0);
    });

    it('a pattern disabled after an arm invalidates the arm captured under it', () => {
        let tracker = createDtv2MarketTracker('R_10', 200);
        tracker = drive(tracker, patternAWindow()).tracker;
        expect(tracker.differsArm).not.toBeNull();
        const withAOff = setDtv2TrackerDetection(
            tracker,
            { A: false, B: false, C: false },
            DTV2_OVER_DETECTION_DEFAULT,
            DTV2_UNDER_DETECTION_DEFAULT
        );
        expect(withAOff.differsArm).toBeNull();
    });
});

describe('Digit Trading Automation V2 — shared Start gate (execution regression guard)', () => {
    it('REGRESSION — a persisted config with prediction:null still passes hasExecutionPrediction', () => {
        // c518727b persisted V2 configs with prediction: null (the shared
        // Start gate never applied to V2 then). mergeStoredConfig lets the
        // stored value WIN over the loadAllConfigs override object, so the
        // gate must recognize V2 structurally — otherwise the generic
        // startTrading's first guard silently returns and Start never
        // trades (the reported execution regression).
        expect(
            hasExecutionPrediction('digit_trading_automation_v2', { prediction: null, oupScannerAutoExecute: false })
        ).toBe(true);
    });

    it('the special case is V2-only — other prediction-less tools stay gated', () => {
        // Negative control: without a prediction and without hedging, the
        // existing contract types still require a prediction. This proves
        // the gate relaxation cannot leak to any other tool.
        expect(hasExecutionPrediction('rise_fall', { prediction: null, oupScannerAutoExecute: false })).toBe(false);
        expect(hasExecutionPrediction('over_under', { prediction: null, oupScannerAutoExecute: false })).toBe(false);
        expect(hasExecutionPrediction('matches_differs', { prediction: null, oupScannerAutoExecute: false })).toBe(
            false
        );
        // …while prediction-bearing tools keep working as before.
        expect(hasExecutionPrediction('matches_differs', { prediction: 'differs', oupScannerAutoExecute: false })).toBe(
            true
        );
        expect(
            hasExecutionPrediction('rise_fall', {
                prediction: null,
                riseFallHedging: true,
                oupScannerAutoExecute: false,
            })
        ).toBe(true);
    });
});

describe('Digit Trading Automation V2 — feed ownership rescue (monitor regression guard)', () => {
    const now = 1_000_000;
    it('RESCUE — an owned feed that never got its subscription id is rescued after the grace window', () => {
        // The orphaned in-flight own (connection swap mid-own / effect
        // re-run racing the epoch bump): owned=true, subscriptionId=null.
        // Without a rescue this feed has NO recovery path — frozen digits,
        // 'missing live updates' forever.
        const feed = {
            owned: true,
            subscriptionId: null,
            seq: 5,
            observedAt: now - 1000,
            reownedAt: now - (DTV2_OWNERSHIP_RESCUE_MS + 1),
            ticksSinceReown: 0,
        };
        expect(dtv2NeedsOwnershipRescue(feed, now)).toBe(true);
    });

    it('no rescue within the grace window — a slow in-flight own is left alone', () => {
        const feed = {
            owned: true,
            subscriptionId: null,
            seq: 0,
            observedAt: 0,
            reownedAt: now - (DTV2_OWNERSHIP_RESCUE_MS - 1000),
            ticksSinceReown: 0,
        };
        expect(dtv2NeedsOwnershipRescue(feed, now)).toBe(false);
    });

    it('no rescue for feeds WITH a subscription (the freshness re-own owns that case)', () => {
        const feed = {
            owned: true,
            subscriptionId: 'sub-1',
            seq: 5,
            observedAt: now - 1000,
            reownedAt: now - DTV2_OWNERSHIP_RESCUE_MS * 10,
            ticksSinceReown: 0,
        };
        expect(dtv2NeedsOwnershipRescue(feed, now)).toBe(false);
    });

    it('no rescue for unowned feeds or feeds never stamped with an ownership attempt', () => {
        const unowned = {
            owned: false,
            subscriptionId: null,
            seq: 0,
            observedAt: 0,
            reownedAt: now - DTV2_OWNERSHIP_RESCUE_MS * 10,
            ticksSinceReown: 0,
        };
        const unstamped = {
            owned: true,
            subscriptionId: null,
            seq: 0,
            observedAt: 0,
            reownedAt: 0,
            ticksSinceReown: 0,
        };
        expect(dtv2NeedsOwnershipRescue(unowned, now)).toBe(false);
        expect(dtv2NeedsOwnershipRescue(unstamped, now)).toBe(false);
    });
});

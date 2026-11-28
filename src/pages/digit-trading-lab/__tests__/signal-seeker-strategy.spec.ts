// ═══════════════════════════════════════════════════════════════════════
// Signal Seeker — pure strategy + rotation tests (master spec §10).
// Covers the authoritative eight-branch transition table, the fixed
// contract/barrier mapping with EXCLUSIVE barriers, the rotation
// semantics (skip / wrap / explicit pause / no blacklist / same-market)
// and the spec §4.3 concrete walkthrough.
// ═══════════════════════════════════════════════════════════════════════

import {
    advanceCurrentSignalSeekerMarket,
    advanceSignalSeekerRotation,
    createSignalSeekerRotation,
    currentSignalSeekerMarket,
    resolveNextSignalSeekerMarket,
    withSignalSeekerIndex,
} from '../signal-seeker-rotation';
import {
    isSignalSeekerWinningDigit,
    SIGNAL_SEEKER_INITIAL_PHASE,
    SIGNAL_SEEKER_PHASES,
    signalSeekerContractFor,
    signalSeekerOverWinningDigits,
    signalSeekerUnderWinningDigits,
    transitionSignalSeeker,
} from '../signal-seeker-strategy';
import {
    evaluateSignalSeekerOffQualification,
    normalizeSignalSeekerPredictionBarriers,
    normalizeSignalSeekerPredictionSides,
    selectSignalSeekerOffStage1,
    SIGNAL_SEEKER_DEFAULT_BARRIERS,
    SIGNAL_SEEKER_QUALIFICATION_THRESHOLD,
    SIGNAL_SEEKER_SERIES_B_BARRIERS,
    SIGNAL_SEEKER_SERIES_B_SIDES,
    SIGNAL_SEEKER_STAGE_KEYS,
    SIGNAL_SEEKER_STAGE_SIDES,
    signalSeekerBarrierIsValid,
    signalSeekerContractForBarrier,
    signalSeekerContractForSide,
    signalSeekerOffGateFor,
    type SignalSeekerOffStage1Candidate,
    type SignalSeekerOffThresholds,
    signalSeekerQualificationDigits,
    signalSeekerSeriesDefaults,
    signalSeekerStageForPhase,
} from '../signal-seeker-strategy';

// ─── The authoritative transition table (tests 01–09 outcomes) ───
const TRANSITION_TABLE: Array<[string, 'WIN' | 'LOSS', string, boolean]> = [
    ['NORMAL_OVER_1', 'WIN', 'NORMAL_OVER_1', true], // 02
    ['NORMAL_OVER_1', 'LOSS', 'FIRST_UNDER_6', false], // 03 — SAME market
    ['FIRST_UNDER_6', 'WIN', 'NORMAL_OVER_1', true], // 04
    ['FIRST_UNDER_6', 'LOSS', 'OVER_2', true], // 05 — LEAVE market
    ['OVER_2', 'WIN', 'NORMAL_OVER_1', true], // 06
    ['OVER_2', 'LOSS', 'FINAL_UNDER_6', false], // 07 — SAME market
    ['FINAL_UNDER_6', 'WIN', 'NORMAL_OVER_1', true], // 08
    ['FINAL_UNDER_6', 'LOSS', 'NORMAL_OVER_1', true], // 09
];

describe.each(TRANSITION_TABLE)('transition %s + %s', (phase, result, expectedPhase, expectedAdvance) => {
    it(`moves to ${expectedPhase} (advance=${expectedAdvance})`, () => {
        expect(transitionSignalSeeker(phase as never, result)).toEqual({
            nextPhase: expectedPhase,
            advanceMarket: expectedAdvance,
        });
    });
});

describe('transition table warnings (spec §4.2)', () => {
    it('a losing FIRST Under 6 moves to a NEW market for Over 2', () => {
        expect(transitionSignalSeeker('FIRST_UNDER_6', 'LOSS').advanceMarket).toBe(true);
    });
    it('a losing Over 2 KEEPS the same market for the final Under 6', () => {
        expect(transitionSignalSeeker('OVER_2', 'LOSS').advanceMarket).toBe(false);
    });
    it('the FINAL Under 6 always resumes Over 1 regardless of outcome', () => {
        expect(transitionSignalSeeker('FINAL_UNDER_6', 'WIN')).toEqual({
            nextPhase: 'NORMAL_OVER_1',
            advanceMarket: true,
        });
        expect(transitionSignalSeeker('FINAL_UNDER_6', 'LOSS')).toEqual({
            nextPhase: 'NORMAL_OVER_1',
            advanceMarket: true,
        });
    });
    it('is pure and rejects unknown phases', () => {
        expect(transitionSignalSeeker('OVER_2', 'LOSS')).toEqual(transitionSignalSeeker('OVER_2', 'LOSS'));
        expect(() => transitionSignalSeeker('BOGUS' as never, 'WIN')).toThrow(/unknown phase/);
    });
    it('starts on Over 1', () => {
        expect(SIGNAL_SEEKER_INITIAL_PHASE).toBe('NORMAL_OVER_1');
        expect(SIGNAL_SEEKER_PHASES).toEqual(['NORMAL_OVER_1', 'FIRST_UNDER_6', 'OVER_2', 'FINAL_UNDER_6']);
    });
});

describe('focused contract checks (spec §10)', () => {
    it('Over 1: DIGITOVER barrier "1", wins on digits 2–9; digit 1 excluded', () => {
        const contract = signalSeekerContractFor('NORMAL_OVER_1');
        expect(contract.contractType).toBe('DIGITOVER');
        expect(contract.barrier).toBe('1');
        expect(contract.displayLabel).toBe('Over 1');
        expect(contract.winningDigits).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
        expect(signalSeekerOverWinningDigits(1)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
        expect(isSignalSeekerWinningDigit('NORMAL_OVER_1', 1)).toBe(false); // barrier digit loses
        expect(isSignalSeekerWinningDigit('NORMAL_OVER_1', 2)).toBe(true);
        expect(isSignalSeekerWinningDigit('NORMAL_OVER_1', 9)).toBe(true);
        expect(isSignalSeekerWinningDigit('NORMAL_OVER_1', 0)).toBe(false);
    });

    it('Under 6: DIGITUNDER barrier "6", wins on digits 0–5; digit 6 excluded', () => {
        const first = signalSeekerContractFor('FIRST_UNDER_6');
        const final = signalSeekerContractFor('FINAL_UNDER_6');
        expect(first).toEqual(final);
        expect(first.contractType).toBe('DIGITUNDER');
        expect(first.barrier).toBe('6');
        expect(first.displayLabel).toBe('Under 6');
        expect(signalSeekerUnderWinningDigits(6)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(isSignalSeekerWinningDigit('FIRST_UNDER_6', 6)).toBe(false); // barrier digit loses
        expect(isSignalSeekerWinningDigit('FINAL_UNDER_6', 5)).toBe(true);
        expect(isSignalSeekerWinningDigit('FINAL_UNDER_6', 0)).toBe(true);
        expect(isSignalSeekerWinningDigit('FINAL_UNDER_6', 7)).toBe(false);
    });

    it('Over 2: DIGITOVER barrier "2", wins on digits 3–9; digit 2 excluded', () => {
        const contract = signalSeekerContractFor('OVER_2');
        expect(contract.contractType).toBe('DIGITOVER');
        expect(contract.barrier).toBe('2');
        expect(contract.displayLabel).toBe('Over 2');
        expect(contract.winningDigits).toEqual([3, 4, 5, 6, 7, 8, 9]);
        expect(isSignalSeekerWinningDigit('OVER_2', 2)).toBe(false); // barrier digit loses
        expect(isSignalSeekerWinningDigit('OVER_2', 3)).toBe(true);
    });

    it('rejects non-digit barriers', () => {
        expect(() => signalSeekerOverWinningDigits(10)).toThrow(/invalid digit barrier/);
        expect(() => signalSeekerUnderWinningDigits(-1)).toThrow(/invalid digit barrier/);
    });
});

describe('§4.3 concrete walkthrough (markets A→B→C→D→E)', () => {
    it('matches the spec sequence exactly', () => {
        const markets = ['A', 'B', 'C', 'D', 'E'];
        let rotation = createSignalSeekerRotation(markets);
        let phase = SIGNAL_SEEKER_INITIAL_PHASE;
        expect(currentSignalSeekerMarket(rotation)).toBe('A');

        // A Over 1 WIN → rotate to B, Over 1 again.
        let action = transitionSignalSeeker(phase, 'WIN');
        phase = action.nextPhase;
        rotation = resolveNextSignalSeekerMarket(rotation, action.advanceMarket).rotation!;
        expect(currentSignalSeekerMarket(rotation)).toBe('B');
        expect(phase).toBe('NORMAL_OVER_1');

        // B Over 1 WIN → rotate to C.
        action = transitionSignalSeeker(phase, 'WIN');
        rotation = resolveNextSignalSeekerMarket(rotation, action.advanceMarket).rotation!;
        expect(currentSignalSeekerMarket(rotation)).toBe('C');

        // C Over 1 LOSS → REMAIN on C, Under 6 next.
        action = transitionSignalSeeker(phase, 'LOSS');
        const sameMarket = resolveNextSignalSeekerMarket(rotation, action.advanceMarket);
        phase = action.nextPhase;
        expect(sameMarket.rotation).toBe(rotation); // untouched — same object
        expect(currentSignalSeekerMarket(rotation)).toBe('C');
        expect(phase).toBe('FIRST_UNDER_6');
        expect(signalSeekerContractFor(phase).barrier).toBe('6');

        // C Under 6 LOSS → LEAVE C, rotate to D, Over 2 next.
        action = transitionSignalSeeker(phase, 'LOSS');
        phase = action.nextPhase;
        rotation = resolveNextSignalSeekerMarket(rotation, action.advanceMarket).rotation!;
        expect(currentSignalSeekerMarket(rotation)).toBe('D');
        expect(phase).toBe('OVER_2');
        expect(signalSeekerContractFor(phase).barrier).toBe('2');

        // D Over 2 LOSS → REMAIN on D, final Under 6.
        action = transitionSignalSeeker(phase, 'LOSS');
        const sameAgain = resolveNextSignalSeekerMarket(rotation, action.advanceMarket);
        phase = action.nextPhase;
        expect(sameAgain.rotation).toBe(rotation);
        expect(currentSignalSeekerMarket(rotation)).toBe('D');
        expect(phase).toBe('FINAL_UNDER_6');

        // D final Under 6 WIN → ALWAYS rotate to E, resume Over 1.
        action = transitionSignalSeeker(phase, 'WIN');
        phase = action.nextPhase;
        rotation = resolveNextSignalSeekerMarket(rotation, action.advanceMarket).rotation!;
        expect(currentSignalSeekerMarket(rotation)).toBe('E');
        expect(phase).toBe('NORMAL_OVER_1');
    });

    it('alternative recoveries: first Under 6 WIN, or Over 2 WIN after a recovery loss', () => {
        // C Under 6 WIN → D Over 1 (even with negative cumulative P&L — test 04).
        let rotation = withSignalSeekerIndex(createSignalSeekerRotation(['A', 'B', 'C', 'D', 'E']), 2);
        let action = transitionSignalSeeker('FIRST_UNDER_6', 'WIN');
        rotation = resolveNextSignalSeekerMarket(rotation, action.advanceMarket).rotation!;
        expect(currentSignalSeekerMarket(rotation)).toBe('D');
        expect(action.nextPhase).toBe('NORMAL_OVER_1');
        expect(signalSeekerContractFor(action.nextPhase).barrier).toBe('1');

        // C Under 6 LOSS → D Over 2 WIN → E Over 1.
        rotation = withSignalSeekerIndex(createSignalSeekerRotation(['A', 'B', 'C', 'D', 'E']), 2);
        action = transitionSignalSeeker('FIRST_UNDER_6', 'LOSS');
        rotation = resolveNextSignalSeekerMarket(rotation, action.advanceMarket).rotation!;
        expect(currentSignalSeekerMarket(rotation)).toBe('D');
        expect(action.nextPhase).toBe('OVER_2');
        action = transitionSignalSeeker('OVER_2', 'WIN');
        rotation = resolveNextSignalSeekerMarket(rotation, action.advanceMarket).rotation!;
        expect(currentSignalSeekerMarket(rotation)).toBe('E');
        expect(action.nextPhase).toBe('NORMAL_OVER_1');
    });
});

describe('dual-series settings (§2/§12)', () => {
    it('Series B ships its own independent defaults — Under 8 / Over 3 / Under 7 / Over 3', () => {
        expect(SIGNAL_SEEKER_SERIES_B_SIDES).toEqual({
            stage_1_initial_over: 'under',
            stage_2_first_under: 'over',
            stage_3_recovery_over: 'under',
            stage_4_final_under: 'over',
        });
        expect(SIGNAL_SEEKER_SERIES_B_BARRIERS).toEqual({
            stage_1_initial_over: 8,
            stage_2_first_under: 3,
            stage_3_recovery_over: 7,
            stage_4_final_under: 3,
        });
        // Each series sanitizes against ITS OWN defaults — a corrupt value
        // in one series never falls back to the other series' defaults.
        const bDefaults = signalSeekerSeriesDefaults('B');
        const aDefaults = signalSeekerSeriesDefaults('A');
        expect(bDefaults.barriers).toEqual(SIGNAL_SEEKER_SERIES_B_BARRIERS);
        expect(aDefaults.barriers).toEqual(SIGNAL_SEEKER_DEFAULT_BARRIERS);
        expect(
            normalizeSignalSeekerPredictionBarriers({ stage_1_initial_over: 'x' }, bDefaults.sides, bDefaults.barriers)
                .stage_1_initial_over
        ).toBe(8);
        expect(
            normalizeSignalSeekerPredictionSides({ stage_2_first_under: 'sideways' }, bDefaults.sides)
                .stage_2_first_under
        ).toBe('over');
    });
});

describe('rotation semantics (spec §5.2 — tests 13/14/15)', () => {
    it('test 15: end of list wraps to the first eligible market', () => {
        const rotation = withSignalSeekerIndex(createSignalSeekerRotation(['A', 'B', 'C']), 2);
        const { rotation: next } = resolveNextSignalSeekerMarket(rotation, true);
        expect(currentSignalSeekerMarket(next!)).toBe('A');
    });

    it('test 13: unavailable markets are skipped without a trade or a loss', () => {
        const rotation = withSignalSeekerIndex(createSignalSeekerRotation(['A', 'B', 'C', 'D']), 0);
        const result = advanceCurrentSignalSeekerMarket(rotation, symbol => symbol !== 'B');
        expect(result.index).toBe(2); // B skipped → C
        expect(currentSignalSeekerMarket(withSignalSeekerIndex(rotation, result.index!))).toBe('C');
    });

    it('test 14: no distinct eligible next market → explicit pause, never same market', () => {
        const twoMarkets = createSignalSeekerRotation(['A', 'B']);
        const result = advanceSignalSeekerRotation(twoMarkets, 0, () => false);
        expect(result.index).toBeNull();
        expect(result.pauseReason).toMatch(/No next eligible market/);

        const single = createSignalSeekerRotation(['A']);
        const singleResult = advanceCurrentSignalSeekerMarket(single);
        expect(singleResult.index).toBeNull();
        expect(singleResult.pauseReason).toMatch(/only one market is selected/);
    });

    it('no permanent blacklist: a skipped market is eligible again on the next wrap', () => {
        const rotation = withSignalSeekerIndex(createSignalSeekerRotation(['A', 'B', 'C']), 0);
        const first = advanceCurrentSignalSeekerMarket(rotation, symbol => symbol !== 'B'); // → C
        const second = advanceSignalSeekerRotation(rotation, first.index!, () => true); // → A
        const third = advanceSignalSeekerRotation(rotation, second.index!, symbol => symbol !== 'B'); // → C again
        expect(currentSignalSeekerMarket(withSignalSeekerIndex(rotation, third.index!))).toBe('C');
    });

    it('same-market phases never create an advance', () => {
        const rotation = withSignalSeekerIndex(createSignalSeekerRotation(['A', 'B']), 0);
        const { rotation: next, pauseReason } = resolveNextSignalSeekerMarket(rotation, false);
        expect(pauseReason).toBeNull();
        expect(next).toBe(rotation);
        expect(currentSignalSeekerMarket(next!)).toBe('A');
    });

    it('a full cycle visits each distinct eligible market exactly once', () => {
        let rotation = createSignalSeekerRotation(['A', 'B', 'C', 'D']);
        const visited: string[] = [];
        for (let index = 0; index < 4; index += 1) {
            visited.push(currentSignalSeekerMarket(rotation)!);
            rotation = withSignalSeekerIndex(rotation, advanceCurrentSignalSeekerMarket(rotation).index!);
        }
        expect(visited).toEqual(['A', 'B', 'C', 'D']);
    });
});

// (The monitor-rows adapter was retired with the ranking UI — correction
// spec §3. The rotation queue the cards now display is tested in
// signal-seeker-corrections.spec.ts.)

// ─── Prediction Barrier Settings (enhancement spec §2) ───
describe('prediction barriers — stage identity, sides, normalization', () => {
    it('BR-01: four stages in execution order with immutable sides and defaults 1/6/2/6', () => {
        expect(SIGNAL_SEEKER_STAGE_KEYS).toEqual([
            'stage_1_initial_over',
            'stage_2_first_under',
            'stage_3_recovery_over',
            'stage_4_final_under',
        ]);
        expect(SIGNAL_SEEKER_STAGE_SIDES).toEqual({
            stage_1_initial_over: 'over',
            stage_2_first_under: 'under',
            stage_3_recovery_over: 'over',
            stage_4_final_under: 'under',
        });
        expect(SIGNAL_SEEKER_DEFAULT_BARRIERS).toEqual({
            stage_1_initial_over: 1,
            stage_2_first_under: 6,
            stage_3_recovery_over: 2,
            stage_4_final_under: 6,
        });
    });

    it('maps every phase to its stable stage identity (never by barrier value)', () => {
        expect(signalSeekerStageForPhase('NORMAL_OVER_1')).toBe('stage_1_initial_over');
        expect(signalSeekerStageForPhase('FIRST_UNDER_6')).toBe('stage_2_first_under');
        expect(signalSeekerStageForPhase('OVER_2')).toBe('stage_3_recovery_over');
        expect(signalSeekerStageForPhase('FINAL_UNDER_6')).toBe('stage_4_final_under');
    });

    it('BR-06/BR-07: builds the purchasable contract from an explicit barrier', () => {
        const over3 = signalSeekerContractForBarrier('NORMAL_OVER_1', 3);
        expect(over3).toMatchObject({ contractType: 'DIGITOVER', barrier: '3', displayLabel: 'Over 3' });
        expect(over3.winningDigits).toEqual([4, 5, 6, 7, 8, 9]);

        const under5 = signalSeekerContractForBarrier('FIRST_UNDER_6', 5);
        expect(under5).toMatchObject({ contractType: 'DIGITUNDER', barrier: '5', displayLabel: 'Under 5' });
        expect(under5.winningDigits).toEqual([0, 1, 2, 3, 4]);

        const under7 = signalSeekerContractForBarrier('FINAL_UNDER_6', 7);
        expect(under7).toMatchObject({ contractType: 'DIGITUNDER', barrier: '7', displayLabel: 'Under 7' });
        // Stage 4's own barrier — INDEPENDENT of stage 2's.
        expect(under7.barrier).not.toBe(under5.barrier);
    });

    it('BR-05: validates Over 0–8 and Under 1–9 (the app-established digit clamps)', () => {
        expect(signalSeekerBarrierIsValid('over', 0)).toBe(true);
        expect(signalSeekerBarrierIsValid('over', 8)).toBe(true);
        expect(signalSeekerBarrierIsValid('over', 9)).toBe(false);
        expect(signalSeekerBarrierIsValid('under', 1)).toBe(true);
        expect(signalSeekerBarrierIsValid('under', 9)).toBe(true);
        expect(signalSeekerBarrierIsValid('under', 0)).toBe(false);
        expect(signalSeekerBarrierIsValid('over', 2.5)).toBe(false);
        expect(signalSeekerBarrierIsValid('under', NaN)).toBe(false);
    });

    it('BR-02/BR-03: sanitization is per-stage and independent — a corrupt stage never touches another', () => {
        // Absent blob → all defaults.
        expect(normalizeSignalSeekerPredictionBarriers(undefined)).toEqual(SIGNAL_SEEKER_DEFAULT_BARRIERS);

        // Mixed valid + invalid: every VALID value is preserved, every
        // invalid one falls back to ITS OWN stage default.
        const mixed = normalizeSignalSeekerPredictionBarriers({
            stage_1_initial_over: 3, // valid Over
            stage_2_first_under: 5, // valid Under
            stage_3_recovery_over: 9, // invalid Over → default 2
            stage_4_final_under: 0, // invalid Under → default 6
        });
        expect(mixed).toEqual({
            stage_1_initial_over: 3,
            stage_2_first_under: 5,
            stage_3_recovery_over: 2,
            stage_4_final_under: 6,
        });

        // Non-integer, blank and junk values fall back per stage.
        const junk = normalizeSignalSeekerPredictionBarriers({
            stage_1_initial_over: 'x',
            stage_2_first_under: 6.5,
            stage_3_recovery_over: '',
            stage_4_final_under: null,
        });
        expect(junk).toEqual(SIGNAL_SEEKER_DEFAULT_BARRIERS);
    });
});

// ─── Per-stage contract sides (side-selection enhancement) ───
describe('prediction sides — defaults, normalization, side-aware contracts', () => {
    it('defaults remain Over/Under/Over/Under and sanitization is per-stage independent', () => {
        expect(SIGNAL_SEEKER_STAGE_SIDES).toEqual({
            stage_1_initial_over: 'over',
            stage_2_first_under: 'under',
            stage_3_recovery_over: 'over',
            stage_4_final_under: 'under',
        });
        // Absent blob → all defaults.
        expect(normalizeSignalSeekerPredictionSides(undefined)).toEqual(SIGNAL_SEEKER_STAGE_SIDES);
        // Valid selections preserved; junk per stage falls back to ITS OWN default.
        const mixed = normalizeSignalSeekerPredictionSides({
            stage_1_initial_over: 'under', // user changed
            stage_2_first_under: 'over', // user changed
            stage_3_recovery_over: 'sideways', // junk → default over
            stage_4_final_under: null, // junk → default under
        });
        expect(mixed).toEqual({
            stage_1_initial_over: 'under',
            stage_2_first_under: 'over',
            stage_3_recovery_over: 'over',
            stage_4_final_under: 'under',
        });
    });

    it('builds the purchasable contract from an explicit side + digit', () => {
        const under1 = signalSeekerContractForSide('under', 1);
        expect(under1).toMatchObject({ contractType: 'DIGITUNDER', barrier: '1', displayLabel: 'Under 1' });
        expect(under1.winningDigits).toEqual([0]);

        const over8 = signalSeekerContractForSide('over', 8);
        expect(over8).toMatchObject({ contractType: 'DIGITOVER', barrier: '8', displayLabel: 'Over 8' });
        expect(over8.winningDigits).toEqual([9]);
    });

    it('validates each saved digit against ITS stage’s resolved side — not the strategy default side', () => {
        // Stage 1 digit 0 with the default Over side: valid.
        expect(
            normalizeSignalSeekerPredictionBarriers({ stage_1_initial_over: 0 }, SIGNAL_SEEKER_STAGE_SIDES)
        ).toMatchObject({ stage_1_initial_over: 0 });
        // Same digit after the user moved stage 1 to Under: 0 is not a
        // purchasable Under barrier → that stage's default (1).
        expect(
            normalizeSignalSeekerPredictionBarriers(
                { stage_1_initial_over: 0 },
                { ...SIGNAL_SEEKER_STAGE_SIDES, stage_1_initial_over: 'under' }
            )
        ).toMatchObject({ stage_1_initial_over: 1 });
        // One-arg call keeps working (validates against the default sides).
        expect(normalizeSignalSeekerPredictionBarriers({ stage_1_initial_over: 0 })).toMatchObject({
            stage_1_initial_over: 0,
        });
    });
});

// ─── Market Qualification Filter rules (master spec §2) ───
describe('market qualification rules', () => {
    it('threshold is 9.8 and the required digits are the contract’s LOSING digits', () => {
        expect(SIGNAL_SEEKER_QUALIFICATION_THRESHOLD).toBe(9.8);
        expect(signalSeekerQualificationDigits('over', 1)).toEqual([0, 1]);
        expect(signalSeekerQualificationDigits('over', 2)).toEqual([0, 1, 2]);
        expect(signalSeekerQualificationDigits('under', 6)).toEqual([6, 7, 8, 9]);
    });
});

// ═══ Dynamic Stage-1 spec v2 — average gates, selection, thresholds (§8) ═══

describe('Tier average gates (§8.1/§8.2)', () => {
    const standardGate = { averageMax: 10.0, digitCap: null };
    const enhancedGate = { averageMax: 9.8, digitCap: 10.0 };
    const full = Array.from({ length: 10 }, () => 10); // percentages per digit

    it('§14.6 — standard Over 1 gates ONLY the losing-digit average (0,1): 9.9+10.1 → 10.0 qualifies', () => {
        const p = [...full];
        p[0] = 9.9;
        p[1] = 10.1; // average exactly 10.0 — inclusive
        expect(evaluateSignalSeekerOffQualification('over', 1, p, 1000, 1000, standardGate).state).toBe('ready');
        p[1] = 10.1001; // average 10.00005 — still within float tolerance of the inclusive gate? NO: > 10.0 fails
        expect(evaluateSignalSeekerOffQualification('over', 1, p, 1000, 1000, standardGate).state).toBe('blocked');
    });

    it('§14.9 — 10.0000% qualifies, 10.0001% fails; 9.8000% qualifies, 9.8001% fails', () => {
        const p = [...full];
        p[0] = 10.0;
        p[1] = 10.0; // mean exactly 10.0000
        expect(evaluateSignalSeekerOffQualification('over', 1, p, 1000, 1000, standardGate).state).toBe('ready');
        p[0] = 10.0001;
        expect(evaluateSignalSeekerOffQualification('over', 1, p, 1000, 1000, standardGate).state).toBe('blocked');

        const q = [...full];
        q[0] = 9.8;
        q[1] = 9.8;
        q[2] = 9.8; // enhanced mean exactly 9.8000, every digit <= 10
        expect(evaluateSignalSeekerOffQualification('over', 2, q, 1000, 1000, enhancedGate).state).toBe('ready');
        q[2] = 9.8001; // mean 9.800033... > 9.8
        expect(evaluateSignalSeekerOffQualification('over', 2, q, 1000, 1000, enhancedGate).state).toBe('blocked');
    });

    it('§14.10 — the enhanced individual cap rejects 9.2/9.3/10.9 even though the mean is 9.8', () => {
        const p = [...full];
        p[0] = 9.2;
        p[1] = 9.3;
        p[2] = 10.9;
        const evaluation = evaluateSignalSeekerOffQualification('over', 2, p, 1000, 1000, enhancedGate);
        expect(evaluation.state).toBe('blocked');
        expect(evaluation.reason).toMatch(/cap/);
    });

    it('§8.2 examples — Under 8 standard 9.3/9.7 qualifies; Under 7 enhanced 9.9/9.8/9.7 qualifies; averages of 9.9 reject the enhanced tier', () => {
        const p = [...full];
        p[8] = 9.3;
        p[9] = 9.7;
        expect(evaluateSignalSeekerOffQualification('under', 8, p, 1000, 1000, standardGate).state).toBe('ready');
        const q = [...full];
        q[7] = 9.9;
        q[8] = 9.8;
        q[9] = 9.7;
        expect(evaluateSignalSeekerOffQualification('under', 7, q, 1000, 1000, enhancedGate).state).toBe('ready');
        const r = [...full];
        r[0] = 9.9;
        r[1] = 9.9;
        r[2] = 9.9; // enhanced mean 9.9 > 9.8 — rejected even though standard would qualify
        expect(evaluateSignalSeekerOffQualification('over', 2, r, 1000, 1000, enhancedGate).state).toBe('blocked');
        expect(evaluateSignalSeekerOffQualification('over', 1, r, 1000, 1000, standardGate).state).toBe('ready');
    });

    it('§8.4 — the losing-digit set follows the ACTUAL configured barrier, never a hardcoded list', () => {
        const p = [...full];
        p[5] = 20; // only digit 5 inflated
        // Under 5: losing digits 5..9 → mean (20+10+10+10+10)/5 = 12 > 10 — blocked.
        expect(evaluateSignalSeekerOffQualification('under', 5, p, 1000, 1000, standardGate).state).toBe('blocked');
        // Under 6: losing digits 6..9 → mean 10 — ready (digit 5 is a WINNING digit now).
        expect(evaluateSignalSeekerOffQualification('under', 6, p, 1000, 1000, standardGate).state).toBe('ready');
    });

    it('stale/short windows NEVER qualify (no stale-data purchases)', () => {
        expect(evaluateSignalSeekerOffQualification('over', 1, full, 999, 1000, standardGate).state).toBe('waiting');
        expect(evaluateSignalSeekerOffQualification('over', 1, null, 0, 1000, standardGate).state).toBe('waiting');
    });

    it('§8.2 — the tier gate resolver maps the saved thresholds (per series) to gates', () => {
        const thresholds: SignalSeekerOffThresholds = {
            standardAverageMax: 10.5,
            enhancedAverageMax: 10.25,
            enhancedDigitCap: 11,
        };
        expect(signalSeekerOffGateFor('standard', thresholds)).toEqual({ averageMax: 10.5, digitCap: null });
        expect(signalSeekerOffGateFor('enhanced', thresholds)).toEqual({ averageMax: 10.25, digitCap: 11 });
    });
});

describe('deterministic Stage 1 selection (§8.3)', () => {
    const candidate = (over: Partial<SignalSeekerOffStage1Candidate>): SignalSeekerOffStage1Candidate => ({
        series: 'A',
        tier: 'standard',
        side: 'over',
        barrier: 1,
        average: 10,
        market: 'A',
        ...over,
    });

    it('prefers the ENHANCED tier whenever any enhanced candidate qualifies (§8.3.2)', () => {
        const qualified = [
            candidate({ series: 'A', tier: 'standard', average: 5.0 }), // lower average, but standard
            candidate({ series: 'B', tier: 'enhanced', average: 9.7, side: 'under', barrier: 7 }),
        ];
        const winner = selectSignalSeekerOffStage1(qualified, ['A', 'B'], null);
        expect(winner?.tier).toBe('enhanced');
        expect(winner?.series).toBe('B');
    });

    it('within a tier picks the LOWEST unrounded average (§8.3.3)', () => {
        const qualified = [
            candidate({ market: 'A', average: 9.5 }),
            candidate({ market: 'B', average: 8.2 }),
            candidate({ market: 'C', average: 8.2000001 }),
        ];
        expect(selectSignalSeekerOffStage1(qualified, ['A', 'B', 'C'], null)?.market).toBe('B');
    });

    it('exact ties resolve by cyclic market order beginning AFTER the last purchased market', () => {
        const qualified = [
            candidate({ market: 'A', average: 9.5 }),
            candidate({ market: 'B', average: 9.5 }),
            candidate({ market: 'C', average: 9.5 }),
        ];
        expect(selectSignalSeekerOffStage1(qualified, ['A', 'B', 'C'], 'B')?.market).toBe('C');
        expect(selectSignalSeekerOffStage1(qualified, ['A', 'B', 'C'], 'C')?.market).toBe('A');
        expect(selectSignalSeekerOffStage1(qualified, ['A', 'B', 'C'], null)?.market).toBe('A'); // no record: natural order
    });

    it('a same-market tie prefers Series A before B (§8.3.3)', () => {
        const qualified = [
            candidate({ series: 'B', side: 'under', barrier: 8, average: 9.5 }),
            candidate({ series: 'A', average: 9.5 }),
        ];
        expect(selectSignalSeekerOffStage1(qualified, ['A'], 'A')?.series).toBe('A');
    });

    it('returns null for an empty qualified list — never a fallback candidate', () => {
        expect(selectSignalSeekerOffStage1([], ['A', 'B'], null)).toBeNull();
    });
});

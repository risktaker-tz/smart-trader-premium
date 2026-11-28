// Digit Trading Automation — pure engine acceptance tests (master spec §19).
import {
    DTA_BARRIER_RANGE,
    DTA_DEFAULT_SEQUENCE,
    DTA_RECOVERY_SIDE_OPTIONS,
    clampDtaBarrier,
    computeEvenOddDominance,
    computeRiseFallDominance,
    createDtaSequenceEntryId,
    evaluateEvenOddEntry,
    evaluateRiseFallEntry,
    isDtaRecoverySideValidForMethod,
    normalizeDtaRecoveryMethod,
    normalizeDtaRecoverySide,
    normalizeDtaSequence,
    resolveNextDtaSequenceIndex,
    type DtaSequenceEntry,
} from '../digit-trading-automation-engine';

const entry = (id: string, kind: DtaSequenceEntry['kind'], barrier: number): DtaSequenceEntry => ({
    id,
    kind,
    barrier,
});

describe('Digit Trading Automation engine — default sequence', () => {
    it('loads the exact default six-contract sequence in order', () => {
        expect(DTA_DEFAULT_SEQUENCE.map(e => `${e.kind} ${e.barrier}`)).toEqual([
            'differs 9',
            'under 9',
            'under 8',
            'differs 0',
            'over 0',
            'over 1',
        ]);
    });

    it('normalizes an empty/invalid stored sequence back to the default six', () => {
        expect(normalizeDtaSequence(undefined)).toHaveLength(6);
        expect(normalizeDtaSequence([])).toHaveLength(6);
        expect(normalizeDtaSequence('junk')).toHaveLength(6);
        expect(normalizeDtaSequence([null, 42]).map(e => e.id)).toEqual(DTA_DEFAULT_SEQUENCE.map(e => e.id));
    });

    it('keeps stable ids and sanitizes invalid kinds/barriers', () => {
        const normalized = normalizeDtaSequence([
            { id: 'a', kind: 'differs', barrier: 12 },
            { id: 'b', kind: 'over', barrier: 9 },
            { id: '', kind: 'nonsense', barrier: 3 },
            { id: 'd', kind: 'under', barrier: 0 },
        ]);
        expect(normalized[0]).toEqual({ id: 'a', kind: 'differs', barrier: 9 });
        expect(normalized[1]).toEqual({ id: 'b', kind: 'over', barrier: 8 });
        // Invalid-kind entries are dropped entirely — never guessed.
        expect(normalized).toHaveLength(3);
        expect(normalized[2]).toEqual({ id: 'd', kind: 'under', barrier: 1 });
    });

    it('preserves a deliberate one-entry sequence (minimum length one)', () => {
        const single = [{ id: 'only', kind: 'matches' as const, barrier: 5 }];
        expect(normalizeDtaSequence(single)).toEqual(single);
    });

    it('generates unique stable ids for repeated identical contracts', () => {
        const first = createDtaSequenceEntryId();
        const second = createDtaSequenceEntryId();
        expect(first).not.toBe(second);
    });

    it('validates barriers against the real digit-contract ranges', () => {
        expect(DTA_BARRIER_RANGE.matches).toEqual({ min: 0, max: 9 });
        expect(DTA_BARRIER_RANGE.differs).toEqual({ min: 0, max: 9 });
        expect(DTA_BARRIER_RANGE.over).toEqual({ min: 0, max: 8 });
        expect(DTA_BARRIER_RANGE.under).toEqual({ min: 1, max: 9 });
        expect(clampDtaBarrier('over', 9)).toBe(8);
        expect(clampDtaBarrier('under', 0)).toBe(1);
        expect(clampDtaBarrier('matches', 5)).toBe(5);
    });
});

describe('Digit Trading Automation engine — sequence-position resolution', () => {
    const sequence = [entry('1', 'differs', 9), entry('2', 'under', 9), entry('3', 'over', 1)];

    it('advances to the next entry after a win', () => {
        expect(resolveNextDtaSequenceIndex(sequence, '1', 0)).toBe(1);
    });

    it('wraps the final entry to the first', () => {
        expect(resolveNextDtaSequenceIndex(sequence, '3', 2)).toBe(0);
    });

    it('resolves by stable id even after a mid-run reorder', () => {
        const reordered = [entry('3', 'over', 1), entry('1', 'differs', 9), entry('2', 'under', 9)];
        expect(resolveNextDtaSequenceIndex(reordered, '1', 0)).toBe(2);
    });

    it('never executes a deleted entry — collapses to the fallback position', () => {
        const shrunken = [entry('3', 'over', 1), entry('2', 'under', 9)];
        expect(resolveNextDtaSequenceIndex(shrunken, '1', 0)).toBe(1);
    });
});

describe('Digit Trading Automation engine — Even/Odd dominance + breakout', () => {
    it('detects Even dominance with three consecutive Odds then an Even breakout', () => {
        // window: mostly even, then O O O E (breakout at the last digit)
        const digits = [0, 2, 4, 2, 6, 8, 0, 2, 4, 6, 1, 3, 5, 2];
        const evaluation = evaluateEvenOddEntry(digits, 'even');
        expect(evaluation.dominantOk).toBe(true);
        expect(evaluation.consecutiveOpposite).toBe(3);
        expect(evaluation.breakout).toBe(true);
        expect(evaluation.ready).toBe(true);
    });

    it('does not qualify with only two opposite digits (Odd O O E fails for Even)', () => {
        const digits = [2, 1, 3, 2];
        const evaluation = evaluateEvenOddEntry(digits, 'even');
        expect(evaluation.consecutiveOpposite).toBe(2);
        expect(evaluation.ready).toBe(false);
    });

    it('treats a tied major distribution as having no dominant side', () => {
        expect(computeEvenOddDominance([1, 2, 3, 4]).dominant).toBeNull();
        const digits = [2, 1, 3, 4];
        expect(evaluateEvenOddEntry(digits, 'even').ready).toBe(false);
        expect(evaluateEvenOddEntry(digits, 'odd').ready).toBe(false);
    });

    it('qualifies the Odd side after three Evens and an Odd when Odd dominates', () => {
        const digits = [1, 3, 5, 7, 9, 1, 3, 5, 2, 4, 6, 3];
        const evaluation = evaluateEvenOddEntry(digits, 'odd');
        expect(evaluation.dominant).toBe('odd');
        expect(evaluation.ready).toBe(true);
    });

    it('loses qualification when the breakout tick is not the latest digit', () => {
        const digits = [2, 1, 3, 5, 1]; // breakout was the 5, then another odd arrived
        const evaluation = evaluateEvenOddEntry(digits, 'even');
        expect(evaluation.breakout).toBe(false);
        expect(evaluation.ready).toBe(false);
    });
});

describe('Digit Trading Automation engine — Rise/Fall dominance + breakout', () => {
    it('qualifies Rise after Rise dominance, three Falls and a Rise tick', () => {
        // 12 rises early → rise dominance; then fall,fall,fall,rise at the end
        const quotes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 12.5, 12, 11.5, 11, 11.2];
        const evaluation = evaluateRiseFallEntry(quotes, 'rise');
        expect(evaluation.dominant).toBe('rise');
        expect(evaluation.consecutiveOpposite).toBe(4);
        expect(evaluation.breakout).toBe(true);
        expect(evaluation.ready).toBe(true);
    });

    it('qualifies Fall after Fall dominance, three Risks and a Fall tick', () => {
        const quotes = [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1.5, 2, 2.5, 3, 2.8];
        const evaluation = evaluateRiseFallEntry(quotes, 'fall');
        expect(evaluation.dominant).toBe('fall');
        expect(evaluation.ready).toBe(true);
    });

    it('treats two opposite ticks as not qualifying', () => {
        const quotes = [1, 2, 3, 4, 3.5, 3.2, 3.4]; // only 2 consecutive falls then a rise
        expect(evaluateRiseFallEntry(quotes, 'rise').ready).toBe(false);
    });

    it('treats a tied Rise/Fall distribution as having no dominant side', () => {
        expect(computeRiseFallDominance([1, 2, 1]).dominant).toBeNull();
    });

    it('breaks a consecutive run on an unchanged tick', () => {
        const quotes = [5, 4.5, 4, 3.5, 3, 3, 3.1]; // fall,fall,fall,equal,rise → run broken
        expect(evaluateRiseFallEntry(quotes, 'rise').consecutiveOpposite).toBe(0);
    });
});

describe('Digit Trading Automation engine — recovery config normalization', () => {
    it('defaults the recovery method to Rise/Fall', () => {
        expect(normalizeDtaRecoveryMethod(undefined)).toBe('rise_fall');
        expect(normalizeDtaRecoveryMethod('even_odd')).toBe('even_odd');
    });

    it('never allows a cross-family or missing side — always explicit', () => {
        expect(normalizeDtaRecoverySide('rise_fall', 'even')).toBe('rise');
        expect(normalizeDtaRecoverySide('even_odd', 'rise')).toBe('even');
        expect(normalizeDtaRecoverySide('rise_fall', 'fall')).toBe('fall');
        expect(isDtaRecoverySideValidForMethod('even_odd', 'odd')).toBe(true);
        expect(DTA_RECOVERY_SIDE_OPTIONS.rise_fall).toHaveLength(2);
        expect(DTA_RECOVERY_SIDE_OPTIONS.even_odd).toHaveLength(2);
    });
});

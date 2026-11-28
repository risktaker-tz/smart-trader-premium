import type { APDPattern, APDPredictionTarget, APDResolvedTarget } from '../../types';
import { DigitTrendEngine } from '../engine';
import {
    evaluateTrendEntry,
    filterTrendEligiblePatterns,
    NO_TREND_COMPATIBLE_ENTRY,
    selectUserEligibleTrend,
} from '../selection';

const target = (kind: APDPredictionTarget['kind'], barrier?: number): APDPredictionTarget => ({
    id: `${kind}:${barrier ?? 'rank'}`,
    enabled: true,
    kind,
    barrier,
    moneyManagement: {
        enabled: false,
        type: 'none',
        parameter: 1,
        activationTrigger: 'loss',
        activationCount: 1,
        cwrRecoveryMode: 'martingale',
        cwrRecoveryParameter: 2,
    },
});

const snapshotFor = (digits: number[]) => {
    const engine = new DigitTrendEngine({ historySize: 120 });
    return engine.seed(digits.map((digit, index) => ({ digit, epoch: 1_000 + index, price: 100 + digit / 100 })));
};

const patternFor = (resolvedTarget: APDResolvedTarget): APDPattern => ({
    id: `pattern:${resolvedTarget.targetId}`,
    market: 'R_10',
    targetId: resolvedTarget.targetId,
    target: resolvedTarget,
    context: [8],
    trigger: 8,
    sampleSize: 100,
    hitRate: 0.8,
    recentHitRate: 0.8,
    baselineRate: 0.5,
    confidence: 0.8,
    lowerConfidenceBound: 0.7,
    expectedRunLength: 4,
    allowedRounds: 1,
    state: 'armed',
    createdAtTick: 1,
    lastValidatedAtTick: 1,
    version: 1,
    distribution: Array(10).fill(0.1),
});

describe('selectUserEligibleTrend', () => {
    it('never selects an observed direction that the user disabled', () => {
        const snapshot = snapshotFor([...Array(20).fill(1), ...Array(30).fill(8)]);

        const selection = selectUserEligibleTrend(snapshot, [target('under', 7)]);

        expect(snapshot.overUnder.direction).toBe('over');
        expect(selection).toEqual({ state: null, reason: NO_TREND_COMPATIBLE_ENTRY });
    });

    it('selects only the explicitly enabled fixed Differs barrier', () => {
        const digits = [...Array(20).fill(3), ...Array(40).fill(7)];
        const snapshot = snapshotFor(digits);

        const selection = selectUserEligibleTrend(snapshot, [target('differs', 3)]);

        expect(selection.state).toEqual(snapshot.differsByDigit[3]);
        expect(selection.state).not.toEqual(snapshot.differsByDigit[7]);
    });

    it('allows a rank-based Differs target to compare all digit states deterministically', () => {
        const snapshot = snapshotFor([...Array(20).fill(3), ...Array(40).fill(7)]);

        const first = selectUserEligibleTrend(snapshot, [target('differs')]);
        const second = selectUserEligibleTrend(snapshot, [target('differs')]);

        expect(first.reason).toBe('eligible');
        expect(second).toEqual(first);
    });
});

describe('evaluateTrendEntry', () => {
    it('allows only a current target aligned with mature cross-horizon evidence', () => {
        const snapshot = snapshotFor(Array(120).fill(8));

        expect(
            evaluateTrendEntry(snapshot, { targetId: 'over:3', kind: 'over', barrier: 3, label: 'Over 3' })
        ).toMatchObject({ allowed: true, reason: 'trend-aligned' });
        expect(
            evaluateTrendEntry(snapshot, { targetId: 'under:6', kind: 'under', barrier: 6, label: 'Under 6' })
        ).toMatchObject({ allowed: false, reason: 'user-pattern-countertrend' });
    });

    it('fails closed during consolidation instead of guessing an entry', () => {
        const snapshot = snapshotFor(Array.from({ length: 120 }, (_, index) => (index % 2 === 0 ? 8 : 1)));

        expect(
            evaluateTrendEntry(snapshot, { targetId: 'over:3', kind: 'over', barrier: 3, label: 'Over 3' })
        ).toMatchObject({ allowed: false, reason: 'consolidating' });
    });

    it('rejects an explicit user countertrend target while keeping the configured target unchanged', () => {
        const snapshot = new DigitTrendEngine({ historySize: 1_000 }).seed(
            [...Array(960).fill(1), ...Array(40).fill(8)].map((digit, index) => ({
                digit,
                epoch: 1_000 + index,
                price: 100 + digit / 100,
            }))
        );

        expect(
            evaluateTrendEntry(snapshot, { targetId: 'over:3', kind: 'over', barrier: 3, label: 'Over 3' })
        ).toMatchObject({ allowed: false, reason: 'user-pattern-countertrend' });
    });

    it('waits for a current entry pattern instead of trading broad direction alone', () => {
        const snapshot = new DigitTrendEngine({ historySize: 1_000 }).seed(
            [...Array(600).fill(8), ...Array.from({ length: 400 }, (_, index) => (index % 2 === 0 ? 8 : 1))].map(
                (digit, index) => ({ digit, epoch: 1_000 + index, price: 100 + digit / 100 })
            )
        );

        expect(
            evaluateTrendEntry(snapshot, { targetId: 'over:3', kind: 'over', barrier: 3, label: 'Over 3' })
        ).toMatchObject({ allowed: false, reason: 'entry-pattern-pending' });
    });

    it('removes a previously armed pattern as soon as the accepted regime supports the opposite direction', () => {
        const snapshot = snapshotFor(Array(120).fill(1));
        const staleOver = patternFor({ targetId: 'over:3', kind: 'over', barrier: 3, label: 'Over 3' });
        const currentUnder = patternFor({ targetId: 'under:6', kind: 'under', barrier: 6, label: 'Under 6' });

        expect(filterTrendEligiblePatterns(snapshot, [staleOver, currentUnder])).toEqual([currentUnder]);
    });
});

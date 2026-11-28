/**
 * Tests for the Step Index Hedging Automation engine — the pure evaluation
 * core behind the standalone Step Index Hedging Automation card (Rise/Fall
 * contract view).
 *
 * Coverage mirrors the feature spec:
 *   - confirmation histogram percentages are byte-identical to the Rise/Fall
 *     Histogram card's CONFIRMATION formula (window movements = window + 1
 *     quotes; RISE/FALL/EQUAL always sum to exactly 100) and are only ever
 *     computed over the FULL configured window (no shorter-window substitute)
 *   - the signal state machine walks the FULLY CONFIGURABLE confirmation
 *     sequence: threshold reached (never executes by itself) → any order of
 *     decline (one strict downward movement) and retest (back at/above the
 *     threshold) steps, each with its own repeat count → the armed edge
 *     fires exactly once per completed sequence and a reset requires a
 *     fresh complete sequence. The default [threshold, decline] is the
 *     original one-decline strategy — every original behavior is preserved
 *     (backward compatibility)
 *   - qualification is order-agnostic and side-agnostic: hedging tracks the
 *     dominant side (either RISE or FALL reaching the threshold, whichever is
 *     higher, including side flips), one-sided mode tracks ONLY the user's
 *     chosen side
 *   - trend filter — THE FILTERS GATE THE WALK (filter first, confirmation
 *     second): a failing-filter observation freezes the machine (no
 *     threshold credit, no step completion, no momentum unlock, no arm —
 *     an unfiltered/consolidating market is ignored towards the next step),
 *     so the armed edge can only fire on the observation that completed the
 *     sequence under a passing filter; hedging default accepts a clear
 *     trend in EITHER direction; one-sided trading can require the exact
 *     direction; the filter is disable-able; neutral/unknown trends never
 *     pass while enabled
 *   - Bollinger Band filter (Advanced Candle Master configuration, OFF by
 *     default): bands from the lab's Advanced-Candle-Master-compatible
 *     calculation (period 10, deviation 0.900, applied to close, own 1m
 *     timeframe — all editable); strict breakout classification (last closed
 *     candle's close ABOVE the upper band = bullish, BELOW the lower band =
 *     bearish, between the bands = neutral); the gate requires MA+BB
 *     agreement when the MA filter is on and works independently when it is
 *     off; a missing BB reading fails closed
 *   - execution-cycle policy (the ONLY automation policy on top of the
 *     application-wide money management, which is reused untouched): a
 *     win/break-even settlement is over; a losing settlement runs the
 *     signal's remaining immediate trades first, then the configured
 *     immediate recovery attempts — all on the SAME market; after the
 *     configured limits settle the cycle is over and a fresh qualifying
 *     signal is required; the limits are never exceeded
 *   - ranking: highest qualifying percentage first, execution-ready markets
 *     above fired-signal/ in-sequence markets, deterministic tiebreak
 *   - the signal-definition key (threshold / sequence / mode / side) whose
 *     change invalidates every machine so qualification updates dynamically
 *   - settings normalization: defaults (master OFF, auto-execute OFF —
 *     monitor-only, hedging mode, 73%, default one-decline sequence, 5m
 *     trend, MA 14), clamps, invalid stored values, sequence sanitization
 *   - persistence round-trip through loadAllConfigs
 */
jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { loadAllConfigs } from '../digit-trading-engine';
import {
    advanceStepIndexMarketSignal,
    computeRiseFallPercentages,
    createDefaultStepIndexHedgingSettings,
    createDefaultStepIndexSequence,
    createStepIndexCycleLockRegistry,
    createStepIndexMarketRuntime,
    describeStepIndexHedgingSettings,
    describeStepIndexSequence,
    enterStepIndexPostExecutionLock,
    evaluateStepIndexBollingerFilter,
    evaluateStepIndexTrend,
    groupStepIndexSequenceSteps,
    isStepIndexSequenceComplete,
    normalizeStepIndexHedgingSettings,
    normalizeStepIndexSequence,
    rankStepIndexMarkets,
    resetStepIndexMarketRuntime,
    resolveQualifyingObservation,
    resolveStepIndexCycleDecision,
    STEP_INDEX_BB_APPLIED_PRICE_OPTIONS,
    STEP_INDEX_BB_LOWER_BAND_REFERENCE_OPTIONS,
    STEP_INDEX_BB_UPPER_BAND_REFERENCE_OPTIONS,
    STEP_INDEX_SEQUENCE_MAX_STEPS,
    STEP_INDEX_TREND_TIMEFRAME_OPTIONS,
    stepIndexBollingerCandleCount,
    stepIndexSignalSettingsKey,
    stepIndexTrendAllows,
    stepIndexTrendCandleCount,
    type TStepIndexMarketRow,
    type TStepIndexMarketRuntime,
    type TStepIndexSequenceStep,
} from '../step-index-hedging-engine';
import type { CandleData } from '../trend-scanner-utils';

const settings = (overrides: Partial<ReturnType<typeof createDefaultStepIndexHedgingSettings>> = {}) => ({
    ...createDefaultStepIndexHedgingSettings(),
    ...overrides,
});

const histogramOf = (percent: number) => ({
    sampleSize: 10,
    risePercent: percent,
    fallPercent: 100 - percent,
    equalPercent: 0,
});

// The signal-machine fixtures exercise the threshold boundary at 70 — the
// user's documented example sequences. The DEFAULT threshold (73%) is
// asserted separately in the defaults/describe/round-trip tests.
const settingsAt70 = (overrides: Partial<ReturnType<typeof createDefaultStepIndexHedgingSettings>> = {}) =>
    settings({ thresholdPercent: 70, ...overrides });

// ── computeRiseFallPercentages ──────────────────────────────────────────

describe('computeRiseFallPercentages', () => {
    it('classifies consecutive-quote movements exactly like the histogram card', () => {
        // 5 quotes → 4 movements: up, up, down, flat.
        const histogram = computeRiseFallPercentages([1, 2, 3, 2, 2], 4);
        expect(histogram).not.toBeNull();
        expect(histogram!.sampleSize).toBe(4);
        expect(histogram!.risePercent).toBeCloseTo(50, 10);
        expect(histogram!.fallPercent).toBeCloseTo(25, 10);
        expect(histogram!.equalPercent).toBeCloseTo(25, 10);
        expect(histogram!.risePercent + histogram!.fallPercent + histogram!.equalPercent).toBeCloseTo(100, 10);
    });

    it('uses exactly window + 1 quotes (the full configured window)', () => {
        // Window 3 over 10 quotes — only the LAST 4 quotes may count.
        const histogram = computeRiseFallPercentages([9, 9, 9, 9, 9, 9, 1, 2, 3, 4], 3);
        expect(histogram).not.toBeNull();
        expect(histogram!.sampleSize).toBe(3);
        expect(histogram!.risePercent).toBeCloseTo(100, 10);
    });

    it('returns null until the full window is buffered (no shorter substitute)', () => {
        expect(computeRiseFallPercentages([1, 2, 3], 10)).toBeNull();
    });

    it('returns null for invalid windows or insufficient data', () => {
        expect(computeRiseFallPercentages([], 5)).toBeNull();
        expect(computeRiseFallPercentages([1], 5)).toBeNull();
        expect(computeRiseFallPercentages([1, 2, 3], 0)).toBeNull();
        expect(computeRiseFallPercentages([1, 2, 3], NaN)).toBeNull();
    });
});

// ── resolveQualifyingObservation ────────────────────────────────────────

describe('resolveQualifyingObservation', () => {
    const histogram = { sampleSize: 10, risePercent: 62, fallPercent: 38, equalPercent: 0 };

    it('hedging tracks the dominant side (either rise or fall)', () => {
        expect(resolveQualifyingObservation(histogram, settings()).side).toBe('rise');
        expect(
            resolveQualifyingObservation(
                { sampleSize: 10, risePercent: 30, fallPercent: 70, equalPercent: 0 },
                settings()
            ).side
        ).toBe('fall');
    });

    it('one-sided tracks ONLY the chosen side', () => {
        const oneSided = settings({ executionMode: 'one_sided', side: 'fall' });
        expect(resolveQualifyingObservation(histogram, oneSided)).toEqual({ side: 'fall', percent: 38 });
        const riseSide = settings({ executionMode: 'one_sided', side: 'rise' });
        expect(resolveQualifyingObservation(histogram, riseSide)).toEqual({ side: 'rise', percent: 62 });
    });
});

// ── Confirmation sequence normalization ─────────────────────────────────

describe('normalizeStepIndexSequence', () => {
    it('defaults to the original one-decline strategy', () => {
        expect(createDefaultStepIndexSequence()).toEqual(['threshold', 'decline']);
        expect(normalizeStepIndexSequence(undefined)).toEqual(['threshold', 'decline']);
        expect(normalizeStepIndexSequence(null)).toEqual(['threshold', 'decline']);
        expect(normalizeStepIndexSequence('junk')).toEqual(['threshold', 'decline']);
        expect(normalizeStepIndexSequence([])).toEqual(['threshold', 'decline']);
    });

    it('keeps declines and retests in any valid order', () => {
        expect(normalizeStepIndexSequence(['threshold', 'decline', 'retest'])).toEqual([
            'threshold',
            'decline',
            'retest',
        ]);
        expect(normalizeStepIndexSequence(['threshold', 'retest', 'decline', 'retest'])).toEqual([
            'threshold',
            'retest',
            'decline',
            'retest',
        ]);
        expect(normalizeStepIndexSequence(['threshold', 'decline', 'decline'])).toEqual([
            'threshold',
            'decline',
            'decline',
        ]);
    });

    it('forces the first step to threshold and drops invalid entries', () => {
        expect(normalizeStepIndexSequence(['decline', 'threshold', 'retest'])).toEqual(['threshold', 'retest']);
        expect(normalizeStepIndexSequence(['threshold', 'nonsense', 'decline'])).toEqual(['threshold', 'decline']);
    });

    it('caps the sequence length', () => {
        const long: string[] = ['threshold'];
        for (let index = 0; index < 20; index += 1) long.push(index % 2 ? 'retest' : 'decline');
        expect(normalizeStepIndexSequence(long)).toHaveLength(STEP_INDEX_SEQUENCE_MAX_STEPS);
    });
});

describe('describeStepIndexSequence', () => {
    it('renders a beginner-friendly chain with explicit repeat counts', () => {
        expect(describeStepIndexSequence(['threshold', 'decline'], 73)).toBe('Threshold ≥ 73% → 1 decline');
        expect(describeStepIndexSequence(['threshold', 'decline', 'retest'], 73)).toBe(
            'Threshold ≥ 73% → 1 decline → 1 retest'
        );
        expect(describeStepIndexSequence(['threshold', 'decline', 'decline'], 82.5)).toBe(
            'Threshold ≥ 82.5% → 2 declines'
        );
        expect(describeStepIndexSequence(['threshold', 'decline', 'retest', 'retest', 'retest', 'decline'], 73)).toBe(
            'Threshold ≥ 73% → 1 decline → 3 retests → 1 decline'
        );
        expect(describeStepIndexSequence(['threshold', 'decline', 'retest', 'decline'], 73)).toBe(
            'Threshold ≥ 73% → 1 decline → 1 retest → 1 decline'
        );
    });
});

describe('groupStepIndexSequenceSteps', () => {
    it('groups consecutive identical steps into explicit repeat counts', () => {
        expect(groupStepIndexSequenceSteps(['threshold', 'decline'])).toEqual([
            { type: 'threshold', count: 1, startIndex: 0 },
            { type: 'decline', count: 1, startIndex: 1 },
        ]);
        expect(groupStepIndexSequenceSteps(['threshold', 'decline', 'decline'])).toEqual([
            { type: 'threshold', count: 1, startIndex: 0 },
            { type: 'decline', count: 2, startIndex: 1 },
        ]);
        expect(groupStepIndexSequenceSteps(['threshold', 'decline', 'retest', 'retest', 'retest', 'decline'])).toEqual([
            { type: 'threshold', count: 1, startIndex: 0 },
            { type: 'decline', count: 1, startIndex: 1 },
            { type: 'retest', count: 3, startIndex: 2 },
            { type: 'decline', count: 1, startIndex: 5 },
        ]);
    });

    it('keeps separate same-type runs distinct (order is preserved)', () => {
        const groups = groupStepIndexSequenceSteps(['threshold', 'decline', 'retest', 'decline']);
        expect(groups).toHaveLength(4);
        expect(groups[1]).toEqual({ type: 'decline', count: 1, startIndex: 1 });
        expect(groups[3]).toEqual({ type: 'decline', count: 1, startIndex: 3 });
    });
});

// ── Signal state machine ────────────────────────────────────────────────

describe('advanceStepIndexMarketSignal — default one-decline strategy (backward compatibility)', () => {
    it('reaching the threshold does NOT arm immediately', () => {
        const runtime = createStepIndexMarketRuntime();
        const first = advanceStepIndexMarketSignal(runtime, histogramOf(72), settingsAt70(), true);
        expect(first.thresholdReached).toBe(true);
        expect(first.armed).toBe(false);
        expect(first.runtime.stepIndex).toBe(1);
        expect(first.side).toBe('rise');
    });

    it('keeps waiting while the percentage keeps increasing', () => {
        let runtime = createStepIndexMarketRuntime();
        let last;
        [70, 71.4, 72.8, 75, 80].forEach(percent => {
            last = advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70(), true);
            runtime = last.runtime;
            expect(last.armed).toBe(false);
        });
        expect(last!.runtime.peakPercent).toBe(80);
    });

    it('does not arm on a flat movement (no decline yet)', () => {
        const runtime = advanceStepIndexMarketSignal(
            createStepIndexMarketRuntime(),
            histogramOf(70),
            settingsAt70(),
            true
        ).runtime;
        const flat = advanceStepIndexMarketSignal(runtime, histogramOf(70), settingsAt70(), true);
        expect(flat.armed).toBe(false);
        expect(flat.runtime.stepIndex).toBe(1);
    });

    it('arms on exactly ONE strict decline after the threshold', () => {
        let runtime = createStepIndexMarketRuntime();
        let armedResult: ReturnType<typeof advanceStepIndexMarketSignal> | null = null;
        [70, 74.2, 73.5, 73].forEach(percent => {
            const result = advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70(), true);
            runtime = result.runtime;
            if (result.armed) armedResult = result;
        });
        expect(armedResult).not.toBeNull();
        expect(armedResult!.armed).toBe(true);
        expect(armedResult!.percent).toBe(73.5);
        expect(armedResult!.side).toBe('rise');
        expect(runtime.signaled).toBe(true);
    });

    it('arms only once per sequence — the edge does not repeat', () => {
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number) =>
            advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70(), true);
        runtime = fire(70).runtime;
        runtime = fire(71).runtime;
        const armed = fire(70.5);
        runtime = armed.runtime;
        expect(armed.armed).toBe(true);
        const later = fire(70);
        expect(later.armed).toBe(false);
        expect(later.runtime.signaled).toBe(true);
    });

    it('after a reset the next execution needs a fresh threshold → decline sequence', () => {
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number) =>
            advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70(), true);
        runtime = fire(70).runtime;
        const armed = fire(69);
        runtime = armed.runtime;
        expect(armed.armed).toBe(true);
        // Consume (auto-execute) → reset.
        runtime = resetStepIndexMarketRuntime();
        // Still above 70? No — 69 is below the 70 threshold, so a NEW
        // threshold crossing is required before any further decline matters.
        const below = fire(69.5);
        runtime = below.runtime;
        expect(below.armed).toBe(false);
        expect(below.thresholdReached).toBe(false);
        const crossed = fire(70.4);
        runtime = crossed.runtime;
        expect(crossed.armed).toBe(false);
        expect(crossed.thresholdReached).toBe(true);
        const second = fire(71);
        runtime = second.runtime;
        expect(second.armed).toBe(false);
        const third = fire(70.6);
        expect(third.armed).toBe(true);
    });

    it('a decline below the threshold itself completes the one-decline wait', () => {
        const runtime = advanceStepIndexMarketSignal(
            createStepIndexMarketRuntime(),
            histogramOf(72),
            settingsAt70(),
            true
        ).runtime;
        const collapse = advanceStepIndexMarketSignal(runtime, histogramOf(58), settingsAt70(), true);
        expect(collapse.armed).toBe(true);
        expect(collapse.percent).toBe(58);
    });

    it('one-sided mode ignores the opposite side entirely', () => {
        const oneSided = settingsAt70({ executionMode: 'one_sided', side: 'rise' });
        // FALL at 60% — irrelevant for a Rise-only trader: no qualification.
        const fallDominant = advanceStepIndexMarketSignal(
            createStepIndexMarketRuntime(),
            histogramOf(40),
            oneSided,
            true
        );
        expect(fallDominant.thresholdReached).toBe(false);
        expect(fallDominant.side).toBe('rise');
        expect(fallDominant.percent).toBe(40);
    });

    it('one-sided mode tracks only the chosen side through threshold and decline', () => {
        const oneSided = settingsAt70({ executionMode: 'one_sided', side: 'fall' });
        let runtime = createStepIndexMarketRuntime();
        const fire = (fallPercent: number) =>
            advanceStepIndexMarketSignal(
                runtime,
                { ...histogramOf(100 - fallPercent), risePercent: 100 - fallPercent, fallPercent },
                oneSided,
                true
            );
        runtime = fire(70).runtime;
        expect(runtime.stepIndex).toBe(1);
        runtime = fire(75).runtime;
        const declined = fire(71.5);
        expect(declined.armed).toBe(true);
        expect(declined.side).toBe('fall');
        expect(declined.percent).toBe(71.5);
    });

    it('hedging re-keys to the dominant side without restarting the decline wait', () => {
        let runtime = createStepIndexMarketRuntime();
        const fire = (risePercent: number, fallPercent: number) =>
            advanceStepIndexMarketSignal(
                runtime,
                { sampleSize: 10, risePercent, fallPercent, equalPercent: 0 },
                settingsAt70(),
                true
            );
        runtime = fire(70, 30).runtime; // rise qualifies
        expect(runtime.side).toBe('rise');
        runtime = fire(65, 76).runtime; // fall takes over while rise declines
        expect(runtime.side).toBe('fall');
        // Max went 70 → 76 (an increase) — still waiting.
        const stillRising = fire(60, 78);
        runtime = stillRising.runtime;
        expect(stillRising.armed).toBe(false);
        // Max 78 → 75 — the first decline of the qualifying percentage.
        const armed = fire(67, 75);
        expect(armed.armed).toBe(true);
        expect(armed.side).toBe('fall');
    });

    it('the filters gate the WALK — a failing-filter observation freezes the machine (no progression, no arm)', () => {
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number, trendPassed: boolean) =>
            advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70(), trendPassed);
        // Unfiltered below the threshold: no threshold credit.
        runtime = fire(65, false).runtime;
        expect(runtime.stepIndex).toBe(0);
        // Threshold reached while filtered.
        runtime = fire(71, true).runtime;
        expect(runtime.stepIndex).toBe(1);
        // A failing-filter observation FREEZES: the decline does NOT complete
        // while the filter fails — the machine holds at the threshold step.
        const frozen = fire(65, false);
        runtime = frozen.runtime;
        expect(frozen.armed).toBe(false);
        expect(frozen.thresholdReached).toBe(true); // display keeps the reached step
        expect(runtime.stepIndex).toBe(1);
        expect(isStepIndexSequenceComplete(runtime, settingsAt70())).toBe(false);
        // Filter passes again → the walk resumes from the last FILTERED
        // baseline: the decline completes and the arm fires on exactly that
        // observation (never later on a moved-on premise).
        const resumed = fire(65, true);
        runtime = resumed.runtime;
        expect(resumed.armed).toBe(true);
        // histogramOf(65): rise 65% vs fall 35% — the dominant side is RISE.
        expect(resumed.side).toBe('rise');
        expect(resumed.percent).toBe(65);
    });

    it('a completed machine can never arm on a later passing-filter tick — completion itself requires the filter', () => {
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number, trendPassed: boolean) =>
            advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70(), trendPassed);
        runtime = fire(71, true).runtime; // threshold
        runtime = fire(65, true).runtime; // decline completes AND arms under the filter
        expect(isStepIndexSequenceComplete(runtime, settingsAt70())).toBe(true);
        // The monitor-only latch — the armed edge already fired (signaled).
        // Later observations (any trend, any percentage) never re-arm.
        const later = fire(95, true);
        expect(later.armed).toBe(false);
        const laterUnfiltered = fire(95, false);
        expect(laterUnfiltered.armed).toBe(false);
    });

    it('the momentum unlock is filter-gated — a locked market never releases on a failing-filter observation', () => {
        let runtime = enterStepIndexPostExecutionLock();
        const fire = (percent: number, trendPassed: boolean) =>
            advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70({ secondThresholdPercent: 83 }), trendPassed);
        // Momentum reach (83%) while the filter FAILS: the market stays locked.
        const blocked = fire(85, false);
        let current = blocked.runtime;
        expect(blocked.armed).toBe(false);
        expect(current.cycleLocked).toBe(true);
        expect(current.stepIndex).toBe(0);
        // Same reach under a passing filter: the momentum path unlocks and
        // credits the threshold step.
        current = fire(85, true).runtime;
        expect(current.cycleLocked).toBe(false);
        expect(current.momentumPath).toBe(true);
        expect(current.stepIndex).toBe(1);
        // The fresh-cycle release (drop below the threshold) is filter-gated
        // the same way.
        runtime = enterStepIndexPostExecutionLock();
        const blockedFresh = fire(60, false);
        runtime = blockedFresh.runtime;
        expect(runtime.cycleLocked).toBe(true);
        const releasedFresh = fire(60, true);
        runtime = releasedFresh.runtime;
        expect(runtime.cycleLocked).toBe(false);
        expect(runtime.stepIndex).toBe(0);
    });

    it('ignores null observations', () => {
        const runtime = createStepIndexMarketRuntime();
        const result = advanceStepIndexMarketSignal(runtime, null, settingsAt70(), true);
        expect(result.armed).toBe(false);
        expect(result.thresholdReached).toBe(false);
        expect(result.runtime).toBe(runtime);
    });
});

describe('advanceStepIndexMarketSignal — configurable sequences', () => {
    it('a threshold-only sequence arms on the threshold itself (explicit user choice)', () => {
        const immediate = settingsAt70({ sequenceSteps: ['threshold'] });
        const result = advanceStepIndexMarketSignal(createStepIndexMarketRuntime(), histogramOf(70.2), immediate, true);
        expect(result.armed).toBe(true);
        // Below the threshold it still never fires.
        expect(
            advanceStepIndexMarketSignal(createStepIndexMarketRuntime(), histogramOf(69.9), immediate, true).armed
        ).toBe(false);
    });

    it('two declines require TWO strict downward movements', () => {
        const doubleDecline = settingsAt70({ sequenceSteps: ['threshold', 'decline', 'decline'] });
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number) =>
            advanceStepIndexMarketSignal(runtime, histogramOf(percent), doubleDecline, true);
        runtime = fire(75).runtime; // threshold
        expect(runtime.stepIndex).toBe(1);
        runtime = fire(74).runtime; // first decline
        expect(runtime.stepIndex).toBe(2);
        const stillWaiting = fire(74.4); // an increase — second decline pending
        runtime = stillWaiting.runtime;
        expect(stillWaiting.armed).toBe(false);
        expect(runtime.stepIndex).toBe(2);
        const second = fire(73.9); // second decline
        expect(second.armed).toBe(true);
        expect(second.percent).toBe(73.9);
    });

    it('decline → retest waits for the percentage to come back to the threshold', () => {
        const withRetest = settingsAt70({ sequenceSteps: ['threshold', 'decline', 'retest'] });
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number) => advanceStepIndexMarketSignal(runtime, histogramOf(percent), withRetest, true);
        runtime = fire(78).runtime; // threshold
        runtime = fire(77).runtime; // decline
        expect(runtime.stepIndex).toBe(2);
        const below = fire(68); // dropped below the threshold — retest pending
        runtime = below.runtime;
        expect(below.armed).toBe(false);
        expect(runtime.stepIndex).toBe(2);
        const retested = fire(70.1); // back at/above the threshold
        expect(retested.armed).toBe(true);
        expect(retested.percent).toBe(70.1);
    });

    it('a retest completes immediately when the percentage never left the threshold', () => {
        const withRetest = settingsAt70({ sequenceSteps: ['threshold', 'decline', 'retest'] });
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number) => advanceStepIndexMarketSignal(runtime, histogramOf(percent), withRetest, true);
        runtime = fire(80).runtime; // threshold
        runtime = fire(75).runtime; // decline — still above 70
        const retest = fire(75); // flat but still ≥ threshold → retest done
        expect(retest.runtime.stepIndex).toBe(3);
        expect(retest.armed).toBe(true);
    });

    it('mixed sequences execute only after every step completes in order', () => {
        const mixed = settingsAt70({ sequenceSteps: ['threshold', 'decline', 'retest', 'decline'] });
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number) => advanceStepIndexMarketSignal(runtime, histogramOf(percent), mixed, true);
        runtime = fire(85).runtime; // 1: threshold
        expect(runtime.stepIndex).toBe(1);
        runtime = fire(84).runtime; // 2: decline
        expect(runtime.stepIndex).toBe(2);
        runtime = fire(70.5).runtime; // 3: retest (still ≥ threshold)
        expect(runtime.stepIndex).toBe(3);
        const waiting = fire(71); // waiting for the second decline
        runtime = waiting.runtime;
        expect(waiting.armed).toBe(false);
        const final = fire(70.2); // 4: decline
        expect(final.armed).toBe(true);
    });

    it('a rise after a completed decline does not undo sequence progress', () => {
        const doubleDecline = settingsAt70({ sequenceSteps: ['threshold', 'decline', 'decline'] });
        let runtime = createStepIndexMarketRuntime();
        const fire = (percent: number) =>
            advanceStepIndexMarketSignal(runtime, histogramOf(percent), doubleDecline, true);
        runtime = fire(90).runtime;
        runtime = fire(80).runtime; // first decline
        expect(runtime.stepIndex).toBe(2);
        runtime = fire(88).runtime; // rise — progress kept, new baseline
        expect(runtime.stepIndex).toBe(2);
        const second = fire(87);
        expect(second.armed).toBe(true);
    });

    it('a sequence that never crosses the threshold never progresses', () => {
        const mixed = settingsAt70({ sequenceSteps: ['threshold', 'decline', 'retest'] });
        let runtime = createStepIndexMarketRuntime();
        [69.9, 40, 60].forEach(percent => {
            runtime = advanceStepIndexMarketSignal(runtime, histogramOf(percent), mixed, true).runtime;
        });
        expect(runtime.stepIndex).toBe(0);
        expect(isStepIndexSequenceComplete(runtime, mixed)).toBe(false);
    });

    it('isStepIndexSequenceComplete mirrors the configured length', () => {
        const mixed = settingsAt70({ sequenceSteps: ['threshold', 'decline', 'retest'] });
        let runtime = createStepIndexMarketRuntime();
        expect(isStepIndexSequenceComplete(runtime, mixed)).toBe(false);
        runtime = advanceStepIndexMarketSignal(runtime, histogramOf(80), mixed, true).runtime;
        expect(isStepIndexSequenceComplete(runtime, mixed)).toBe(false);
        runtime = advanceStepIndexMarketSignal(runtime, histogramOf(75), mixed, true).runtime;
        expect(isStepIndexSequenceComplete(runtime, mixed)).toBe(false);
        runtime = advanceStepIndexMarketSignal(runtime, histogramOf(74), mixed, true).runtime;
        expect(isStepIndexSequenceComplete(runtime, mixed)).toBe(true);
    });
});

// ── Execution-cycle policy (no invented MM — the application-wide
//    money management is reused untouched; this is only the cycle gate) ──

describe('resolveStepIndexCycleDecision', () => {
    it('a WIN ends the cycle — remaining trades/recoveries never run', () => {
        const decision = resolveStepIndexCycleDecision(5.5, 2, 3);
        expect(decision.continueImmediate).toBe(false);
        expect(decision.attemptRecovery).toBe(false);
        expect(decision.cycleOver).toBe(true);
    });

    it('a break-even settlement ends the cycle without continuation', () => {
        const decision = resolveStepIndexCycleDecision(0, 2, 3);
        expect(decision.continueImmediate).toBe(false);
        expect(decision.attemptRecovery).toBe(false);
        expect(decision.cycleOver).toBe(true);
    });

    it('a LOSS runs the NEXT immediate trade of the signal count first', () => {
        const decision = resolveStepIndexCycleDecision(-4.2, 2, 3);
        expect(decision.continueImmediate).toBe(true);
        expect(decision.attemptRecovery).toBe(false);
        expect(decision.cycleOver).toBe(false);
    });

    it('after the immediate trades are used, a recovery attempt runs', () => {
        const decision = resolveStepIndexCycleDecision(-4.2, 0, 2);
        expect(decision.continueImmediate).toBe(false);
        expect(decision.attemptRecovery).toBe(true);
        expect(decision.cycleOver).toBe(false);
    });

    it('exhausted limits end the cycle — fresh qualifying signal required', () => {
        // A lost recovery never exceeds the configured attempts.
        const afterLastRecovery = resolveStepIndexCycleDecision(-4.2, 0, 0);
        expect(afterLastRecovery.attemptRecovery).toBe(false);
        expect(afterLastRecovery.cycleOver).toBe(true);
        // A won recovery also closes the cycle.
        const wonRecovery = resolveStepIndexCycleDecision(3.1, 0, 0);
        expect(wonRecovery.cycleOver).toBe(true);
    });

    it('the DEFAULT counts (1 trade, 1 recovery) reproduce the original single-recovery policy', () => {
        // Fresh loss with the default counts → exactly one recovery.
        const firstLoss = resolveStepIndexCycleDecision(-4.2, 0, 1);
        expect(firstLoss.attemptRecovery).toBe(true);
        expect(firstLoss.cycleOver).toBe(false);
        // The recovery also lost — no second recovery: cycle over.
        const lostRecovery = resolveStepIndexCycleDecision(-4.2, 0, 0);
        expect(lostRecovery.attemptRecovery).toBe(false);
        expect(lostRecovery.cycleOver).toBe(true);
    });

    it('a fresh cycle (fresh-signal re-entry) gets its own counts', () => {
        // Cycle 1: loss → immediate → recovery → exhausted → cycle over.
        expect(resolveStepIndexCycleDecision(-2, 0, 1).attemptRecovery).toBe(true);
        expect(resolveStepIndexCycleDecision(-2, 0, 0).cycleOver).toBe(true);
        // The next fresh signal re-initializes the counters (the lab does
        // this on consumption) — the counts are available exactly once more.
        expect(resolveStepIndexCycleDecision(-2, 0, 1).attemptRecovery).toBe(true);
    });

    it('0 recovery attempts disables recovery (loss simply waits for a fresh signal)', () => {
        const decision = resolveStepIndexCycleDecision(-4.2, 0, 0);
        expect(decision.attemptRecovery).toBe(false);
        expect(decision.cycleOver).toBe(true);
    });
});

// ── Signal-definition key (dynamic threshold/sequence re-qualification) ──

describe('stepIndexSignalSettingsKey', () => {
    it('changes when the threshold changes (dynamic re-qualification)', () => {
        expect(stepIndexSignalSettingsKey(settings({ thresholdPercent: 73 }))).not.toBe(
            stepIndexSignalSettingsKey(settings({ thresholdPercent: 80 }))
        );
    });

    it('changes when the sequence order or repeat counts change', () => {
        expect(stepIndexSignalSettingsKey(settings({ sequenceSteps: ['threshold', 'decline'] }))).not.toBe(
            stepIndexSignalSettingsKey(settings({ sequenceSteps: ['threshold', 'decline', 'decline'] }))
        );
        expect(stepIndexSignalSettingsKey(settings({ sequenceSteps: ['threshold', 'decline', 'retest'] }))).not.toBe(
            stepIndexSignalSettingsKey(settings({ sequenceSteps: ['threshold', 'retest', 'decline'] }))
        );
    });

    it('changes when the execution mode or side changes', () => {
        expect(stepIndexSignalSettingsKey(settings({ executionMode: 'hedging' }))).not.toBe(
            stepIndexSignalSettingsKey(settings({ executionMode: 'one_sided' }))
        );
        expect(stepIndexSignalSettingsKey(settings({ executionMode: 'one_sided', side: 'rise' }))).not.toBe(
            stepIndexSignalSettingsKey(settings({ executionMode: 'one_sided', side: 'fall' }))
        );
    });

    it('changes when the second (momentum) threshold changes', () => {
        expect(stepIndexSignalSettingsKey(settings({ secondThresholdPercent: 83 }))).not.toBe(
            stepIndexSignalSettingsKey(settings({ secondThresholdPercent: 90 }))
        );
    });

    it('is stable for settings that do not define the signal (trend, markets, toggles)', () => {
        const base = stepIndexSignalSettingsKey(settings());
        expect(stepIndexSignalSettingsKey(settings({ trendEnabled: false }))).toBe(base);
        expect(stepIndexSignalSettingsKey(settings({ trendMaPeriod: 50 }))).toBe(base);
        expect(stepIndexSignalSettingsKey(settings({ enabled: true, autoExecute: true }))).toBe(base);
        expect(stepIndexSignalSettingsKey(settings({ markets: { stpRNG: true } }))).toBe(base);
    });
});

// ── Trend filter ────────────────────────────────────────────────────────

describe('evaluateStepIndexTrend + stepIndexTrendAllows', () => {
    const candles = (closes: number[]): CandleData[] =>
        closes.map((close, index) => ({ epoch: index + 1, open: close - 1, high: close + 1, low: close - 2, close }));

    it('returns unknown without enough completed candles', () => {
        expect(evaluateStepIndexTrend([], 14).state).toBe('unknown');
        const few = candles(Array.from({ length: 10 }, (_, index) => 100 + index));
        expect(evaluateStepIndexTrend(few, 14).state).toBe('unknown');
    });

    it('classifies a steady uptrend as bullish and a downtrend as bearish', () => {
        const up = candles(Array.from({ length: 40 }, (_, index) => 100 + index));
        const down = candles(Array.from({ length: 40 }, (_, index) => 200 - index));
        expect(evaluateStepIndexTrend(up, 14).state).toBe('bullish');
        expect(evaluateStepIndexTrend(down, 14).state).toBe('bearish');
    });

    it('hedging default accepts a clear trend in EITHER direction', () => {
        const config = settings(); // trendEnabled, direction 'any'
        expect(stepIndexTrendAllows(config, 'bullish')).toBe(true);
        expect(stepIndexTrendAllows(config, 'bearish')).toBe(true);
        expect(stepIndexTrendAllows(config, 'neutral')).toBe(false);
        expect(stepIndexTrendAllows(config, 'unknown')).toBe(false);
    });

    it('one-sided trading can require the exact direction', () => {
        const bullish = settings({ trendDirection: 'bullish' });
        expect(stepIndexTrendAllows(bullish, 'bullish')).toBe(true);
        expect(stepIndexTrendAllows(bullish, 'bearish')).toBe(false);
        const bearish = settings({ trendDirection: 'bearish' });
        expect(stepIndexTrendAllows(bearish, 'bearish')).toBe(true);
        expect(stepIndexTrendAllows(bearish, 'bullish')).toBe(false);
    });

    it('a disabled trend filter passes everything', () => {
        const disabled = settings({ trendEnabled: false });
        expect(stepIndexTrendAllows(disabled, 'neutral')).toBe(true);
        expect(stepIndexTrendAllows(disabled, 'unknown')).toBe(true);
    });

    it('candle count scales with the MA period and stays within caps', () => {
        expect(stepIndexTrendCandleCount(14)).toBe(30);
        expect(stepIndexTrendCandleCount(200)).toBe(210);
        expect(stepIndexTrendCandleCount(2)).toBe(30);
    });

    it('exposes the documented timeframe options (5m default)', () => {
        expect(STEP_INDEX_TREND_TIMEFRAME_OPTIONS.map(option => option.value)).toEqual([
            '1m',
            '5m',
            '15m',
            '30m',
            '1h',
            '4h',
        ]);
    });
});

// ── Bollinger Band filter (Advanced Candle Master configuration) ────────

describe('Bollinger Band filter — evaluateStepIndexBollingerFilter + the combined gate', () => {
    // Fixtures built from COMPLETED closes; the helper appends the raw
    // forming bar (close 100) that the evaluation must strip. With the
    // default period 10 / deviation 0.900 applied to close, the window
    // [100×9, 110] gives mean 101, population σ 3 → upper 103.7 / lower
    // 98.3: the 110 close breaks OUT above the upper band (bullish), a 90
    // close breaks BELOW the lower band (bearish).
    const candlesFromCloses = (completedCloses: number[], formingClose = 100): CandleData[] => [
        ...completedCloses.map((close, index) => ({
            epoch: index + 1,
            open: 100,
            high: Math.max(101, close + 1),
            low: Math.min(99, close - 1),
            close,
        })),
        { epoch: completedCloses.length + 1, open: 100, high: 101, low: 99, close: formingClose },
    ];
    const bbSettings = settings({ bbFilterEnabled: true });
    const evaluate = (completedCloses: number[], overrides = {}) =>
        evaluateStepIndexBollingerFilter(candlesFromCloses(completedCloses), {
            bbFilterPeriod: 10,
            bbFilterDeviation: 0.9,
            bbFilterAppliedPrice: 'close',
            bbFilterUpperBandReference: 'upper',
            bbFilterLowerBandReference: 'lower',
            ...overrides,
        });

    it('classifies a close above the upper band as bullish (strong uptrend)', () => {
        const result = evaluate([100, 100, 100, 100, 100, 100, 100, 100, 100, 110]);
        expect(result.state).toBe('bullish');
        expect(result.upper).toBeCloseTo(103.7, 10);
        expect(result.lower).toBeCloseTo(98.3, 10);
        expect(result.middle).toBeCloseTo(101, 10);
        expect(result.lastClose).toBe(110);
    });

    it('classifies a close below the lower band as bearish (strong downtrend)', () => {
        expect(evaluate([100, 100, 100, 100, 100, 100, 100, 100, 100, 90]).state).toBe('bearish');
    });

    it('a close BETWEEN the bands is neutral — never graded by the middle half', () => {
        // Closes [100,102]×4 + 101.5: mean 100.95, σ ≈ 0.9605 → upper ≈
        // 101.814. The 101.5 close sits ABOVE the middle but BELOW the
        // upper band — the Advanced Candle Master's getBbStatus calls this
        // neutral (no breakout), NOT bullish.
        const between = evaluate([100, 102, 100, 102, 100, 102, 100, 102, 100, 101.5]);
        expect(between.state).toBe('neutral');
        expect(between.lastClose!).toBeGreaterThan(between.middle!);
        expect(between.lastClose!).toBeLessThan(between.upper!);
    });

    it('an exactly-at-the-band close is neutral (strict inequality)', () => {
        // Flat 100s: σ 0 → upper = lower = middle = 100; the 100 close is
        // neither strictly above nor below — neutral.
        expect(evaluate([100, 100, 100, 100, 100, 100, 100, 100, 100, 100]).state).toBe('neutral');
    });

    it('honours the applied price (Apply To) — bands and operand follow it', () => {
        // Opens stay flat at 100 while the last completed close spikes to
        // 110: applied to close → bullish breakout; applied to open → no
        // breakout (neutral).
        const closes = [100, 100, 100, 100, 100, 100, 100, 100, 100, 110];
        expect(evaluate(closes, { bbFilterAppliedPrice: 'close' }).state).toBe('bullish');
        expect(evaluate(closes, { bbFilterAppliedPrice: 'open' }).state).toBe('neutral');
    });

    it('returns unknown without enough completed candles (forming bar stripped)', () => {
        const empty = evaluateStepIndexBollingerFilter([], {
            bbFilterPeriod: 10,
            bbFilterDeviation: 0.9,
            bbFilterAppliedPrice: 'close',
            bbFilterUpperBandReference: 'upper',
            bbFilterLowerBandReference: 'lower',
        });
        expect(empty.state).toBe('unknown');
        expect(empty.upper).toBeNull();
        // 10 raw candles = 9 completed (forming stripped) < period 10.
        expect(evaluate([100, 100, 100, 100, 100, 100, 100, 100, 100]).state).toBe('unknown');
        // 11 raw candles = 10 completed = exactly the period → computable.
        expect(evaluate([100, 100, 100, 100, 100, 100, 100, 100, 100, 100]).state).toBe('neutral');
    });

    it('candle count scales with the BB period and stays within caps', () => {
        expect(stepIndexBollingerCandleCount(10)).toBe(30);
        expect(stepIndexBollingerCandleCount(200)).toBe(210);
        expect(stepIndexBollingerCandleCount(2)).toBe(30);
    });

    it('BB filter OFF keeps the legacy MA-only gate (byte-identical)', () => {
        const off = settings(); // bbFilterEnabled: false
        expect(stepIndexTrendAllows(off, 'bullish')).toBe(true);
        expect(stepIndexTrendAllows(off, 'bearish')).toBe(true);
        expect(stepIndexTrendAllows(off, 'neutral')).toBe(false);
        expect(stepIndexTrendAllows(off, 'unknown')).toBe(false);
        // The BB state is simply ignored while the filter is off.
        expect(stepIndexTrendAllows(off, 'bullish', 'bearish')).toBe(true);
        expect(stepIndexTrendAllows(off, 'bullish', 'unknown')).toBe(true);
        const disabledTrend = settings({ trendEnabled: false });
        expect(stepIndexTrendAllows(disabledTrend, 'neutral', 'neutral')).toBe(true);
    });

    it('BB ON + MA ON — the filter must AGREE with the MA direction', () => {
        expect(stepIndexTrendAllows(bbSettings, 'bullish', 'bullish')).toBe(true);
        expect(stepIndexTrendAllows(bbSettings, 'bearish', 'bearish')).toBe(true);
        // MA uptrend with a bearish/neutral/missing band state never qualifies.
        expect(stepIndexTrendAllows(bbSettings, 'bullish', 'bearish')).toBe(false);
        expect(stepIndexTrendAllows(bbSettings, 'bullish', 'neutral')).toBe(false);
        expect(stepIndexTrendAllows(bbSettings, 'bullish', 'unknown')).toBe(false);
        expect(stepIndexTrendAllows(bbSettings, 'bearish', 'bullish')).toBe(false);
        // The MA must show its own clear direction first.
        expect(stepIndexTrendAllows(bbSettings, 'neutral', 'bullish')).toBe(false);
        expect(stepIndexTrendAllows(bbSettings, 'unknown', 'bullish')).toBe(false);
    });

    it('BB ON + MA ON — a required direction pins both indicators to it', () => {
        const bullishOnly = settings({ bbFilterEnabled: true, trendDirection: 'bullish' });
        expect(stepIndexTrendAllows(bullishOnly, 'bullish', 'bullish')).toBe(true);
        expect(stepIndexTrendAllows(bullishOnly, 'bullish', 'bearish')).toBe(false);
        expect(stepIndexTrendAllows(bullishOnly, 'bearish', 'bearish')).toBe(false);
        const bearishOnly = settings({ bbFilterEnabled: true, trendDirection: 'bearish' });
        expect(stepIndexTrendAllows(bearishOnly, 'bearish', 'bearish')).toBe(true);
        expect(stepIndexTrendAllows(bearishOnly, 'bearish', 'bullish')).toBe(false);
    });

    it('BB ON + MA OFF — the filter works INDEPENDENTLY (its breakout decides)', () => {
        const independent = settings({ trendEnabled: false, bbFilterEnabled: true });
        expect(stepIndexTrendAllows(independent, 'neutral', 'bullish')).toBe(true);
        expect(stepIndexTrendAllows(independent, 'neutral', 'bearish')).toBe(true);
        expect(stepIndexTrendAllows(independent, 'neutral', 'neutral')).toBe(false);
        expect(stepIndexTrendAllows(independent, 'unknown', 'unknown')).toBe(false);
        // A required direction still pins the independent breakout to it.
        const bullishOnly = settings({ trendEnabled: false, bbFilterEnabled: true, trendDirection: 'bullish' });
        expect(stepIndexTrendAllows(bullishOnly, 'neutral', 'bullish')).toBe(true);
        expect(stepIndexTrendAllows(bullishOnly, 'neutral', 'bearish')).toBe(false);
    });

    it('exposes the documented applied-price options (close default)', () => {
        expect(STEP_INDEX_BB_APPLIED_PRICE_OPTIONS.map(option => option.value)).toEqual([
            'open',
            'high',
            'low',
            'close',
            'median',
            'typical',
            'weighted',
        ]);
    });

    it('exposes the documented band-reference options (Advanced Candle Master family)', () => {
        expect(STEP_INDEX_BB_UPPER_BAND_REFERENCE_OPTIONS.map(option => option.value)).toEqual([
            'upper',
            'middle',
            'lower',
        ]);
        expect(STEP_INDEX_BB_LOWER_BAND_REFERENCE_OPTIONS.map(option => option.value)).toEqual([
            'lower',
            'middle',
            'upper',
        ]);
    });

    it('flexible band references — defaults stay the strict Upper/Lower breakout (byte-identical)', () => {
        // [100,102]×4 + 101.5: mean 100.95, σ ≈ 0.9605 → upper ≈ 101.814,
        // middle 100.95, lower ≈ 100.086. The 101.5 close sits BETWEEN the
        // strict bands (above the middle, below the upper) — neutral under
        // the defaults, under both the implicit and the explicit strict
        // references.
        const closes = [100, 102, 100, 102, 100, 102, 100, 102, 100, 101.5];
        expect(evaluate(closes).state).toBe('neutral');
        expect(evaluate(closes, { bbFilterUpperBandReference: 'upper', bbFilterLowerBandReference: 'lower' }).state).toBe(
            'neutral'
        );
    });

    it('flexible band references — Middle/Middle grades a middle-band cross', () => {
        // The 101.5 close: above the middle (100.95) → bullish under
        // Middle/Middle while the strict default keeps it neutral; the
        // 100.5 close (mean 100.85, σ 0.95): below the middle → bearish
        // under Middle/Middle while above the strict lower band (99.995).
        const middleMiddle = { bbFilterUpperBandReference: 'middle', bbFilterLowerBandReference: 'middle' } as const;
        const bullish = evaluate([100, 102, 100, 102, 100, 102, 100, 102, 100, 101.5], middleMiddle);
        expect(bullish.state).toBe('bullish');
        const bearish = evaluate([100, 102, 100, 102, 100, 102, 100, 102, 100, 100.5], middleMiddle);
        expect(bearish.state).toBe('bearish');
    });

    it('flexible band references — each side follows its OWN reference independently', () => {
        // Fixtures: [100×9, 110] → mean 101, σ 3 (upper 103.7 / middle 101
        // / lower 98.3), operand 110 breaks OUT above the upper band;
        // [100,102]×4 + 101.5 → operand between middle and upper (strict
        // neutral, Middle-upper bullish); [100,102]×4 + 100.5 → operand
        // between lower and middle (strict neutral, Middle-lower bearish);
        // [100×9, 90] → operand below the lower band.
        const upperMiddle = { bbFilterUpperBandReference: 'upper', bbFilterLowerBandReference: 'middle' } as const;
        expect(evaluate([100, 100, 100, 100, 100, 100, 100, 100, 100, 110], upperMiddle).state).toBe('bullish');
        expect(evaluate([100, 102, 100, 102, 100, 102, 100, 102, 100, 101.5], upperMiddle).state).toBe('neutral');
        expect(evaluate([100, 102, 100, 102, 100, 102, 100, 102, 100, 100.5], upperMiddle).state).toBe('bearish');
        // Middle/Lower: the mirror image.
        const middleLower = { bbFilterUpperBandReference: 'middle', bbFilterLowerBandReference: 'lower' } as const;
        expect(evaluate([100, 102, 100, 102, 100, 102, 100, 102, 100, 101.5], middleLower).state).toBe('bullish');
        expect(evaluate([100, 100, 100, 100, 100, 100, 100, 100, 100, 90], middleLower).state).toBe('bearish');
        expect(evaluate([100, 102, 100, 102, 100, 102, 100, 102, 100, 100.5], middleLower).state).toBe('neutral');
    });
});

// ── Ranking ─────────────────────────────────────────────────────────────

describe('rankStepIndexMarkets', () => {
    const row = (overrides: Partial<TStepIndexMarketRow>): TStepIndexMarketRow => ({
        symbol: 'stpRNG',
        displayName: 'Step Index',
        percent: null,
        side: null,
        sequenceStep: 0,
        sequenceLength: 2,
        trendState: 'unknown',
        bbState: 'unknown',
        trendPassed: false,
        qualification: 'none',
        sampleSize: 0,
        subscribed: true,
        lastArmedAt: null,
        ...overrides,
    });

    it('ranks by qualifying percentage, highest first', () => {
        const ranked = rankStepIndexMarkets([
            row({ symbol: 'A', percent: 61, qualification: 'none' }),
            row({ symbol: 'B', percent: 74, qualification: 'threshold' }),
            row({ symbol: 'C', percent: 70.5, qualification: 'threshold' }),
        ]);
        expect(ranked.map(entry => entry.symbol)).toEqual(['B', 'C', 'A']);
    });

    it('execution-ready markets rank above fired-signal and in-sequence markets', () => {
        const ranked = rankStepIndexMarkets([
            row({ symbol: 'A', percent: 80, qualification: 'threshold' }),
            row({ symbol: 'B', percent: 70.1, qualification: 'ready' }),
            row({ symbol: 'C', percent: 95, qualification: 'signal' }), // already fired — informational
        ]);
        expect(ranked.map(entry => entry.symbol)).toEqual(['B', 'C', 'A']);
    });

    it('a cooldown (post-execution lock) market ranks below in-sequence markets but above plain watchers', () => {
        const ranked = rankStepIndexMarkets([
            row({ symbol: 'A', percent: 80, qualification: 'cooldown' }),
            row({ symbol: 'B', percent: 61, qualification: 'threshold' }),
            row({ symbol: 'C', percent: 55, qualification: 'none' }),
        ]);
        expect(ranked.map(entry => entry.symbol)).toEqual(['B', 'A', 'C']);
    });

    it('breaks percentage ties deterministically by symbol', () => {
        const ranked = rankStepIndexMarkets([
            row({ symbol: 'stpB', percent: 70 }),
            row({ symbol: 'stpA', percent: 70 }),
        ]);
        expect(ranked.map(entry => entry.symbol)).toEqual(['stpA', 'stpB']);
    });

    it('rows without data rank last', () => {
        const ranked = rankStepIndexMarkets([
            row({ symbol: 'NoData', percent: null }),
            row({ symbol: 'HasData', percent: 55 }),
        ]);
        expect(ranked[0].symbol).toBe('HasData');
    });
});

// ── Settings defaults + normalization ───────────────────────────────────

describe('settings defaults + normalization', () => {
    it('defaults match the documented example set exactly', () => {
        const defaults = createDefaultStepIndexHedgingSettings();
        expect(defaults).toEqual({
            enabled: false, // master toggle DISABLED by default
            autoExecute: false, // monitor-only default — execution needs an explicit opt-in
            executionMode: 'hedging',
            side: 'rise',
            thresholdPercent: 73, // default threshold 73%
            secondThresholdPercent: 83, // momentum re-qualification after an execution
            tradesPerSignal: 1, // one immediate trade per qualified signal
            recoveryAttempts: 1, // one immediate recovery after a loss
            sequenceSteps: ['threshold', 'decline'], // the original one-decline strategy
            trendEnabled: true,
            trendTimeframe: '5m', // default 5-minute trend filter
            trendDirection: 'any', // clear uptrend OR downtrend
            trendMaPeriod: 14,
            bbFilterEnabled: false, // Bollinger Band filter OFF by default
            bbFilterTimeframe: '1m', // the filter's OWN timeframe (editable)
            bbFilterPeriod: 10, // Advanced Candle Master default
            bbFilterDeviation: 0.9, // 0.900 — Advanced Candle Master default
            bbFilterAppliedPrice: 'close', // Advanced Candle Master default
            bbFilterUpperBandReference: 'upper', // strict Upper-band bullish breakout
            bbFilterLowerBandReference: 'lower', // strict Lower-band bearish breakdown
            markets: {},
        });
    });

    it('clamps threshold, MA period and the execution counts', () => {
        const normalized = normalizeStepIndexHedgingSettings({
            thresholdPercent: 20,
            trendMaPeriod: 5000,
            tradesPerSignal: 99,
            recoveryAttempts: -5,
        });
        expect(normalized.thresholdPercent).toBe(50);
        expect(normalized.secondThresholdPercent).toBe(83); // the default second threshold (floored at the initial 50)
        expect(normalized.trendMaPeriod).toBe(200);
        expect(normalized.tradesPerSignal).toBe(10); // capped at the max
        expect(normalized.recoveryAttempts).toBe(0); // floored at the min (0 disables recovery)
    });

    it('never lets the second (momentum) threshold sit below the initial threshold', () => {
        expect(normalizeStepIndexHedgingSettings({ secondThresholdPercent: 90 }).secondThresholdPercent).toBe(90);
        // Floored at the (normalized) initial threshold.
        expect(normalizeStepIndexHedgingSettings({ secondThresholdPercent: 60 }).secondThresholdPercent).toBe(73);
        expect(normalizeStepIndexHedgingSettings({ thresholdPercent: 90 }).secondThresholdPercent).toBe(90);
        expect(
            normalizeStepIndexHedgingSettings({ thresholdPercent: 90, secondThresholdPercent: 85 })
                .secondThresholdPercent
        ).toBe(90);
        expect(normalizeStepIndexHedgingSettings({ secondThresholdPercent: 100.5 }).secondThresholdPercent).toBe(100);
        expect(normalizeStepIndexHedgingSettings({ secondThresholdPercent: 'junk' }).secondThresholdPercent).toBe(83);
    });

    it('normalizes non-numeric execution counts to the documented defaults', () => {
        const normalized = normalizeStepIndexHedgingSettings({ tradesPerSignal: 'abc', recoveryAttempts: null });
        expect(normalized.tradesPerSignal).toBe(1);
        expect(normalized.recoveryAttempts).toBe(1);
    });

    it('preserves a disabled auto-execute and one-sided configuration', () => {
        const normalized = normalizeStepIndexHedgingSettings({
            enabled: true,
            autoExecute: false,
            executionMode: 'one_sided',
            side: 'fall',
            trendEnabled: false,
            thresholdPercent: 82.5,
            sequenceSteps: ['threshold', 'decline', 'retest'],
        });
        expect(normalized.enabled).toBe(true);
        expect(normalized.autoExecute).toBe(false);
        expect(normalized.executionMode).toBe('one_sided');
        expect(normalized.side).toBe('fall');
        expect(normalized.trendEnabled).toBe(false);
        expect(normalized.thresholdPercent).toBe(82.5);
        expect(normalized.sequenceSteps).toEqual(['threshold', 'decline', 'retest']);
    });

    it('auto-executes only when explicitly stored as true (monitor-only default)', () => {
        expect(normalizeStepIndexHedgingSettings({}).autoExecute).toBe(false);
        expect(normalizeStepIndexHedgingSettings({ autoExecute: true }).autoExecute).toBe(true);
        expect(normalizeStepIndexHedgingSettings({ autoExecute: 'yes' }).autoExecute).toBe(false);
    });

    it('Bollinger Band filter — explicit-true opt-in, Advanced Candle Master defaults', () => {
        // OFF by default — a missing or non-true stored flag never enables it.
        expect(normalizeStepIndexHedgingSettings({}).bbFilterEnabled).toBe(false);
        expect(normalizeStepIndexHedgingSettings({ bbFilterEnabled: 'yes' }).bbFilterEnabled).toBe(false);
        expect(normalizeStepIndexHedgingSettings({ bbFilterEnabled: true }).bbFilterEnabled).toBe(true);
        const defaults = normalizeStepIndexHedgingSettings({});
        expect(defaults.bbFilterTimeframe).toBe('1m');
        expect(defaults.bbFilterPeriod).toBe(10);
        expect(defaults.bbFilterDeviation).toBe(0.9);
        expect(defaults.bbFilterAppliedPrice).toBe('close');
        expect(defaults.bbFilterUpperBandReference).toBe('upper');
        expect(defaults.bbFilterLowerBandReference).toBe('lower');
    });

    it('Bollinger Band band references — whitelisted against the Advanced Candle Master family', () => {
        const custom = normalizeStepIndexHedgingSettings({
            bbFilterUpperBandReference: 'middle',
            bbFilterLowerBandReference: 'middle',
        });
        expect(custom.bbFilterUpperBandReference).toBe('middle');
        expect(custom.bbFilterLowerBandReference).toBe('middle');
        const junk = normalizeStepIndexHedgingSettings({
            bbFilterUpperBandReference: 'diagonal',
            bbFilterLowerBandReference: 42,
        });
        // Junk falls back to the strict breakout defaults.
        expect(junk.bbFilterUpperBandReference).toBe('upper');
        expect(junk.bbFilterLowerBandReference).toBe('lower');
    });

    it('Bollinger Band filter — clamps and rejects junk to the documented defaults', () => {
        const normalized = normalizeStepIndexHedgingSettings({
            bbFilterTimeframe: '13m',
            bbFilterPeriod: 5000,
            bbFilterDeviation: 99,
            bbFilterAppliedPrice: 'midpoint',
        });
        expect(normalized.bbFilterTimeframe).toBe('1m');
        expect(normalized.bbFilterPeriod).toBe(200);
        expect(normalized.bbFilterDeviation).toBe(10);
        expect(normalized.bbFilterAppliedPrice).toBe('close');
        const floored = normalizeStepIndexHedgingSettings({
            bbFilterPeriod: 0,
            bbFilterDeviation: 0,
            bbFilterAppliedPrice: 'typical',
        });
        expect(floored.bbFilterPeriod).toBe(2);
        expect(floored.bbFilterDeviation).toBe(0.1);
        expect(floored.bbFilterAppliedPrice).toBe('typical');
        const junk = normalizeStepIndexHedgingSettings({
            bbFilterPeriod: 'abc',
            bbFilterDeviation: null,
        });
        expect(junk.bbFilterPeriod).toBe(10);
        expect(junk.bbFilterDeviation).toBe(0.9);
        // null/undefined/'' are UNSET — the documented defaults, never the floors.
        const unset = normalizeStepIndexHedgingSettings({ bbFilterPeriod: null, bbFilterDeviation: '' });
        expect(unset.bbFilterPeriod).toBe(10);
        expect(unset.bbFilterDeviation).toBe(0.9);
    });

    it('rejects unknown enumerations and non-numeric junk', () => {
        const normalized = normalizeStepIndexHedgingSettings({
            executionMode: 'nonsense',
            side: 'sideways',
            trendTimeframe: '13m',
            trendDirection: 'diagonal',
            thresholdPercent: 'abc',
            sequenceSteps: 'junk',
            winTarget: 'abc', // removed field — ignored, no invented MM
            recoveryLimit: 5000, // removed field — ignored, no invented MM
            markets: { stpRNG: false, '': true, junk: 'yes' },
        });
        expect(normalized.executionMode).toBe('hedging');
        expect(normalized.side).toBe('rise');
        expect(normalized.trendTimeframe).toBe('5m');
        expect(normalized.trendDirection).toBe('any');
        expect(normalized.thresholdPercent).toBe(73);
        expect(normalized.sequenceSteps).toEqual(['threshold', 'decline']);
        expect(normalized.markets).toEqual({ stpRNG: false, junk: true });
    });

    it('returns the disabled defaults for null/undefined/malformed storage', () => {
        expect(normalizeStepIndexHedgingSettings(undefined)).toEqual(createDefaultStepIndexHedgingSettings());
        expect(normalizeStepIndexHedgingSettings(null)).toEqual(createDefaultStepIndexHedgingSettings());
        expect(normalizeStepIndexHedgingSettings('junk')).toEqual(createDefaultStepIndexHedgingSettings());
    });

    it('round-trips through loadAllConfigs (master disabled by default)', () => {
        const configs = loadAllConfigs();
        expect(configs.rise_fall.stepIndexHedging.enabled).toBe(false);
        expect(configs.rise_fall.stepIndexHedging.thresholdPercent).toBe(73);
        expect(configs.rise_fall.stepIndexHedging.secondThresholdPercent).toBe(83);
        expect(configs.rise_fall.stepIndexHedging.executionMode).toBe('hedging');
        expect(configs.rise_fall.stepIndexHedging.autoExecute).toBe(false);
        expect(configs.rise_fall.stepIndexHedging.sequenceSteps).toEqual(['threshold', 'decline']);
        // Unused contract types simply carry the disabled defaults.
        expect(configs.even_odd.stepIndexHedging.enabled).toBe(false);
    });

    it('describes the configured strategy in beginner-friendly language', () => {
        const description = describeStepIndexHedgingSettings(settings());
        expect(description).toContain('Hedging (Rise + Fall both legs)');
        expect(description).toContain('Threshold ≥ 73%');
        expect(description).toContain('1 decline');
        expect(description).toContain('5m MA(14)');
        expect(description).toContain('clear trend either way');
        expect(description).toContain('BB filter off');
        expect(description).toContain('1 trade per signal');
        expect(description).toContain('up to 1 immediate recovery attempt on the same market, then a fresh signal');
        expect(description).toContain(
            'after an execution: a new signal needs a drop below 73% then re-qualification, or momentum to 83%'
        );
        expect(description).toContain(
            'the configured declines count immediately from that exact level and any retest returns to 83% (never the initial threshold)'
        );
        expect(description).toContain('existing money management');
        expect(description).toContain('Auto-execute OFF');

        const oneSided = describeStepIndexHedgingSettings(
            settings({
                executionMode: 'one_sided',
                side: 'fall',
                trendEnabled: false,
                autoExecute: true,
                sequenceSteps: ['threshold', 'decline', 'retest'],
                tradesPerSignal: 2,
                recoveryAttempts: 3,
            })
        );
        expect(oneSided).toContain('One-sided (Fall only)');
        expect(oneSided).toContain('1 retest');
        expect(oneSided).toContain('disabled');
        expect(oneSided).toContain('BB filter off');
        expect(oneSided).toContain('2 trades per signal');
        expect(oneSided).toContain('up to 3 immediate recovery attempts');
        expect(oneSided).toContain('Auto-execute ON');

        const bbEnabled = describeStepIndexHedgingSettings(
            settings({ bbFilterEnabled: true, bbFilterDeviation: 0.9 })
        );
        expect(bbEnabled).toContain('BB filter: 1m BB(10, 0.900, close)');
        // The flexible band references appear only when they leave the
        // strict Upper/Lower defaults.
        const bbCustomBands = describeStepIndexHedgingSettings(
            settings({
                bbFilterEnabled: true,
                bbFilterUpperBandReference: 'middle',
                bbFilterLowerBandReference: 'middle',
            })
        );
        expect(bbCustomBands).toContain('BB filter: 1m BB(10, 0.900, close) · bands middle/middle');
    });
});

// ── Post-execution cycle lock (second threshold + fresh qualification) ──

describe('advanceStepIndexMarketSignal — post-execution cycle lock', () => {
    // settingsAt70: threshold 70, second (momentum) threshold 83 (the
    // default), default [threshold, decline] sequence.
    const enter = () => enterStepIndexPostExecutionLock();
    const fire = (runtime: TStepIndexMarketRuntime, percent: number, overrides = {}) =>
        advanceStepIndexMarketSignal(runtime, histogramOf(percent), settingsAt70(overrides), true);

    it('never re-arms while the percentage stays between the thresholds (same qualification cycle)', () => {
        let runtime = enter();
        let last;
        [74, 82.9, 75, 80, 82.9].forEach(percent => {
            last = fire(runtime, percent);
            runtime = last.runtime;
            expect(last.armed).toBe(false);
            expect(last.runtime.cycleLocked).toBe(true);
            expect(last.thresholdReached).toBe(false);
        });
        // The lock is never lifted and the machine never leaves step 0 —
        // the same percentage level alone can never repeat an execution.
        expect(last!.runtime.stepIndex).toBe(0);
    });

    it('momentum reaching the second threshold releases the lock — the configured decline is still required', () => {
        let runtime = enter();
        runtime = fire(runtime, 76).runtime; // stays locked below 83
        const unlocked = fire(runtime, 83); // second threshold reached
        runtime = unlocked.runtime;
        expect(unlocked.armed).toBe(false);
        expect(unlocked.thresholdReached).toBe(true);
        expect(runtime.cycleLocked).toBe(false);
        expect(runtime.stepIndex).toBe(1); // the threshold step is credited; one confirmed decline still awaits
        // One confirmed decline AFTER the second threshold completes the cycle.
        const armed = fire(runtime, 82);
        expect(armed.armed).toBe(true);
        expect(armed.runtime.signaled).toBe(true);
        expect(armed.percent).toBe(82);
    });

    it('does not release the lock just below the second threshold', () => {
        const runtime = enter();
        const exactly = fire(runtime, 83); // exactly at the second threshold releases
        expect(exactly.runtime.cycleLocked).toBe(false);
        let locked = enter();
        const justBelow = fire(locked, 82.9);
        expect(justBelow.runtime.cycleLocked).toBe(true);
        expect(justBelow.armed).toBe(false);
        locked = justBelow.runtime;
        const still = fire(locked, 80);
        expect(still.runtime.cycleLocked).toBe(true);
    });

    it('a drop below the initial threshold breaks the cycle — full fresh qualification from step 0', () => {
        let runtime = enter();
        const broken = fire(runtime, 69.9); // below the 70% threshold
        runtime = broken.runtime;
        expect(broken.armed).toBe(false);
        expect(runtime.cycleLocked).toBe(false);
        expect(runtime.stepIndex).toBe(0); // must re-qualify from the threshold
        // Reaching the threshold again only STARTS the sequence — the full
        // configured sequence (default: one confirmed decline) must still
        // complete before any trade.
        runtime = fire(runtime, 72).runtime;
        expect(runtime.stepIndex).toBe(1);
        const notYet = fire(runtime, 74); // no decline yet
        expect(notYet.armed).toBe(false);
        runtime = notYet.runtime;
        const armed = fire(runtime, 73); // one confirmed decline
        expect(armed.armed).toBe(true);
    });

    it('a retest step after the momentum unlock references the SECOND threshold', () => {
        let runtime = enter();
        const custom = { sequenceSteps: ['threshold', 'retest'] as TStepIndexSequenceStep[] };
        runtime = fire(runtime, 76, custom).runtime; // locked
        const unlocked = fire(runtime, 83, custom); // momentum unlock, threshold credited
        runtime = unlocked.runtime;
        // The retest completes on the unlock observation itself — the market
        // is at/above the SECOND threshold (the momentum path's active
        // reference), which is exactly what the unlock observation is.
        expect(unlocked.armed).toBe(true);
        expect(unlocked.runtime.signaled).toBe(true);
        expect(unlocked.runtime.momentumPath).toBe(true);
    });

    it('a retest after a momentum DECLINE waits for the second threshold — 73-level reads never complete it', () => {
        let runtime = enter();
        const custom = { sequenceSteps: ['threshold', 'decline', 'retest'] as TStepIndexSequenceStep[] };
        runtime = fire(runtime, 76, custom).runtime; // locked
        runtime = fire(runtime, 83, custom).runtime; // momentum unlock, threshold credited
        const declined = fire(runtime, 81, custom); // the configured decline
        runtime = declined.runtime;
        expect(declined.armed).toBe(false);
        expect(runtime.stepIndex).toBe(2); // the retest step
        // 81 sits WELL above the initial threshold (70) — under the old
        // initial-threshold semantics the retest would complete here; the
        // momentum path must keep waiting for the SECOND threshold.
        const notYet = fire(runtime, 81, custom);
        runtime = notYet.runtime;
        expect(notYet.armed).toBe(false);
        expect(runtime.stepIndex).toBe(2);
        // The return to the exact second threshold completes the retest.
        const retested = fire(runtime, 83, custom);
        expect(retested.armed).toBe(true);
        expect(retested.runtime.signaled).toBe(true);
    });

    it('momentum declines are counted immediately from the exact second-threshold level', () => {
        let runtime = enter();
        const custom = { sequenceSteps: ['threshold', 'decline', 'decline'] as TStepIndexSequenceStep[] };
        runtime = fire(runtime, 78, custom).runtime; // locked
        const unlocked = fire(runtime, 85, custom).runtime; // unlock at the momentum observation itself
        expect(unlocked.momentumPath).toBe(true);
        expect(unlocked.stepIndex).toBe(1);
        // The unlock observation never completes a decline — the declines
        // must be confirmed AFTER the second threshold, from its own level.
        // Each strict drop from the 85% baseline then counts immediately.
        const firstDecline = fire(unlocked, 84, custom);
        expect(firstDecline.runtime.stepIndex).toBe(2);
        const secondDecline = fire(firstDecline.runtime, 83, custom);
        expect(secondDecline.armed).toBe(true);
    });

    it('a reset clears the momentum path — retests reference the initial threshold again', () => {
        let runtime = enter();
        const custom = { sequenceSteps: ['threshold', 'retest'] as TStepIndexSequenceStep[] };
        runtime = fire(runtime, 83, custom).runtime; // momentum unlock
        expect(runtime.momentumPath).toBe(true);
        const reset = resetStepIndexMarketRuntime(runtime);
        expect(reset.momentumPath).toBe(false);
        // Normal-path retest semantics are restored: the retest references
        // the INITIAL threshold again.
        const qualified = fire(reset, 75, custom); // 75 >= 70 → the threshold step
        expect(qualified.runtime.stepIndex).toBe(1);
        const retested = fire(qualified.runtime, 72, custom); // 72 >= 70 → retest completes
        expect(retested.armed).toBe(true);
    });

    it('the lock survives a signal-definition reset and is released by a plain reset', () => {
        const locked = enter();
        expect(resetStepIndexMarketRuntime(locked).cycleLocked).toBe(true);
        expect(resetStepIndexMarketRuntime().cycleLocked).toBe(false);
        const clean = advanceStepIndexMarketSignal(
            resetStepIndexMarketRuntime(locked),
            histogramOf(80),
            settingsAt70(),
            true
        );
        expect(clean.runtime.cycleLocked).toBe(true); // 80 < 83 — still locked under the reset machine
        expect(clean.armed).toBe(false);
    });

    it('the lock registry keeps the session scope across subscription switches', () => {
        const registry = createStepIndexCycleLockRegistry();
        expect(registry.isLocked('stpRNG')).toBe(false);
        registry.lock('stpRNG');
        expect(registry.isLocked('stpRNG')).toBe(true);
        registry.release('stpRNG');
        expect(registry.isLocked('stpRNG')).toBe(false);
        registry.lock('stpRNG');
        registry.lock('stpRNG2');
        registry.clear();
        expect(registry.isLocked('stpRNG')).toBe(false);
        expect(registry.isLocked('stpRNG2')).toBe(false);
    });
});

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import {
    advanceStrategyChainRuntime,
    advanceStrategyRuntime,
    combineConditionSignals,
    createDefaultCondition,
    createDefaultRuntimeState,
    createDefaultStrategyDraft,
    DEFAULT_PERCENTAGE_LOOKBACK,
    describeStrategy,
    evaluateCandleCondition,
    evaluateLandingRule,
    evaluateStrategyCondition,
    getCandleTimeframeSeconds,
    getClosedCandles,
    getRankedDigits,
    getRankedDigitsFromDigits,
    getStrategyRequiredTickHistory,
    loadStrategies,
    MAX_PERCENTAGE_LOOKBACK,
    MIN_PERCENTAGE_LOOKBACK,
    normalizeStrategyRule,
    parseDigitGroup,
    resolveFreshStrategySignals,
    saveStrategies,
    selectSmartEntryTrigger,
    StrategyRule,
} from '../strategy-builder-engine';

const strategy = (patch: Partial<StrategyRule> = {}): StrategyRule => normalizeStrategyRule({
    ...createDefaultStrategyDraft(),
    id: 'test-strategy',
    enabled: true,
    ...patch,
});

describe('Trading Lab Strategy Builder normalization', () => {
    beforeEach(() => localStorage.clear());

    it('migrates legacy flat digit, movement, and candle rules', () => {
        const digit = normalizeStrategyRule({ source: 'digits_moves', condition: 'odd', lookback: 3 });
        const move = normalizeStrategyRule({ source: 'digits_moves', condition: 'only_downs', lookback: 4 });
        const candle = normalizeStrategyRule({ source: 'candles', candleCount: 5, candleDirection: 'bearish' });

        expect(digit.conditions[0]).toMatchObject({ source: 'digits', digitOperator: 'odd', lookback: 3 });
        expect(move.conditions[0]).toMatchObject({ source: 'moves', movementOperator: 'only_downs', lookback: 4 });
        expect(candle.conditions[0]).toMatchObject({ source: 'candles', candleCount: 5, candleDirection: 'bearish' });
    });

    it('preserves a single saved path with its own chain and entry point', () => {
        const condition = { ...createDefaultCondition('digits'), id: 'saved-block' };
        const entryCondition = { ...createDefaultCondition('moves'), id: 'saved-entry' };
        const normalized = strategy({
            conditions: [condition],
            conditionGroups: [{
                id: 'saved-path',
                conditions: [condition],
                setupChain: { mode: 'custom', startBlockId: condition.id, routes: [] },
                entryPoint: {
                    ...createDefaultStrategyDraft().entryPoint,
                    enabled: true,
                    source: 'moves',
                    condition: entryCondition,
                },
            }],
        });

        expect(normalized.conditionGroups[0].setupChain).toMatchObject({ mode: 'custom', startBlockId: condition.id });
        expect(normalized.conditionGroups[0].entryPoint).toMatchObject({ enabled: true, source: 'moves' });
    });

    it('defaults new live-candle conditions to the whole candle while preserving older ending-window rules', () => {
        const fresh = createDefaultCondition('live_candle');
        const legacyWithoutSegment = { ...fresh } as Partial<typeof fresh>;
        delete legacyWithoutSegment.liveCandleSegment;
        const legacy = normalizeStrategyRule({
            ...createDefaultStrategyDraft(),
            conditions: [legacyWithoutSegment as StrategyRule['conditions'][number]],
        });

        expect(fresh.liveCandleSegment).toBe('full');
        expect(legacy.conditions[0].liveCandleSegment).toBe('ending');
    });

    it('normalizes an entry-window unit that is longer than its candle', () => {
        const normalized = strategy({
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'candle_timing',
                timingWindow: 1,
                timingWindowUnit: 'h',
                timingTimeframe: 1,
                timingTimeframeUnit: 'm',
            },
        });

        expect(normalized.confirmation.timingWindowUnit).toBe('s');
        expect(normalized.confirmation.timingWindow).toBe(1);
    });

    it('clamps invalid actions to contract-specific duration rules', () => {
        const digit = strategy({ action: 'over', actionValue: 15, actionDuration: 20, actionDurationUnit: 'h' });
        const onlyUps = strategy({ action: 'only_ups', actionDuration: 1, actionDurationUnit: 'm' });

        expect(digit).toMatchObject({ actionValue: 9, actionDuration: 10, actionDurationUnit: 't' });
        expect(onlyUps).toMatchObject({ actionDuration: 2, actionDurationUnit: 't' });
    });

    it('defaults digit percentage to 1000 ticks and accepts 10 through 20000', () => {
        const percentage = createDefaultCondition('percentage');
        const minimum = normalizeStrategyRule({
            ...createDefaultStrategyDraft(),
            conditions: [{ ...percentage, percentageLookback: 1 }],
        });
        const maximum = normalizeStrategyRule({
            ...createDefaultStrategyDraft(),
            conditions: [{ ...percentage, percentageLookback: 50000 }],
        });

        expect(percentage.percentageLookback).toBe(DEFAULT_PERCENTAGE_LOOKBACK);
        expect(minimum.conditions[0].percentageLookback).toBe(MIN_PERCENTAGE_LOOKBACK);
        expect(maximum.conditions[0].percentageLookback).toBe(MAX_PERCENTAGE_LOOKBACK);
    });

    it('keeps breakout landing optional for new strategies and preserves legacy saved filters', () => {
        const fresh = createDefaultStrategyDraft();
        const legacy = normalizeStrategyRule({
            ...fresh,
            confirmation: {
                mode: 'digit_sequence_breakout',
                referenceDirection: 'rise',
                count: 2,
                timeoutTicks: 10,
                reappearanceTimeoutTicks: 10,
                secondBreakoutTimeoutTicks: 10,
                landing: fresh.confirmation.landing,
            } as StrategyRule['confirmation'],
        });

        expect(fresh.confirmation.landingEnabled).toBe(false);
        expect(legacy.confirmation.landingEnabled).toBe(true);
    });

    it('migrates a legacy global confirmation onto the final numbered block', () => {
        const first = createDefaultCondition('digits');
        const second = createDefaultCondition('moves');
        const withoutStages = (condition: typeof first) => {
            const plain = { ...condition } as Partial<typeof condition>;
            delete plain.breakout;
            delete plain.confirmation;
            return plain as typeof condition;
        };
        const normalized = normalizeStrategyRule({
            ...createDefaultStrategyDraft(),
            conditions: [withoutStages(first), withoutStages(second)],
            confirmation: { ...createDefaultStrategyDraft().confirmation, mode: 'exact_same', count: 3 },
        });

        expect(normalized.conditions[0].confirmation?.mode).toBe('none');
        expect(normalized.conditions[1].confirmation).toMatchObject({ mode: 'exact_same', count: 3 });
    });

    it('sizes each auto-market history for the deepest enabled strategy requirement', () => {
        const percentage = strategy({
            conditions: [{ ...createDefaultCondition('percentage'), percentageLookback: 12000 }],
        });
        const moves = strategy({
            conditions: [{ ...createDefaultCondition('moves'), lookback: 50 }],
        });
        const disabled = strategy({
            enabled: false,
            conditions: [{ ...createDefaultCondition('percentage'), percentageLookback: 20000 }],
        });

        expect(getStrategyRequiredTickHistory([percentage, moves, disabled])).toBe(12000);
        expect(getStrategyRequiredTickHistory([moves])).toBe(51);
    });

    it('persists per-device deletion of saved strategies', () => {
        const first = strategy({ id: 'first' });
        const second = strategy({ id: 'second' });
        saveStrategies([first, second]);
        saveStrategies(loadStrategies().filter(item => item.id !== 'first'));

        expect(loadStrategies().map(item => item.id)).toEqual(['second']);
    });

    it('keeps saved strategies across reload-style reads and preserves edits and copies', () => {
        const original = strategy({ id: 'saved-original', action: 'even' });
        saveStrategies([original]);
        const reloaded = loadStrategies();
        const edited = normalizeStrategyRule({ ...reloaded[0], action: 'odd' });
        const copy = normalizeStrategyRule({ ...edited, id: 'saved-copy' });
        saveStrategies([edited, copy]);

        expect(loadStrategies()).toHaveLength(2);
        expect(loadStrategies().map(item => [item.id, item.action])).toEqual([
            ['saved-original', 'odd'],
            ['saved-copy', 'odd'],
        ]);
    });

    it('migrates legacy global after-trade actions into the first numbered IF path', () => {
        const draft = createDefaultStrategyDraft();
        const normalized = strategy({
            chainedActions: [{
                id: 'legacy-action',
                activateAfterAction: 0,
                activateOnResult: 'loss',
                activateOnCount: 2,
                executionMode: 'conditional',
                action: 'odd',
                actionValue: 5,
                actionDuration: 1,
                actionDurationUnit: 't',
                onWinRoute: 'return_to_primary',
                onLossRoute: 'stay_here',
            }],
            conditionGroups: [{
                ...draft.conditionGroups[0],
                tradeActions: [{
                    id: 'primary-action',
                    action: 'even',
                    actionValue: 5,
                    actionDuration: 1,
                    actionDurationUnit: 't',
                }],
            }],
        });

        expect(normalized.chainedActions).toEqual([]);
        expect(normalized.conditionGroups[0].tradeActions).toHaveLength(2);
        expect(normalized.conditionGroups[0].tradeActions?.[1]).toMatchObject({
            id: 'legacy-action',
            activateAfterAction: 0,
            activateOnResult: 'loss',
            activateOnCount: 2,
            executionMode: 'conditional',
            onLossRoute: 'stay_here',
        });
    });

    it('supports all ten most and least appearing digit ranks', () => {
        const digits = [0, 0, 0, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9];

        expect(getRankedDigitsFromDigits(digits, 20, 'most_10')).toHaveLength(1);
        expect(getRankedDigitsFromDigits(digits, 20, 'least_10')).toHaveLength(1);
    });
});

describe('Trading Lab Strategy Builder digit and movement conditions', () => {
    it('supports parity, value comparisons, match, differs, barriers, and groups', () => {
        const even = { ...createDefaultCondition('digits'), lookback: 2, digitOperator: 'even' as const };
        const match = { ...even, digitOperator: 'match' as const, digitValue: 4 };
        const differs = { ...even, digitOperator: 'differs' as const, digitValue: 5 };
        const above = { ...even, digitOperator: 'above_barrier' as const, digitValue: 3 };
        const group = { ...even, digitOperator: 'within_group' as const, groupPreset: 'custom' as const, customGroup: '2,4,8' };
        const quotes = [100.12, 100.14];

        expect(evaluateStrategyCondition(even, quotes, 2).matched).toBe(true);
        expect(evaluateStrategyCondition(match, quotes, 2).matched).toBe(false);
        expect(evaluateStrategyCondition(differs, quotes, 2).matched).toBe(true);
        expect(evaluateStrategyCondition(above, quotes, 2).matched).toBe(false);
        expect(evaluateStrategyCondition(group, quotes, 2).matched).toBe(true);
    });

    it('supports low, mid, high, and sanitized custom digit groups', () => {
        expect(parseDigitGroup('low_0_4', '')).toEqual([0, 1, 2, 3, 4]);
        expect(parseDigitGroup('mid_3_6', '')).toEqual([3, 4, 5, 6]);
        expect(parseDigitGroup('high_5_9', '')).toEqual([5, 6, 7, 8, 9]);
        expect(parseDigitGroup('custom', '9, 3, 3, x, 12, 1')).toEqual([1, 3, 9]);
    });

    it('supports inclusive and ranked digit comparisons with exact or-more windows', () => {
        const base = { ...createDefaultCondition('digits'), lookback: 2 };
        const lessOrEqual = { ...base, digitOperator: 'less_or_equal' as const, digitValue: 3 };
        const greaterOrEqual = { ...base, digitOperator: 'greater_or_equal' as const, digitValue: 2 };
        const rankedTarget = {
            ...lessOrEqual,
            digitTargetMode: 'ranked' as const,
            digitTargetRank: 'most_1' as const,
            digitTargetLookback: 10,
        };
        const orMore = { ...lessOrEqual, countMode: 'at_least' as const };
        const quotes = [100.03, 100.03, 100.03, 100.04, 100.05, 100.06, 100.07, 100.08, 100.02, 100.03];

        expect(evaluateStrategyCondition(lessOrEqual, quotes, 2).matched).toBe(true);
        expect(evaluateStrategyCondition(greaterOrEqual, quotes, 2).matched).toBe(true);
        expect(evaluateStrategyCondition(rankedTarget, quotes, 2).matched).toBe(true);
        expect(evaluateStrategyCondition(orMore, [...quotes, 100.01], 2).matched).toBe(true);
        expect(evaluateStrategyCondition(orMore, [...quotes, 100.04], 2).matched).toBe(false);
    });

    it('distinguishes net rise/fall from strict only-ups/only-downs', () => {
        const rise = { ...createDefaultCondition('moves'), lookback: 2, movementOperator: 'rise' as const };
        const onlyUps = { ...rise, movementOperator: 'only_ups' as const };

        expect(evaluateStrategyCondition(rise, [100, 103, 102], 2).matched).toBe(true);
        expect(evaluateStrategyCondition(onlyUps, [100, 103, 102], 2).matched).toBe(false);
        expect(evaluateStrategyCondition(onlyUps, [100, 101, 102], 2).matched).toBe(true);
    });

    it('treats or-more movement windows as contiguous directional runs', () => {
        const rising = {
            ...createDefaultCondition('moves'),
            lookback: 2,
            countMode: 'at_least' as const,
            movementOperator: 'rise' as const,
        };

        expect(evaluateStrategyCondition(rising, [100, 99, 100, 101, 102], 2).matched).toBe(true);
        expect(evaluateStrategyCondition(rising, [100, 101, 100, 101], 2).matched).toBe(false);
    });
});

describe('Trading Lab Strategy Builder percentage rankings', () => {
    const quotes = [100.01, 101.01, 102.01, 100.02, 101.02, 100.03, 100.04, 100.05, 100.06, 100.07];

    it('exposes individual most/least ranks and top/bottom groups', () => {
        expect(getRankedDigits(quotes, 2, 10, 'most_1')).toEqual([1]);
        expect(getRankedDigits(quotes, 2, 10, 'most_2')).toEqual([2]);
        expect(getRankedDigits(quotes, 2, 10, 'top_3')).toEqual([1, 2, 3]);
        expect(getRankedDigits(quotes, 2, 10, 'bottom_2')).toHaveLength(2);
        // Tick-analyser behaviour: compute from available data, not require exact sample size.
        // 9 quotes with dp=2 → digits [1,1,2,2,3,3,4,5,6] → most_1 = 1 (count 2, tied with 2 and 3, but 1 < 2 < 3).
        expect(getRankedDigits(quotes.slice(0, 9), 2, 10, 'most_1')).toEqual([1]);
    });

    it('tests ranked digits by parity, value, and group membership with ANY or ALL', () => {
        const base = {
            ...createDefaultCondition('percentage'),
            percentageLookback: 10,
            percentageRank: 'top_3' as const,
        };
        const anyOdd = { ...base, percentageTest: 'odd' as const, percentageScope: 'any' as const };
        const allOdd = { ...base, percentageTest: 'odd' as const, percentageScope: 'all' as const };
        const inGroup = {
            ...base,
            percentageTest: 'within_group' as const,
            percentageScope: 'all' as const,
            percentageGroupPreset: 'custom' as const,
            percentageCustomGroup: '1,2,3',
        };

        expect(evaluateStrategyCondition(anyOdd, quotes, 2).matched).toBe(true);
        expect(evaluateStrategyCondition(allOdd, quotes, 2).matched).toBe(false);
        expect(evaluateStrategyCondition(inGroup, quotes, 2).matched).toBe(true);
    });

    it('supports exact even and odd percentage targets from a digit or another rank', () => {
        const base = {
            ...createDefaultCondition('percentage'),
            percentageLookback: 10,
            percentageRank: 'most_1' as const,
            percentageScope: 'any' as const,
        };
        const exactOdd = { ...base, percentageTest: 'exact_odd' as const, percentageValue: 1 };
        const wrongParity = { ...exactOdd, percentageTest: 'exact_even' as const };
        const rankedTarget = {
            ...exactOdd,
            percentageTargetMode: 'ranked' as const,
            percentageTargetRank: 'most_1' as const,
        };

        expect(evaluateStrategyCondition(exactOdd, quotes, 2).matched).toBe(true);
        expect(evaluateStrategyCondition(wrongParity, quotes, 2).matched).toBe(false);
        expect(evaluateStrategyCondition(rankedTarget, quotes, 2).matched).toBe(true);
    });
});

describe('Trading Lab Strategy Builder candle and logic conditions', () => {
    const candles = [
        { epoch: 0, open: 100, close: 101 },
        { epoch: 60, open: 101, close: 102 },
        { epoch: 120, open: 102, close: 99 },
    ];

    it('uses only closed candles across configurable timeframe units', () => {
        const condition = {
            ...createDefaultCondition('candles'),
            candleCount: 2,
            candleTimeframe: 1,
            candleTimeframeUnit: 'm' as const,
            candleDirection: 'bullish' as const,
        };

        expect(getClosedCandles(candles, 60, 170).map(candle => candle.epoch)).toEqual([0, 60]);
        expect(evaluateCandleCondition(condition, candles, 170).matched).toBe(true);
        expect(evaluateCandleCondition(condition, candles, 181).matched).toBe(false);
        expect(getCandleTimeframeSeconds(15, 's')).toBe(15);
        expect(getCandleTimeframeSeconds(2, 'm')).toBe(120);
        expect(getCandleTimeframeSeconds(3, 'h')).toBe(10800);
        expect(getCandleTimeframeSeconds(2, 'd')).toBe(172800);
    });

    it('treats or-more candle windows as contiguous closed-candle runs', () => {
        const condition = {
            ...createDefaultCondition('candles'),
            candleCount: 2,
            countMode: 'at_least' as const,
            candleDirection: 'bullish' as const,
        };
        const extended = [
            { epoch: 0, open: 100, close: 99 },
            { epoch: 60, open: 99, close: 100 },
            { epoch: 120, open: 100, close: 101 },
            { epoch: 180, open: 101, close: 102 },
        ];

        expect(evaluateCandleCondition(condition, extended, 241).matched).toBe(true);
        expect(evaluateCandleCondition(condition, [...extended, { epoch: 240, open: 102, close: 101 }], 301).matched).toBe(false);
    });

    it('combines setup conditions using group-based ALL logic', () => {
        const conditions = [createDefaultCondition('digits'), createDefaultCondition('moves')];
        const rule = strategy({ conditions });
        const signals = [
            { matched: true, signalKey: 'digit-window' },
            { matched: false, signalKey: 'move-window' },
        ];

        expect(combineConditionSignals(rule, signals).matched).toBe(false);
    });

    it('requires main group ALL and allows OR IF groups as alternatives', () => {
        const condA = { ...createDefaultCondition('digits'), digitOperator: 'even' as const };
        const condC = { ...createDefaultCondition('digits'), digitOperator: 'odd' as const, lookback: 1 };
        const rule = strategy({
            conditionGroups: [
                { id: 'g0', conditions: [condA] },
                { id: 'g1', conditions: [condC] },
            ],
        });

        const mainPassesOrIfPasses = [
            { matched: true, signalKey: 'digit-even' },
            { matched: true, signalKey: 'digit-odd' },
        ];
        expect(combineConditionSignals(rule, mainPassesOrIfPasses).matched).toBe(true);

        const mainPassesOrIfFails = [
            { matched: true, signalKey: 'digit-even' },
            { matched: false, signalKey: 'digit-odd' },
        ];
        expect(combineConditionSignals(rule, mainPassesOrIfFails).matched).toBe(false);

        const mainFailsOrIfPasses = [
            { matched: false, signalKey: 'digit-even' },
            { matched: true, signalKey: 'digit-odd' },
        ];
        expect(combineConditionSignals(rule, mainFailsOrIfPasses).matched).toBe(false);
    });
});

describe('Trading Lab Strategy Builder breakout and confirmation runtime', () => {
    const setupSignal = { matched: true, signalKey: 'setup-window' };

    it('executes immediately when setup has no breakout or confirmation', () => {
        const result = advanceStrategyRuntime(strategy(), setupSignal, [100.12], 2, 1);

        expect(result.signal.matched).toBe(true);
        expect(result.state.phase).toBe('setup');
    });

    it('arms a valid setup until the configured live candle entry window opens', () => {
        const rule = strategy({
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'candle_timing',
                timingSegment: 'ending',
                timingWindow: 5,
                timingWindowUnit: 's',
                timingTimeframe: 1,
                timingTimeframeUnit: 'm',
            },
        });
        const armed = advanceStrategyRuntime(
            rule,
            setupSignal,
            [100.12],
            2,
            1,
            undefined,
            { matched: false, signalKey: '' },
        );
        const triggered = advanceStrategyRuntime(
            rule,
            setupSignal,
            [100.12, 100.13],
            2,
            2,
            armed.state,
            { matched: true, signalKey: 'live-candle:120:ending:any' },
        );

        expect(armed.state.phase).toBe('confirmation');
        expect(triggered.signal).toEqual({
            matched: true,
            signalKey: 'strategy:test-strategy:live-candle:120:ending:any',
        });
    });

    it('disarms live candle timing when the setup is no longer valid', () => {
        const rule = strategy({
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'candle_timing',
            },
        });
        const armed = advanceStrategyRuntime(
            rule,
            setupSignal,
            [100.12],
            2,
            1,
            undefined,
            { matched: false, signalKey: '' },
        );
        const stale = advanceStrategyRuntime(
            rule,
            { matched: false, signalKey: '' },
            [100.12, 100.13],
            2,
            2,
            armed.state,
            { matched: true, signalKey: 'live-candle:120:ending:any' },
        );

        expect(stale.signal.matched).toBe(false);
        expect(stale.state.phase).toBe('setup');
    });

    it('arms on setup and waits for a later breakout landing', () => {
        const rule = strategy({
            breakout: { enabled: true, landing: { type: 'any_odd', value: 5, groupPreset: 'low_0_4', customGroup: '', rank: 'most_1', percentageLookback: 10 } },
        });
        const armed = advanceStrategyRuntime(rule, setupSignal, [100.12], 2, 1);
        const repeated = advanceStrategyRuntime(rule, setupSignal, [100.12], 2, 1, armed.state);
        const landed = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.12, 100.13], 2, 2, repeated.state);

        expect(armed.state.phase).toBe('breakout');
        expect(repeated.signal.matched).toBe(false);
        expect(landed.signal.matched).toBe(true);
    });

    it('waits for an exact same-direction confirmation sequence', () => {
        const rule = strategy({
            confirmation: { ...createDefaultStrategyDraft().confirmation, mode: 'exact_same', referenceDirection: 'rise', count: 2 },
        });
        const armed = advanceStrategyRuntime(rule, setupSignal, [100], 2, 1);
        const first = advanceStrategyRuntime(rule, setupSignal, [100, 101], 2, 2, armed.state);
        const second = advanceStrategyRuntime(rule, setupSignal, [100, 101, 102], 2, 3, first.state);

        expect(first.signal.matched).toBe(false);
        expect(first.state.sequenceCount).toBe(1);
        expect(second.signal.matched).toBe(true);
    });

    it('supports opposite-direction sequences and breakout after a sequence', () => {
        const opposite = strategy({
            confirmation: { ...createDefaultStrategyDraft().confirmation, mode: 'at_least_opposite', referenceDirection: 'rise', count: 2 },
        });
        const oppositeArmed = advanceStrategyRuntime(opposite, setupSignal, [100], 2, 1);
        const oppositeOne = advanceStrategyRuntime(opposite, setupSignal, [100, 99], 2, 2, oppositeArmed.state);
        const oppositeTwo = advanceStrategyRuntime(opposite, setupSignal, [100, 99, 98], 2, 3, oppositeOne.state);

        const sequence = strategy({
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'sequence_breakout',
                referenceDirection: 'rise',
                count: 2,
                landing: { type: 'any_odd', value: 5, groupPreset: 'low_0_4', customGroup: '', rank: 'most_1', percentageLookback: 10 },
            },
        });
        const sequenceArmed = advanceStrategyRuntime(sequence, setupSignal, [100], 2, 1);
        const sequenceOne = advanceStrategyRuntime(sequence, setupSignal, [100, 101], 2, 2, sequenceArmed.state);
        const sequenceTwo = advanceStrategyRuntime(sequence, setupSignal, [100, 101, 102], 2, 3, sequenceOne.state);
        const breakout = advanceStrategyRuntime(sequence, setupSignal, [100, 101, 102, 102.03], 2, 4, sequenceTwo.state);

        expect(oppositeTwo.signal.matched).toBe(true);
        expect(sequenceTwo.state.phase).toBe('confirmation_breakout');
        expect(breakout.signal.matched).toBe(true);
    });

    it('supports timed digit breakout, reappearance, and second-breakout confirmations', () => {
        const landing = { type: 'above' as const, value: 3, groupPreset: 'low_0_4' as const, customGroup: '', rank: 'most_1' as const, percentageLookback: 10 };
        const confirmation = {
            ...createDefaultStrategyDraft().confirmation,
            mode: 'breakout_reappearance_second_breakout' as const,
            timeoutTicks: 3,
            landing,
        };
        const rule = strategy({
            conditions: [{ ...createDefaultCondition('digits'), lookback: 2, digitOperator: 'less_or_equal', digitValue: 3 }],
            confirmation,
        });
        const armed = advanceStrategyRuntime(rule, setupSignal, [100.02, 100.03], 2, 1);
        const firstBreakout = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04], 2, 2, armed.state);
        const reappeared = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04, 100.02], 2, 3, firstBreakout.state);
        const secondBreakout = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04, 100.02, 100.05], 2, 4, reappeared.state);

        expect(armed.state.phase).toBe('confirmation_breakout');
        expect(firstBreakout.state.phase).toBe('confirmation_reappearance');
        expect(reappeared.state.phase).toBe('confirmation_second_breakout');
        expect(secondBreakout.signal.matched).toBe(true);
    });

    it('executes a digit-sequence breakout without forcing a landing filter', () => {
        const rule = strategy({
            conditions: [{ ...createDefaultCondition('digits'), lookback: 2, digitOperator: 'less_or_equal', digitValue: 3 }],
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'digit_sequence_breakout',
                timeoutTicks: 4,
                landingEnabled: false,
                landing: { ...createDefaultStrategyDraft().confirmation.landing, type: 'any_odd' },
            },
        });
        const armed = advanceStrategyRuntime(rule, setupSignal, [100.02, 100.03], 2, 1);
        const breakout = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04], 2, 2, armed.state);

        expect(breakout.signal.matched).toBe(true);
    });

    it('applies breakout landing only when its optional filter is enabled', () => {
        const rule = strategy({
            conditions: [{ ...createDefaultCondition('digits'), lookback: 2, digitOperator: 'less_or_equal', digitValue: 3 }],
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'digit_sequence_breakout',
                timeoutTicks: 4,
                landingEnabled: true,
                landing: { ...createDefaultStrategyDraft().confirmation.landing, type: 'any_odd' },
            },
        });
        const armed = advanceStrategyRuntime(rule, setupSignal, [100.02, 100.03], 2, 1);
        const evenBreakout = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04], 2, 2, armed.state);
        const oddBreakout = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04, 100.05], 2, 3, evenBreakout.state);

        expect(evenBreakout.signal.matched).toBe(false);
        expect(oddBreakout.signal.matched).toBe(true);
    });

    it('treats any one tick back inside the original setup as reappearance', () => {
        const rule = strategy({
            conditions: [{ ...createDefaultCondition('digits'), lookback: 2, digitOperator: 'less_or_equal', digitValue: 3 }],
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'breakout_reappearance_second_breakout',
                landingEnabled: false,
            },
        });
        const armed = advanceStrategyRuntime(rule, setupSignal, [100.02, 100.03], 2, 1);
        const firstBreakout = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04], 2, 2, armed.state);
        const reappearedOnNewInsideDigit = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04, 100.01], 2, 3, firstBreakout.state);
        const stillInside = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04, 100.01, 100.02], 2, 4, reappearedOnNewInsideDigit.state);
        const secondBreakout = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04, 100.01, 100.02, 100.06], 2, 5, stillInside.state);

        expect(reappearedOnNewInsideDigit.state.phase).toBe('confirmation_second_breakout');
        expect(stillInside.signal.matched).toBe(false);
        expect(secondBreakout.signal.matched).toBe(true);
    });

    it('requires a new revision before setup can restart after execution', () => {
        const rule = strategy();
        const executed = advanceStrategyRuntime(rule, setupSignal, [100.02], 2, 7);
        const sameRevision = advanceStrategyRuntime(rule, setupSignal, [100.02], 2, 7, executed.state);
        const nextRevision = advanceStrategyRuntime(rule, setupSignal, [100.02, 100.04], 2, 8, sameRevision.state);

        expect(executed.signal.matched).toBe(true);
        expect(sameRevision.signal.matched).toBe(false);
        expect(nextRevision.signal.matched).toBe(true);
    });

    it('invalidates digit confirmations when their tick limit expires', () => {
        const rule = strategy({
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'digit_sequence_breakout',
                timeoutTicks: 2,
                landing: { ...createDefaultStrategyDraft().confirmation.landing, type: 'above', value: 3 },
            },
        });
        const armed = advanceStrategyRuntime(rule, setupSignal, [100.02, 100.03], 2, 1);
        const expired = advanceStrategyRuntime(rule, { matched: false, signalKey: '' }, [100.02, 100.03, 100.04], 2, 4, armed.state);

        expect(expired.signal.matched).toBe(false);
        expect(expired.state.phase).toBe('setup');
    });

    it('evaluates landing groups and ranked digits', () => {
        const groupLanding = { type: 'group' as const, value: 5, groupPreset: 'custom' as const, customGroup: '2,4,6', rank: 'most_1' as const, percentageLookback: 10 };
        const rankedLanding = { ...groupLanding, type: 'ranked' as const, rank: 'most_1' as const };
        const rankedQuotes = [100.01, 101.01, 102.01, 100.02, 101.02, 100.03, 100.04, 100.05, 100.06, 101.01];

        expect(evaluateLandingRule(groupLanding, [100.14], 2)).toBe(true);
        expect(evaluateLandingRule(rankedLanding, rankedQuotes, 2)).toBe(true);
    });
    it('walks numbered setup blocks in order before producing one trade signal', () => {
        const first = { ...createDefaultCondition('digits'), id: 'block-1' };
        const second = { ...createDefaultCondition('moves'), id: 'block-2' };
        const rule = strategy({
            conditions: [first, second],
            setupChain: { mode: 'sequential', startBlockId: 'block-1', routes: [] },
        });
        const firstResult = advanceStrategyChainRuntime(
            rule,
            [{ matched: true, signalKey: 'first' }, { matched: false, signalKey: '' }],
            [100.01, 100.02],
            2,
            1,
            100,
        );
        const secondResult = advanceStrategyChainRuntime(
            rule,
            [{ matched: false, signalKey: '' }, { matched: true, signalKey: 'second' }],
            [100.01, 100.02, 100.03],
            2,
            2,
            101,
            firstResult.state,
        );

        expect(firstResult.signal.matched).toBe(false);
        expect(secondResult.signal.matched).toBe(true);
    });

    it('supports a custom route to a numbered block in another setup group', () => {
        const first = { ...createDefaultCondition('digits'), id: 'block-a' };
        const second = { ...createDefaultCondition('moves'), id: 'block-b' };
        const rule = strategy({
            conditionGroups: [
                { id: 'group-a', conditions: [first] },
                { id: 'group-b', conditions: [second] },
            ],
            setupChain: {
                mode: 'custom',
                startBlockId: 'block-a',
                routes: [{ id: 'route-a-b', fromBlockId: 'block-a', event: 'confirmed', to: 'block-b' }],
            },
        });
        const routed = advanceStrategyChainRuntime(
            rule,
            [{ matched: true, signalKey: 'a' }, { matched: false, signalKey: '' }],
            [100.01, 100.02],
            2,
            1,
            100,
        );
        const executed = advanceStrategyChainRuntime(
            rule,
            [{ matched: false, signalKey: '' }, { matched: true, signalKey: 'b' }],
            [100.01, 100.02, 100.03],
            2,
            2,
            101,
            routed.state,
        );

        expect(routed.state.groups['group-b'].activeBlockId).toBe('block-b');
        expect(executed.signal.matched).toBe(true);
        expect(executed.triggeredGroupIndex).toBe(1);
    });

    it('waits for a manual entry point after setup completes', () => {
        const entryCondition = { ...createDefaultCondition('digits'), id: 'entry-block' };
        const rule = strategy({
            entryPoint: {
                ...createDefaultStrategyDraft().entryPoint,
                enabled: true,
                mode: 'manual',
                source: 'digits',
                condition: entryCondition,
            },
        });
        const setup = advanceStrategyChainRuntime(
            rule,
            [{ matched: true, signalKey: 'setup' }],
            [100.02],
            2,
            1,
            100,
        );
        const entered = advanceStrategyChainRuntime(
            rule,
            [{ matched: false, signalKey: '' }],
            [100.02, 100.04],
            2,
            2,
            101,
            setup.state,
            {},
            { matched: true, signalKey: 'manual-entry' },
        );

        expect(setup.signal.matched).toBe(false);
        expect(setup.state.phase).toBe('entry');
        expect(entered.signal.matched).toBe(true);
    });

    it('uses the entry point owned by the OR IF path that produced the signal', () => {
        const first = { ...createDefaultCondition('digits'), id: 'first-path-block' };
        const second = { ...createDefaultCondition('moves'), id: 'second-path-block' };
        const secondEntry = { ...createDefaultCondition('digits'), id: 'second-path-entry' };
        const rule = strategy({
            conditions: [first, second],
            conditionGroups: [
                { id: 'first-path', conditions: [first] },
                {
                    id: 'second-path',
                    conditions: [second],
                    actionOverride: { action: 'fall', actionDuration: 2, actionDurationUnit: 't' },
                    entryPoint: {
                        ...createDefaultStrategyDraft().entryPoint,
                        enabled: true,
                        source: 'digits',
                        condition: secondEntry,
                    },
                },
            ],
        });
        const setup = advanceStrategyChainRuntime(
            rule,
            [{ matched: false, signalKey: '' }, { matched: true, signalKey: 'second-setup' }],
            [100.01, 100.02],
            2,
            1,
            100,
        );
        const entered = advanceStrategyChainRuntime(
            rule,
            [{ matched: false, signalKey: '' }, { matched: false, signalKey: '' }],
            [100.01, 100.02, 100.03],
            2,
            2,
            101,
            setup.state,
            {},
            { matched: false, signalKey: '' },
            { 'second-path': { matched: true, signalKey: 'second-entry' } },
        );

        expect(setup.state.phase).toBe('entry');
        expect(setup.triggeredGroupIndex).toBe(1);
        expect(entered.signal.matched).toBe(true);
        expect(entered.triggeredGroupIndex).toBe(1);
        expect(describeStrategy(rule)).toContain('OR IF');
        expect(describeStrategy(rule)).toContain('trade Fall for 2 ticks');
    });

    it('uses a fresh smart window, arms a trigger, and resets after execution', () => {
        const rule = strategy({
            action: 'over',
            actionValue: 2,
            entryPoint: {
                ...createDefaultStrategyDraft().entryPoint,
                enabled: true,
                mode: 'smart',
                analysisWindowSeconds: 5,
            },
        });
        let result = advanceStrategyChainRuntime(
            rule,
            [{ matched: true, signalKey: 'setup' }],
            [100.00],
            2,
            1,
            100,
        );
        const smartQuotes = [100.00, 100.05, 100.00, 100.06, 100.00];
        smartQuotes.forEach((quote, index) => {
            result = advanceStrategyChainRuntime(
                rule,
                [{ matched: false, signalKey: '' }],
                [quote],
                2,
                index + 2,
                101 + index,
                result.state,
                {},
                { matched: index === 0, signalKey: index === 0 ? 'configured' : '' },
            );
        });

        expect(result.signal.matched).toBe(false);
        expect(result.state.smartWindow.armedTriggerDigit).toBe(0);
        const executed = advanceStrategyChainRuntime(
            rule,
            [{ matched: false, signalKey: '' }],
            [100.00],
            2,
            10,
            107,
            result.state,
        );
        expect(executed.signal.matched).toBe(true);
        expect(executed.state.smartWindow.quotes).toEqual([]);
        expect(selectSmartEntryTrigger('over', 2, smartQuotes, 2)).toBe(0);
    });
});

describe('Trading Lab Strategy Builder summaries and serialization', () => {
    it('preserves multiple explicit trade actions inside one setup path', () => {
        const base = createDefaultStrategyDraft();
        const rule = strategy({
            conditionGroups: [{
                ...base.conditionGroups[0],
                tradeActions: [
                    {
                        id: 'rise-action',
                        action: 'rise',
                        actionValue: 5,
                        actionBarrierMode: 'manual',
                        actionBarrierRank: 'most_1',
                        actionBarrierLookback: 1000,
                        actionDuration: 1,
                        actionDurationUnit: 't',
                    },
                    {
                        id: 'fall-action',
                        action: 'fall',
                        actionValue: 5,
                        actionBarrierMode: 'manual',
                        actionBarrierRank: 'most_1',
                        actionBarrierLookback: 1000,
                        actionDuration: 2,
                        actionDurationUnit: 't',
                    },
                ],
            }],
        });

        expect(rule.conditionGroups[0].tradeActions?.map(action => action.id)).toEqual(['rise-action', 'fall-action']);
        expect(describeStrategy(rule)).toContain('trade Rise for 1 tick, then trade Fall for 2 ticks');
    });

    it('produces a readable multi-stage strategy summary', () => {
        const conditions = [
            { ...createDefaultCondition('digits'), digitOperator: 'within_group' as const, groupPreset: 'low_0_4' as const },
            { ...createDefaultCondition('moves'), movementOperator: 'only_ups' as const },
        ];
        const rule = strategy({
            logic: 'all',
            conditions,
            breakout: { enabled: true, landing: { type: 'any_odd', value: 5, groupPreset: 'low_0_4', customGroup: '', rank: 'most_1', percentageLookback: 100 } },
            action: 'matches',
            actionValue: 7,
        });

        expect(describeStrategy(rule)).toContain('IF last 2 digits are Within Group Low 0-4 AND last 2 moves are Only Ups');
        expect(describeStrategy(rule)).toContain('wait for Any Odd');
        expect(describeStrategy(rule)).toContain('THEN trade Matches 7 for 1 tick');
    });

    it('keeps Bollinger and moving average settings independent and places timing after THEN', () => {
        const liveCandle = {
            ...createDefaultCondition('live_candle'),
            liveCandleSegment: 'full' as const,
            liveCandleDirection: 'bullish' as const,
            analysisTimeframe: 1,
            analysisTimeframeUnit: 'm' as const,
        };
        const bollinger = {
            ...createDefaultCondition('indicator'),
            indicatorLeft: 'price' as const,
            indicatorComparison: 'above' as const,
            indicatorRight: 'bollinger_upper' as const,
            analysisTimeframe: 1,
            analysisTimeframeUnit: 'm' as const,
            bollingerPeriod: 10,
            bollingerDeviation: 0.9,
            movingAveragePeriod: 50,
        };
        const rule = strategy({
            conditions: [liveCandle, bollinger],
            confirmation: {
                ...createDefaultStrategyDraft().confirmation,
                mode: 'candle_timing',
                timingSegment: 'ending',
                timingWindow: 5,
                timingWindowUnit: 's',
                timingTimeframe: 1,
                timingTimeframeUnit: 'm',
            },
            action: 'rise',
            actionDuration: 1,
            actionDurationUnit: 't',
        });
        const summary = describeStrategy(rule);

        expect(summary).toBe('IF the live 1m candle is bullish AND Price is above Upper Bollinger Band on 1m (BB 10, 0.900), THEN in the last 5 seconds of the live 1m candle, trade Rise for 1 tick');
        expect(summary).not.toContain('MA 50');
    });

    it('mentions moving average settings only when the rule selects that indicator', () => {
        const indicator = {
            ...createDefaultCondition('indicator'),
            indicatorLeft: 'moving_average' as const,
            indicatorRight: 'bollinger_upper' as const,
        };
        const summary = describeStrategy(strategy({ conditions: [indicator] }));

        expect(summary).toContain('(BB 10, 0.900; Exponential MA 50)');
    });

    it('queues simultaneous matches so each enabled strategy can execute once', () => {
        const first = strategy({ id: 'first' });
        const second = strategy({ id: 'second' });
        const signal = { matched: true, signalKey: 'revision-1' };
        const initial = resolveFreshStrategySignals([{ strategy: first, signal }, { strategy: second, signal }], {});
        expect(initial.triggered?.strategy.id).toBe('first');
        expect(initial.pending.map(candidate => candidate.strategy.id)).toEqual(['second']);
        expect(initial.consumedSignals).toEqual({ first: 'revision-1', second: 'revision-1' });
        expect(resolveFreshStrategySignals(
            [{ strategy: first, signal }, { strategy: second, signal }],
            initial.consumedSignals,
        ).triggered).toBeNull();
        expect(createDefaultRuntimeState().phase).toBe('setup');
    });

    it('deduplicates the same strategy signal received from parallel market scanners', () => {
        const rule = strategy({ id: 'parallel-scan' });
        const signal = { matched: true, signalKey: 'strategy:parallel-scan:revision:2' };
        const firstMarket = resolveFreshStrategySignals([{ strategy: rule, signal }], {});
        const secondMarket = resolveFreshStrategySignals([{ strategy: rule, signal }], firstMarket.consumedSignals);

        expect(firstMarket.triggered?.strategy.id).toBe('parallel-scan');
        expect(secondMarket.triggered).toBeNull();
        expect(secondMarket.pending).toEqual([]);
    });
});

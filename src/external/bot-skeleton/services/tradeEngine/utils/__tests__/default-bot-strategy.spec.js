import {
    advanceDefaultBotStrategyAction,
    createDefaultBotStrategyMarketState,
    discardDefaultBotStrategySignal,
    evaluateDefaultBotStrategy,
    getDefaultBotStrategyCandleRequirements,
    ingestDefaultBotStrategyTick,
    markDefaultBotStrategyActionDispatched,
    normalizeDefaultBotStrategyConfig,
    seedDefaultBotStrategyCandles,
    seedDefaultBotStrategyTicks,
    shouldReplaceDefaultBotAutoMarketCandidate,
} from '../default-bot-strategy';

const createStrategy = (condition, overrides = {}) => ({
    enabled: true,
    mode: 'strategy_builder',
    paths: [
        {
            id: 'path-1',
            chainMode: 'sequential',
            conditions: [{ id: 'condition-1', confirmation: { mode: 'none' }, ...condition }],
            actions: [{ id: 'action-1', contract: 'CALL' }],
        },
    ],
    ...overrides,
});

const createState = (symbol, quotes, epochs = quotes.map((_, index) => 100 + index)) => {
    const state = createDefaultBotStrategyMarketState({ symbol, decimalPlaces: 2 });
    seedDefaultBotStrategyTicks(state, quotes, epochs);
    return state;
};

describe('default bot strategy runtime', () => {
    it('normalizes disabled defaults without activating runtime work', () => {
        const config = normalizeDefaultBotStrategyConfig({});

        expect(config.enabled).toBe(false);
        expect(config.autoMarketMonitor).toBe(false);
        expect(config.paths).toEqual([]);
    });

    it('holds one qualified signal per latch and suppresses it once dispatched', () => {
        const strategy = createStrategy({ source: 'moves', lookback: 2, countMode: 'exact', movement: 'rise' });
        const state = createState('R_10', [1, 2, 3]);

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({
            matched: true,
            pathId: 'path-1',
        });
        // The qualified signal stays available while its dispatch is pending, so a
        // deferred purchase (synchronized window, blocked request) can consume it.
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(true);
        // Dispatching the signal suppresses re-matching until settlement advances
        // the action chain, so one qualifying event cannot purchase twice.
        expect(markDefaultBotStrategyActionDispatched(state, 'path-1', 0)).toBe(true);
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
    });

    it('keeps breakout confirmation state inside its own market', () => {
        const strategy = createStrategy({
            source: 'moves',
            lookback: 2,
            countMode: 'exact',
            movement: 'rise',
            confirmation: { mode: 'breakout', breakoutLanding: 'fall', breakoutTimeout: 2 },
        });
        const firstMarket = createState('R_10', [1, 2, 3]);
        const secondMarket = createState('R_25', [4, 3, 2]);

        expect(evaluateDefaultBotStrategy(strategy, firstMarket).matched).toBe(false);
        expect(evaluateDefaultBotStrategy(strategy, secondMarket).matched).toBe(false);
        ingestDefaultBotStrategyTick(firstMarket, { epoch: 104, quote: 2 });

        expect(evaluateDefaultBotStrategy(strategy, firstMarket).matched).toBe(true);
        expect(evaluateDefaultBotStrategy(strategy, secondMarket).matched).toBe(false);
    });

    it('validates the actual digit breakout tick against its landing rule', () => {
        const strategy = createStrategy({
            source: 'digits',
            digitLookback: 2,
            digitCountMode: 'exact',
            digitOperator: 'under',
            digitValue: 5,
            confirmation: {
                mode: 'digit_breakout',
                breakoutLanding: 'odd',
                breakoutTimeout: 3,
            },
        });
        const state = createState('1HZ10V', [10.01, 10.02]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 103, quote: 10.06 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 104, quote: 10.07 });
        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true, pathId: 'path-1' });
    });

    it('supports reappearance confirmation without forcing a breakout landing filter', () => {
        const strategy = createStrategy({
            source: 'digits',
            digitLookback: 2,
            digitCountMode: 'exact',
            digitOperator: 'under',
            digitValue: 5,
            confirmation: {
                mode: 'reappearance',
                reappearanceLanding: 'odd',
                reappearanceTimeout: 2,
            },
        });
        const state = createState('1HZ10V', [10.01, 10.02]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 103, quote: 10.07 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 104, quote: 10.03 });

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true, pathId: 'path-1' });
    });

    it('executes only after breakout, reappearance, and the configured second breakout', () => {
        const strategy = createStrategy({
            source: 'digits',
            digitLookback: 2,
            digitCountMode: 'exact',
            digitOperator: 'under',
            digitValue: 5,
            confirmation: {
                mode: 'breakout_reappearance_second_breakout',
                breakoutLanding: 'equal',
                breakoutLandingValue: 7,
                breakoutTimeout: 2,
                reappearanceLanding: 'equal',
                reappearanceLandingValue: 4,
                reappearanceTimeout: 2,
                secondBreakoutLanding: 'equal',
                secondBreakoutLandingValue: 9,
                secondBreakoutTimeout: 2,
            },
        });
        const state = createState('1HZ10V', [10.01, 10.02]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 103, quote: 10.07 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 104, quote: 10.04 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 105, quote: 10.09 });

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true, pathId: 'path-1' });
    });

    it('expires a second breakout cleanly when its tick window closes', () => {
        const strategy = createStrategy({
            source: 'digits',
            digitLookback: 2,
            digitOperator: 'under',
            digitValue: 5,
            confirmation: {
                mode: 'breakout_reappearance_second_breakout',
                breakoutLanding: 'any',
                breakoutTimeout: 2,
                reappearanceLanding: 'any',
                reappearanceTimeout: 2,
                secondBreakoutLanding: 'any',
                secondBreakoutTimeout: 1,
            },
        });
        const state = createState('1HZ10V', [10.01, 10.02]);

        evaluateDefaultBotStrategy(strategy, state);
        ingestDefaultBotStrategyTick(state, { epoch: 103, quote: 10.07 });
        evaluateDefaultBotStrategy(strategy, state);
        ingestDefaultBotStrategyTick(state, { epoch: 104, quote: 10.04 });
        evaluateDefaultBotStrategy(strategy, state);
        ingestDefaultBotStrategyTick(state, { epoch: 105, quote: 10.03 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 106, quote: 10.08 });

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
    });

    it('keeps legacy digit confirmation modes valid when loading saved strategies', () => {
        const normalized = normalizeDefaultBotStrategyConfig(
            createStrategy({
                source: 'digits',
                confirmation: { mode: 'digit_breakout_reappearance' },
            })
        );

        expect(normalized.paths[0].conditions[0].confirmation).toMatchObject({
            mode: 'digit_breakout_reappearance',
            secondBreakoutTimeout: 1,
            secondBreakoutLandingRule: { type: 'any' },
        });
    });

    it('keeps digit ranking extraction isolated by market', () => {
        const strategy = createStrategy({
            source: 'percentage',
            percentageLookback: 10,
            percentageRank: 'most_1',
            percentageTest: 'exact',
            percentageValue: 1,
        });
        const firstMarket = createState(
            'R_10',
            Array.from({ length: 10 }, () => 10.01)
        );
        const secondMarket = createState(
            'R_25',
            Array.from({ length: 10 }, () => 10.09)
        );

        expect(evaluateDefaultBotStrategy(strategy, firstMarket).matched).toBe(true);
        expect(evaluateDefaultBotStrategy(strategy, secondMarket).matched).toBe(false);
    });

    it('supports percentage rank groups with any or all within-group matching', () => {
        const quotes = [10.01, 10.01, 10.01, 10.01, 10.02, 10.02, 10.02, 10.03, 10.03, 10.09];
        const allStrategy = createStrategy({
            source: 'percentage',
            percentageLookback: 10,
            percentageRank: 'top_3',
            percentageTest: 'within_group',
            percentageScope: 'all',
            percentageGroup: '1,2,3',
        });
        const anyStrategy = createStrategy({
            source: 'percentage',
            percentageLookback: 10,
            percentageRank: 'bottom_3',
            percentageTest: 'within_group',
            percentageScope: 'any',
            percentageGroup: '0,4,9',
        });

        expect(evaluateDefaultBotStrategy(allStrategy, createState('R_10', quotes)).matched).toBe(true);
        expect(evaluateDefaultBotStrategy(anyStrategy, createState('R_25', quotes)).matched).toBe(true);
    });

    it('compares a percentage rank with another ranked digit without flattening the target', () => {
        const quotes = [10.01, 10.01, 10.01, 10.02, 10.02, 10.03, 10.04, 10.05, 10.06, 10.07];
        const differsStrategy = createStrategy({
            source: 'percentage',
            percentageLookback: 10,
            percentageRank: 'most_1',
            percentageTest: 'differs',
            percentageTargetMode: 'ranked',
            percentageTargetRank: 'most_2',
        });
        const matchStrategy = createStrategy({
            source: 'percentage',
            percentageLookback: 10,
            percentageRank: 'most_1',
            percentageTest: 'exact',
            percentageTargetMode: 'ranked',
            percentageTargetRank: 'most_1',
        });

        expect(evaluateDefaultBotStrategy(differsStrategy, createState('R_50', quotes)).matched).toBe(true);
        expect(evaluateDefaultBotStrategy(matchStrategy, createState('R_75', quotes)).matched).toBe(true);
    });

    it('supports the extended digit match, differs, inclusive, and range operators', () => {
        const stateFor = digit => createState(`R_${digit}`, [Number(`10.0${digit}`)]);

        expect(
            evaluateDefaultBotStrategy(
                createStrategy({ source: 'digits', digitLookback: 1, digitOperator: 'match', digitValue: 4 }),
                stateFor(4)
            ).matched
        ).toBe(true);
        expect(
            evaluateDefaultBotStrategy(
                createStrategy({ source: 'digits', digitLookback: 1, digitOperator: 'differs', digitValue: 4 }),
                stateFor(5)
            ).matched
        ).toBe(true);
        expect(
            evaluateDefaultBotStrategy(
                createStrategy({ source: 'digits', digitLookback: 1, digitOperator: 'less_or_equal', digitValue: 4 }),
                stateFor(4)
            ).matched
        ).toBe(true);
        expect(
            evaluateDefaultBotStrategy(
                createStrategy({
                    source: 'digits',
                    digitLookback: 1,
                    digitOperator: 'range',
                    digitValue: 3,
                    digitValueMax: 6,
                }),
                stateFor(5)
            ).matched
        ).toBe(true);
    });

    it('uses the same Match X rule while waiting for its breakout confirmation', () => {
        const strategy = createStrategy({
            source: 'digits',
            digitLookback: 2,
            digitOperator: 'match',
            digitValue: 8,
            confirmation: {
                mode: 'breakout',
                breakoutLanding: 'any',
                breakoutTimeout: 2,
            },
        });
        const state = createState('1HZ25V', [10.08, 10.08]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 103, quote: 10.04 });

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true, pathId: 'path-1' });
    });

    it('discards an unconsumed market signal and waits for a genuinely fresh setup', () => {
        const strategy = createStrategy({ source: 'digits', digitLookback: 1, digitOperator: 'match', digitValue: 8 });
        const state = createState('1HZ50V', [10.08]);
        const signal = evaluateDefaultBotStrategy(strategy, state);

        expect(signal.matched).toBe(true);
        expect(discardDefaultBotStrategySignal(state, signal.pathId)).toBe(true);
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);

        ingestDefaultBotStrategyTick(state, { epoch: 102, quote: 10.04 });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 103, quote: 10.08 });
        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true, pathId: 'path-1' });
    });

    it('accepts a new matching tick after an older matching signal was discarded', () => {
        const strategy = createStrategy({
            source: 'digits',
            digitLookback: 1,
            digitCountMode: 'at_least',
            digitOperator: 'match',
            digitValue: 8,
        });
        const state = createState('1HZ50V', [10.08]);
        const signal = evaluateDefaultBotStrategy(strategy, state);

        expect(discardDefaultBotStrategySignal(state, signal.pathId)).toBe(true);
        ingestDefaultBotStrategyTick(state, { epoch: 102, quote: 11.08 });

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ matched: true, pathId: 'path-1' });
    });

    it('keeps one latest auto-market candidate and rejects stale or already-consumed replacements', () => {
        expect(
            shouldReplaceDefaultBotAutoMarketCandidate(
                { symbol: 'R_10', tickKey: '200:10.01', consumed: false },
                { symbol: 'R_50', tickKey: '201:20.02' }
            )
        ).toBe(true);
        expect(
            shouldReplaceDefaultBotAutoMarketCandidate(
                { symbol: 'R_10', tickKey: '200:10.01', consumed: false },
                { symbol: 'R_50', tickKey: '199:20.02' }
            )
        ).toBe(false);
        expect(
            shouldReplaceDefaultBotAutoMarketCandidate(
                { symbol: 'R_10', tickKey: '200:10.01', consumed: true },
                { symbol: 'R_50', tickKey: '201:20.02' }
            )
        ).toBe(false);
    });

    it('supports alternate OR paths without mixing their chain state', () => {
        const strategy = createStrategy(
            { source: 'moves', lookback: 2, movement: 'rise' },
            {
                paths: [
                    {
                        id: 'rise-path',
                        conditions: [{ source: 'moves', lookback: 2, movement: 'rise' }],
                        actions: [{ contract: 'CALL' }],
                    },
                    {
                        id: 'fall-path',
                        conditions: [{ source: 'moves', lookback: 2, movement: 'fall' }],
                        actions: [{ contract: 'PUT' }],
                    },
                ],
            }
        );
        const state = createState('R_50', [3, 2, 1]);

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({
            matched: true,
            pathId: 'fall-path',
            actions: [{ contract: 'PUT', prediction: 0, id: 'action-0' }],
        });
    });

    it('evaluates closed candles independently from the trade duration', () => {
        const strategy = createStrategy({
            source: 'candles',
            candleReference: 'last',
            candleTimeframe: 1,
            candleTimeframeUnit: 'm',
            candleDirection: 'bullish',
        });
        const state = createState('R_75', [100, 101], [119, 121]);
        seedDefaultBotStrategyCandles(state, 60, [
            { epoch: 60, open: 99, high: 102, low: 98, close: 101 },
            { epoch: 120, open: 101, high: 101, low: 101, close: 101 },
        ]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(true);
    });

    it('evaluates an exact sequence of multiple closed candles', () => {
        const strategy = createStrategy({
            source: 'candles',
            candleReference: 'last',
            candleCount: 2,
            candleCountMode: 'exact',
            candleTimeframe: 1,
            candleTimeframeUnit: 'm',
            candleDirection: 'bullish',
        });
        const state = createState('R_75', [102, 103], [239, 241]);
        seedDefaultBotStrategyCandles(state, 60, [
            { epoch: 60, open: 101, high: 102, low: 99, close: 100 },
            { epoch: 120, open: 100, high: 102, low: 100, close: 102 },
            { epoch: 180, open: 102, high: 104, low: 101, close: 103 },
            { epoch: 240, open: 103, high: 103, low: 103, close: 103 },
        ]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(true);
    });

    it('supports a Trading Lab indicator as an independent AND condition', () => {
        const strategy = createStrategy(
            { source: 'candles', candleReference: 'current', candleDirection: 'bullish' },
            {
                paths: [
                    {
                        id: 'indicator-path',
                        chainMode: 'sequential',
                        conditions: [
                            {
                                id: 'candle-condition',
                                source: 'candles',
                                candleReference: 'current',
                                candleTimeframe: 1,
                                candleTimeframeUnit: 'm',
                                candleDirection: 'bullish',
                                confirmation: { mode: 'none' },
                            },
                            {
                                id: 'indicator-condition',
                                source: 'indicator',
                                indicatorLeft: 'price',
                                indicatorComparison: 'above',
                                indicatorRight: 'bollinger_upper',
                                indicatorTimeframe: 1,
                                indicatorTimeframeUnit: 'm',
                                indicatorPriceApplied: 'close',
                                bollingerPeriod: 2,
                                bollingerDeviation: 1,
                                bollingerAppliedPrice: 'close',
                                confirmation: { mode: 'none' },
                            },
                        ],
                        actions: [{ id: 'action-1', contract: 'CALL' }],
                    },
                ],
            }
        );
        const state = createState('R_75', [100, 110], [179, 181]);
        seedDefaultBotStrategyCandles(state, 60, [
            { epoch: 0, open: 100, high: 101, low: 99, close: 100 },
            { epoch: 60, open: 100, high: 101, low: 99, close: 100 },
            { epoch: 120, open: 100, high: 110, low: 100, close: 110 },
            { epoch: 180, open: 110, high: 111, low: 110, close: 111 },
        ]);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(true);
    });

    it('evaluates every already-satisfied AND condition in the current market revision', () => {
        const strategy = createStrategy(
            { source: 'moves', lookback: 1, countMode: 'at_least', movement: 'rise' },
            {
                paths: [
                    {
                        id: 'three-condition-path',
                        conditions: [
                            { source: 'moves', lookback: 1, countMode: 'at_least', movement: 'rise' },
                            {
                                source: 'digits',
                                digitLookback: 1,
                                digitCountMode: 'at_least',
                                digitOperator: 'even',
                            },
                            {
                                source: 'percentage',
                                percentageLookback: 10,
                                percentageRank: 'most_1',
                                percentageTest: 'exact',
                                percentageValue: 2,
                            },
                        ],
                        actions: [{ contract: 'DIGITOVER', prediction: 2 }],
                    },
                ],
            }
        );
        const state = createState(
            '1HZ50V',
            Array.from({ length: 10 }, (_, index) => 10 + index + 0.12)
        );

        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({
            matched: true,
            pathId: 'three-condition-path',
        });
    });

    it('loads only the candle history required by active candle and indicator operands', () => {
        const requirements = getDefaultBotStrategyCandleRequirements({
            enabled: true,
            paths: [
                {
                    conditions: [
                        {
                            source: 'candles',
                            candleCount: 7,
                            candleCountMode: 'exact',
                            candleTimeframe: 1,
                            candleTimeframeUnit: 'm',
                        },
                        {
                            source: 'indicator',
                            indicatorLeft: 'price',
                            indicatorRight: 'bollinger_upper',
                            indicatorTimeframe: 5,
                            indicatorTimeframeUnit: 'm',
                            bollingerPeriod: 10,
                            bollingerShift: 1,
                            movingAveragePeriod: 200,
                        },
                    ],
                    actions: [{ contract: 'CALL' }],
                },
            ],
        });

        expect(requirements).toEqual([
            { granularity: 60, count: 10 },
            { granularity: 300, count: 13 },
        ]);
    });

    it('routes chained actions one at a time without creating a batch purchase', () => {
        const strategy = createStrategy(
            { source: 'digits', digitLookback: 1, digitOperator: 'even' },
            {
                paths: [
                    {
                        id: 'hedged-actions',
                        conditions: [{ source: 'digits', digitLookback: 1, digitOperator: 'even' }],
                        actions: [
                            { id: 'primary', contract: 'DIGITOVER', prediction: 2 },
                            {
                                id: 'recovery',
                                contract: 'DIGITUNDER',
                                prediction: 7,
                                activateAfterAction: 0,
                                activateOnResult: 'loss',
                                activateOnCount: 1,
                                executionMode: 'immediate',
                                onWinRoute: 'primary',
                                onLossRoute: 'stay',
                            },
                        ],
                    },
                ],
            }
        );
        const state = createState('1HZ10V', [10.12]);

        const primary = evaluateDefaultBotStrategy(strategy, state);
        expect(primary).toMatchObject({ actionIndex: 0, actions: [{ contract: 'DIGITOVER', prediction: 2 }] });
        expect(markDefaultBotStrategyActionDispatched(state, 'hedged-actions', 0)).toBe(true);

        const transition = advanceDefaultBotStrategyAction(strategy, state, 'hedged-actions', 0, false);
        expect(transition).toMatchObject({ actionIndex: 1, immediate: true });
        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({
            actionIndex: 1,
            actions: [{ contract: 'DIGITUNDER', prediction: 7 }],
        });
    });

    it('advances through three configured actions without falling back to action one', () => {
        const strategy = createStrategy(
            { source: 'digits', digitLookback: 1, digitOperator: 'even' },
            {
                paths: [
                    {
                        id: 'three-actions',
                        conditions: [{ source: 'digits', digitLookback: 1, digitOperator: 'even' }],
                        actions: [
                            { id: 'primary', contract: 'DIGITOVER', prediction: 2 },
                            {
                                id: 'second',
                                contract: 'DIGITUNDER',
                                prediction: 7,
                                activateAfterAction: 0,
                                activateOnResult: 'loss',
                                executionMode: 'immediate',
                            },
                            {
                                id: 'third',
                                contract: 'DIGITDIFF',
                                prediction: 5,
                                activateAfterAction: 1,
                                activateOnResult: 'loss',
                                executionMode: 'immediate',
                                onWinRoute: 'stay',
                            },
                        ],
                    },
                ],
            }
        );
        const state = createState('1HZ10V', [10.12]);

        const first = evaluateDefaultBotStrategy(strategy, state);
        markDefaultBotStrategyActionDispatched(state, first.pathId, first.actionIndex);
        expect(advanceDefaultBotStrategyAction(strategy, state, first.pathId, first.actionIndex, false)).toMatchObject({
            actionIndex: 1,
            immediate: true,
        });

        const second = evaluateDefaultBotStrategy(strategy, state);
        markDefaultBotStrategyActionDispatched(state, second.pathId, second.actionIndex);
        expect(
            advanceDefaultBotStrategyAction(strategy, state, second.pathId, second.actionIndex, false)
        ).toMatchObject({ actionIndex: 2, immediate: true });

        const third = evaluateDefaultBotStrategy(strategy, state);
        expect(third).toMatchObject({ actionIndex: 2, actions: [{ id: 'third', contract: 'DIGITDIFF' }] });
    });

    it.each([
        ['rechecks entry conditions after settlement when policy requires it', true, false],
        ['continues the locked action immediately when entry rechecking is bypassed', false, true],
    ])('%s', (_label, checkEntryConditions, immediate) => {
        const strategy = createStrategy({ source: 'digits', digitLookback: 1, digitOperator: 'even' });
        const state = createState('1HZ10V', [10.12]);
        const action = evaluateDefaultBotStrategy(strategy, state);

        markDefaultBotStrategyActionDispatched(state, action.pathId, action.actionIndex);
        const transition = advanceDefaultBotStrategyAction(strategy, state, action.pathId, action.actionIndex, false, {
            checkEntryConditions,
        });

        expect(transition).toMatchObject({ actionIndex: 0, immediate, requiresConditionCheck: checkEntryConditions });
        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(immediate);
    });

    it('requires a fresh tick before returning from a recovery action to primary analysis', () => {
        const strategy = createStrategy(
            { source: 'moves', lookback: 1, countMode: 'at_least', movement: 'rise' },
            {
                paths: [
                    {
                        id: 'path-1',
                        conditions: [{ source: 'moves', lookback: 1, countMode: 'at_least', movement: 'rise' }],
                        actions: [
                            { id: 'primary', contract: 'CALL' },
                            {
                                id: 'recovery',
                                contract: 'PUT',
                                activateAfterAction: 0,
                                activateOnResult: 'loss',
                                executionMode: 'immediate',
                                onWinRoute: 'primary',
                            },
                        ],
                    },
                ],
            }
        );
        const state = createState('R_10', [1, 2]);
        const primary = evaluateDefaultBotStrategy(strategy, state);
        markDefaultBotStrategyActionDispatched(state, 'path-1', primary.actionIndex);
        advanceDefaultBotStrategyAction(strategy, state, 'path-1', 0, false);
        const recovery = evaluateDefaultBotStrategy(strategy, state);
        markDefaultBotStrategyActionDispatched(state, 'path-1', recovery.actionIndex);
        advanceDefaultBotStrategyAction(strategy, state, 'path-1', 1, true);

        expect(evaluateDefaultBotStrategy(strategy, state).matched).toBe(false);
        ingestDefaultBotStrategyTick(state, { epoch: 103, quote: 3 });
        expect(evaluateDefaultBotStrategy(strategy, state)).toMatchObject({ actionIndex: 0, matched: true });
    });
});

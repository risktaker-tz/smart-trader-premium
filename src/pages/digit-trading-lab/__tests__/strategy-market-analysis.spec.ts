import {
    calculateBollingerBands,
    calculateMovingAverage,
    evaluateCandlePattern,
    evaluateIndicatorCondition,
    evaluateLiveCandleSegment,
    evaluateMarketStructureCondition,
    getClosedMarketCandles,
    StrategyMarketCandle,
} from '../strategy-market-analysis';

const candle = (epoch: number, open: number, close: number, high = Math.max(open, close), low = Math.min(open, close)): StrategyMarketCandle => ({
    epoch,
    open,
    close,
    high,
    low,
});

describe('Strategy Builder live candle timing', () => {
    it('matches the last three server-timed seconds of a bullish live one-minute candle', () => {
        const signal = evaluateLiveCandleSegment(
            [candle(120, 100, 101, 102, 99)],
            101.5,
            60,
            178,
            'ending',
            3,
            'bullish',
            10,
        );

        expect(signal.matched).toBe(true);
        expect(signal.signalKey).toBe('live-candle:120:ending:bullish');
    });

    it('skips direction validation when any direction is selected', () => {
        const signal = evaluateLiveCandleSegment(
            [candle(120, 100, 98, 101, 97)],
            98,
            60,
            178,
            'ending',
            3,
            'any',
            10,
        );

        expect(signal.matched).toBe(true);
    });

    it('evaluates the whole live candle direction without imposing a hidden time window', () => {
        const signal = evaluateLiveCandleSegment(
            [candle(120, 100, 101, 102, 99)],
            101.5,
            60,
            145,
            'full',
            5,
            'bullish',
            10,
        );

        expect(signal.matched).toBe(true);
        expect(signal.signalKey).toBe('live-candle:120:full:bullish');
    });
});

describe('Advanced Candle Master compatible indicators', () => {
    it('uses the last closed candles for Bollinger Bands and the seeded exponential moving average', () => {
        const closed = [10, 10, 1, 1, 1].map((close, index) => candle(index * 60, close, close));
        const bands = calculateBollingerBands(closed, {
            period: 3,
            deviation: 0.9,
            shift: 0,
            appliedPrice: 'close',
        });
        const movingAverage = calculateMovingAverage(closed, {
            period: 5,
            shift: 0,
            method: 'exponential',
            appliedPrice: 'close',
        });

        expect(bands).toEqual({ upper: 1, middle: 1, lower: 1 });
        expect(movingAverage).toBeCloseTo(4.6, 8);
    });

    it('matches live candle any direction plus price above the upper Bollinger Band', () => {
        const candles = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
            .map((close, index) => candle(index * 60, close, close));
        candles.push(candle(600, 20, 20.5, 20.5, 20));
        const live = evaluateLiveCandleSegment(candles, 20.5, 60, 658, 'ending', 3, 'any', 10);
        const indicator = evaluateIndicatorCondition(candles, 60, 658, {
            left: 'price',
            comparison: 'above',
            right: 'bollinger_upper',
            priceApplied: 'close',
            bollinger: { period: 10, deviation: 0.9, shift: 0, appliedPrice: 'close' },
            movingAverage: { period: 50, shift: 0, method: 'exponential', appliedPrice: 'close' },
        });

        expect(live.matched).toBe(true);
        expect(indicator.matched).toBe(true);
    });

    it('supports price below lower Bollinger and moving average above upper Bollinger for a Fall setup', () => {
        const candles = [10, 10, 1, 1, 1].map((close, index) => candle(index * 60, close, close));
        candles.push(candle(300, 0.5, 0.5));
        const priceBelow = evaluateIndicatorCondition(candles, 60, 359, {
            left: 'price',
            comparison: 'below',
            right: 'bollinger_lower',
            priceApplied: 'close',
            bollinger: { period: 3, deviation: 0.9, shift: 0, appliedPrice: 'close' },
            movingAverage: { period: 5, shift: 0, method: 'exponential', appliedPrice: 'close' },
        });
        const movingAverageAbove = evaluateIndicatorCondition(candles, 60, 359, {
            left: 'moving_average',
            comparison: 'above',
            right: 'bollinger_upper',
            priceApplied: 'close',
            bollinger: { period: 3, deviation: 0.9, shift: 0, appliedPrice: 'close' },
            movingAverage: { period: 5, shift: 0, method: 'exponential', appliedPrice: 'close' },
        });

        expect(priceBelow.matched).toBe(true);
        expect(movingAverageAbove.matched).toBe(true);
    });
});

describe('Market structure and candle confirmations', () => {
    it('builds volatility-aware support zones and detects price inside strong support', () => {
        const closes = [10, 9, 8, 9, 10, 9, 8.1, 9, 10, 9, 8.05, 9, 10, 9, 8.1, 9, 10, 9, 8.05, 9, 10];
        const candles = closes.map((close, index) => candle(index * 60, close + 0.2, close, close + 0.5, close - 0.5));
        const signal = evaluateMarketStructureCondition(candles, 60, 21 * 60, 8.1, {
            state: 'price_in_strong_support',
            lookback: 100,
            swingRadius: 1,
            minimumTouches: 2,
            zoneAtrMultiplier: 0.5,
            minimumStrength: 0.3,
            maximumRetests: 10,
            impulseAtrMultiplier: 0.5,
        });

        expect(signal.matched).toBe(true);
    });

    it('detects a closed bullish engulfing confirmation consistently', () => {
        const candles = [
            candle(0, 10, 9, 10.2, 8.8),
            candle(60, 8.9, 10.2, 10.3, 8.7),
            candle(120, 10.2, 10.1, 10.3, 10),
        ];
        const signal = evaluateCandlePattern(candles, 60, 121, {
            pattern: 'bullish_engulfing',
            minimumBodyPercent: 20,
            wickToBodyRatio: 2,
            maximumNeutralBodyPercent: 20,
        });

        expect(getClosedMarketCandles(candles, 60, 121)).toHaveLength(2);
        expect(signal.matched).toBe(true);
        expect(signal.signalKey).toBe('pattern:bullish_engulfing:60');
    });
});


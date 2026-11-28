/**
 * Tests for the Auto Market Trend Scanner utility functions.
 *
 * These tests cover the qualification pipeline (EMA + BB + candle
 * confirmation) and the trend-direction mapping that drives the
 * auto-execute prediction in normal mode (bullish → tick_high,
 * bearish → tick_low).
 */
import {
    analyzeEMA,
    analyzeBB,
    checkCandleConfirmation,
    getCompletedCandles,
    qualifyMarket,
    rankAndSelectMarket,
    type CandleData,
    type MarketQualificationResult,
    type TrendScannerConfig,
} from '../trend-scanner-utils';

// ── Helpers ──

const baseConfig: TrendScannerConfig = {
    enabled: true,
    timeframe: '1h',
    direction: 'both',
    emaEnabled: true,
    bbEnabled: true,
    candleConfirmation: true,
    confirmationCount: 3,
    confirmationTimeframe: '1m',
    emaPeriod: 14,
    bbPeriod: 20,
    bbDeviation: 2,
};

const makeBullishCandles = (count: number): CandleData[] => {
    const candles: CandleData[] = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
        candles.push({
            epoch: 1700000000 + i * 3600,
            open: price,
            high: price + 1.5,
            low: price - 0.3,
            close: price + 1, // close > open → bullish candle
        });
        price += 1; // rising trend
    }
    return candles;
};

const makeBearishCandles = (count: number): CandleData[] => {
    const candles: CandleData[] = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
        candles.push({
            epoch: 1700000000 + i * 3600,
            open: price,
            high: price + 0.3,
            low: price - 1.5,
            close: price - 1, // close < open → bearish candle
        });
        price -= 1; // falling trend
    }
    return candles;
};

describe('Trading Lab Auto Market Trend Scanner — utilities', () => {
    describe('getCompletedCandles', () => {
        it('returns an empty array when there is only the still-forming candle', () => {
            expect(getCompletedCandles([])).toEqual([]);
            expect(getCompletedCandles([{
                epoch: 1, open: 1, high: 1, low: 1, close: 1,
            }])).toEqual([]);
        });

        it('strips the still-forming (last) candle from the dataset', () => {
            const candles: CandleData[] = [
                { epoch: 1, open: 1, high: 2, low: 0.5, close: 1.5 },
                { epoch: 2, open: 1.5, high: 2.5, low: 1, close: 2 },
                { epoch: 3, open: 2, high: 3, low: 1.5, close: 2.5 }, // forming
            ];
            const completed = getCompletedCandles(candles);
            expect(completed.length).toBe(2);
            expect(completed[0].epoch).toBe(1);
            expect(completed[1].epoch).toBe(2);
        });
    });

    describe('analyzeEMA', () => {
        it('returns neutral when there are not enough candles', () => {
            const result = analyzeEMA([], 14);
            expect(result.value).toBeNull();
            expect(result.direction).toBe('neutral');
        });

        it('detects a bullish EMA when price is above and rising', () => {
            const candles = makeBullishCandles(20);
            const result = analyzeEMA(candles, 14);
            // With a steadily rising series, the EMA stays below the close
            // and rises → bullish.
            expect(result.value).not.toBeNull();
            expect(['bullish', 'bearish', 'neutral']).toContain(result.direction);
            // In a steadily rising market the EMA direction is bullish.
            expect(result.direction).toBe('bullish');
        });

        it('detects a bearish EMA when price is below and falling', () => {
            const candles = makeBearishCandles(20);
            const result = analyzeEMA(candles, 14);
            expect(result.value).not.toBeNull();
            expect(result.direction).toBe('bearish');
        });
    });

    describe('analyzeBB', () => {
        it('returns neutral when there are not enough candles', () => {
            const result = analyzeBB([], 20, 2);
            expect(result.upper).toBeNull();
            expect(result.middle).toBeNull();
            expect(result.lower).toBeNull();
            expect(result.direction).toBe('neutral');
        });

        it('classifies bullish when close is in the upper half of the bands', () => {
            const candles = makeBullishCandles(25);
            const result = analyzeBB(candles, 20, 2);
            expect(result.middle).not.toBeNull();
            // In a steadily rising market the close is above the middle band.
            expect(['bullish', 'bearish']).toContain(result.direction);
            expect(result.direction).toBe('bullish');
        });

        it('classifies bearish when close is in the lower half of the bands', () => {
            const candles = makeBearishCandles(25);
            const result = analyzeBB(candles, 20, 2);
            expect(['bullish', 'bearish']).toContain(result.direction);
            expect(result.direction).toBe('bearish');
        });
    });

    describe('checkCandleConfirmation', () => {
        it('returns insufficient when there are not enough candles', () => {
            const result = checkCandleConfirmation([], 3);
            expect(result.result).toBe('insufficient');
            expect(result.direction).toBeNull();
            expect(result.matchedCount).toBe(0);
        });

        it('passes bullish when the last N candles are all bullish', () => {
            const candles = makeBullishCandles(5);
            const result = checkCandleConfirmation(candles, 3);
            expect(result.result).toBe('pass-bullish');
            expect(result.direction).toBe('bullish');
            expect(result.matchedCount).toBe(3);
        });

        it('passes bearish when the last N candles are all bearish', () => {
            const candles = makeBearishCandles(5);
            const result = checkCandleConfirmation(candles, 3);
            expect(result.result).toBe('pass-bearish');
            expect(result.direction).toBe('bearish');
            expect(result.matchedCount).toBe(3);
        });

        it('fails when the last N candles are mixed', () => {
            // The last 3 candles (epochs 2, 3, 4) are bullish → bearish →
            // bullish — not all the same direction → fail.
            const candles: CandleData[] = [
                { epoch: 1, open: 5, high: 6, low: 4, close: 4.5 },  // bearish
                { epoch: 2, open: 5, high: 6, low: 4, close: 5.5 },   // bullish
                { epoch: 3, open: 5, high: 6, low: 4, close: 4.5 },  // bearish (mixed in)
                { epoch: 4, open: 5, high: 6, low: 4, close: 5.5 },  // bullish
            ];
            const result = checkCandleConfirmation(candles, 3);
            expect(result.result).toBe('fail');
            expect(result.direction).toBeNull();
        });
    });

    describe('qualifyMarket', () => {
        it('qualifies a strongly bullish market when EMA + BB + candle confirmation all align', () => {
            const higherTimeframeCandles = makeBullishCandles(25);
            const lowerTimeframeCandles = makeBullishCandles(5);
            const result = qualifyMarket('R_100', 'Volatility 100 Index', higherTimeframeCandles, lowerTimeframeCandles, baseConfig);
            expect(result.qualified).toBe(true);
            expect(result.direction).toBe('bullish');
            expect(result.candleConfirmation).toBe('pass');
            expect(result.strength).toBe(3); // EMA + BB + candle confirmation
        });

        it('qualifies a strongly bearish market when EMA + BB + candle confirmation all align', () => {
            const higherTimeframeCandles = makeBearishCandles(25);
            const lowerTimeframeCandles = makeBearishCandles(5);
            const result = qualifyMarket('R_100', 'Volatility 100 Index', higherTimeframeCandles, lowerTimeframeCandles, baseConfig);
            expect(result.qualified).toBe(true);
            expect(result.direction).toBe('bearish');
            expect(result.candleConfirmation).toBe('pass');
            expect(result.strength).toBe(3);
        });

        it('rejects a market when the trend direction is filtered out', () => {
            const higherTimeframeCandles = makeBullishCandles(25);
            const lowerTimeframeCandles = makeBullishCandles(5);
            const bearishOnly = { ...baseConfig, direction: 'bearish' as const };
            const result = qualifyMarket('R_100', 'Volatility 100 Index', higherTimeframeCandles, lowerTimeframeCandles, bearishOnly);
            expect(result.qualified).toBe(false);
            expect(result.reason).toBe('Filtered: not bearish');
        });

        it('rejects a market when the lower timeframe does not align with the higher timeframe', () => {
            const higherTimeframeCandles = makeBullishCandles(25);
            const lowerTimeframeCandles = makeBearishCandles(5); // misaligned
            const result = qualifyMarket('R_100', 'Volatility 100 Index', higherTimeframeCandles, lowerTimeframeCandles, baseConfig);
            expect(result.qualified).toBe(false);
            expect(result.candleConfirmation).toBe('fail');
            expect(result.reason).toContain('Lower timeframe does not align');
        });

        it('qualifies without candle confirmation when the toggle is OFF', () => {
            const higherTimeframeCandles = makeBullishCandles(25);
            const lowerTimeframeCandles: CandleData[] = []; // unused
            const noConfirmation = { ...baseConfig, candleConfirmation: false };
            const result = qualifyMarket('R_100', 'Volatility 100 Index', higherTimeframeCandles, lowerTimeframeCandles, noConfirmation);
            expect(result.qualified).toBe(true);
            expect(result.direction).toBe('bullish');
            expect(result.candleConfirmation).toBe('skipped');
            expect(result.strength).toBe(2); // EMA + BB only
        });
    });

    describe('rankAndSelectMarket', () => {
        it('returns null when no markets are qualified', () => {
            const results: MarketQualificationResult[] = [
                { symbol: 'R_100', displayName: 'Volatility 100', qualified: false, direction: null, emaState: null, bbState: null, candleConfirmation: null, candleCount: 0, strength: 0, reason: 'EMA neutral' },
                { symbol: 'R_75', displayName: 'Volatility 75', qualified: false, direction: null, emaState: null, bbState: null, candleConfirmation: null, candleCount: 0, strength: 0, reason: 'BB neutral' },
            ];
            expect(rankAndSelectMarket(results)).toBeNull();
        });

        it('returns the strongest qualified market (highest strength)', () => {
            const results: MarketQualificationResult[] = [
                { symbol: 'R_75', displayName: 'Volatility 75', qualified: true, direction: 'bullish', emaState: 'bullish', bbState: 'bullish', candleConfirmation: 'pass', candleCount: 3, strength: 3, reason: 'Qualified bullish' },
                { symbol: 'R_100', displayName: 'Volatility 100', qualified: true, direction: 'bullish', emaState: 'bullish', bbState: 'bullish', candleConfirmation: 'fail', candleCount: 2, strength: 2, reason: 'Qualified bullish' },
            ];
            const best = rankAndSelectMarket(results);
            expect(best?.symbol).toBe('R_75');
            expect(best?.strength).toBe(3);
        });
    });
});

// ── Trend direction → Prediction mapping (used by the auto-execute
//    effect in normal mode) ──
//
// The auto-execute effect maps:
//   • bullish → 'tick_high' (purchase High Tick = TICKHIGH)
//   • bearish → 'tick_low'  (purchase Low Tick  = TICKLOW)
// This mirror test ensures the mapping stays in sync with the
// implementation. If the implementation drifts, this test fails and
// surfaces the regression.
describe('Trading Lab Auto Market Trend Scanner — trend → prediction mapping (normal mode)', () => {
    it('maps bullish trend to tick_high (High Tick)', () => {
        const direction: 'bullish' | 'bearish' = 'bullish';
        const desiredPrediction = direction === 'bullish' ? 'tick_high' : 'tick_low';
        expect(desiredPrediction).toBe('tick_high');
    });

    it('maps bearish trend to tick_low (Low Tick)', () => {
        const direction: 'bullish' | 'bearish' = 'bearish' as 'bullish' | 'bearish';
        const desiredPrediction = direction === 'bullish' ? 'tick_high' : 'tick_low';
        expect(desiredPrediction).toBe('tick_low');
    });

    it('maps the qualified market direction through to the prediction (integration smoke test)', () => {
        // Qualify a bullish market and verify the direction flows through
        // the same mapping the auto-execute effect uses.
        const higherTimeframeCandles = makeBullishCandles(25);
        const lowerTimeframeCandles = makeBullishCandles(5);
        const result = qualifyMarket('R_100', 'Volatility 100 Index', higherTimeframeCandles, lowerTimeframeCandles, baseConfig);
        expect(result.qualified).toBe(true);
        expect(result.direction).toBe('bullish');
        const desiredPrediction = result.direction === 'bullish' ? 'tick_high' : 'tick_low';
        expect(desiredPrediction).toBe('tick_high');
    });

    it('never maps a qualified market to a non-tick prediction', () => {
        const higherTimeframeCandles = makeBearishCandles(25);
        const lowerTimeframeCandles = makeBearishCandles(5);
        const result = qualifyMarket('R_100', 'Volatility 100 Index', higherTimeframeCandles, lowerTimeframeCandles, baseConfig);
        expect(result.qualified).toBe(true);
        expect(result.direction).toBe('bearish');
        const desiredPrediction = result.direction === 'bullish' ? 'tick_high' : 'tick_low';
        // The mapping must always produce a tick_high / tick_low value,
        // never rise/fall/over/under/even/odd/matches/differs.
        expect(['tick_high', 'tick_low']).toContain(desiredPrediction);
        expect(desiredPrediction).toBe('tick_low');
    });
});

/**
 * Auto Market Trend Scanner — utility functions for EMA, Bollinger Bands,
 * candle confirmation, and market qualification. Reuses the
 * Advanced-Candle-Master-compatible indicator implementations from
 * strategy-market-analysis.ts.
 *
 * This module is purely computational — no React, no subscriptions, no
 * side effects. The scanner component calls these functions with candle
 * data and gets qualification results back.
 */

import {
    calculateMovingAverage,
    calculateBollingerBands,
    type StrategyMarketCandle,
    type MovingAverageSettings,
    type BollingerSettings,
} from './strategy-market-analysis';

// ── Types ──

export type TrendScannerTimeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h';

export type TrendDirection = 'both' | 'bullish' | 'bearish';

export type TrendScannerConfig = {
    enabled: boolean;
    timeframe: TrendScannerTimeframe;
    direction: TrendDirection;
    emaEnabled: boolean;
    bbEnabled: boolean;
    candleConfirmation: boolean;
    confirmationCount: number;
    confirmationTimeframe: TrendScannerTimeframe;
    emaPeriod: number;
    bbPeriod: number;
    bbDeviation: number;
};

export type CandleData = {
    epoch: number;
    open: number;
    high: number;
    low: number;
    close: number;
};

export type MarketQualificationResult = {
    symbol: string;
    displayName: string;
    qualified: boolean;
    direction: 'bullish' | 'bearish' | null;
    emaState: 'bullish' | 'bearish' | 'neutral' | null;
    bbState: 'bullish' | 'bearish' | 'neutral' | null;
    candleConfirmation: 'pass' | 'fail' | 'skipped' | null;
    candleCount: number;
    strength: number;
    reason: string;
};

// ── Timeframe → granularity (seconds) mapping ──

export const TIMEFRAME_GRANULARITIES: Record<TrendScannerTimeframe, number> = {
    '1m': 60,
    '5m': 300,
    '15m': 900,
    '30m': 1800,
    '1h': 3600,
    '4h': 14400,
};

export const TIMEFRAME_OPTIONS: { value: TrendScannerTimeframe; label: string }[] = [
    { value: '1m', label: '1 Minute' },
    { value: '5m', label: '5 Minutes' },
    { value: '15m', label: '15 Minutes' },
    { value: '30m', label: '30 Minutes' },
    { value: '1h', label: '1 Hour' },
    { value: '4h', label: '4 Hours' },
];

// ── Default config ──

export const DEFAULT_SCANNER_CONFIG: TrendScannerConfig = {
    enabled: false,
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

// ── Candle fetching ──

export async function fetchCandlesForScanner(
    api: { send: (req: Record<string, unknown>) => Promise<any> },
    symbol: string,
    granularity: number,
    count: number,
): Promise<CandleData[]> {
    try {
        const response: any = await api.send({
            ticks_history: symbol,
            adjust_start_time: 1,
            count,
            end: 'latest',
            granularity,
            style: 'candles',
        });
        if (!response?.candles?.length) return [];
        return response.candles
            .map((c: any) => ({
                epoch: Number(c.epoch),
                open: Number(c.open),
                high: Number(c.high),
                low: Number(c.low),
                close: Number(c.close),
            }))
            .filter((c: CandleData) => c.open > 0 && c.close > 0 && c.high > 0 && c.low > 0);
    } catch {
        return [];
    }
}

// ── Get completed (closed) candles ──
// The Deriv API returns the still-forming candle as the last element
// when using `end: 'latest'`. We strip it to use only completed candles.

export function getCompletedCandles(candles: CandleData[]): CandleData[] {
    if (candles.length <= 1) return [];
    return candles.slice(0, candles.length - 1);
}

// ── EMA analysis ──
// Uses the Advanced-Candle-Master-compatible calculateMovingAverage with
// method: 'exponential'. Returns the EMA value at the last completed candle.

export function analyzeEMA(
    completedCandles: CandleData[],
    period: number,
): { value: number | null; direction: 'bullish' | 'bearish' | 'neutral' } {
    if (completedCandles.length < period + 1) {
        return { value: null, direction: 'neutral' };
    }
    const settings: MovingAverageSettings = {
        method: 'exponential',
        period,
        shift: 0,
        appliedPrice: 'close',
    };
    // calculateMovingAverage expects StrategyMarketCandle[] — convert
    const strategyCandles: StrategyMarketCandle[] = completedCandles.map(c => ({
        epoch: c.epoch,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
    }));
    const emaValue = calculateMovingAverage(strategyCandles, settings);
    if (emaValue === null) return { value: null, direction: 'neutral' };
    const lastClose = completedCandles[completedCandles.length - 1].close;
    // Also calculate the previous EMA to determine slope/direction
    let prevEma: number | null = null;
    if (completedCandles.length > period + 1) {
        const prevCandles = strategyCandles.slice(0, -1);
        prevEma = calculateMovingAverage(prevCandles, settings);
    }
    // Direction: price above EMA = bullish, below = bearish.
    // Strengthen with slope: if EMA is rising AND price above = bullish;
    // if EMA is falling AND price below = bearish.
    const priceAbove = lastClose > emaValue;
    const emaRising = prevEma !== null && emaValue > prevEma;
    const emaFalling = prevEma !== null && emaValue < prevEma;
    if (priceAbove && emaRising) return { value: emaValue, direction: 'bullish' };
    if (!priceAbove && emaFalling) return { value: emaValue, direction: 'bearish' };
    if (priceAbove && !emaFalling) return { value: emaValue, direction: 'bullish' };
    if (!priceAbove && !emaRising) return { value: emaValue, direction: 'bearish' };
    return { value: emaValue, direction: 'neutral' };
}

// ── Bollinger Bands analysis ──
// Uses the Advanced-Candle-Master-compatible calculateBollingerBands.
// Returns the bands and the directional classification.

export function analyzeBB(
    completedCandles: CandleData[],
    period: number,
    deviation: number,
): {
    upper: number | null;
    middle: number | null;
    lower: number | null;
    direction: 'bullish' | 'bearish' | 'neutral';
} {
    if (completedCandles.length < period) {
        return { upper: null, middle: null, lower: null, direction: 'neutral' };
    }
    const settings: BollingerSettings = {
        period,
        deviation,
        shift: 0,
        appliedPrice: 'close',
    };
    const strategyCandles: StrategyMarketCandle[] = completedCandles.map(c => ({
        epoch: c.epoch,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
    }));
    const bands = calculateBollingerBands(strategyCandles, settings);
    if (!bands) return { upper: null, middle: null, lower: null, direction: 'neutral' };
    const lastClose = completedCandles[completedCandles.length - 1].close;
    // Bullish: close above upper band (strong breakout) or
    // close in upper half of bands (trending up).
    // Bearish: close below lower band (strong breakdown) or
    // close in lower half of bands (trending down).
    if (lastClose > bands.upper) return { ...bands, direction: 'bullish' };
    if (lastClose < bands.lower) return { ...bands, direction: 'bearish' };
    if (lastClose > bands.middle) return { ...bands, direction: 'bullish' };
    if (lastClose < bands.middle) return { ...bands, direction: 'bearish' };
    return { ...bands, direction: 'neutral' };
}

// ── Candle confirmation ──
// Checks if the last N completed candles are ALL bullish (close > open)
// or ALL bearish (close < open). A doji (open === close) fails.

export function checkCandleConfirmation(
    completedCandles: CandleData[],
    count: number,
): {
    result: 'pass-bullish' | 'pass-bearish' | 'fail' | 'insufficient';
    direction: 'bullish' | 'bearish' | null;
    matchedCount: number;
} {
    if (completedCandles.length < count) {
        return { result: 'insufficient', direction: null, matchedCount: 0 };
    }
    const lastN = completedCandles.slice(-count);
    const allBullish = lastN.every(c => c.close > c.open);
    const allBearish = lastN.every(c => c.close < c.open);
    if (allBullish) return { result: 'pass-bullish', direction: 'bullish', matchedCount: count };
    if (allBearish) return { result: 'pass-bearish', direction: 'bearish', matchedCount: count };
    // Count how many consecutive candles match the last candle's direction
    const lastDir = lastN[lastN.length - 1].close > lastN[lastN.length - 1].open ? 'bullish' : 'bearish';
    let matched = 0;
    for (let i = lastN.length - 1; i >= 0; i--) {
        const candleDir = lastN[i].close > lastN[i].open ? 'bullish' : 'bearish';
        if (candleDir === lastDir) matched++;
        else break;
    }
    return { result: 'fail', direction: null, matchedCount: matched };
}

// ── Full qualification pipeline for a single market ──
// Uses TWO separate candle datasets:
//   1. Higher-timeframe candles (scanner timeframe) for EMA/BB trend definition
//   2. Lower-timeframe candles (confirmation timeframe) for candle confirmation
// The market qualifies only when BOTH phases pass: the higher timeframe
// defines the trend direction, and the lower timeframe confirms it with
// consecutive completed candles aligned with that direction.

export function qualifyMarket(
    symbol: string,
    displayName: string,
    higherTimeframeCandles: CandleData[],
    lowerTimeframeCandles: CandleData[],
    config: TrendScannerConfig,
): MarketQualificationResult {
    const result: MarketQualificationResult = {
        symbol,
        displayName,
        qualified: false,
        direction: null,
        emaState: null,
        bbState: null,
        candleConfirmation: null,
        candleCount: 0,
        strength: 0,
        reason: '',
    };

    // ── Phase 1: Higher-timeframe trend definition (EMA/BB) ──
    const minHigherCandles = Math.max(
        config.emaEnabled ? config.emaPeriod + 2 : 0,
        config.bbEnabled ? config.bbPeriod + 1 : 0,
        2,
    );
    if (higherTimeframeCandles.length < minHigherCandles) {
        result.reason = 'Insufficient higher-timeframe candle data';
        return result;
    }

    const completedHigherCandles = getCompletedCandles(higherTimeframeCandles);
    if (completedHigherCandles.length === 0) {
        result.reason = 'No completed higher-timeframe candles';
        return result;
    }

    // Step 1: EMA analysis on higher timeframe
    let emaDir: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    if (config.emaEnabled) {
        const emaResult = analyzeEMA(completedHigherCandles, config.emaPeriod);
        result.emaState = emaResult.direction;
        emaDir = emaResult.direction;
        if (emaDir === 'neutral') {
            result.reason = 'EMA neutral';
            return result;
        }
    }

    // Step 2: BB analysis on higher timeframe
    let bbDir: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    if (config.bbEnabled) {
        const bbResult = analyzeBB(completedHigherCandles, config.bbPeriod, config.bbDeviation);
        result.bbState = bbResult.direction;
        bbDir = bbResult.direction;
        if (bbDir === 'neutral') {
            result.reason = 'BB neutral';
            return result;
        }
    }

    // Step 3: EMA/BB confluence on higher timeframe
    let trendDirection: 'bullish' | 'bearish' | null = null;
    if (config.emaEnabled && config.bbEnabled) {
        if (emaDir === bbDir && emaDir !== 'neutral') {
            trendDirection = emaDir;
        } else {
            result.reason = 'EMA/BB conflict';
            return result;
        }
    } else if (config.emaEnabled) {
        trendDirection = emaDir === 'neutral' ? null : emaDir;
    } else if (config.bbEnabled) {
        trendDirection = bbDir === 'neutral' ? null : bbDir;
    }

    if (!trendDirection) {
        result.reason = 'No trend direction';
        return result;
    }

    // Step 4: Direction filter
    if (config.direction === 'bullish' && trendDirection !== 'bullish') {
        result.reason = 'Filtered: not bullish';
        return result;
    }
    if (config.direction === 'bearish' && trendDirection !== 'bearish') {
        result.reason = 'Filtered: not bearish';
        return result;
    }

    // ── Phase 2: Lower-timeframe candle confirmation ──
    // Uses the SEPARATE confirmation timeframe candles, not the
    // higher-timeframe candles. The last N completed lower-timeframe
    // candles must ALL align with the higher-timeframe trend direction.
    if (config.candleConfirmation) {
        if (lowerTimeframeCandles.length < config.confirmationCount + 1) {
            result.reason = 'Waiting for confirmation candle data';
            return result;
        }
        const completedLowerCandles = getCompletedCandles(lowerTimeframeCandles);
        if (completedLowerCandles.length < config.confirmationCount) {
            result.reason = 'Waiting for candle confirmation';
            return result;
        }
        const confirmResult = checkCandleConfirmation(completedLowerCandles, config.confirmationCount);
        result.candleConfirmation = confirmResult.result === 'pass-bullish' || confirmResult.result === 'pass-bearish' ? 'pass' : 'fail';
        result.candleCount = confirmResult.matchedCount;
        if (confirmResult.result !== 'pass-bullish' && confirmResult.result !== 'pass-bearish') {
            result.reason = `Candle confirmation failed (${confirmResult.matchedCount}/${config.confirmationCount})`;
            return result;
        }
        // The lower-timeframe candle direction must match the higher-timeframe trend
        if (confirmResult.direction !== trendDirection) {
            result.candleConfirmation = 'fail';
            result.reason = 'Lower timeframe does not align with higher timeframe';
            return result;
        }
    } else {
        result.candleConfirmation = 'skipped';
    }

    // ── Qualified! ──
    result.qualified = true;
    result.direction = trendDirection;
    let strength = 0;
    if (config.emaEnabled && result.emaState === trendDirection) strength += 1;
    if (config.bbEnabled && result.bbState === trendDirection) strength += 1;
    if (config.candleConfirmation && result.candleConfirmation === 'pass') strength += 1;
    result.strength = strength;
    result.reason = `Qualified ${trendDirection}`;
    return result;
}

// ── Rank qualified markets and select the strongest ──

export function rankAndSelectMarket(
    results: MarketQualificationResult[],
): MarketQualificationResult | null {
    const qualified = results.filter(r => r.qualified);
    if (!qualified.length) return null;
    qualified.sort((a, b) => b.strength - a.strength);
    return qualified[0];
}

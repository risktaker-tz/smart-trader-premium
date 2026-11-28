/**
 * Rise/Fall Trend Identifier — the smallest possible adapter around the
 * High/Low Tick Auto Market Trend Scanner's trend-identification logic.
 *
 * The scanner itself (trend-scanner-utils.ts) is the single source of
 * truth: this adapter reuses its timeframe granularity table, its candle
 * fetching, its EMA / Bollinger Band / candle-confirmation pipeline and
 * its qualifyMarket classification — unchanged. What the adapter strips
 * away is the scanner's MULTI-market behaviour:
 *
 *   - no market discovery       (no scanning of many markets)
 *   - no ranking                (no rankAndSelectMarket)
 *   - no market switching       (never touches the user's selection)
 *   - no auto execution         (never purchases anything)
 *
 * The adapter analyzes exactly ONE symbol — the market the user has
 * currently selected in the Rise/Fall contract — and maps the scanner's
 * qualification result to the Trend Identifier's three-state output:
 *
 *   qualified + bullish  → UPTREND
 *   qualified + bearish  → DOWNTREND
 *   not qualified        → CONSOLIDATING
 *
 * Like the scanner utilities this module is purely computational plus
 * one candle-fetching helper — no React, no subscriptions, no state.
 */

import {
    TIMEFRAME_GRANULARITIES,
    fetchCandlesForScanner,
    qualifyMarket,
    type MarketQualificationResult,
    type TrendDirection,
    type TrendScannerConfig,
    type TrendScannerTimeframe,
} from './trend-scanner-utils';

// ── Types ──

/** The Rise/Fall contract-config fields the Trend Identifier reads. */
export type RiseFallTrendIdentifierSettings = {
    riseFallTrendIdentifierEnabled: boolean;
    riseFallTrendIdentifierTimeframe: TrendScannerTimeframe;
    riseFallTrendIdentifierDirection: TrendDirection;
    riseFallTrendIdentifierEMA: boolean;
    riseFallTrendIdentifierBB: boolean;
    riseFallTrendIdentifierCandleConfirmation: boolean;
    riseFallTrendIdentifierConfirmationCount: number;
    riseFallTrendIdentifierConfirmationTimeframe: TrendScannerTimeframe;
    /** User-editable indicator values (Advanced Candle Master convention). */
    riseFallTrendIdentifierEmaPeriod: number;
    riseFallTrendIdentifierBbPeriod: number;
    riseFallTrendIdentifierBbDeviation: number;
};

/** The Trend Identifier's three-state classification output. */
export type TrendClassification = 'UPTREND' | 'DOWNTREND' | 'CONSOLIDATING';

export type RiseFallTrendAnalysis = {
    /** The scanner's full qualification result for the analyzed symbol. */
    result: MarketQualificationResult;
    /**
     * False when no candle data at all could be retrieved for the symbol
     * (both timeframe fetches came back empty) — a data-availability
     * problem, not a market condition. The UI shows DATA UNAVAILABLE
     * instead of a trend state in that case.
     */
    dataAvailable: boolean;
};

// ── Config mapping ──

/**
 * Build the scanner-shaped TrendScannerConfig from the Rise/Fall contract
 * config. The indicator VALUES (EMA period, BB period, BB deviation) are
 * user-editable — Advanced Candle Master convention — and default to the
 * exact values the Auto Market Trend Scanner passes (14 / 20 / 2). When
 * the user changes them, the trend identification uses the user's
 * settings: the mapping below is a straight pass-through, no re-clamping
 * (the engine's persistence normalization already guarantees ≥2 periods
 * and ≥0.1 deviation, the same clamps the Advanced Candle Master applies
 * to its own editable fields).
 */
export function buildRiseFallTrendConfig(
    settings: RiseFallTrendIdentifierSettings,
): TrendScannerConfig {
    return {
        enabled: settings.riseFallTrendIdentifierEnabled,
        timeframe: settings.riseFallTrendIdentifierTimeframe,
        direction: settings.riseFallTrendIdentifierDirection,
        emaEnabled: settings.riseFallTrendIdentifierEMA,
        bbEnabled: settings.riseFallTrendIdentifierBB,
        candleConfirmation: settings.riseFallTrendIdentifierCandleConfirmation,
        confirmationCount: settings.riseFallTrendIdentifierConfirmationCount,
        confirmationTimeframe: settings.riseFallTrendIdentifierConfirmationTimeframe,
        emaPeriod: settings.riseFallTrendIdentifierEmaPeriod,
        bbPeriod: settings.riseFallTrendIdentifierBbPeriod,
        bbDeviation: settings.riseFallTrendIdentifierBbDeviation,
    };
}

// ── Classification ──

/**
 * Map the scanner's qualification result to the Trend Identifier output.
 * A qualified market is classified by its trend direction; every
 * non-qualified outcome (EMA neutral, BB neutral, EMA/BB conflict,
 * direction filter, candle-confirmation failure, insufficient data
 * according to the scanner's own rules) maps to CONSOLIDATING — the
 * scanner's actual determination methodology, nothing re-invented.
 */
export function classifyTrend(
    result: MarketQualificationResult | null,
): TrendClassification | null {
    if (!result) return null;
    if (result.qualified && result.direction === 'bullish') return 'UPTREND';
    if (result.qualified && result.direction === 'bearish') return 'DOWNTREND';
    return 'CONSOLIDATING';
}

// ── Single-market analysis ──

/**
 * Analyze ONE market — the symbol currently selected in the Rise/Fall
 * contract — using the exact scanner pipeline:
 *
 *   higher-timeframe candles → EMA / BB trend definition
 *   lower-timeframe candles  → candle confirmation
 *   qualifyMarket            → classification
 *
 * The candle counts adapt to the user's indicator values exactly the
 * way the Advanced Candle Master adapts its fetch count
 * (`minCount = max(emaP + 1, bbP + 1) + 10`): the scanner's own 100 /
 * 50 baseline is kept — with the default indicator values the fetch is
 * byte-identical to the scanner's — and larger user periods expand the
 * fetch so a big EMA / BB window can never silently starve the
 * qualification of data ("insufficient candle data" forever). The
 * two-timeframe structure is the scanner's own, reused verbatim. The
 * only difference from the scanner is scope: this function never
 * iterates markets, never ranks results and never selects or switches
 * anything.
 */
export async function analyzeSelectedMarketTrend(
    api: { send: (req: Record<string, unknown>) => Promise<any> },
    symbol: string,
    displayName: string,
    trendConfig: TrendScannerConfig,
): Promise<RiseFallTrendAnalysis> {
    const higherGranularity = TIMEFRAME_GRANULARITIES[trendConfig.timeframe];
    const lowerGranularity = TIMEFRAME_GRANULARITIES[trendConfig.confirmationTimeframe];
    // qualifyMarket's own minimum: EMA needs period + 2 raw candles (the
    // forming one is stripped), BB needs period + 1; +10 as safety margin
    // for candle-stream gaps — the Advanced Candle Master convention.
    const requiredHigher = Math.max(
        trendConfig.emaEnabled ? trendConfig.emaPeriod + 2 : 0,
        trendConfig.bbEnabled ? trendConfig.bbPeriod + 1 : 0,
        2,
    );
    const higherCount = Math.max(100, requiredHigher + 10);
    const requiredLower = Math.max(
        trendConfig.candleConfirmation ? trendConfig.confirmationCount + 1 : 0,
        2,
    );
    const lowerCount = Math.max(50, requiredLower + 10);
    const [higherCandles, lowerCandles] = await Promise.all([
        fetchCandlesForScanner(api, symbol, higherGranularity, higherCount),
        fetchCandlesForScanner(api, symbol, lowerGranularity, lowerCount),
    ]);
    const result = qualifyMarket(symbol, displayName, higherCandles, lowerCandles, trendConfig);
    return {
        result,
        dataAvailable: higherCandles.length > 0 || lowerCandles.length > 0,
    };
}

import React from 'react';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input';
import Text from '@/components/shared_ui/text';
import { api_base } from '@/external/bot-skeleton';
import { loadBotFromXmlString } from '@/utils/bot-loader';
import DBotStore from '@/external/bot-skeleton/scratch/dbot-store';
import './advanced-candle-master-filters.scss';

// ─────────────────────────────────────────────────────────────────────────────
// XML engine — reuse the same Candle Master execution bot
// ─────────────────────────────────────────────────────────────────────────────

const ACF_ENGINE_BOT_URL  = '/generated-bots/candle-master-scanner-execution-engine.xml?v=1781199500';
const ACF_ENGINE_BOT_NAME = 'CANDLE MASTER SCANNER EXECUTION ENGINE';
const ACF_HANDOFF_KEY     = 'smart-traders-candle-master-scanner';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type TScanPhase = 'idle' | 'scanning' | 'complete' | 'error' | 'paused';
type TSide = 'rise' | 'fall';
type TDurationUnit = 't' | 's' | 'm' | 'h' | 'd';

type TCandle = {
    open: number;
    high: number;
    low: number;
    close: number;
    epoch?: number;
};

type TMarketSymbol = {
    symbol: string;
    display_name: string;
    market?: string;
    submarket?: string;
    exchange_is_open?: boolean;
    is_trading_suspended?: boolean;
};

type TMarketGroup = {
    id: string;
    label: string;
    markets: TMarketSymbol[];
};

// Status for a single indicator in one timeframe
type TIndicatorStatus = 'confirmed' | 'neutral' | 'against';

// Combined agreement between EMA and BB for one timeframe
// both     — both confirmed in same direction → strongest
// partial  — one confirmed, other neutral → moderate (no conflict)
// neutral  — both neutral, neither confirmed nor against → no edge
// disagree — at least one indicator is 'against' → conflicting signals, skip
// nodata   — insufficient candle data
type TCombinedStatus = 'both' | 'partial' | 'neutral' | 'disagree' | 'nodata';

// Unified per-timeframe result (single array used for all three chip rows)
// Both EMA and BB rows share the same user-configured Bollinger Bands.
// EMA row: is the EMA value outside the bands in the trend direction?
// BB  row: did the last-closed candle close break outside the same bands?
type TTimeframeResult = {
    id: string;
    label: string;
    enabled: boolean;
    // EMA vs user BB bands
    emaStatus: TIndicatorStatus;
    emaValue: number | null;
    upperBand: number | null;  // user BB upper (period=bbPeriod, dev=bbDeviation)
    lowerBand: number | null;  // user BB lower
    // Last-closed candle close vs same user BB bands
    bbStatus: TIndicatorStatus;
    lastClose: number | null;
    // Combined EMA + BB agreement
    combinedStatus: TCombinedStatus;
    hasData: boolean;
};

type TFilterCandidate = {
    symbol: string;
    display_name: string;
    side: TSide;
    score: number;     // combined weighted score (drives ranking)
    emaScore: number;  // EMA-only component
    bbScore: number;   // BB breakout component
    timeframes: TTimeframeResult[];
};

type TTimeframeDef = {
    id: string;
    label: string;
    granularity: number;
    defaultEnabled: boolean;
    weight: number;
    candleCount: number;
};

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const ACF_GROUPS = [
    { id: 'random_index', label: 'Continuous Indices' },
    { id: 'random_daily', label: 'Daily Reset Indices' },
    { id: 'jump_index',   label: 'Jump Indices' },
    { id: 'step_index',   label: 'Step Indices' },
];

const DEFAULT_ENABLED_GROUPS = new Set(ACF_GROUPS.map(g => g.id));

const ACF_TIMEFRAMES: TTimeframeDef[] = [
    { id: 'MN',  label: 'MN',  granularity: 2592000, defaultEnabled: false, weight: 10,  candleCount: 80  },
    { id: 'W1',  label: 'W1',  granularity: 604800,  defaultEnabled: false, weight: 8,   candleCount: 80  },
    { id: 'D1',  label: 'D1',  granularity: 86400,   defaultEnabled: true,  weight: 6,   candleCount: 100 },
    { id: 'H4',  label: 'H4',  granularity: 14400,   defaultEnabled: true,  weight: 4,   candleCount: 100 },
    { id: 'H1',  label: 'H1',  granularity: 3600,    defaultEnabled: true,  weight: 3,   candleCount: 100 },
    { id: '30m', label: '30m', granularity: 1800,    defaultEnabled: false, weight: 2,   candleCount: 100 },
    { id: '15m', label: '15m', granularity: 900,     defaultEnabled: false, weight: 1.5, candleCount: 100 },
    { id: '5m',  label: '5m',  granularity: 300,     defaultEnabled: true,  weight: 1,   candleCount: 100 },
    { id: '1m',  label: '1m',  granularity: 60,      defaultEnabled: true,  weight: 0.5, candleCount: 100 },
];

const DEFAULT_ENABLED_TF_IDS = new Set(ACF_TIMEFRAMES.filter(tf => tf.defaultEnabled).map(tf => tf.id));

const ACF_SETTINGS_KEY = 'smart-traders-acf-settings-v1';

const DURATION_UNITS: Array<{ label: string; value: TDurationUnit }> = [
    { label: 'Ticks',   value: 't' },
    { label: 'Seconds', value: 's' },
    { label: 'Minutes', value: 'm' },
    { label: 'Hours',   value: 'h' },
    { label: 'Days',    value: 'd' },
];

const CANDLE_GRANULARITIES = [60,120,180,300,600,900,1200,1800,2700,3600,7200,10800,14400,21600,36000,43200,64800,86400];

// Status label tooltips — shown on chip hover
const EMA_STATUS_LABEL: Record<TIndicatorStatus, string> = {
    confirmed: 'EMA ✓ — Rise: EMA is BELOW the lower band (oversold extreme, bullish) · Fall: EMA is ABOVE the upper band (overbought extreme, bearish)',
    neutral:   'EMA · — EMA is trading BETWEEN the upper and lower Bollinger Bands — no directional edge',
    against:   'EMA ✗ — EMA is on the WRONG side of the band for this direction — opposing signal',
};

const BB_STATUS_LABEL: Record<TIndicatorStatus, string> = {
    confirmed: 'BB ✓ — Rise: last-closed close is ABOVE the upper band (bullish breakout) · Fall: last-closed close is BELOW the lower band (bearish breakout) — Candle Master confirmed',
    neutral:   'BB · — Last-closed candle close is INSIDE the Bollinger Bands — no breakout, no directional edge',
    against:   'BB ✗ — Last-closed close broke the OPPOSITE band — conflicting with the current direction signal',
};

const COMBINED_STATUS_LABEL: Record<TCombinedStatus, string> = {
    both:    '✓ Both EMA and BB confirmed in the same direction — strongest alignment signal',
    partial: '· One indicator confirmed, the other neutral — moderate signal, no conflict',
    neutral: '· Both EMA and BB are neutral — no directional edge in this timeframe',
    disagree:'✗ EMA and BB disagree (one is Against) — conflicting signals, skip this timeframe',
    nodata:  '— Insufficient candle data for this timeframe',
};

// ─────────────────────────────────────────────────────────────────────────────
// Pure utility functions
// ─────────────────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const toNumber = (value: unknown): number => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

const normalizeCandles = (raw: unknown): TCandle[] => {
    if (!Array.isArray(raw)) return [];
    return raw
        .map(item => {
            const r = item as Record<string, unknown>;
            return {
                open:  toNumber(r.open),
                high:  toNumber(r.high),
                low:   toNumber(r.low),
                close: toNumber(r.close),
                epoch: typeof r.epoch === 'number' ? r.epoch : undefined,
            };
        })
        .filter(c => c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0);
};

const normalizeActiveSymbols = (activeSymbols: unknown[]): TMarketSymbol[] =>
    activeSymbols
        .map(item => {
            const r = item as Record<string, unknown>;
            const symbol = `${r.underlying_symbol || r.symbol || ''}`;
            return {
                symbol,
                display_name: `${r.display_name || symbol}`,
                market:    `${r.market    || ''}`,
                submarket: `${r.submarket || ''}`,
                exchange_is_open:     r.exchange_is_open !== false,
                is_trading_suspended: r.is_trading_suspended === true,
            };
        })
        .filter(m => m.symbol && m.exchange_is_open && !m.is_trading_suspended);

// ─────────────────────────────────────────────────────────────────────────────
// Indicator calculations — maximum precision
// ─────────────────────────────────────────────────────────────────────────────

// Standard EMA (MetaTrader/MT4/MT5 style: k = 2/(period+1), seeded with SMA of first `period` bars).
// Runs on CLOSES of all candles passed in (oldest→newest).
// The EMA value returned reflects the last candle in the array.
//
// IMPORTANT: always call with candles that END at the last-CLOSED bar (i.e. exclude the
// currently-forming bar from the input slice). This ensures the EMA is evaluated at the
// same temporal anchor point as the Bollinger Bands (both anchored at bar[N-2] of the
// full candle stream, where bar[N-1] is the still-forming bar).
const calculateEMA = (candles: TCandle[], period: number): number | null => {
    if (candles.length < period) return null;
    const k = 2 / (period + 1);
    // Seed EMA with the SMA of the first `period` closed bars
    let ema = candles.slice(0, period).reduce((sum, c) => sum + c.close, 0) / period;
    // Apply the EMA multiplier to every subsequent bar
    for (let i = period; i < candles.length; i++) {
        ema = candles[i].close * k + ema * (1 - k);
    }
    return ema;
};

// Bollinger Bands — MetaTrader-exact (matching the Candle Master XML bot settings):
//   applied_price = CLOSE   (same as Candle Master bot: applied_price = CLOSE)
//   Middle = SMA of exactly `period` CLOSES ending at the last-CLOSED bar
//   Upper  = Middle + deviation × population standard deviation
//   Lower  = Middle − deviation × population standard deviation
//
// Anchor logic (critical for precision):
//   The input `candles` array must include the still-forming bar as the last element.
//   last-closed bar = candles[len-2]   (bar[N-2], the most recently CLOSED candle)
//   forming bar     = candles[len-1]   (bar[N-1], the currently building candle — excluded)
//   SMA window      = candles[len-2-period+1 … len-2]  (exactly `period` closed bars)
//
// This mirrors MT4/MT5 iMA/iBands behaviour where indicator values are read at bar[1]
// (the last fully closed bar), not bar[0] (the live/forming bar).
const calculateBands = (
    candles: TCandle[],
    period: number,
    deviation: number,
): { upper: number; middle: number; lower: number } | null => {
    // Minimum requirement: `period` closed bars + 1 forming bar
    if (candles.length < period + 1) return null;

    // Index of the last-closed bar (bar[N-2]); bar[N-1] is the forming bar (excluded)
    const lastClosedIdx = candles.length - 2;

    // First bar of the SMA window: must be >= 0 (i.e. we have enough history)
    const windowStart = lastClosedIdx - period + 1;
    if (windowStart < 0) return null;

    // Extract exactly `period` closed-bar closes: [windowStart … lastClosedIdx] inclusive
    const closes: number[] = [];
    for (let i = windowStart; i <= lastClosedIdx; i++) {
        closes.push(candles[i].close);
    }
    if (closes.length !== period) return null;

    // SMA (middle band)
    const mean = closes.reduce((s, v) => s + v, 0) / period;

    // Population standard deviation — MetaTrader uses N (population), NOT N-1 (sample)
    const variance = closes.reduce((s, v) => s + (v - mean) * (v - mean), 0) / period;
    const std = Math.sqrt(variance);

    return {
        upper:  mean + deviation * std,
        middle: mean,
        lower:  mean - deviation * std,
    };
};

// ─────────────────────────────────────────────────────────────────────────────
// Status logic — precise directional rules
// ─────────────────────────────────────────────────────────────────────────────

// EMA position relative to the Bollinger Bands:
//
//   RISE (bullish bias expected):
//     ✓ Confirmed  — EMA is BELOW the lower band  → strong oversold stretch, bullish bounce likely
//     ✗ Against    — EMA is ABOVE the upper band  → overbought, wrong direction for rise
//     · Neutral    — EMA is BETWEEN upper and lower bands → no edge
//
//   FALL (bearish bias expected):
//     ✓ Confirmed  — EMA is ABOVE the upper band  → strong overbought stretch, bearish reversal likely
//     ✗ Against    — EMA is BELOW the lower band  → oversold, wrong direction for fall
//     · Neutral    — EMA is BETWEEN upper and lower bands → no edge
//
const getEmaStatus = (emaValue: number, upper: number, lower: number, side: TSide): TIndicatorStatus => {
    if (side === 'rise') {
        if (emaValue < lower) return 'confirmed'; // EMA below lower BB → bullish extreme
        if (emaValue > upper) return 'against';   // EMA above upper BB → bearish extreme, wrong for rise
        return 'neutral';
    } else {
        if (emaValue > upper) return 'confirmed'; // EMA above upper BB → bearish extreme
        if (emaValue < lower) return 'against';   // EMA below lower BB → bullish extreme, wrong for fall
        return 'neutral';
    }
};

// Last-closed candle close vs Bollinger Bands — exact Candle Master logic:
//
//   RISE (bullish trend confirmed when price is ABOVE the upper band):
//     ✓ Confirmed  — close > upper band  → price broke out above → strong bullish momentum
//     ✗ Against    — close < lower band  → price broke down below → bearish breakout, wrong for rise
//     · Neutral    — close between bands → no breakout, no directional edge
//
//   FALL (bearish trend confirmed when price is BELOW the lower band):
//     ✓ Confirmed  — close < lower band  → price broke below → strong bearish momentum
//     ✗ Against    — close > upper band  → price broke above → bullish breakout, wrong for fall
//     · Neutral    — close between bands → no breakout, no directional edge
//
// This matches the Candle Master scanner exactly:
//   isRise → executionCandle.close > executionBands.upper  (confirmed)
//   isFall → executionCandle.close < executionBands.lower  (confirmed)
const getBbStatus = (lastClose: number, upper: number, lower: number, side: TSide): TIndicatorStatus => {
    if (side === 'rise') {
        if (lastClose > upper) return 'confirmed'; // close above upper band → bullish breakout → rise confirmed
        if (lastClose < lower) return 'against';   // close below lower band → bearish breakout → bad for rise
        return 'neutral';
    } else {
        if (lastClose < lower) return 'confirmed'; // close below lower band → bearish breakout → fall confirmed
        if (lastClose > upper) return 'against';   // close above upper band → bullish breakout → bad for fall
        return 'neutral';
    }
};

// Combined EMA + BB agreement for a single timeframe:
//   both     — both EMA and BB confirmed in the same direction (strongest)
//   partial  — one confirmed, other neutral (moderate signal, no conflict)
//   neutral  — both neutral, neither confirmed nor against (no directional edge)
//   disagree — at least one indicator is 'against' (conflicting signals, avoid)
//   nodata   — called externally when data is insufficient
const getCombinedStatus = (ema: TIndicatorStatus, bb: TIndicatorStatus): TCombinedStatus => {
    // Any 'against' in either indicator = conflict → disagree (highest priority)
    if (ema === 'against' || bb === 'against') return 'disagree';
    // Both confirmed → strongest alignment
    if (ema === 'confirmed' && bb === 'confirmed') return 'both';
    // Exactly one confirmed + one neutral → partial signal, no conflict
    if (ema === 'confirmed' || bb === 'confirmed') return 'partial';
    // Both neutral → no edge in either direction (not 'partial' — nothing is confirmed)
    return 'neutral';
};

// Weighted score for a given side across enabled timeframes.
// Both EMA and BB rows use the same user-configured Bollinger Bands (bbPeriod, bbDeviation).
// EMA contribution: confirmed=+weight, neutral=0, against=-weight*0.5
// BB  contribution: confirmed=+weight, neutral=0, against=-weight*0.5
// Alignment bonus: if both EMA & BB confirmed → extra +weight*0.5
const scoreForSide = (
    tfResults: Array<{ id: string; emaValue: number | null; upperBand: number | null; lowerBand: number | null; lastClose: number | null; enabled: boolean; hasData: boolean }>,
    tfDefs: TTimeframeDef[],
    side: TSide,
): { total: number; emaOnly: number; bbOnly: number } => {
    let total = 0, emaOnly = 0, bbOnly = 0;
    tfResults.forEach(tf => {
        if (!tf.enabled || !tf.hasData) return;
        const def = tfDefs.find(d => d.id === tf.id);
        if (!def) return;
        const w = def.weight;

        // EMA score: is EMA outside the user BB bands in trend direction?
        let emaScore = 0;
        if (tf.emaValue !== null && tf.upperBand !== null && tf.lowerBand !== null) {
            const es = getEmaStatus(tf.emaValue, tf.upperBand, tf.lowerBand, side);
            if (es === 'confirmed') emaScore = w;
            else if (es === 'against') emaScore = -w * 0.5;
        }

        // BB score: did last-closed candle close break outside the same user BB bands?
        let bbScore = 0;
        if (tf.lastClose !== null && tf.upperBand !== null && tf.lowerBand !== null) {
            const bs = getBbStatus(tf.lastClose, tf.upperBand, tf.lowerBand, side);
            if (bs === 'confirmed') bbScore = w;
            else if (bs === 'against') bbScore = -w * 0.5;
        }

        // Alignment bonus when both confirm simultaneously
        const alignBonus = (emaScore > 0 && bbScore > 0) ? w * 0.5 : 0;

        emaOnly += emaScore;
        bbOnly  += bbScore;
        total   += emaScore + bbScore + alignBonus;
    });
    return { total, emaOnly, bbOnly };
};

// ─────────────────────────────────────────────────────────────────────────────
// Timing helpers — identical to Candle Master
// ─────────────────────────────────────────────────────────────────────────────

const durationUnitValues = new Set<TDurationUnit>(['t', 's', 'm', 'h', 'd']);
const normalizeDurationUnit = (value: unknown, fallback: TDurationUnit): TDurationUnit =>
    durationUnitValues.has(value as TDurationUnit) ? (value as TDurationUnit) : fallback;

const getDurationSeconds = (duration: string, unit: TDurationUnit): number => {
    const n = Math.max(1, Math.round(Number(duration) || 1));
    if (unit === 's') return n;
    if (unit === 'm') return n * 60;
    if (unit === 'h') return n * 3600;
    if (unit === 'd') return n * 86400;
    return 900; // ticks → default 15m
};

const getNearestCandleGranularity = (duration: string, unit: TDurationUnit): number => {
    const seconds = getDurationSeconds(duration, unit);
    if (unit === 't') return 900;
    return CANDLE_GRANULARITIES.reduce((closest, candidate) =>
        Math.abs(candidate - seconds) < Math.abs(closest - seconds) ? candidate : closest
    );
};

const CANDLE_TIMEFRAME_MODES = new Set([
    '60','120','180','300','600','900','1200','1800','2700','3600',
    '7200','10800','14400','21600','36000','43200','64800','86400',
    '604800','2592000',
]);
const getCandleTimeframeMode = (duration: string, unit: TDurationUnit): string => {
    const seconds = `${getDurationSeconds(duration, unit)}`;
    return CANDLE_TIMEFRAME_MODES.has(seconds) ? seconds : 'custom';
};

const getXmlDurationUnit = (unit: TDurationUnit): string => {
    if (unit === 't') return 't';
    if (unit === 's') return 's';
    if (unit === 'h') return 'h';
    if (unit === 'd') return 'd';
    return 'm';
};

const safeStorage = (type: 'localStorage' | 'sessionStorage'): Storage | null => {
    if (typeof window === 'undefined') return null;
    try {
        const s = window[type];
        const k = '__acf_test__';
        s.setItem(k, '1');
        s.removeItem(k);
        return s;
    } catch {
        return null;
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// Settings persistence
// ─────────────────────────────────────────────────────────────────────────────

type TSettings = {
    emaPeriod: string;
    bbPeriod: string;
    bbDeviation: string;
    enabledTfIds: string[];
    selectedGroupIds: string[];
    expandedGroupId: string;
    stake: string;
    martingale: string;
    profitCycles: string;
    bbTime: string;
    bbTimeUnit: TDurationUnit;
    entryCandleTime: string;
    entryCandleUnit: TDurationUnit;
    purchaseDuration: string;
    purchaseDurationUnit: TDurationUnit;
    autoScanEnabled: boolean;
    voiceNotificationEnabled: boolean;
};

const DEFAULT_SETTINGS: TSettings = {
    emaPeriod:      '50',
    bbPeriod:       '10',
    bbDeviation:    '0.900',
    enabledTfIds:   Array.from(DEFAULT_ENABLED_TF_IDS),
    selectedGroupIds: Array.from(DEFAULT_ENABLED_GROUPS),
    expandedGroupId:  '',
    stake:               '1',
    martingale:          '2',
    profitCycles:        '1',
    bbTime:              '15',
    bbTimeUnit:          'm',
    entryCandleTime:     '15',
    entryCandleUnit:     'm',
    purchaseDuration:    '14',
    purchaseDurationUnit: 'm',
    autoScanEnabled:          false,
    voiceNotificationEnabled: false,
};

const readSettings = (): TSettings => {
    try {
        const raw = safeStorage('sessionStorage')?.getItem(ACF_SETTINGS_KEY);
        if (!raw) return DEFAULT_SETTINGS;
        const parsed = JSON.parse(raw) as Partial<TSettings>;
        return {
            emaPeriod:    typeof parsed.emaPeriod   === 'string' ? parsed.emaPeriod   : DEFAULT_SETTINGS.emaPeriod,
            bbPeriod:     typeof parsed.bbPeriod    === 'string' ? parsed.bbPeriod    : DEFAULT_SETTINGS.bbPeriod,
            bbDeviation:  typeof parsed.bbDeviation === 'string' ? parsed.bbDeviation : DEFAULT_SETTINGS.bbDeviation,
            enabledTfIds:
                Array.isArray(parsed.enabledTfIds) && parsed.enabledTfIds.length
                    ? parsed.enabledTfIds.filter(id => typeof id === 'string')
                    : DEFAULT_SETTINGS.enabledTfIds,
            selectedGroupIds:
                Array.isArray(parsed.selectedGroupIds) && parsed.selectedGroupIds.length
                    ? parsed.selectedGroupIds.filter(id => typeof id === 'string')
                    : DEFAULT_SETTINGS.selectedGroupIds,
            expandedGroupId:
                typeof parsed.expandedGroupId === 'string' ? parsed.expandedGroupId : DEFAULT_SETTINGS.expandedGroupId,
            stake:               typeof parsed.stake               === 'string' ? parsed.stake               : DEFAULT_SETTINGS.stake,
            martingale:          typeof parsed.martingale          === 'string' ? parsed.martingale          : DEFAULT_SETTINGS.martingale,
            profitCycles:        typeof parsed.profitCycles        === 'string' ? parsed.profitCycles        : DEFAULT_SETTINGS.profitCycles,
            bbTime:              typeof parsed.bbTime              === 'string' ? parsed.bbTime              : DEFAULT_SETTINGS.bbTime,
            bbTimeUnit:          normalizeDurationUnit(parsed.bbTimeUnit,          DEFAULT_SETTINGS.bbTimeUnit),
            entryCandleTime:     typeof parsed.entryCandleTime     === 'string' ? parsed.entryCandleTime     : DEFAULT_SETTINGS.entryCandleTime,
            entryCandleUnit:     normalizeDurationUnit(parsed.entryCandleUnit,     DEFAULT_SETTINGS.entryCandleUnit),
            purchaseDuration:    typeof parsed.purchaseDuration    === 'string' ? parsed.purchaseDuration    : DEFAULT_SETTINGS.purchaseDuration,
            purchaseDurationUnit: normalizeDurationUnit(parsed.purchaseDurationUnit, DEFAULT_SETTINGS.purchaseDurationUnit),
            autoScanEnabled:          typeof parsed.autoScanEnabled          === 'boolean' ? parsed.autoScanEnabled          : DEFAULT_SETTINGS.autoScanEnabled,
            voiceNotificationEnabled: typeof parsed.voiceNotificationEnabled === 'boolean' ? parsed.voiceNotificationEnabled : DEFAULT_SETTINGS.voiceNotificationEnabled,
        };
    } catch {
        return DEFAULT_SETTINGS;
    }
};

const writeSettings = (s: TSettings) => {
    try {
        safeStorage('sessionStorage')?.setItem(ACF_SETTINGS_KEY, JSON.stringify(s));
    } catch { /* storage failures must never block UI */ }
};

// ─────────────────────────────────────────────────────────────────────────────
// Market fetching
// ─────────────────────────────────────────────────────────────────────────────

const fetchAllMarkets = async (): Promise<TMarketSymbol[]> => {
    let activeSymbols = Array.isArray(api_base.active_symbols) ? api_base.active_symbols : [];
    if (!activeSymbols.length && api_base.active_symbols_promise) {
        await (api_base.active_symbols_promise as Promise<unknown>).catch(() => undefined);
        activeSymbols = Array.isArray(api_base.active_symbols) ? api_base.active_symbols : [];
    }
    if (!activeSymbols.length && api_base.api) {
        const response = await api_base.api.send({ active_symbols: 'brief' });
        const symbols = (response as { active_symbols?: unknown[] }).active_symbols;
        activeSymbols = Array.isArray(symbols) ? symbols : [];
        if (activeSymbols.length) api_base.active_symbols = activeSymbols;
    }
    return normalizeActiveSymbols(activeSymbols as unknown[]).filter(m =>
        DEFAULT_ENABLED_GROUPS.has(m.submarket || m.market || 'other')
    );
};

const groupMarkets = (markets: TMarketSymbol[]): TMarketGroup[] => {
    const grouped = new Map<string, TMarketGroup>();
    ACF_GROUPS.forEach(g => grouped.set(g.id, { ...g, markets: [] }));
    markets.forEach(m => {
        const id = m.submarket || m.market || 'other';
        const existing = grouped.get(id);
        if (existing) existing.markets.push(m);
    });
    return ACF_GROUPS.map(g => grouped.get(g.id)).filter((g): g is TMarketGroup => Boolean(g));
};

const getMarketsForGroups = (markets: TMarketSymbol[], selectedGroupIds: string[]): TMarketSymbol[] => {
    const selected = new Set(selectedGroupIds);
    return markets.filter(m => selected.has(m.submarket || m.market || 'other'));
};

// ─────────────────────────────────────────────────────────────────────────────
// XML DOM helpers
// ─────────────────────────────────────────────────────────────────────────────

const setNumberShadow = (xmlDoc: XMLDocument, shadowId: string, value: string) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    const field = xmlDoc.querySelector(`shadow#${shadowId} > field[name="NUM"]`);
    if (field) field.textContent = `${numeric}`;
};

const setField = (xmlDoc: XMLDocument, blockId: string, fieldName: string, value: string) => {
    const field = xmlDoc.querySelector(`block#${blockId} > field[name="${fieldName}"]`);
    if (field) field.textContent = value;
};

const autoStartLoadedBot = async () => {
    await sleep(900);
    const runPanel = (DBotStore?.instance as unknown as { run_panel?: { is_running: boolean; onRunButtonClick: () => Promise<void> } } | null | undefined)?.run_panel;
    if (!runPanel || runPanel.is_running) return;
    await runPanel.onRunButtonClick();
};

// ─────────────────────────────────────────────────────────────────────────────
// Signal quality classification — driven purely by EMA+BB combined status
// ─────────────────────────────────────────────────────────────────────────────

// Tier hierarchy (highest → lowest priority):
//   super-ultra-strong   — ALL enabled TFs 'both' INCLUDING both 30m AND 15m (when enabled)
//   advanced-ultra-high  — ALL enabled TFs 'both' INCLUDING exactly ONE of 30m/15m (when enabled)
//   ultra-strong         — ALL enabled TFs 'both' (30m/15m not enabled, or neither confirmed)
//   strong               — ALL TFs 'both' EXCEPT 1m
//   abnormal-strong      — ALL TFs 'both' EXCEPT 5m
//   medium               — ALL TFs 'both' EXCEPT D1 or H4
//   normal               — H1, 5m AND 1m all 'both' (if enabled)
//   none                 — does not satisfy any tier
type TSignalQuality = 'super-ultra-strong' | 'advanced-ultra-high' | 'ultra-strong' | 'strong' | 'abnormal-strong' | 'medium' | 'normal' | 'none';

const classifySignalQuality = (candidate: TFilterCandidate, enabledTfIds: string[]): TSignalQuality => {
    const enabled = candidate.timeframes.filter(tf => tf.enabled && enabledTfIds.includes(tf.id));
    if (!enabled.length) return 'none';

    const isBoth = (id: string): boolean => {
        const tf = candidate.timeframes.find(t => t.id === id);
        return !!(tf?.enabled && tf.combinedStatus === 'both');
    };

    const has30m = enabledTfIds.includes('30m');
    const has15m = enabledTfIds.includes('15m');

    // ── Tier 1: Super-Ultra-Strong — ALL enabled TFs 'both', INCLUDING both 30m AND 15m ──
    // Requires both 30m and 15m to be enabled AND confirmed 'both'
    const allBoth = enabled.every(tf => tf.combinedStatus === 'both');
    if (allBoth && has30m && has15m && isBoth('30m') && isBoth('15m')) return 'super-ultra-strong';

    // ── Tier 2: Advanced-Ultra-High — ALL enabled TFs 'both', INCLUDING exactly one of 30m/15m ──
    // Requires at least one of 30m/15m to be enabled AND confirmed 'both'
    const oneOf30m15m = (has30m && isBoth('30m') && (!has15m || !isBoth('15m')))
                     || (has15m && isBoth('15m') && (!has30m || !isBoth('30m')));
    if (allBoth && (has30m || has15m) && oneOf30m15m) return 'advanced-ultra-high';

    // ── Tier 3: Ultra-Strong — every single enabled TF is 'both' ─────────────
    // This fires when 30m/15m are not enabled, or enabled but neither is confirmed
    if (allBoth) return 'ultra-strong';

    // Helper: all enabled TFs are 'both' when the specified TF is excluded from the check.
    // Returns true only when:
    //   (a) the excluded TF is actually enabled (otherwise exclusion is meaningless), AND
    //   (b) every other enabled TF IS 'both'
    const allBothExcept = (excludeId: string): boolean => {
        if (!enabledTfIds.includes(excludeId)) return false;
        return enabled
            .filter(tf => tf.id !== excludeId)
            .every(tf => tf.combinedStatus === 'both');
    };

    // ── Tier 4: Strong — all TFs 'both' except ONLY 1m ───────────────────────
    if (!isBoth('1m') && allBothExcept('1m')) return 'strong';

    // ── Tier 5: Abnormal-Strong — all TFs 'both' except ONLY 5m ─────────────
    if (!isBoth('5m') && allBothExcept('5m')) return 'abnormal-strong';

    // ── Tier 6: Medium — all TFs 'both' except one of D1 or H4 ──────────────
    const d1Enabled = enabledTfIds.includes('D1');
    const h4Enabled = enabledTfIds.includes('H4');
    const d1Both    = !d1Enabled || isBoth('D1');
    const h4Both    = !h4Enabled || isBoth('H4');
    const nonAnchorAllBoth = enabled
        .filter(tf => tf.id !== 'D1' && tf.id !== 'H4')
        .every(tf => tf.combinedStatus === 'both');
    const mediumD1Missing = d1Enabled && !d1Both && h4Both && nonAnchorAllBoth;
    const mediumH4Missing = h4Enabled && !h4Both && d1Both && nonAnchorAllBoth;
    if (mediumD1Missing || mediumH4Missing) return 'medium';

    // ── Tier 7: Normal — H1, 5m and 1m must all be 'both' (if enabled) ───────
    const h1Both = !enabledTfIds.includes('H1') || isBoth('H1');
    const m5Both = !enabledTfIds.includes('5m') || isBoth('5m');
    const m1Both = !enabledTfIds.includes('1m') || isBoth('1m');
    const anyOfThreeEnabled = enabledTfIds.includes('H1') || enabledTfIds.includes('5m') || enabledTfIds.includes('1m');
    if (anyOfThreeEnabled && h1Both && m5Both && m1Both) return 'normal';

    return 'none';
};

const SIGNAL_QUALITY_LABEL: Record<TSignalQuality, string> = {
    'super-ultra-strong':  '🌟 SUPER ULTRA STRONG SIGNAL FOUND',
    'advanced-ultra-high': '💎 ADVANCED ULTRA HIGH SIGNAL FOUND',
    'ultra-strong':        '🔴 ULTRA STRONG SIGNAL FOUND',
    'strong':              '🟠 STRONG SIGNAL FOUND',
    'abnormal-strong':     '🟡 ABNORMAL STRONG SIGNAL FOUND',
    'medium':              '🔵 MEDIUM QUALITY SIGNAL FOUND',
    'normal':              '🟢 NORMAL SIGNAL FOUND',
    'none':                '',
};

const SIGNAL_QUALITY_VOICE: Record<TSignalQuality, string> = {
    'super-ultra-strong':  'Super Ultra Strong signal found — maximum alignment across all timeframes including 30 minute and 15 minute',
    'advanced-ultra-high': 'Advanced Ultra High signal found — all timeframes confirmed including an extended timeframe',
    'ultra-strong':        'Ultra strong signal found',
    'strong':              'Strong signal found',
    'abnormal-strong':     'Abnormal strong signal found — approach with carefulness',
    'medium':              'Medium quality signal found',
    'normal':              'Normal signal found',
    'none':                '',
};

// Voice notification via Web Speech API
const speakNotification = (text: string) => {
    if (typeof window === 'undefined') return;
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.rate  = 0.95;
    utt.pitch = 1;
    utt.volume = 1;
    synth.speak(utt);
};

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

const AdvancedCandleMasterFilters: React.FC = () => {
    const saved = React.useMemo(() => readSettings(), []);

    const [emaPeriod,      setEmaPeriod]      = React.useState(saved.emaPeriod);
    const [bbPeriod,       setBbPeriod]       = React.useState(saved.bbPeriod);
    const [bbDeviation,    setBbDeviation]    = React.useState(saved.bbDeviation);
    const [enabledTfIds,   setEnabledTfIds]   = React.useState<string[]>(saved.enabledTfIds);
    const [selectedGroupIds, setSelectedGroupIds] = React.useState<string[]>(saved.selectedGroupIds);
    const [expandedGroupId,  setExpandedGroupId]  = React.useState(saved.expandedGroupId);

    // Trading execution settings
    const [stake,               setStake]               = React.useState(saved.stake);
    const [martingale,          setMartingale]          = React.useState(saved.martingale);
    const [profitCycles,        setProfitCycles]        = React.useState(saved.profitCycles);
    const [bbTime,              setBbTime]              = React.useState(saved.bbTime);
    const [bbTimeUnit,          setBbTimeUnit]          = React.useState<TDurationUnit>(saved.bbTimeUnit);
    const [entryCandleTime,     setEntryCandleTime]     = React.useState(saved.entryCandleTime);
    const [entryCandleUnit,     setEntryCandleUnit]     = React.useState<TDurationUnit>(saved.entryCandleUnit);
    const [purchaseDuration,    setPurchaseDuration]    = React.useState(saved.purchaseDuration);
    const [purchaseDurationUnit, setPurchaseDurationUnit] = React.useState<TDurationUnit>(saved.purchaseDurationUnit);

    const [availableMarkets,   setAvailableMarkets]   = React.useState<TMarketSymbol[]>([]);
    const [candidates,         setCandidates]          = React.useState<TFilterCandidate[]>([]);
    const [armedCandidates,    setArmedCandidates]     = React.useState<Set<string>>(new Set());
    const [lockedMarkets,      setLockedMarkets]       = React.useState<Set<string>>(new Set());
    const [phase,              setPhase]               = React.useState<TScanPhase>('idle');
    const [status,             setStatus]              = React.useState('Ready. Select groups and timeframes, then scan.');

    // Structured journal entries — each entry carries a symbol so we can purge by market on invalidation
    type TJournalEntry = {
        id: number;
        symbol: string;  // '' for system/scan messages with no market association
        text: string;
        kind: 'system' | 'new-signal' | 'rank-up' | 'rank-down' | 'invalidated';
        // For 'invalidated' entries: timestamp (ms) after which the entry should be wiped automatically
        expiresAt?: number;
    };
    const journalIdRef = React.useRef(0);
    const [journalEntries, setJournalEntries] = React.useState<TJournalEntry[]>([
        { id: 0, symbol: '', text: 'Advanced Candle Master Filters ready.', kind: 'system' },
    ]);

    // ── Auto Scan + Voice Notification toggles — persisted in session storage ─
    const [autoScanEnabled,          setAutoScanEnabled]          = React.useState(saved.autoScanEnabled);
    const [voiceNotificationEnabled, setVoiceNotificationEnabled] = React.useState(saved.voiceNotificationEnabled);

    // Tracks which markets already fired a notification in this auto-scan session
    const notifiedMarketsRef = React.useRef<Set<string>>(new Set());
    // Tracks the highest quality tier announced per market { symbol → quality }
    // Used to detect degradation and emit invalidation journal entries.
    const announcedSignalsRef  = React.useRef<Map<string, TSignalQuality>>(new Map());
    const stopRequestedRef     = React.useRef(false);
    const autoScanTimerRef     = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    // When true, voice notifications are silenced (e.g. after XML handoff)
    const voiceSilencedRef     = React.useRef(false);

    // ── Auto-purge expired (invalidated) journal entries after 5 s ───────────
    React.useEffect(() => {
        const interval = setInterval(() => {
            const now = Date.now();
            setJournalEntries(prev => {
                const next = prev.filter(e => !e.expiresAt || e.expiresAt > now);
                return next.length === prev.length ? prev : next;
            });
        }, 1000);
        return () => clearInterval(interval);
    }, []);

    // Persist settings on every change (including automation toggle states)
    React.useEffect(() => {
        writeSettings({
            emaPeriod, bbPeriod, bbDeviation, enabledTfIds, selectedGroupIds, expandedGroupId,
            stake, martingale, profitCycles,
            bbTime, bbTimeUnit, entryCandleTime, entryCandleUnit,
            purchaseDuration, purchaseDurationUnit,
            autoScanEnabled, voiceNotificationEnabled,
        });
    }, [
        emaPeriod, bbPeriod, bbDeviation, enabledTfIds, selectedGroupIds, expandedGroupId,
        stake, martingale, profitCycles,
        bbTime, bbTimeUnit, entryCandleTime, entryCandleUnit,
        purchaseDuration, purchaseDurationUnit,
        autoScanEnabled, voiceNotificationEnabled,
    ]);

    // Load markets on mount
    React.useEffect(() => {
        let mounted = true;
        const load = async () => {
            if (!api_base.api) await api_base.init().catch(() => undefined);
            const markets = await fetchAllMarkets().catch(() => [] as TMarketSymbol[]);
            if (!mounted) return;
            setAvailableMarkets(markets);
            const groups = groupMarkets(markets);
            setSelectedGroupIds(current => {
                const available = new Set(groups.map(g => g.id));
                const valid = current.filter(id => available.has(id));
                if (valid.length) return valid;
                return groups.map(g => g.id).filter(id => DEFAULT_ENABLED_GROUPS.has(id));
            });
        };
        load();
        return () => { mounted = false; };
    }, []);

    const marketGroups    = React.useMemo(() => groupMarkets(availableMarkets), [availableMarkets]);
    const selectedMarkets = React.useMemo(
        () => getMarketsForGroups(availableMarkets, selectedGroupIds),
        [availableMarkets, selectedGroupIds]
    );

    const appendLog = React.useCallback((msg: string) => {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        journalIdRef.current += 1;
        setJournalEntries(prev => [
            { id: journalIdRef.current, symbol: '', text: `${time} — ${msg}`, kind: 'system' } as TJournalEntry,
            ...prev,
        ].slice(0, 80));
    }, []);

    const toggleArmedCandidate = React.useCallback((symbol: string) => {
        setArmedCandidates(prev => {
            const next = new Set(prev);
            if (next.has(symbol)) next.delete(symbol); else next.add(symbol);
            return next;
        });
    }, []);

    const toggleGroup = React.useCallback((groupId: string) => {
        setSelectedGroupIds(current => {
            if (current.includes(groupId)) {
                const next = current.filter(id => id !== groupId);
                return next.length ? next : current;
            }
            return [...current, groupId];
        });
        setCandidates([]);
        setArmedCandidates(new Set());
        setPhase('idle');
        setStatus('Market groups updated. Run a fresh scan.');
    }, []);

    const toggleTimeframe = React.useCallback((tfId: string) => {
        setEnabledTfIds(current => {
            if (current.includes(tfId)) {
                const next = current.filter(id => id !== tfId);
                return next.length ? next : current;
            }
            return [...current, tfId];
        });
    }, []);

    // Candle fetch
    const fetchCandles = React.useCallback(async (symbol: string, granularity: number, count: number): Promise<TCandle[]> => {
        if (!api_base.api) throw new Error('Deriv connection not ready.');
        const response = await api_base.api.send({
            ticks_history: symbol,
            adjust_start_time: 1,
            count,
            end: 'latest',
            granularity,
            style: 'candles',
        });
        return normalizeCandles((response as { candles?: unknown }).candles);
    }, []);

    // ── Score a single market ─────────────────────────────────────────────────
    const scoreMarket = React.useCallback(async (market: TMarketSymbol): Promise<TFilterCandidate | null> => {
        const emaP = Math.max(2, Math.round(Number(emaPeriod) || 50));
        // BB period and deviation are fully user-controlled — default matches Candle Master (10, 0.9)
        const bbP  = Math.max(2, Math.round(Number(bbPeriod)  || 10));
        const bbD  = Math.max(0.1, Number(bbDeviation) || 0.9);

        const activeTfDefs = ACF_TIMEFRAMES.filter(tf => enabledTfIds.includes(tf.id));
        if (!activeTfDefs.length) return null;

        // Fetch enough candles for EMA warmup + BB window + 1 forming bar buffer.
        // EMA needs `emaP` closed bars. BB needs `bbP` closed bars + 1 forming bar.
        // Add +10 as safety margin for any gaps in the candle stream.
        const minCount = Math.max(emaP + 1, bbP + 1) + 10;

        const settled = await Promise.allSettled(
            activeTfDefs.map(tf => fetchCandles(market.symbol, tf.granularity, Math.max(tf.candleCount, minCount)))
        );
        const candlesByTf = settled.map(r => r.status === 'fulfilled' ? r.value : []);

        // Build raw per-timeframe data using the single user-configured BB (period + deviation)
        // Both EMA row and BB row use these same bands — EMA row: is EMA outside bands?
        // BB row: is last-closed candle close outside bands?
        type TRaw = {
            id: string;
            emaValue: number | null;
            upperBand: number | null;  // user BB upper
            lowerBand: number | null;  // user BB lower
            lastClose: number | null;  // last-closed candle close (for BB row)
            enabled: boolean;
            hasData: boolean;
        };

        const rawResults: TRaw[] = activeTfDefs.map((tf, idx) => {
            const candles = candlesByTf[idx];

            // ── Anchor point: last-CLOSED bar = candles[len-2]; forming bar = candles[len-1] ──
            // We need at minimum:
            //   • 2 candles so we can separate the forming bar from the last-closed bar
            //   • emaP candles of closed history for a valid EMA seed + propagation
            //   • bbP+1 total candles so calculateBands can exclude the forming bar and still
            //     have exactly `bbP` closed bars in its SMA window
            if (candles.length < 2) {
                return { id: tf.id, emaValue: null, upperBand: null, lowerBand: null, lastClose: null, enabled: true, hasData: false };
            }

            // last-closed candle close (BB row check: did price break the band on last closed bar?)
            const lastClosedCandle = candles[candles.length - 2];
            const lastClose        = lastClosedCandle.close;

            // EMA input: all candles EXCEPT the forming bar (slice off the last element).
            // This ensures the EMA is evaluated at bar[N-2] — the same anchor as the BB bands.
            // MT4/MT5 reads EMA at bar[1] (last-closed), never at bar[0] (forming).
            const closedCandles = candles.slice(0, candles.length - 1);
            const emaValue      = closedCandles.length >= emaP ? calculateEMA(closedCandles, emaP) : null;

            // Bollinger Bands: pass the FULL candles array (including forming bar at index len-1).
            // calculateBands internally anchors the SMA window at candles[len-2] (last-closed)
            // and ignores candles[len-1] (the forming bar). Needs bbP+1 total candles minimum.
            const userBands = candles.length >= bbP + 1 ? calculateBands(candles, bbP, bbD) : null;

            return {
                id:        tf.id,
                emaValue,
                upperBand: userBands ? userBands.upper  : null,
                lowerBand: userBands ? userBands.lower  : null,
                lastClose,
                enabled:   true,
                // All three values must be non-null and finite for a valid reading
                hasData:   emaValue !== null && userBands !== null,
            };
        });

        // Determine dominant direction by comparing absolute weighted scores for each side.
        // Rules:
        //   1. fallScores.total must be STRICTLY GREATER than riseScores.total to win.
        //   2. On a tie (equal totals, including both = 0) → default to 'rise'.
        //      This prevents a market with zero signal from being arbitrarily assigned 'fall'.
        //   3. Negative totals are possible (net 'against' pressure); absolute magnitude is
        //      used only for direction, not for ranking (ranking uses the winner's raw total).
        const riseScores = scoreForSide(rawResults, ACF_TIMEFRAMES, 'rise');
        const fallScores = scoreForSide(rawResults, ACF_TIMEFRAMES, 'fall');
        const dominantSide: TSide = fallScores.total > riseScores.total ? 'fall' : 'rise';
        const winningScores = dominantSide === 'rise' ? riseScores : fallScores;

        // Build unified per-TF results for all timeframes (disabled ones included as placeholders)
        const allTfResults: TTimeframeResult[] = ACF_TIMEFRAMES.map(tf => {
            const raw = rawResults.find(r => r.id === tf.id);
            if (!raw) {
                // Disabled timeframe — placeholder (not in the active set)
                return {
                    id: tf.id, label: tf.label, enabled: false, hasData: false,
                    emaStatus:  'neutral' as TIndicatorStatus,
                    emaValue:   null, upperBand: null, lowerBand: null,
                    bbStatus:   'neutral' as TIndicatorStatus,
                    lastClose:  null,
                    combinedStatus: 'nodata' as TCombinedStatus,
                };
            }

            if (!raw.hasData) {
                // Active timeframe but insufficient candle data
                return {
                    id: tf.id, label: tf.label, enabled: raw.enabled, hasData: false,
                    emaStatus:  'neutral' as TIndicatorStatus,
                    emaValue:   null, upperBand: null, lowerBand: null,
                    bbStatus:   'neutral' as TIndicatorStatus,
                    lastClose:  raw.lastClose,
                    combinedStatus: 'nodata' as TCombinedStatus,
                };
            }

            // ── EMA row: is EMA (at last-closed bar) outside the user BB bands? ──
            // emaValue and upperBand/lowerBand are all anchored at bar[N-2] (last-closed).
            const emaStatus: TIndicatorStatus = getEmaStatus(
                raw.emaValue!,
                raw.upperBand!,
                raw.lowerBand!,
                dominantSide,
            );

            // ── BB row: did the last-closed candle CLOSE break outside the same bands? ──
            // lastClose = candles[N-2].close; upperBand/lowerBand anchored at same bar.
            const bbStatus: TIndicatorStatus = getBbStatus(
                raw.lastClose!,
                raw.upperBand!,
                raw.lowerBand!,
                dominantSide,
            );

            // ── Combined: strict four-way classification ──
            // 'both'    → both confirmed same direction  (strongest)
            // 'partial' → one confirmed, one neutral     (moderate, no conflict)
            // 'neutral' → both neutral                   (no edge)
            // 'disagree'→ at least one 'against'         (conflicting, avoid)
            const combinedStatus: TCombinedStatus = getCombinedStatus(emaStatus, bbStatus);

            return {
                id:            tf.id,
                label:         tf.label,
                enabled:       raw.enabled,
                hasData:       true,
                emaStatus,
                emaValue:      raw.emaValue,
                upperBand:     raw.upperBand,
                lowerBand:     raw.lowerBand,
                bbStatus,
                lastClose:     raw.lastClose,
                combinedStatus,
            };
        });

        return {
            symbol:       market.symbol,
            display_name: market.display_name,
            side:         dominantSide,
            score:        Math.round(winningScores.total * 100) / 100,
            emaScore:     Math.round(winningScores.emaOnly * 100) / 100,
            bbScore:      Math.round(winningScores.bbOnly * 100) / 100,
            timeframes:   allTfResults,
        };
    }, [emaPeriod, bbPeriod, bbDeviation, enabledTfIds, fetchCandles]);

    // ── Signal detection, notification & invalidation ─────────────────────────
    const processSignals = React.useCallback((ranked: TFilterCandidate[], isAutoMode: boolean) => {
        if (!isAutoMode) return;

        // Priority weight for each tier (higher = better)
        const TIER_PRIORITY: Record<TSignalQuality, number> = {
            'super-ultra-strong':  7,
            'advanced-ultra-high': 6,
            'ultra-strong':        5,
            'strong':              4,
            'abnormal-strong':     3,
            'medium':              2,
            'normal':              1,
            'none':                0,
        };

        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

        // Collect new journal entries to prepend (processed per-step below)
        const newEntries: Array<{ symbol: string; text: string; kind: 'new-signal' | 'rank-up' | 'rank-down' | 'invalidated' }> = [];
        // Symbols that are fully invalidated — their previous journal entries will be purged
        const purgeSymbols = new Set<string>();

        // ── Step 1: Detect changes on previously announced markets ────────────
        announcedSignalsRef.current.forEach((announcedQuality, symbol) => {
            const current = ranked.find(c => c.symbol === symbol);
            const currentQuality = current ? classifySignalQuality(current, enabledTfIds) : 'none';
            const prevPriority = TIER_PRIORITY[announcedQuality];
            const currPriority = TIER_PRIORITY[currentQuality];

            if (currPriority === prevPriority) return; // no change — nothing to report

            const displayName = current?.display_name ?? symbol;

            if (currPriority > prevPriority) {
                // ── Rank UP ───────────────────────────────────────────────────
                const newLabel = SIGNAL_QUALITY_LABEL[currentQuality];
                newEntries.push({
                    symbol,
                    text: `${time} — ⬆️ ${displayName} has ranked up to ${newLabel}`,
                    kind: 'rank-up',
                });
                announcedSignalsRef.current.set(symbol, currentQuality);
            } else {
                // currPriority < prevPriority — degraded
                if (currentQuality !== 'none') {
                    // ── Rank DOWN but still announcement-worthy ───────────────
                    const newLabel = SIGNAL_QUALITY_LABEL[currentQuality];
                    newEntries.push({
                        symbol,
                        text: `${time} — ⬇️ ${displayName} has degraded/ranked down to ${newLabel}`,
                        kind: 'rank-down',
                    });
                    announcedSignalsRef.current.set(symbol, currentQuality);
                } else {
                    // ── Fully invalidated — dropped out of announcement list ──
                    const prevLabel = SIGNAL_QUALITY_LABEL[announcedQuality];
                    newEntries.push({
                        symbol,
                        text: `${time} — ⚠️ SIGNAL INVALIDATED · ${displayName} · Was: ${prevLabel}`,
                        kind: 'invalidated',
                    });
                    purgeSymbols.add(symbol);
                    announcedSignalsRef.current.delete(symbol);
                    notifiedMarketsRef.current.delete(symbol);
                }
            }
        });

        // ── Step 2: Detect new signals (not yet announced) ────────────────────
        const newSignals: Array<{ candidate: TFilterCandidate; quality: TSignalQuality }> = [];
        ranked.forEach(c => {
            const quality = classifySignalQuality(c, enabledTfIds);
            if (quality !== 'none' && !notifiedMarketsRef.current.has(c.symbol)) {
                newSignals.push({ candidate: c, quality });
                notifiedMarketsRef.current.add(c.symbol);
                announcedSignalsRef.current.set(c.symbol, quality);
            }
        });

        // Sort new signals by priority: highest tier first
        newSignals.sort((a, b) => TIER_PRIORITY[b.quality] - TIER_PRIORITY[a.quality]);

        newSignals.forEach(({ candidate, quality }) => {
            const label = SIGNAL_QUALITY_LABEL[quality];
            newEntries.push({
                symbol: candidate.symbol,
                text: `${time} — 🚀 ${label} · ${candidate.display_name} (${candidate.side === 'rise' ? '↑ Rise' : '↓ Fall'}) · Score ${candidate.score.toFixed(1)}`,
                kind: 'new-signal',
            });
        });

        // ── Step 3: Apply all journal mutations atomically ────────────────────
        if (newEntries.length > 0 || purgeSymbols.size > 0) {
            // Invalidated entries expire and auto-wipe after 5 s
            const INVALIDATED_TTL_MS = 5000;
            const now = Date.now();

            setJournalEntries(prev => {
                // Remove previous entries for fully-invalidated markets
                const filtered = purgeSymbols.size > 0
                    ? prev.filter(e => !purgeSymbols.has(e.symbol))
                    : prev;

                // Split new entries into active-signal entries and invalidated entries
                const activeNewEntries = newEntries.filter(e => e.kind !== 'invalidated');
                const invalidatedNewEntries = newEntries.filter(e => e.kind === 'invalidated');

                const makeEntry = (e: typeof newEntries[number], extra?: Partial<TJournalEntry>) => {
                    journalIdRef.current += 1;
                    return { id: journalIdRef.current, ...e, ...extra };
                };

                // Active signals go to the top; invalidated go to the bottom of the list
                const activeSignals   = filtered.filter(e => e.kind !== 'invalidated');
                const invalidatedOld  = filtered.filter(e => e.kind === 'invalidated');

                const activeEntries   = activeNewEntries.map(e => makeEntry(e));
                const invalidEntries  = invalidatedNewEntries.map(e => makeEntry(e, { expiresAt: now + INVALIDATED_TTL_MS }));

                // Layout: [new active signals] + [existing active] + [new invalidated] + [existing invalidated]
                return [
                    ...activeEntries,
                    ...activeSignals,
                    ...invalidEntries,
                    ...invalidatedOld,
                ].slice(0, 80);
            });
        }

        // ── Step 4: Voice notifications — new signals, rank-up, rank-down ─────
        // voiceSilencedRef is set to true after XML handoff and cleared on fresh scan.
        if (voiceNotificationEnabled && !voiceSilencedRef.current) {
            const voiceParts: string[] = [];

            // New signals — grouped by tier
            if (newSignals.length) {
                const orderedTiers: TSignalQuality[] = [
                    'super-ultra-strong', 'advanced-ultra-high',
                    'ultra-strong', 'strong', 'abnormal-strong', 'medium', 'normal',
                ];
                const tierLists: Partial<Record<TSignalQuality, string[]>> = {};
                newSignals.forEach(({ candidate, quality }) => {
                    if (!tierLists[quality]) tierLists[quality] = [];
                    tierLists[quality]!.push(candidate.display_name);
                });
                orderedTiers.forEach(tier => {
                    const list = tierLists[tier];
                    if (list?.length) {
                        const voice = SIGNAL_QUALITY_VOICE[tier];
                        voiceParts.push(`${voice}: ${list.join(', ')}`);
                    }
                });
            }

            // Rank-up events — individually named for clarity
            newEntries.forEach(e => {
                if (e.kind === 'rank-up') {
                    // Extract market name (between '⬆️ ' and ' has ranked up')
                    const match = e.text.match(/⬆️ (.+?) has ranked up to (.+)/);
                    if (match) {
                        voiceParts.push(`${match[1]} has ranked up to ${match[2].replace(/[🌟💎🔴🟠🟡🔵🟢]/gu, '').trim()}`);
                    }
                }
                if (e.kind === 'rank-down') {
                    const match = e.text.match(/⬇️ (.+?) has degraded\/ranked down to (.+)/);
                    if (match) {
                        voiceParts.push(`${match[1]} has degraded to ${match[2].replace(/[🌟💎🔴🟠🟡🔵🟢]/gu, '').trim()}`);
                    }
                }
                if (e.kind === 'invalidated') {
                    const match = e.text.match(/SIGNAL INVALIDATED · (.+?) · Was:/);
                    if (match) {
                        voiceParts.push(`Signal invalidated for ${match[1]}`);
                    }
                }
            });

            if (voiceParts.length) {
                // If new signals exist, lead with the top-tier voice label
                const topNew = newSignals.length ? newSignals[0].quality : null;
                const intro  = topNew ? SIGNAL_QUALITY_VOICE[topNew] + '. ' : '';
                speakNotification(intro + voiceParts.join('. '));
            }
        }
    }, [enabledTfIds, voiceNotificationEnabled]);

    // ── Single pass scan — returns fresh ranked list ─────────────────────────
    const runSingleScan = React.useCallback(async (
        markets: TMarketSymbol[],
        isAutoMode: boolean,
        existingRanked: TFilterCandidate[],
    ): Promise<TFilterCandidate[]> => {
        const ranked: TFilterCandidate[] = [...existingRanked];
        const symbolMap = new Map(ranked.map(c => [c.symbol, c]));

        const BATCH = 2;
        for (let i = 0; i < markets.length; i += BATCH) {
            if (stopRequestedRef.current) break;
            const batch = markets.slice(i, i + BATCH);
            const results = await Promise.allSettled(batch.map(m => scoreMarket(m)));
            results.forEach(r => {
                if (r.status === 'fulfilled' && r.value) {
                    symbolMap.set(r.value.symbol, r.value);
                }
            });

            // Chain-ranked update: re-sort all known markets, locked markets stay in place
            const sorted = Array.from(symbolMap.values()).sort((a, b) => b.score - a.score);
            setCandidates(sorted);
            setStatus(`Scanning ${Math.min(i + BATCH, markets.length)} / ${markets.length}…`);
            await sleep(400);
        }

        const final = Array.from(symbolMap.values()).sort((a, b) => b.score - a.score);
        processSignals(final, isAutoMode);
        return final;
    }, [scoreMarket, processSignals]);

    // ── Scan ─────────────────────────────────────────────────────────────────
    const runScan = React.useCallback(async () => {
        // Allow fresh scan from any phase except while actively scanning
        if (phase === 'scanning') return;
        // When resuming from paused, reset armed/locked state for a clean slate
        if (phase === 'paused') {
            setArmedCandidates(new Set());
            setLockedMarkets(new Set());
            setCandidates([]);
            notifiedMarketsRef.current  = new Set();
            announcedSignalsRef.current = new Map();
        }
        // Lift voice silence — fresh scan is a new session, notifications should work again
        voiceSilencedRef.current = false;
        stopRequestedRef.current = false;
        notifiedMarketsRef.current = new Set();

        if (!autoScanEnabled) {
            // ── Normal single scan (unchanged behaviour) ──────────────────────
            setCandidates([]);
            setArmedCandidates(new Set());
            setPhase('scanning');
            try {
                if (!api_base.api) await api_base.init();
                const freshMarkets = await fetchAllMarkets();
                setAvailableMarkets(freshMarkets);
                const markets = getMarketsForGroups(freshMarkets, selectedGroupIds);
                if (!markets.length) {
                    setPhase('idle');
                    setStatus('No active markets found in selected groups.');
                    appendLog('Scan aborted: no markets available in selected groups.');
                    return;
                }
                appendLog(`Scanning ${markets.length} market(s) across ${enabledTfIds.length} enabled timeframe(s).`);
                setStatus(`Scanning 0 / ${markets.length} markets…`);
                const ranked: TFilterCandidate[] = [];
                const BATCH = 2;
                for (let i = 0; i < markets.length; i += BATCH) {
                    if (stopRequestedRef.current) break;
                    const batch = markets.slice(i, i + BATCH);
                    const results = await Promise.allSettled(batch.map(m => scoreMarket(m)));
                    results.forEach(r => {
                        if (r.status === 'fulfilled' && r.value) ranked.push(r.value);
                    });
                    const sorted = ranked.slice().sort((a, b) => b.score - a.score);
                    setCandidates(sorted);
                    setStatus(`Scanning ${Math.min(i + batch.length, markets.length)} / ${markets.length} markets…`);
                    await sleep(400);
                }
                const sorted = ranked.slice().sort((a, b) => b.score - a.score);
                setCandidates(sorted);
                setPhase('complete');
                setStatus(`Scan complete. ${sorted.length} market(s) ranked by combined EMA + BB strength.`);
                appendLog(`Scan complete. ${sorted.length} market(s) ranked.`);
            } catch (error) {
                const msg = error instanceof Error ? error.message : 'Scan failed.';
                setPhase('error');
                setStatus(msg);
                appendLog(`Error: ${msg}`);
            }
            return;
        }

        // ── Auto Scan Until Signal Found — seamless chain-rank loop ───────────
        setPhase('scanning');
        setStatus('Auto-scan active. Monitoring markets for signals…');
        appendLog('Auto-scan started — markets will update every 30 seconds.');

        try {
            if (!api_base.api) await api_base.init();
            const freshMarkets = await fetchAllMarkets();
            setAvailableMarkets(freshMarkets);
            const markets = getMarketsForGroups(freshMarkets, selectedGroupIds);
            if (!markets.length) {
                setPhase('idle');
                setStatus('No active markets found in selected groups.');
                appendLog('Auto-scan aborted: no markets available.');
                return;
            }

            let currentRanked: TFilterCandidate[] = [];
            let cycleCount = 0;

            const runCycle = async () => {
                if (stopRequestedRef.current) {
                    setPhase('complete');
                    setStatus(`Auto-scan stopped after ${cycleCount} cycle(s).`);
                    appendLog(`Auto-scan stopped. ${cycleCount} update cycle(s) completed.`);
                    return;
                }

                cycleCount++;
                // Update status bar seamlessly — no journal clutter per cycle
                setStatus(`Auto-scan · Cycle ${cycleCount} · Scanning…`);

                currentRanked = await runSingleScan(markets, true, currentRanked);

                if (stopRequestedRef.current) {
                    setPhase('complete');
                    setStatus(`Auto-scan stopped after ${cycleCount} cycle(s).`);
                    return;
                }

                // Schedule next cycle in 30 seconds — status bar shows live cycle number
                autoScanTimerRef.current = setTimeout(runCycle, 30000);
                setStatus(`Auto-scan active · Cycle ${cycleCount} complete · Next refresh in 30s`);
            };

            await runCycle();
        } catch (error) {
            const msg = error instanceof Error ? error.message : 'Auto-scan failed.';
            setPhase('error');
            setStatus(msg);
            appendLog(`Error: ${msg}`);
        }
    }, [
        phase, autoScanEnabled, selectedGroupIds, enabledTfIds,
        scoreMarket, appendLog, runSingleScan,
    ]);

    const stopScan = React.useCallback(() => {
        stopRequestedRef.current = true;
        if (autoScanTimerRef.current !== null) {
            clearTimeout(autoScanTimerRef.current);
            autoScanTimerRef.current = null;
        }
        setStatus('Stopping…');
    }, []);

    // Cleanup auto-scan timer on unmount
    React.useEffect(() => {
        return () => {
            if (autoScanTimerRef.current !== null) clearTimeout(autoScanTimerRef.current);
        };
    }, []);

    // ── Lock a market during auto-scan and push into XML engine ──────────────
    const toggleLockedMarket = React.useCallback((symbol: string) => {
        setLockedMarkets(prev => {
            const next = new Set(prev);
            if (next.has(symbol)) {
                next.delete(symbol);
                appendLog(`Market unlocked: ${symbol}`);
            } else {
                next.add(symbol);
                appendLog(`Market locked for execution: ${symbol}`);
            }
            return next;
        });
    }, [appendLog]);

    const clearResults = React.useCallback(() => {
        if (autoScanTimerRef.current !== null) clearTimeout(autoScanTimerRef.current);
        stopRequestedRef.current = true;
        setCandidates([]);
        setArmedCandidates(new Set());
        setLockedMarkets(new Set());
        notifiedMarketsRef.current  = new Set();
        announcedSignalsRef.current = new Map();
        journalIdRef.current = 0;
        setPhase('idle');
        setStatus('Results cleared. Settings retained.');
        setJournalEntries([{ id: 0, symbol: '', text: 'Advanced Candle Master Filters ready.', kind: 'system' }]);
    }, []);

    const resetSettings = React.useCallback(() => {
        stopRequestedRef.current = true;
        if (autoScanTimerRef.current !== null) {
            clearTimeout(autoScanTimerRef.current);
            autoScanTimerRef.current = null;
        }
        setEmaPeriod(DEFAULT_SETTINGS.emaPeriod);
        setBbPeriod(DEFAULT_SETTINGS.bbPeriod);
        setBbDeviation(DEFAULT_SETTINGS.bbDeviation);
        setEnabledTfIds(DEFAULT_SETTINGS.enabledTfIds);
        setSelectedGroupIds(DEFAULT_SETTINGS.selectedGroupIds);
        setExpandedGroupId(DEFAULT_SETTINGS.expandedGroupId);
        setStake(DEFAULT_SETTINGS.stake);
        setMartingale(DEFAULT_SETTINGS.martingale);
        setProfitCycles(DEFAULT_SETTINGS.profitCycles);
        setBbTime(DEFAULT_SETTINGS.bbTime);
        setBbTimeUnit(DEFAULT_SETTINGS.bbTimeUnit);
        setEntryCandleTime(DEFAULT_SETTINGS.entryCandleTime);
        setEntryCandleUnit(DEFAULT_SETTINGS.entryCandleUnit);
        setPurchaseDuration(DEFAULT_SETTINGS.purchaseDuration);
        setPurchaseDurationUnit(DEFAULT_SETTINGS.purchaseDurationUnit);
        // Reset automation toggles back to defaults
        setAutoScanEnabled(DEFAULT_SETTINGS.autoScanEnabled);
        setVoiceNotificationEnabled(DEFAULT_SETTINGS.voiceNotificationEnabled);
        setCandidates([]);
        setArmedCandidates(new Set());
        setLockedMarkets(new Set());
        notifiedMarketsRef.current  = new Set();
        announcedSignalsRef.current = new Map();
        journalIdRef.current = 0;
        setPhase('idle');
        setStatus('Settings reset to defaults.');
        setJournalEntries([{ id: 0, symbol: '', text: 'Settings reset to defaults.', kind: 'system' }]);
        writeSettings(DEFAULT_SETTINGS);
    }, []);

    // ── Build configured XML ──────────────────────────────────────────────────
    const buildConfiguredXml = React.useCallback(async () => {
        const response = await fetch(ACF_ENGINE_BOT_URL, { cache: 'no-store' });
        if (!response.ok) throw new Error('XML execution bot could not be loaded.');
        const xmlText = await response.text();
        const xmlDoc  = new DOMParser().parseFromString(xmlText, 'application/xml');
        if (xmlDoc.querySelector('parsererror')) throw new Error('XML execution bot is not valid XML.');

        // ── Candidate selection ───────────────────────────────────────────────
        // Priority: locked markets (auto-scan) > armed candidates (click-to-lock) > top-1 fallback.
        //
        // ACF always operates in mixed-direction mode — the user selects markets by preference,
        // regardless of side. The XML engine's configureScannerLockedExecution reads
        // allow_mixed_directions=true and skips its side filter entirely, accepting every candidate
        // in locked_candidates as-is and using each candidate's own side field for its trade.
        // MARKET_COUNT = total number of selected candidates (no side filtering applied).
        let finalCandidates: TFilterCandidate[];
        if (lockedMarkets.size > 0) {
            finalCandidates = candidates.filter(c => lockedMarkets.has(c.symbol));
        } else if (armedCandidates.size > 0) {
            finalCandidates = candidates.filter(c => armedCandidates.has(c.symbol));
        } else {
            finalCandidates = candidates.slice(0, 1);
        }
        if (!finalCandidates.length) throw new Error('No candidates selected for execution.');

        // Use first candidate's side as the XML block DIRECTION fallback (the engine overrides
        // this per-market via locked_candidates when allow_mixed_directions is true).
        const selectedSide: TSide = finalCandidates[0].side;
        const xmlMarketCount = finalCandidates.length;

        if (lockedMarkets.size > 0) {
            appendLog(`${xmlMarketCount} locked market(s) pushed to XML engine (mixed direction enabled).`);
        } else if (armedCandidates.size > 0) {
            appendLog(`${xmlMarketCount} armed market(s) pushed to XML engine (mixed direction enabled).`);
        }

        const defaultCandleSeconds = getNearestCandleGranularity(entryCandleTime, entryCandleUnit);
        const entrySeconds         = getDurationSeconds(entryCandleTime, entryCandleUnit);
        const bbSeconds            = getNearestCandleGranularity(bbTime, bbTimeUnit);
        const entryTimeframeMode   = getCandleTimeframeMode(entryCandleTime, entryCandleUnit);

        setNumberShadow(xmlDoc, 'default_candle_master_base_stake',          stake);
        setNumberShadow(xmlDoc, 'default_candle_master_current_stake',       stake);
        setNumberShadow(xmlDoc, 'default_candle_master_martingale_factor',   martingale);
        setNumberShadow(xmlDoc, 'default_candle_master_profit_cycle_target', profitCycles);
        setNumberShadow(xmlDoc, 'default_candle_master_market_count',        `${xmlMarketCount}`);
        setNumberShadow(xmlDoc, 'duration_candle_master_basic',              purchaseDuration);
        setNumberShadow(xmlDoc, 'custom_interval_candle_master_basic',       `${entrySeconds}`);

        setField(xmlDoc, 'candle_interval_candle_master_basic',                 'CANDLEINTERVAL_LIST', `${defaultCandleSeconds}`);
        setField(xmlDoc, 'trade_options_candle_master_basic',                   'DURATIONTYPE_LIST',   getXmlDurationUnit(purchaseDurationUnit));
        setField(xmlDoc, 'purchase_persistent_candle_open_candle_master_basic', 'DIRECTION',           selectedSide === 'fall' ? 'PUT' : 'CALL');
        setField(xmlDoc, 'purchase_persistent_candle_open_candle_master_basic', 'TIMEFRAME_MODE',      entryTimeframeMode);

        safeStorage('sessionStorage')?.setItem(
            ACF_HANDOFF_KEY,
            JSON.stringify({
                created_at: new Date().toISOString(),
                direction: 'auto',
                selected_side: selectedSide,
                allow_mixed_directions: true,
                use_recommended_count: false,
                quality_threshold: 0,
                bb_time: bbTime,
                bb_time_unit: bbTimeUnit,
                bb_seconds: bbSeconds,
                entry_candle_time: entryCandleTime,
                entry_candle_unit: entryCandleUnit,
                entry_seconds: entrySeconds,
                default_candle_seconds: defaultCandleSeconds,
                purchase_duration: purchaseDuration,
                purchase_duration_unit: purchaseDurationUnit,
                market_count: xmlMarketCount,
                selected_groups: selectedGroupIds,
                locked_candidates: finalCandidates.map(c => ({
                    symbol:       c.symbol,
                    display_name: c.display_name,
                    side:         c.side,
                    score:        c.score,
                    reasons: [
                        `EMA score ${c.emaScore.toFixed(1)}`,
                        `BB score ${c.bbScore.toFixed(1)}`,
                        `Combined score ${c.score.toFixed(1)}`,
                    ],
                })),
                top_down_enabled: false,
                quality_timeframe_enabled: false,
                m1_filter_enabled: false,
                continuous_scan_enabled: false,
                full_timeframe_alignment_enabled: false,
                source: 'acf',
            })
        );

        return new XMLSerializer().serializeToString(xmlDoc);
    }, [
        armedCandidates, lockedMarkets, candidates, selectedGroupIds,
        stake, martingale, profitCycles,
        bbTime, bbTimeUnit, entryCandleTime, entryCandleUnit,
        purchaseDuration, purchaseDurationUnit,
    ]);

    // ── Run XML engine (works even mid-scan when markets are locked) ─────────
    const runXmlEngine = React.useCallback(async () => {
        if (!candidates.length) return;
        // During auto-scan: allow running if locked markets are selected
        const isAutoScanRunning = autoScanEnabled && phase === 'scanning';
        if (!isAutoScanRunning && phase === 'scanning') return;
        // During auto-scan, at least one locked market must be selected
        if (isAutoScanRunning && lockedMarkets.size === 0 && armedCandidates.size === 0) {
            appendLog('Auto-scan is running. Lock at least one market to push to XML engine.');
            setStatus('Lock a market first, then click Run XML Engine.');
            return;
        }

        // ── Phase 1: Immediately silence voice and stop the auto-scan loop ───
        // Once the user pushes markets to the XML bot, the scanning phase is over.
        // Voice notifications are no longer relevant and can degrade performance
        // by announcing signals for a scan the user has already acted upon.
        voiceSilencedRef.current = true;
        if (typeof window !== 'undefined' && window.speechSynthesis) {
            window.speechSynthesis.cancel();
        }
        // Stop the auto-scan timer so no further scan cycles fire
        if (autoScanTimerRef.current !== null) {
            clearTimeout(autoScanTimerRef.current);
            autoScanTimerRef.current = null;
        }
        stopRequestedRef.current = true;

        // Transition to 'paused' — the component rests until the user initiates a fresh scan
        setPhase('paused');
        setStatus('Markets handed off to XML bot. Scanner paused — run a fresh scan to continue.');
        appendLog('ACF: scanner paused after XML handoff. Voice notifications silenced.');

        // ── Phase 2: Build and load the XML bot ──────────────────────────────
        appendLog('ACF: opening XML execution bot with selected candidates.');
        try {
            const configuredXml = await buildConfiguredXml();
            await loadBotFromXmlString(configuredXml, ACF_ENGINE_BOT_NAME, undefined, {
                protected_bot: true,
                bot_id: 'candle-master-scanner-engine',
            });
            setStatus('XML bot loaded. Starting execution automatically. Scanner is paused.');
            appendLog('XML bot loaded from ACF selection. Auto-starting.');
            await autoStartLoadedBot();
            setStatus('XML bot is running from Bot Builder. Scanner is paused — run a fresh scan to use ACF again.');
            appendLog('XML bot started from Advanced Candle Master Filters. Scanner will stay paused until a new scan is requested.');
        } catch (error) {
            const msg = error instanceof Error ? error.message : 'XML bot could not be opened.';
            // On error revert to idle so the user can retry
            setPhase('idle');
            setStatus(msg);
            appendLog(`Error: ${msg}`);
        }
    }, [appendLog, buildConfiguredXml, candidates.length, phase, autoScanEnabled, lockedMarkets, armedCandidates]);

    const isScanning   = phase === 'scanning';
    const isPaused     = phase === 'paused';
    // Allow Run XML Engine: not while scanning (unless auto-scan locked), not while paused
    const canRunEngine = candidates.length > 0 && !isPaused && (
        !isScanning || (autoScanEnabled && (lockedMarkets.size > 0 || armedCandidates.size > 0))
    );

    const candidateCountByGroup = React.useMemo(() => {
        const counts = new Map<string, number>();
        candidates.forEach(c => {
            const market = availableMarkets.find(m => m.symbol === c.symbol);
            if (!market) return;
            const groupId = market.submarket || market.market || 'other';
            counts.set(groupId, (counts.get(groupId) ?? 0) + 1);
        });
        return counts;
    }, [candidates, availableMarkets]);

    // ── Render ────────────────────────────────────────────────────────────────
    return (
        <div className='acf-panel'>
            {/* Header */}
            <div className='acf-panel__hero'>
                <div>
                    <Text size='xs' weight='bold' color='less-prominent'>Indicator filter panel</Text>
                    <Text as='h2' size='m' weight='bold' color='prominent'>Advanced Candle Master Filters</Text>
                    <Text size='xs' color='less-prominent'>
                        EMA vs Bollinger Bands directional strength across selected timeframes. Markets auto-ranked by confirmed bias.
                    </Text>
                </div>
                <div className={`acf-panel__phase acf-panel__phase--${phase}`}>{phase.toUpperCase()}</div>
            </div>

            {/* EMA + BB indicator settings */}
            <div className='acf-panel__settings-grid'>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>EMA Period</Text>
                    <Input type='text' value={emaPeriod} onChange={e => setEmaPeriod(e.target.value)} inputMode='numeric' />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>BB Period</Text>
                    <Input type='text' value={bbPeriod} onChange={e => setBbPeriod(e.target.value)} inputMode='numeric' />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>BB Deviation</Text>
                    <Input type='text' value={bbDeviation} onChange={e => setBbDeviation(e.target.value)} inputMode='decimal' />
                </label>
            </div>

            {/* Trading execution settings */}
            <div className='acf-panel__settings-grid'>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Stake</Text>
                    <Input type='text' value={stake} onChange={e => setStake(e.target.value)} inputMode='decimal' />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Martingale</Text>
                    <Input type='text' value={martingale} onChange={e => setMartingale(e.target.value)} inputMode='decimal' />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Profit Cycles</Text>
                    <Input type='text' value={profitCycles} onChange={e => setProfitCycles(e.target.value)} inputMode='numeric' />
                </label>
            </div>

            {/* Advanced timing settings — open by default so user sees them immediately */}
            <details className='acf-panel__timing' open>
                <summary>
                    <Text as='span' size='xs' weight='bold' color='prominent'>Advanced timing settings</Text>
                    <Text as='span' size='xxs' color='less-prominent'>BB &amp; EMA analysis candle · Entry candle · Purchase duration</Text>
                </summary>
                <div className='acf-panel__settings-grid acf-panel__settings-grid--compact'>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>BB &amp; EMA Time</Text>
                        <Input type='text' value={bbTime} onChange={e => setBbTime(e.target.value)} inputMode='numeric' />
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>BB &amp; EMA Unit</Text>
                        <select value={bbTimeUnit} onChange={e => setBbTimeUnit(e.target.value as TDurationUnit)}>
                            {DURATION_UNITS.filter(u => u.value !== 't').map(u => (
                                <option key={u.value} value={u.value}>{u.label}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Entry Candle Time</Text>
                        <Input type='text' value={entryCandleTime} onChange={e => setEntryCandleTime(e.target.value)} inputMode='numeric' />
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Entry Unit</Text>
                        <select value={entryCandleUnit} onChange={e => setEntryCandleUnit(e.target.value as TDurationUnit)}>
                            {DURATION_UNITS.filter(u => u.value !== 't').map(u => (
                                <option key={u.value} value={u.value}>{u.label}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Purchase Duration</Text>
                        <Input type='text' value={purchaseDuration} onChange={e => setPurchaseDuration(e.target.value)} inputMode='numeric' />
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Purchase Unit</Text>
                        <select value={purchaseDurationUnit} onChange={e => setPurchaseDurationUnit(e.target.value as TDurationUnit)}>
                            {DURATION_UNITS.map(u => (
                                <option key={u.value} value={u.value}>{u.label}</option>
                            ))}
                        </select>
                    </label>
                </div>
                <details className='acf-panel__hint'>
                    <summary>Timing guide</summary>
                    <p>BB &amp; EMA Time — the candle size used for both Bollinger Band and EMA calculations during market scoring.</p>
                    <p>Entry Candle Time — the timeframe the XML execution bot waits for before entering a trade.</p>
                    <p>Purchase Duration — how long each Deriv contract stays active after entry.</p>
                </details>
            </details>

            {/* Timeframe selector */}
            <div className='acf-panel__section'>
                <div className='acf-panel__section-header'>
                    <Text as='h3' size='s' weight='bold' color='prominent'>Timeframes to evaluate</Text>
                    <Text size='xxs' color='less-prominent'>
                        Enabled timeframes are included in EMA + BB scoring. Higher timeframes carry more weight.
                    </Text>
                </div>
                <div className='acf-panel__tf-list'>
                    {ACF_TIMEFRAMES.map(tf => {
                        const isEnabled = enabledTfIds.includes(tf.id);
                        return (
                            <label key={tf.id} className={`acf-panel__tf-toggle ${isEnabled ? 'acf-panel__tf-toggle--on' : ''}`}>
                                <input
                                    type='checkbox'
                                    checked={isEnabled}
                                    onChange={() => toggleTimeframe(tf.id)}
                                />
                                <span className='acf-panel__tf-label'>{tf.label}</span>
                                <span className='acf-panel__tf-weight'>w{tf.weight}</span>
                            </label>
                        );
                    })}
                </div>
            </div>

            {/* Market groups */}
            <div className='acf-panel__section'>
                <div className='acf-panel__section-header'>
                    <div>
                        <Text as='h3' size='s' weight='bold' color='prominent'>Market groups</Text>
                        <Text size='xxs' color='less-prominent'>
                            {selectedGroupIds.length} group(s) selected · {selectedMarkets.length} market(s) available
                        </Text>
                    </div>
                </div>
                <div className='acf-panel__group-list'>
                    {marketGroups.map(group => {
                        const isChecked  = selectedGroupIds.includes(group.id);
                        const isExpanded = expandedGroupId === group.id;
                        const found      = candidateCountByGroup.get(group.id) ?? 0;
                        return (
                            <div key={group.id} className={`acf-panel__group ${isChecked ? 'acf-panel__group--checked' : ''}`}>
                                <div className='acf-panel__group-row'>
                                    <label className='acf-panel__toggle'>
                                        <input type='checkbox' checked={isChecked} onChange={() => toggleGroup(group.id)} />
                                        <span>{group.label}</span>
                                    </label>
                                    <button
                                        type='button'
                                        className='acf-panel__link-btn'
                                        onClick={() => setExpandedGroupId(isExpanded ? '' : group.id)}
                                    >
                                        {isExpanded
                                            ? 'Hide markets'
                                            : found > 0
                                                ? `${found} found / ${group.markets.length} markets`
                                                : `${group.markets.length} markets`}
                                    </button>
                                </div>
                                {isExpanded && (
                                    <select className='acf-panel__market-dropdown' value='' onChange={() => undefined}>
                                        <option value=''>
                                            {group.markets.length
                                                ? `Markets in ${group.label}`
                                                : `No active markets in ${group.label}`}
                                        </option>
                                        {group.markets.map(m => (
                                            <option key={m.symbol} value={m.symbol}>{m.display_name}</option>
                                        ))}
                                    </select>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* ── Automation Controls — Auto Scan + Voice Notification ─────── */}
            <div className={`acf-panel__auto-scan-controls${autoScanEnabled && isScanning ? ' acf-panel__auto-scan-controls--live' : ''}`}>
                <div className='acf-panel__auto-scan-header'>
                    <div>
                        <Text as='h3' size='s' weight='bold' color='prominent'>Automation Controls</Text>
                        <Text size='xxs' color='less-prominent'>
                            Auto-scan continuously monitors markets every 30 seconds and detects signal quality in real-time.
                            {' '}Settings are remembered between sessions — reset only via the Reset settings button.
                        </Text>
                    </div>
                    {/* Live scanning indicator — visible only while actively scanning */}
                    {autoScanEnabled && isScanning && (
                        <div className='acf-panel__scan-live-indicator'>
                            <span className='acf-panel__scan-live-dot' />
                            <span className='acf-panel__scan-live-text'>SCANNING LIVE</span>
                        </div>
                    )}
                </div>
                <div className='acf-panel__auto-scan-toggles'>
                    {/* Toggle 1 — Auto Scan Until Signal Found */}
                    <label className={[
                        'acf-panel__auto-toggle',
                        autoScanEnabled ? 'acf-panel__auto-toggle--active' : '',
                        autoScanEnabled && isScanning ? 'acf-panel__auto-toggle--scanning' : '',
                    ].filter(Boolean).join(' ')}>
                        <input
                            type='checkbox'
                            checked={autoScanEnabled}
                            onChange={e => setAutoScanEnabled(e.target.checked)}
                            disabled={isScanning}
                        />
                        <span className={`acf-panel__auto-toggle-icon${autoScanEnabled && isScanning ? ' acf-panel__auto-toggle-icon--spin' : ''}`}>⟳</span>
                        <span className='acf-panel__auto-toggle-text'>
                            <strong>
                                Auto Scan Until Signal Found
                                {autoScanEnabled && isScanning && <span className='acf-panel__toggle-state-label'> — Active</span>}
                                {autoScanEnabled && !isScanning && <span className='acf-panel__toggle-state-label acf-panel__toggle-state-label--ready'> — Enabled</span>}
                            </strong>
                            <em>
                                {autoScanEnabled && isScanning
                                    ? 'Re-scanning all markets every 30 s — signals surface to top automatically'
                                    : 'Continuously re-ranks markets every 30 s — signals surface to top automatically'}
                            </em>
                        </span>
                        <span className={[
                            'acf-panel__auto-toggle-badge',
                            autoScanEnabled ? 'acf-panel__auto-toggle-badge--on' : '',
                            autoScanEnabled && isScanning ? 'acf-panel__auto-toggle-badge--scanning' : '',
                        ].filter(Boolean).join(' ')}>
                            {autoScanEnabled && isScanning ? 'SCANNING' : autoScanEnabled ? 'ENABLED' : 'OFF'}
                        </span>
                    </label>

                    {/* Toggle 2 — Voice Notification (revealed only when auto-scan is ON) */}
                    {autoScanEnabled && (
                        <label className={`acf-panel__auto-toggle acf-panel__auto-toggle--nested${voiceNotificationEnabled ? ' acf-panel__auto-toggle--active' : ''}`}>
                            <input
                                type='checkbox'
                                checked={voiceNotificationEnabled}
                                onChange={e => setVoiceNotificationEnabled(e.target.checked)}
                            />
                            <span className='acf-panel__auto-toggle-icon'>🔔</span>
                            <span className='acf-panel__auto-toggle-text'>
                                <strong>
                                    Voice Signal Alerts
                                    {voiceNotificationEnabled && <span className='acf-panel__toggle-state-label acf-panel__toggle-state-label--voice'> — Enabled</span>}
                                </strong>
                                <em>Announces "Strong / Medium / Normal signal found" with market name when detected</em>
                            </span>
                            <span className={`acf-panel__auto-toggle-badge${voiceNotificationEnabled ? ' acf-panel__auto-toggle-badge--on acf-panel__auto-toggle-badge--voice' : ''}`}>
                                {voiceNotificationEnabled ? 'ENABLED' : 'OFF'}
                            </span>
                        </label>
                    )}

                    {/* Signal quality legend */}
                    {autoScanEnabled && (
                        <div className='acf-panel__signal-legend'>
                            <Text size='xxs' color='less-prominent'>
                                Signal tiers — <strong>🌟 Super Ultra Strong:</strong> ALL TFs ☑ + both 30m &amp; 15m ☑ &nbsp;·&nbsp;
                                <strong>💎 Advanced Ultra High:</strong> ALL TFs ☑ + one of 30m/15m ☑ &nbsp;·&nbsp;
                                <strong>🔴 Ultra Strong:</strong> ALL TFs EMA+BB ☑ &nbsp;·&nbsp;
                                <strong>🟠 Strong:</strong> all except 1m ☑ &nbsp;·&nbsp;
                                <strong>🟡 Abnormal Strong:</strong> all except 5m ☑ (caution) &nbsp;·&nbsp;
                                <strong>🔵 Medium:</strong> all except D1 or H4 ☑ &nbsp;·&nbsp;
                                <strong>🟢 Normal:</strong> H1, 5m &amp; 1m ☑
                            </Text>
                        </div>
                    )}
                </div>
            </div>

            {/* Actions */}
            <div className='acf-panel__actions'>
                <Button primary onClick={runScan} is_disabled={isScanning}>
                    <span className='acf-panel__scan-btn-inner'>
                        {autoScanEnabled && isScanning ? (
                            <>
                                <em className='acf-panel__scan-btn-spinner'>⟳</em>
                                Auto Scanning...
                            </>
                        ) : isPaused ? '⟳ Fresh Scan' : autoScanEnabled ? '⟳ Start Auto Scan' : 'Scan'}
                    </span>
                </Button>
                <Button primary onClick={runXmlEngine} is_disabled={!canRunEngine}>
                    {autoScanEnabled && isScanning ? '🔒 Push Locked to XML' : 'Run XML Engine'}
                </Button>
                <Button secondary onClick={stopScan} is_disabled={!isScanning}>Stop</Button>
                <Button secondary onClick={clearResults} is_disabled={isScanning}>Clear</Button>
                <Button secondary onClick={resetSettings} is_disabled={isScanning}>Reset settings</Button>
                <Text size='xs' color='less-prominent'>{status}</Text>
            </div>

            {/* Results */}
            <div className='acf-panel__columns'>
                {/* Ranked candidates */}
                <section>
                    <Text as='h3' size='s' weight='bold' color='prominent'>
                        Ranked markets
                        {candidates.length > 0 && (
                            <Text as='span' size='xxs' color='less-prominent'>
                                {' '}— {candidates.length} market(s)
                                {armedCandidates.size > 0 && `, ${armedCandidates.size} armed`}
                                {lockedMarkets.size > 0 && `, ${lockedMarkets.size} locked`}
                            </Text>
                        )}
                    </Text>
                    {autoScanEnabled && isScanning && (
                        <Text size='xxs' color='less-prominent'>
                            Click the lock icon on any market to pin it for XML execution during live scanning.
                        </Text>
                    )}
                    <div className='acf-panel__list'>
                        {candidates.length ? (
                            candidates.map((candidate, rank) => {
                                const isArmed  = armedCandidates.has(candidate.symbol);
                                const isLocked = lockedMarkets.has(candidate.symbol);
                                const signalQuality = classifySignalQuality(candidate, enabledTfIds);
                                const enabledTfs = candidate.timeframes.filter(tf => tf.enabled);
                                return (
                                    <div
                                        key={candidate.symbol}
                                        className={[
                                            'acf-panel__candidate',
                                            isArmed  ? 'acf-panel__candidate--armed'  : '',
                                            isLocked ? 'acf-panel__candidate--locked' : '',
                                            signalQuality !== 'none' ? `acf-panel__candidate--signal-${signalQuality}` : '',
                                        ].filter(Boolean).join(' ')}
                                    >
                                        {/* Signal quality badge */}
                                        {signalQuality !== 'none' && (
                                            <div className={`acf-panel__signal-badge acf-panel__signal-badge--${signalQuality}`}>
                                                {SIGNAL_QUALITY_LABEL[signalQuality]}
                                            </div>
                                        )}

                                        <div className='acf-panel__candidate-row'>
                                            <label style={{ display: 'contents', cursor: 'pointer' }}>
                                                <input
                                                    type='checkbox'
                                                    className='acf-panel__candidate-check'
                                                    checked={isArmed}
                                                    onChange={() => toggleArmedCandidate(candidate.symbol)}
                                                />
                                            </label>

                                            {/* Header row: rank · name · scores · lock button */}
                                            <div className='acf-panel__candidate-header' style={{ flex: 1 }}>
                                                <div className='acf-panel__candidate-rank'>#{rank + 1}</div>
                                                <div className='acf-panel__candidate-name'>
                                                    <Text size='xs' weight='bold'>{candidate.display_name}</Text>
                                                    <span className={`acf-panel__side-badge acf-panel__side-badge--${candidate.side}`}>
                                                        {candidate.side === 'rise' ? '↑ Rise' : '↓ Fall'}
                                                    </span>
                                                </div>
                                                {/* Dual score display: EMA | BB | Combined */}
                                                <div className='acf-panel__candidate-scores'>
                                                    <div className='acf-panel__candidate-score'>
                                                        <Text size='xs' weight='bold' color='prominent'>{candidate.emaScore.toFixed(1)}</Text>
                                                        <Text size='xxs' color='less-prominent'>EMA</Text>
                                                    </div>
                                                    <div className='acf-panel__candidate-score'>
                                                        <Text size='xs' weight='bold' color='prominent'>{candidate.bbScore.toFixed(1)}</Text>
                                                        <Text size='xxs' color='less-prominent'>BB</Text>
                                                    </div>
                                                    <div className='acf-panel__candidate-score acf-panel__candidate-score--total'>
                                                        <Text size='xs' weight='bold' color='prominent'>{candidate.score.toFixed(1)}</Text>
                                                        <Text size='xxs' color='less-prominent'>Total</Text>
                                                    </div>
                                                </div>
                                                {/* Lock button — visible only during auto-scan */}
                                                {autoScanEnabled && (
                                                    <button
                                                        type='button'
                                                        className={`acf-panel__lock-btn${isLocked ? ' acf-panel__lock-btn--locked' : ''}`}
                                                        title={isLocked ? 'Unlock market' : 'Lock market for XML execution'}
                                                        onClick={e => { e.preventDefault(); toggleLockedMarket(candidate.symbol); }}
                                                    >
                                                        {isLocked ? '🔒' : '🔓'}
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* Row 1: EMA status per timeframe */}
                                        <div className='acf-panel__tf-row-label'>
                                            <Text size='xxs' color='less-prominent'>EMA</Text>
                                        </div>
                                        <div className='acf-panel__tf-row'>
                                            {enabledTfs.map(tf => (
                                                <div
                                                    key={tf.id}
                                                    className={`acf-panel__tf-chip acf-panel__tf-chip--${tf.hasData ? tf.emaStatus : 'nodata'}`}
                                                    title={tf.hasData ? EMA_STATUS_LABEL[tf.emaStatus] : 'No data available for this timeframe'}
                                                >
                                                    <span className='acf-panel__tf-chip-label'>{tf.label}</span>
                                                    <span className='acf-panel__tf-chip-icon'>
                                                        {!tf.hasData ? '—' : tf.emaStatus === 'confirmed' ? '✓' : tf.emaStatus === 'against' ? '✗' : '·'}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>

                                        {/* Row 2: BB breakout status per timeframe */}
                                        <div className='acf-panel__tf-row-label'>
                                            <Text size='xxs' color='less-prominent'>BB</Text>
                                        </div>
                                        <div className='acf-panel__tf-row'>
                                            {enabledTfs.map(tf => (
                                                <div
                                                    key={tf.id}
                                                    className={`acf-panel__tf-chip acf-panel__tf-chip--${tf.hasData ? tf.bbStatus : 'nodata'}`}
                                                    title={tf.hasData ? BB_STATUS_LABEL[tf.bbStatus] : 'No data available for this timeframe'}
                                                >
                                                    <span className='acf-panel__tf-chip-label'>{tf.label}</span>
                                                    <span className='acf-panel__tf-chip-icon'>
                                                        {!tf.hasData ? '—' : tf.bbStatus === 'confirmed' ? '✓' : tf.bbStatus === 'against' ? '✗' : '·'}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>

                                        {/* Row 3: Combined EMA + BB agreement per timeframe */}
                                        <div className='acf-panel__tf-row-label'>
                                            <Text size='xxs' color='less-prominent'>EMA+BB</Text>
                                        </div>
                                        <div className='acf-panel__tf-row'>
                                            {enabledTfs.map(tf => (
                                                <div
                                                    key={tf.id}
                                                    className={`acf-panel__tf-chip acf-panel__tf-chip--combined-${tf.combinedStatus}`}
                                                    title={COMBINED_STATUS_LABEL[tf.combinedStatus]}
                                                >
                                                    <span className='acf-panel__tf-chip-label'>{tf.label}</span>
                                                    <span className='acf-panel__tf-chip-icon'>
                                                        {tf.combinedStatus === 'both'     ? '✓' :
                                                         tf.combinedStatus === 'partial'  ? '~' :
                                                         tf.combinedStatus === 'neutral'  ? '·' :
                                                         tf.combinedStatus === 'disagree' ? '✗' : '—'}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                );
                            })
                        ) : (
                            <Text size='xs' color='less-prominent'>
                                {isScanning ? 'Scanning markets…' : 'No results yet. Run a scan to see ranked markets.'}
                            </Text>
                        )}
                    </div>
                </section>

                {/* Signal journal / Scan log */}
                <section>
                    <Text as='h3' size='s' weight='bold' color='prominent'>
                        {autoScanEnabled ? 'Signal Journal' : 'Scan log'}
                    </Text>
                    {autoScanEnabled && (
                        <Text size='xxs' color='less-prominent'>
                            Signal notifications appear here. Click on a recommended market in the ranked list to lock it.
                        </Text>
                    )}
                    <div className='acf-panel__journal'>
                        {(() => {
                            const activeEntries     = journalEntries.filter(e => e.kind !== 'invalidated');
                            const invalidatedEntries = journalEntries.filter(e => e.kind === 'invalidated');

                            const renderEntry = (entry: TJournalEntry) => {
                                let entryClass = '';
                                if (entry.kind === 'rank-up') {
                                    entryClass = 'acf-panel__journal-entry--rank-up';
                                } else if (entry.kind === 'rank-down') {
                                    entryClass = 'acf-panel__journal-entry--rank-down';
                                } else if (entry.kind === 'new-signal') {
                                    // Colour by signal tier embedded in text — check most-specific first
                                    if (entry.text.includes('SUPER ULTRA STRONG'))       entryClass = 'acf-panel__journal-entry--super-ultra-strong';
                                    else if (entry.text.includes('ADVANCED ULTRA HIGH'))  entryClass = 'acf-panel__journal-entry--advanced-ultra-high';
                                    else if (entry.text.includes('ULTRA STRONG'))         entryClass = 'acf-panel__journal-entry--ultra-strong';
                                    else if (entry.text.includes('ABNORMAL STRONG'))      entryClass = 'acf-panel__journal-entry--abnormal-strong';
                                    else if (entry.text.includes('STRONG'))               entryClass = 'acf-panel__journal-entry--strong';
                                    else if (entry.text.includes('MEDIUM'))               entryClass = 'acf-panel__journal-entry--medium';
                                    else if (entry.text.includes('NORMAL'))               entryClass = 'acf-panel__journal-entry--normal';
                                }
                                return <div key={entry.id} className={entryClass}>{entry.text}</div>;
                            };

                            return (
                                <>
                                    {activeEntries.map(renderEntry)}
                                    {invalidatedEntries.length > 0 && (
                                        <div className='acf-panel__journal-divider'>
                                            <span>Recently invalidated</span>
                                        </div>
                                    )}
                                    {invalidatedEntries.map(entry => (
                                        <div key={entry.id} className='acf-panel__journal-entry--invalidated'>
                                            {entry.text}
                                        </div>
                                    ))}
                                </>
                            );
                        })()}
                    </div>
                </section>
            </div>
        </div>
    );
};

export default AdvancedCandleMasterFilters;

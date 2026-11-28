export type AppliedPrice = 'open' | 'high' | 'low' | 'close' | 'median' | 'typical' | 'weighted';
export type MovingAverageMethod = 'simple' | 'exponential' | 'smoothed' | 'linear_weighted';
export type LiveCandleSegment = 'full' | 'beginning' | 'ending';
export type LiveCandleDirection = 'bullish' | 'bearish' | 'neutral' | 'any';
export type IndicatorOperand = 'price' | 'moving_average' | 'bollinger_upper' | 'bollinger_middle' | 'bollinger_lower';
export type IndicatorComparison = 'above' | 'below';
export type MarketStructureState =
    | 'price_in_support'
    | 'price_in_strong_support'
    | 'broke_resistance'
    | 'retest_resistance'
    | 'price_in_resistance'
    | 'price_in_supply'
    | 'retest_supply'
    | 'price_in_demand'
    | 'weak_demand'
    | 'broke_support'
    | 'retest_support';
export type CandlePattern =
    | 'bullish'
    | 'bearish'
    | 'hammer'
    | 'pin_bar'
    | 'bullish_engulfing'
    | 'bearish_engulfing'
    | 'morning_star'
    | 'evening_star';

export interface StrategyMarketCandle {
    epoch: number;
    open: number;
    close: number;
    high?: number;
    low?: number;
}

export interface BollingerSettings {
    period: number;
    deviation: number;
    shift: number;
    appliedPrice: AppliedPrice;
}

export interface MovingAverageSettings {
    period: number;
    shift: number;
    method: MovingAverageMethod;
    appliedPrice: AppliedPrice;
}

export interface IndicatorConditionSettings {
    left: IndicatorOperand;
    comparison: IndicatorComparison;
    right: IndicatorOperand;
    priceApplied: AppliedPrice;
    bollinger: BollingerSettings;
    movingAverage: MovingAverageSettings;
}

export interface MarketStructureSettings {
    state: MarketStructureState;
    lookback: number;
    swingRadius: number;
    minimumTouches: number;
    zoneAtrMultiplier: number;
    minimumStrength: number;
    maximumRetests: number;
    impulseAtrMultiplier: number;
}

export interface CandlePatternSettings {
    pattern: CandlePattern;
    minimumBodyPercent: number;
    wickToBodyRatio: number;
    maximumNeutralBodyPercent: number;
}

export interface AnalysisSignal {
    matched: boolean;
    signalKey: string;
}

export interface PriceZone {
    kind: 'support' | 'resistance' | 'supply' | 'demand';
    lower: number;
    upper: number;
    touches: number;
    retests: number;
    strength: number;
    fresh: boolean;
    lastTouchEpoch: number;
}

const finite = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const candleHigh = (candle: StrategyMarketCandle) => finite(candle.high, Math.max(candle.open, candle.close));
const candleLow = (candle: StrategyMarketCandle) => finite(candle.low, Math.min(candle.open, candle.close));

export const getAppliedPrice = (candle: StrategyMarketCandle, appliedPrice: AppliedPrice): number => {
    const high = candleHigh(candle);
    const low = candleLow(candle);
    switch (appliedPrice) {
        case 'open': return candle.open;
        case 'high': return high;
        case 'low': return low;
        case 'median': return (high + low) / 2;
        case 'typical': return (high + low + candle.close) / 3;
        case 'weighted': return (high + low + candle.close * 2) / 4;
        default: return candle.close;
    }
};

export const getClosedMarketCandles = (
    candles: StrategyMarketCandle[],
    granularity: number,
    serverEpoch: number,
) => candles
    .filter(candle => Number.isFinite(candle.epoch) && candle.epoch + granularity <= serverEpoch)
    .sort((left, right) => left.epoch - right.epoch);

export const calculateBollingerBands = (
    closedCandles: StrategyMarketCandle[],
    settings: BollingerSettings,
): { upper: number; middle: number; lower: number } | null => {
    // Match Advanced Candle Master: closed bars, population deviation, and an exact shifted window.
    const period = Math.max(2, Math.round(settings.period));
    const shift = Math.max(0, Math.round(settings.shift));
    const end = closedCandles.length - 1 - shift;
    const start = end - period + 1;
    if (start < 0 || end < 0) return null;
    const values = closedCandles.slice(start, end + 1).map(candle => getAppliedPrice(candle, settings.appliedPrice));
    if (values.length !== period || values.some(value => !Number.isFinite(value))) return null;
    const middle = values.reduce((sum, value) => sum + value, 0) / period;
    const variance = values.reduce((sum, value) => sum + (value - middle) ** 2, 0) / period;
    const standardDeviation = Math.sqrt(variance);
    return {
        upper: middle + settings.deviation * standardDeviation,
        middle,
        lower: middle - settings.deviation * standardDeviation,
    };
};

const calculateMovingAverageValues = (values: number[], period: number, method: MovingAverageMethod): number | null => {
    if (values.length < period) return null;
    if (method === 'simple') {
        const window = values.slice(-period);
        return window.reduce((sum, value) => sum + value, 0) / period;
    }
    if (method === 'linear_weighted') {
        const window = values.slice(-period);
        const denominator = period * (period + 1) / 2;
        return window.reduce((sum, value, index) => sum + value * (index + 1), 0) / denominator;
    }
    let average = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    if (method === 'smoothed') {
        for (let index = period; index < values.length; index++) average = (average * (period - 1) + values[index]) / period;
        return average;
    }
    const multiplier = 2 / (period + 1);
    for (let index = period; index < values.length; index++) {
        average = values[index] * multiplier + average * (1 - multiplier);
    }
    return average;
};

export const calculateMovingAverage = (
    closedCandles: StrategyMarketCandle[],
    settings: MovingAverageSettings,
): number | null => {
    // Advanced Candle Master seeds EMA with the first period SMA, then applies 2 / (period + 1).
    const period = Math.max(2, Math.round(settings.period));
    const shift = Math.max(0, Math.round(settings.shift));
    const end = closedCandles.length - shift;
    if (end < period) return null;
    const values = closedCandles.slice(0, end).map(candle => getAppliedPrice(candle, settings.appliedPrice));
    return calculateMovingAverageValues(values, period, settings.method);
};

const resolveIndicatorOperand = (
    operand: IndicatorOperand,
    currentCandle: StrategyMarketCandle,
    settings: IndicatorConditionSettings,
    bands: ReturnType<typeof calculateBollingerBands>,
    movingAverage: number | null,
): number | null => {
    if (operand === 'price') return getAppliedPrice(currentCandle, settings.priceApplied);
    if (operand === 'moving_average') return movingAverage;
    if (!bands) return null;
    if (operand === 'bollinger_upper') return bands.upper;
    if (operand === 'bollinger_middle') return bands.middle;
    return bands.lower;
};

export const evaluateIndicatorCondition = (
    candles: StrategyMarketCandle[],
    granularity: number,
    serverEpoch: number,
    settings: IndicatorConditionSettings,
): AnalysisSignal => {
    const closed = getClosedMarketCandles(candles, granularity, serverEpoch);
    const orderedCandles = [...candles]
        .filter(candle => candle.epoch <= serverEpoch)
        .sort((left, right) => left.epoch - right.epoch);
    const forming = orderedCandles[orderedCandles.length - 1] || closed[closed.length - 1];
    if (!forming) return { matched: false, signalKey: '' };
    const operands = [settings.left, settings.right];
    const bands = operands.some(operand => operand.startsWith('bollinger_'))
        ? calculateBollingerBands(closed, settings.bollinger)
        : null;
    const movingAverage = operands.includes('moving_average')
        ? calculateMovingAverage(closed, settings.movingAverage)
        : null;
    const left = resolveIndicatorOperand(settings.left, forming, settings, bands, movingAverage);
    const right = resolveIndicatorOperand(settings.right, forming, settings, bands, movingAverage);
    if (left === null || right === null || !Number.isFinite(left) || !Number.isFinite(right)) {
        return { matched: false, signalKey: '' };
    }
    const matched = settings.comparison === 'above' ? left > right : left < right;
    return {
        matched,
        signalKey: matched ? `indicator:${settings.left}:${settings.comparison}:${settings.right}:${forming.epoch}` : '',
    };
};

export const evaluateLiveCandleSegment = (
    candles: StrategyMarketCandle[],
    currentQuote: number,
    granularity: number,
    serverEpoch: number,
    segment: LiveCandleSegment,
    segmentSeconds: number,
    direction: LiveCandleDirection,
    neutralBodyPercent: number,
): AnalysisSignal => {
    if (!Number.isFinite(currentQuote) || granularity < 1 || !Number.isFinite(serverEpoch)) {
        return { matched: false, signalKey: '' };
    }
    const candleStart = Math.floor(serverEpoch / granularity) * granularity;
    const forming = [...candles]
        .filter(candle => candle.epoch >= candleStart && candle.epoch < candleStart + granularity)
        .sort((left, right) => right.epoch - left.epoch)[0];
    if (!forming) return { matched: false, signalKey: '' };
    const elapsed = Math.max(0, serverEpoch - candleStart);
    const seconds = Math.min(granularity, Math.max(1, Math.round(segmentSeconds)));
    const inSegment = segment === 'full' || (segment === 'beginning' ? elapsed < seconds : elapsed >= granularity - seconds);
    if (!inSegment) return { matched: false, signalKey: '' };
    const body = currentQuote - forming.open;
    const range = Math.max(Math.abs(candleHigh(forming) - candleLow(forming)), Math.abs(body), Number.EPSILON);
    const neutral = Math.abs(body) / range * 100 <= Math.max(0, neutralBodyPercent);
    const directionMatched = direction === 'any' ||
        (direction === 'bullish' && body > 0) ||
        (direction === 'bearish' && body < 0) ||
        (direction === 'neutral' && neutral);
    return {
        matched: directionMatched,
        signalKey: directionMatched ? `live-candle:${candleStart}:${segment}:${direction}` : '',
    };
};

const calculateAtr = (candles: StrategyMarketCandle[], period = 14): number => {
    if (candles.length < 2) return 0;
    const ranges = candles.slice(-Math.max(2, period + 1)).map((candle, index, values) => {
        const previousClose = index > 0 ? values[index - 1].close : candle.close;
        return Math.max(
            candleHigh(candle) - candleLow(candle),
            Math.abs(candleHigh(candle) - previousClose),
            Math.abs(candleLow(candle) - previousClose),
        );
    });
    return ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
};

interface SwingPoint {
    price: number;
    epoch: number;
    index: number;
    kind: 'high' | 'low';
    rejection: number;
    impulse: number;
}

const getSwingPoints = (candles: StrategyMarketCandle[], radius: number, atr: number): SwingPoint[] => {
    const points: SwingPoint[] = [];
    for (let index = radius; index < candles.length - radius; index++) {
        const candle = candles[index];
        const surrounding = candles.slice(index - radius, index + radius + 1);
        const high = candleHigh(candle);
        const low = candleLow(candle);
        const isHigh = surrounding.every(item => high >= candleHigh(item));
        const isLow = surrounding.every(item => low <= candleLow(item));
        const bodyHigh = Math.max(candle.open, candle.close);
        const bodyLow = Math.min(candle.open, candle.close);
        const next = candles[Math.min(candles.length - 1, index + radius)];
        if (isHigh) points.push({
            price: high,
            epoch: candle.epoch,
            index,
            kind: 'high',
            rejection: atr ? Math.max(0, high - bodyHigh) / atr : 0,
            impulse: atr ? Math.max(0, high - next.close) / atr : 0,
        });
        if (isLow) points.push({
            price: low,
            epoch: candle.epoch,
            index,
            kind: 'low',
            rejection: atr ? Math.max(0, bodyLow - low) / atr : 0,
            impulse: atr ? Math.max(0, next.close - low) / atr : 0,
        });
    }
    return points;
};

const clusterZones = (
    points: SwingPoint[],
    kind: PriceZone['kind'],
    width: number,
    minimumTouches: number,
    maximumRetests: number,
    impulseAtrMultiplier: number,
): PriceZone[] => {
    const clusters: SwingPoint[][] = [];
    points.forEach(point => {
        const existing = clusters.find(cluster => Math.abs(
            cluster.reduce((sum, item) => sum + item.price, 0) / cluster.length - point.price,
        ) <= width);
        if (existing) existing.push(point);
        else clusters.push([point]);
    });
    return clusters.map(cluster => {
        const center = cluster.reduce((sum, point) => sum + point.price, 0) / cluster.length;
        const touches = cluster.length;
        const retests = Math.max(0, touches - 1);
        const rejection = cluster.reduce((sum, point) => sum + point.rejection, 0) / touches;
        const impulse = cluster.reduce((sum, point) => sum + point.impulse, 0) / touches;
        const freshness = retests === 0 ? 1 : Math.max(0, 1 - retests / Math.max(1, maximumRetests + 1));
        const strength = Math.min(1, touches / Math.max(1, minimumTouches) * 0.35 + Math.min(1, rejection) * 0.25 + Math.min(1, impulse / Math.max(0.1, impulseAtrMultiplier)) * 0.3 + freshness * 0.1);
        return {
            kind,
            lower: center - width,
            upper: center + width,
            touches,
            retests,
            strength,
            fresh: retests <= maximumRetests,
            lastTouchEpoch: Math.max(...cluster.map(point => point.epoch)),
        };
    });
};

export const calculateMarketStructureZones = (
    closedCandles: StrategyMarketCandle[],
    settings: MarketStructureSettings,
): PriceZone[] => {
    const candles = closedCandles.slice(-Math.max(20, settings.lookback));
    const atr = calculateAtr(candles);
    if (!candles.length || atr <= 0) return [];
    const width = Math.max(Number.EPSILON, atr * Math.max(0.05, settings.zoneAtrMultiplier));
    const swings = getSwingPoints(candles, Math.max(1, settings.swingRadius), atr);
    const highs = swings.filter(point => point.kind === 'high');
    const lows = swings.filter(point => point.kind === 'low');
    const common = [width, settings.minimumTouches, settings.maximumRetests, settings.impulseAtrMultiplier] as const;
    const resistance = clusterZones(highs, 'resistance', ...common);
    const support = clusterZones(lows, 'support', ...common);
    const supply = clusterZones(highs.filter(point => point.impulse >= settings.impulseAtrMultiplier), 'supply', ...common);
    const demand = clusterZones(lows.filter(point => point.impulse >= settings.impulseAtrMultiplier), 'demand', ...common);
    return [...support, ...resistance, ...supply, ...demand];
};

export const evaluateMarketStructureCondition = (
    candles: StrategyMarketCandle[],
    granularity: number,
    serverEpoch: number,
    currentPrice: number,
    settings: MarketStructureSettings,
): AnalysisSignal => {
    const closed = getClosedMarketCandles(candles, granularity, serverEpoch);
    if (closed.length < 10 || !Number.isFinite(currentPrice)) return { matched: false, signalKey: '' };
    const zones = calculateMarketStructureZones(closed, settings);
    const previousClose = closed[closed.length - 1]?.close ?? currentPrice;
    const strong = (zone: PriceZone) => zone.strength >= settings.minimumStrength && zone.fresh;
    const inZone = (zone: PriceZone) => currentPrice >= zone.lower && currentPrice <= zone.upper;
    const matching = zones.filter(zone => {
        switch (settings.state) {
            case 'price_in_support': return zone.kind === 'support' && inZone(zone);
            case 'price_in_strong_support': return zone.kind === 'support' && strong(zone) && inZone(zone);
            case 'price_in_resistance': return zone.kind === 'resistance' && inZone(zone);
            case 'price_in_supply': return zone.kind === 'supply' && strong(zone) && inZone(zone);
            case 'price_in_demand': return zone.kind === 'demand' && strong(zone) && inZone(zone);
            case 'weak_demand': return zone.kind === 'demand' && !strong(zone) && inZone(zone);
            case 'broke_resistance': return zone.kind === 'resistance' && previousClose <= zone.upper && currentPrice > zone.upper;
            case 'broke_support': return zone.kind === 'support' && previousClose >= zone.lower && currentPrice < zone.lower;
            case 'retest_resistance': return zone.kind === 'resistance' && previousClose > zone.upper && inZone(zone);
            case 'retest_support': return zone.kind === 'support' && previousClose < zone.lower && inZone(zone);
            case 'retest_supply': return zone.kind === 'supply' && previousClose < zone.lower && inZone(zone);
            default: return false;
        }
    });
    const best = matching.sort((left, right) => right.strength - left.strength)[0];
    return {
        matched: Boolean(best),
        signalKey: best ? `structure:${settings.state}:${best.lastTouchEpoch}:${best.lower.toFixed(8)}:${best.upper.toFixed(8)}` : '',
    };
};

export const evaluateCandlePattern = (
    candles: StrategyMarketCandle[],
    granularity: number,
    serverEpoch: number,
    settings: CandlePatternSettings,
): AnalysisSignal => {
    const closed = getClosedMarketCandles(candles, granularity, serverEpoch);
    const current = closed[closed.length - 1];
    const previous = closed[closed.length - 2];
    const third = closed[closed.length - 3];
    if (!current) return { matched: false, signalKey: '' };
    const high = candleHigh(current);
    const low = candleLow(current);
    const range = Math.max(Number.EPSILON, high - low);
    const body = Math.abs(current.close - current.open);
    const bodyPercent = body / range * 100;
    const upperWick = high - Math.max(current.open, current.close);
    const lowerWick = Math.min(current.open, current.close) - low;
    const minimumBody = Math.max(0, settings.minimumBodyPercent);
    const wickRatio = Math.max(0.1, settings.wickToBodyRatio);
    let matched = false;
    switch (settings.pattern) {
        case 'bullish': matched = current.close > current.open && bodyPercent >= minimumBody; break;
        case 'bearish': matched = current.close < current.open && bodyPercent >= minimumBody; break;
        case 'hammer': matched = lowerWick >= body * wickRatio && upperWick <= Math.max(body, Number.EPSILON); break;
        case 'pin_bar': matched = Math.max(upperWick, lowerWick) >= body * wickRatio; break;
        case 'bullish_engulfing': matched = Boolean(previous && previous.close < previous.open && current.close > current.open && current.open <= previous.close && current.close >= previous.open); break;
        case 'bearish_engulfing': matched = Boolean(previous && previous.close > previous.open && current.close < current.open && current.open >= previous.close && current.close <= previous.open); break;
        case 'morning_star': matched = Boolean(third && previous && third.close < third.open && Math.abs(previous.close - previous.open) / Math.max(Number.EPSILON, candleHigh(previous) - candleLow(previous)) * 100 <= settings.maximumNeutralBodyPercent && current.close > current.open && current.close > (third.open + third.close) / 2); break;
        case 'evening_star': matched = Boolean(third && previous && third.close > third.open && Math.abs(previous.close - previous.open) / Math.max(Number.EPSILON, candleHigh(previous) - candleLow(previous)) * 100 <= settings.maximumNeutralBodyPercent && current.close < current.open && current.close < (third.open + third.close) / 2); break;
    }
    return { matched, signalKey: matched ? `pattern:${settings.pattern}:${current.epoch}` : '' };
};

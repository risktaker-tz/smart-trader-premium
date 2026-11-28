import { api_base } from '../../api/api-base';
import { isAutoMarketGroupEnabled } from './auto-market-groups';

const DEFAULT_SCAN_LIMIT = 8;
const DEFAULT_HISTORY_COUNT = 80;
const DEFAULT_QUALITY_HISTORY_COUNT = 1000;
const DEFAULT_SCAN_BATCH_SIZE = 4;
const MAX_SCAN_LIMIT = 64;
const MAX_SCAN_BATCH_SIZE = 8;
const MAX_HISTORY_COUNT = 1000;
const DEFAULT_CANDLE_COUNT = 120;

export const ADVANCED_MARKET_GROUPS = {
    digit_supported_indices: 'Digit-Compatible Indices',
    continuous_indices: 'Continuous Indices',
    daily_reset_indices: 'Daily Reset Indices',
    crash_boom: 'Crash/Boom',
    jump_indices: 'Jump Indices',
    range_index: 'Range Index',
    step_indices: 'Step Indices',
    forex_basket: 'Forex Basket',
    commodity_basket: 'Commodity Basket',
};

const normalizePositiveInt = (value, fallback, max = Number.MAX_SAFE_INTEGER) => {
    const numeric = Number(value);

    if (!Number.isFinite(numeric) || numeric <= 0) {
        return fallback;
    }

    return Math.min(Math.max(1, Math.floor(numeric)), max);
};

const getSymbolCode = symbol => symbol?.underlying_symbol || symbol?.symbol || symbol?.symbol_code || '';

const normalizeSymbolText = symbol =>
    [
        symbol?.market,
        symbol?.market_display_name,
        symbol?.submarket,
        symbol?.submarket_display_name,
        symbol?.display_name,
        symbol?.symbol,
        symbol?.underlying_symbol,
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

const isSymbolOpen = symbol => symbol?.exchange_is_open !== 0 && symbol?.exchange_is_open !== false;

const groupMatches = (symbol, group) => {
    const text = normalizeSymbolText(symbol);

    switch (group) {
        case 'digit_supported_indices':
            return (
                groupMatches(symbol, 'continuous_indices') ||
                groupMatches(symbol, 'daily_reset_indices') ||
                groupMatches(symbol, 'jump_indices')
            );
        case 'continuous_indices':
            return (
                text.includes('continuous') ||
                text.includes('random_index') ||
                text.includes('volatility') ||
                /^r_\d+/i.test(getSymbolCode(symbol)) ||
                /^1hz\d+v$/i.test(getSymbolCode(symbol))
            );
        case 'daily_reset_indices':
            return text.includes('daily') || text.includes('reset_index') || text.includes('daily_reset');
        case 'crash_boom':
            return text.includes('crash') || text.includes('boom');
        case 'jump_indices':
            return text.includes('jump');
        case 'range_index':
            return text.includes('range');
        case 'step_indices':
            return text.includes('step');
        case 'forex_basket':
            return text.includes('forex') && text.includes('basket');
        case 'commodity_basket':
            return text.includes('commodity') && text.includes('basket');
        default:
            return true;
    }
};

const getActiveSymbols = async () => {
    if (Array.isArray(api_base.active_symbols) && api_base.active_symbols.length) {
        return api_base.active_symbols;
    }

    if (api_base.active_symbols_promise) {
        await api_base.active_symbols_promise.catch(() => undefined);
    }

    if (Array.isArray(api_base.active_symbols) && api_base.active_symbols.length) {
        return api_base.active_symbols;
    }

    const response = await api_base.api?.send?.({ active_symbols: 'brief' });
    return response?.active_symbols || [];
};

export const getAdvancedMarketGroupSymbols = async (group, autoMarketGroups) => {
    const activeSymbols = await getActiveSymbols();
    return activeSymbols
        .filter(
            symbol =>
                isSymbolOpen(symbol) &&
                groupMatches(symbol, group) &&
                (!autoMarketGroups || isAutoMarketGroupEnabled(symbol, autoMarketGroups))
        )
        .map(symbol => ({
            symbol: getSymbolCode(symbol),
            displayName:
                symbol.display_name ||
                symbol.underlying_symbol_name ||
                symbol.symbol_display_name ||
                getSymbolCode(symbol),
            market: symbol.market_display_name || symbol.market || '',
            submarket: symbol.submarket_display_name || symbol.submarket || '',
            submarketCode: symbol.submarket || '',
            pipSize: Number(symbol.pip_size ?? symbol.pip ?? 2),
        }));
};

const getLastDigit = (quote, pipSize = 2) => {
    const decimals = Number.isFinite(Number(pipSize)) ? Number(pipSize) : 2;
    return String(Number(quote).toFixed(decimals)).slice(-1);
};

const getCachedDigitsForSymbol = (tradeEngine, symbol, pipSize = 2) => {
    const ticks = tradeEngine?.$scope?.ticksService?.ticks?.get?.(symbol) || [];

    return ticks
        .map(tick => (typeof tick === 'object' && tick !== null ? tick.quote : tick))
        .map(quote => Number(quote))
        .filter(Number.isFinite)
        .map(quote => getLastDigit(quote, pipSize));
};

const toRfTicks = prices =>
    prices.slice(1).map((price, index) => {
        const previous = Number(prices[index]);
        const current = Number(price);

        if (current > previous) return 'R';
        if (current < previous) return 'F';
        return '=';
    });

const getMovementScore = prices => {
    if (!Array.isArray(prices) || prices.length < 2) {
        return 0;
    }

    let movement = 0;

    for (let index = 1; index < prices.length; index += 1) {
        movement += Math.abs(Number(prices[index]) - Number(prices[index - 1]));
    }

    return movement / Math.max(1, prices.length - 1);
};

const ensureScannerState = tradeEngine => {
    if (!tradeEngine.advancedMarketScanner) {
        tradeEngine.advancedMarketScanner = {
            lastGroup: '',
            bestSymbol: '',
            bestDisplayName: '',
            bestReason: '',
            bestScore: 0,
            cyclePhase: 'idle',
            matchedCount: 0,
            lockedAt: null,
            lockedDisplayName: '',
            lockedReason: '',
            lockedScore: 0,
            lockedSymbol: '',
            scannedAt: null,
            markets: {},
            errors: [],
        };
    }

    return tradeEngine.advancedMarketScanner;
};

const hasActiveBollingerCycle = tradeEngine => {
    const states = Object.values(tradeEngine?._bollingerCustomStates || {});

    return states.some(state => ['looking_entry', 'trading_wins', 'recovery'].includes(state?.state));
};

const getLatestBollingerEvent = tradeEngine =>
    tradeEngine?._advancedMarketScannerWake?.event ||
    tradeEngine?._bollingerCustomLatestEventData?.event ||
    tradeEngine?._bollingerCustomConsumedEventData?.event ||
    tradeEngine?._bollingerRunsHedgeLatestEventData?.event ||
    tradeEngine?._bollingerRunsHedgeConsumedEventData?.event ||
    '';

const shouldReleaseScannerLock = tradeEngine => ['invalidated', 'reset'].includes(getLatestBollingerEvent(tradeEngine));

const isScannerLockStale = (tradeEngine, state) => {
    if (!state.lockedSymbol || hasActiveBollingerCycle(tradeEngine)) {
        return false;
    }

    const latestEvent = getLatestBollingerEvent(tradeEngine);
    const lockAge = Date.now() - Number(state.lockedAt || 0);

    return latestEvent === 'analysis' && lockAge > 15000;
};

const lockBestMarket = (state, best) => {
    if (!best?.symbol) return;

    state.bestSymbol = best.symbol;
    state.bestDisplayName = best.displayName || best.symbol;
    state.bestReason = best.qualityReason || '';
    state.bestScore = Number(best.qualityScore) || 0;
    state.bestStrategy = best.quality || '';
    state.cyclePhase = 'locked';
    state.lockedAt = Date.now();
    state.lockedDisplayName = state.bestDisplayName;
    state.lockedReason = state.bestReason;
    state.lockedScore = state.bestScore;
    state.lockedSymbol = state.bestSymbol;
};

const releaseScannerLock = state => {
    state.cyclePhase = 'scanning';
    state.lockedAt = null;
    state.lockedDisplayName = '';
    state.lockedReason = '';
    state.lockedScore = 0;
    state.lockedSymbol = '';
    state.bestSymbol = '';
    state.bestDisplayName = '';
    state.bestReason = '';
    state.bestScore = 0;
    state.bestStrategy = '';
};

const getLockedScanResult = state => ({
    scanned: 0,
    matched: state.matchedCount || 0,
    bestSymbol: state.bestSymbol,
    bestDisplayName: state.bestDisplayName,
    bestReason: state.bestReason,
    bestScore: state.bestScore,
    errors: 0,
    locked: true,
    sleeping: true,
});

const fetchTickHistory = async ({ symbol, count }) => {
    const response = await api_base.api?.send?.({
        ticks_history: symbol,
        end: 'latest',
        start: 1,
        style: 'ticks',
        count,
        adjust_start_time: 1,
    });

    return response?.history || {};
};

const fetchCandleHistory = async ({ symbol, count, granularity }) => {
    const response = await api_base.api?.send?.({
        ticks_history: symbol,
        end: 'latest',
        start: 1,
        style: 'candles',
        count,
        granularity,
        adjust_start_time: 1,
    });

    return response?.candles || [];
};

const runInBatches = async (items, batchSize, worker) => {
    const results = [];
    const safeBatchSize = normalizePositiveInt(batchSize, DEFAULT_SCAN_BATCH_SIZE, MAX_SCAN_BATCH_SIZE);

    for (let index = 0; index < items.length; index += safeBatchSize) {
        const batch = items.slice(index, index + safeBatchSize);
        const batchResults = await Promise.all(batch.map(worker));
        results.push(...batchResults);
    }

    return results;
};

const candleValue = (candle, applyTo = 'close') => {
    const key = ['open', 'high', 'low', 'close'].includes(applyTo) ? applyTo : 'close';
    return Number(candle?.[key]);
};

const calculateBollingerAtIndex = (candles, config, targetIndex) => {
    const period = normalizePositiveInt(config.period, 10, 200);
    const deviation = Number.isFinite(Number(config.deviation)) ? Number(config.deviation) : 0.9;
    const start = targetIndex - period + 1;

    if (targetIndex < 0 || start < 0) {
        return null;
    }

    const values = candles.slice(start, targetIndex + 1).map(candle => candleValue(candle, config.applyTo));

    if (values.length !== period || values.some(value => !Number.isFinite(value))) {
        return null;
    }

    const middle = values.reduce((total, value) => total + value, 0) / period;
    const variance = values.reduce((total, value) => total + (value - middle) ** 2, 0) / period;
    const standardDeviation = Math.sqrt(variance);
    const upper = middle + standardDeviation * deviation;
    const lower = middle - standardDeviation * deviation;
    const price = values[values.length - 1];
    const targetCandle = candles[targetIndex];

    return {
        lower,
        middle,
        price,
        targetCandle,
        upper,
    };
};

const calculateBollingerAt = (candles, config) => {
    const shift = Math.max(0, Math.floor(Number(config.shift) || 0));
    const targetIndex = candles.length - 2 - shift;

    return calculateBollingerAtIndex(candles, config, targetIndex);
};

const isBullishCandle = candle => Number(candle?.close) > Number(candle?.open);

const isBearishCandle = candle => Number(candle?.close) < Number(candle?.open);

const isBreakoutCandle = (bands, isRise) =>
    Boolean(bands && (isRise ? bands.price > bands.upper : bands.price < bands.lower));

const getBollingerFollowThroughCount = (candles, config, isRise) => {
    const shift = Math.max(0, Math.floor(Number(config.shift) || 0));
    const targetIndex = candles.length - 2 - shift;
    let count = 0;

    for (let index = targetIndex; index >= 0; index -= 1) {
        const candle = candles[index];
        const bands = calculateBollingerAtIndex(candles, config, index);
        const isDirectional = isRise ? isBullishCandle(candle) : isBearishCandle(candle);

        if (!isBreakoutCandle(bands, isRise) || !isDirectional) {
            break;
        }

        count += 1;
    }

    return count;
};

const calculateSimpleMa = (candles, period, applyTo = 'close', shift = 0) => {
    const safePeriod = normalizePositiveInt(period, 14, 300);
    const targetIndex = candles.length - 2 - Math.max(0, Math.floor(Number(shift) || 0));
    const start = targetIndex - safePeriod + 1;

    if (targetIndex < 0 || start < 0) {
        return null;
    }

    const values = candles.slice(start, targetIndex + 1).map(candle => candleValue(candle, applyTo));

    if (values.length !== safePeriod || values.some(value => !Number.isFinite(value))) {
        return null;
    }

    return values.reduce((total, value) => total + value, 0) / safePeriod;
};

const calculatePivotSupportResistance = candles => {
    const closedCandles = candles.slice(0, -1);
    const pivotCandle = closedCandles[closedCandles.length - 2];

    if (!pivotCandle) {
        return null;
    }

    const high = Number(pivotCandle.high);
    const low = Number(pivotCandle.low);
    const close = Number(pivotCandle.close);

    if (![high, low, close].every(Number.isFinite) || high <= low) {
        return null;
    }

    const pivot = (high + low + close) / 3;
    const range = high - low;
    const r1 = 2 * pivot - low;
    const s1 = 2 * pivot - high;
    const r2 = pivot + range;
    const s2 = pivot - range;
    const r3 = high + 2 * (pivot - low);
    const s3 = low - 2 * (high - pivot);

    return {
        pivot,
        range,
        resistance: [r1, r2, r3].filter(Number.isFinite).sort((a, b) => a - b),
        support: [s1, s2, s3].filter(Number.isFinite).sort((a, b) => b - a),
    };
};

const getSupportResistanceQuality = (price, candles, isRise) => {
    const levels = calculatePivotSupportResistance(candles);

    if (!levels || !Number.isFinite(price)) {
        return {
            bonus: 0,
            label: 'pivot S/R unavailable',
        };
    }

    const threshold = Math.max(levels.range * 0.2, Math.abs(price) * 0.00005);

    if (isRise) {
        const nearestResistance = levels.resistance.find(level => level > price);
        const strongestResistance = levels.resistance[levels.resistance.length - 1];
        const resistanceBroken = Number.isFinite(strongestResistance) && price > strongestResistance;
        const nearResistance = Number.isFinite(nearestResistance) && Math.abs(nearestResistance - price) <= threshold;

        return {
            bonus: (resistanceBroken ? 25 : 0) - (nearResistance ? 20 : 0),
            label: resistanceBroken
                ? 'resistance broken'
                : nearResistance
                  ? 'near resistance'
                  : 'clear above nearest resistance',
            nearestResistance,
        };
    }

    const nearestSupport = levels.support.find(level => level < price);
    const strongestSupport = levels.support[levels.support.length - 1];
    const supportBroken = Number.isFinite(strongestSupport) && price < strongestSupport;
    const nearSupport = Number.isFinite(nearestSupport) && Math.abs(price - nearestSupport) <= threshold;

    return {
        bonus: (supportBroken ? 25 : 0) - (nearSupport ? 20 : 0),
        label: supportBroken ? 'support broken' : nearSupport ? 'near support' : 'clear below nearest support',
        nearestSupport,
    };
};

const scanOneMarket = async (market, historyCount) => {
    const history = await fetchTickHistory({ symbol: market.symbol, count: historyCount });
    const prices = (history.prices || []).map(Number).filter(Number.isFinite);
    const times = history.times || [];
    const digits = prices.map(price => getLastDigit(price, market.pipSize));
    const rfTicks = toRfTicks(prices);

    return {
        ...market,
        prices,
        digits,
        rfTicks,
        lastEpoch: Number(times[times.length - 1]) || 0,
        movementScore: getMovementScore(prices),
        historyCount: prices.length,
    };
};

const scoreDigitBalance = digits => {
    if (!digits.length) {
        return 0;
    }

    const counts = Array.from({ length: 10 }, (_, digit) => digits.filter(value => Number(value) === digit).length);
    const ideal = digits.length / 10;
    const distance = counts.reduce((total, count) => total + Math.abs(count - ideal), 0);

    return Math.max(0, 100 - distance);
};

const parseDigitList = value => {
    if (Array.isArray(value)) {
        return value.map(Number).filter(Number.isFinite).map(String);
    }

    if (typeof value === 'number') {
        return [String(value)];
    }

    if (typeof value === 'string') {
        return value
            .split(/[^0-9.-]+/)
            .map(item => item.trim())
            .filter(Boolean)
            .map(Number)
            .filter(Number.isFinite)
            .map(String);
    }

    return [];
};

const getRankedDigits = (digits, mode = 'top') => {
    const frequency = Array.from({ length: 10 }, (_, digit) => ({
        digit: String(digit),
        count: digits.filter(item => String(item) === String(digit)).length,
    }));

    return frequency.sort((a, b) => {
        const countSort = mode === 'least' ? a.count - b.count : b.count - a.count;
        return countSort || Number(a.digit) - Number(b.digit);
    });
};

const formatDigitList = digits => (Array.isArray(digits) && digits.length ? digits.join(',') : '-');

const areWatchedDigitsFalling = (digits, watchedDigits) => {
    if (!Array.isArray(digits) || digits.length < 2) {
        return false;
    }

    const beforeBreakout = digits.slice(0, -1).map(String);
    const afterBreakout = digits.map(String);

    return watchedDigits.every(digit => {
        const targetDigit = String(digit);
        const beforeCount = beforeBreakout.filter(item => item === targetDigit).length;
        const afterCount = afterBreakout.filter(item => item === targetDigit).length;

        if (beforeCount <= 0) {
            return false;
        }

        const beforePercent = beforeCount / beforeBreakout.length;
        const afterPercent = afterCount / afterBreakout.length;

        return afterPercent < beforePercent;
    });
};

const getDigitRankPosition = (digits, targetDigit, mode = 'top') => {
    const rankedDigits = getRankedDigits(digits, mode);
    const index = rankedDigits.findIndex(item => String(item.digit) === String(targetDigit));

    return index >= 0 ? index + 1 : rankedDigits.length + 1;
};

const areDigitsWeakByDistribution = (digits, watchedDigits, rankCount, weakDistance) => {
    const requiredPosition = rankCount + weakDistance + 1;

    return watchedDigits.every(digit => getDigitRankPosition(digits, digit, 'top') >= requiredPosition);
};

const getDigitPercent = (digits, targetDigit) => {
    if (!Array.isArray(digits) || !digits.length) {
        return 0;
    }

    const target = String(targetDigit);
    return digits.filter(digit => String(digit) === target).length / digits.length;
};

const isDigitFalling = (digits, targetDigit) => {
    if (!Array.isArray(digits) || digits.length < 2) {
        return false;
    }

    return getDigitPercent(digits, targetDigit) < getDigitPercent(digits.slice(0, -1), targetDigit);
};

const hasAlternatingWatchedPair = (setupDigits, watchedDigits) => {
    if (!Array.isArray(setupDigits) || setupDigits.length !== 2 || watchedDigits.length < 2) {
        return false;
    }

    const [firstWatchedDigit, secondWatchedDigit] = watchedDigits.map(String);
    const [firstSetupDigit, secondSetupDigit] = setupDigits.map(String);

    return (
        (firstSetupDigit === firstWatchedDigit && secondSetupDigit === secondWatchedDigit) ||
        (firstSetupDigit === secondWatchedDigit && secondSetupDigit === firstWatchedDigit)
    );
};

const ensureDigitZoneSignalState = state => {
    if (!state.digitZoneHedge) {
        state.digitZoneHedge = {
            lastExecutedSignals: {},
            lastSignal: null,
        };
    }

    return state.digitZoneHedge;
};

const scoreDigitZoneHedgeCandidate = (entry, config, state) => {
    const repeatCount = normalizePositiveInt(config.repeatCount, 2, 20);
    const rankCount = normalizePositiveInt(config.rankCount, 3, 10);
    const watchedDigits = parseDigitList(config.watchedDigits).length ? parseDigitList(config.watchedDigits) : ['4', '5'];
    const breakoutDigits = parseDigitList(config.breakoutDigits);
    const breakoutMode = config.breakoutMode === 'list' ? 'list' : 'any';
    const requireWatchedDigitsFalling = Boolean(config.requireWatchedDigitsFalling);
    const requireAlternatingWatchedPair = Boolean(config.requireAlternatingWatchedPair);
    const digits = (entry.digits || []).map(String);
    const currentDigit = digits[digits.length - 1];
    const setupDigits = digits.slice(-(repeatCount + 1), -1);
    const latestDigits = digits.slice(-12);

    if (setupDigits.length < repeatCount || !currentDigit) {
        return {
            ...entry,
            digitZoneMatched: false,
            qualityReason: `${entry.displayName}: waiting for ${repeatCount} digits inside ${formatDigitList(watchedDigits)}`,
            qualityScore: 0,
        };
    }

    const setupValid = setupDigits.every(digit => watchedDigits.includes(digit));
    const outsideWatchedZone = !watchedDigits.includes(currentDigit);
    const breakoutAllowed = breakoutMode === 'list' ? breakoutDigits.includes(currentDigit) : outsideWatchedZone;
    const signalKey = `${entry.symbol}:${entry.lastEpoch}:${setupDigits.join(',')}:${currentDigit}`;
    const alreadyExecuted = state.digitZoneHedge?.lastExecutedSignals?.[entry.symbol] === signalKey;
    const alternatingWatchedPair = hasAlternatingWatchedPair(setupDigits, watchedDigits);

    if (!setupValid || !outsideWatchedZone || !breakoutAllowed || alreadyExecuted) {
        return {
            ...entry,
            digitZoneMatched: false,
            qualityReason: `${entry.displayName}: latest ${formatDigitList(latestDigits)} has no fresh ${formatDigitList(
            watchedDigits
        )} breakout`,
            qualityScore: 0,
        };
    }

    if (requireAlternatingWatchedPair && !alternatingWatchedPair) {
        return {
            ...entry,
            digitZoneMatched: false,
            latestDigits,
            qualityReason: `${entry.displayName}: fresh breakout found, but setup is ${formatDigitList(
                setupDigits
            )}; waiting for ${formatDigitList(watchedDigits)} alternating as 4,5 or 5,4`,
            qualityScore: 0,
        };
    }

    const watchedDigitsFalling = areWatchedDigitsFalling(digits, watchedDigits);

    if (requireWatchedDigitsFalling && !watchedDigitsFalling) {
        return {
            ...entry,
            digitZoneMatched: false,
            latestDigits,
            qualityReason: `${entry.displayName}: fresh breakout found, but ${formatDigitList(
                watchedDigits
            )} percentages are not both falling`,
            qualityScore: 0,
        };
    }

    const topDigits = getRankedDigits(digits, 'top')
        .slice(0, rankCount)
        .map(item => item.digit);
    const leastDigits = getRankedDigits(digits, 'least')
        .slice(0, rankCount)
        .map(item => item.digit);
    const watchedInTop = watchedDigits.some(digit => topDigits.includes(String(digit)));
    const watchedInLeast = watchedDigits.some(digit => leastDigits.includes(String(digit)));
    const middleDistribution = !watchedInTop && !watchedInLeast;
    const topPenalty = watchedInTop ? 35 : 0;
    const leastPenalty = watchedInLeast ? 35 : 0;
    const middleBonus = middleDistribution ? 100 : 0;
    const freshnessScore = Number(entry.lastEpoch || 0) / 1000000000;
    const score = middleBonus + entry.movementScore + freshnessScore - topPenalty - leastPenalty;

    return {
        ...entry,
        breakoutDigit: currentDigit,
        digitZoneMatched: true,
        latestDigits,
        middleDistribution,
        watchedDigitsFalling,
        alternatingWatchedPair,
        qualityReason: `${entry.displayName}: fresh breakout ${currentDigit} after ${formatDigitList(
            setupDigits
        )}; ${alternatingWatchedPair ? 'alternating pair confirmed; ' : ''}${formatDigitList(watchedDigits)} ${
            middleDistribution ? 'between' : 'touching'
        } top/least ${rankCount}; ${
            watchedDigitsFalling ? '4/5 percentages falling' : '4/5 percentages not both falling'
        }`,
        qualityScore: score,
        signalKey,
        setupDigits,
        watchedDigits,
    };
};

export const advancedScanDigitZoneHedgeMarkets = async (tradeEngine, rawConfig = {}) => {
    const group = rawConfig.group || 'continuous_indices';
    const maxMarkets = normalizePositiveInt(rawConfig.maxMarkets, MAX_SCAN_LIMIT, MAX_SCAN_LIMIT);
    const historyCount = normalizePositiveInt(rawConfig.historyCount, DEFAULT_QUALITY_HISTORY_COUNT, MAX_HISTORY_COUNT);
    const batchSize = rawConfig.parallelAllMarkets
        ? MAX_SCAN_BATCH_SIZE
        : normalizePositiveInt(rawConfig.batchSize, DEFAULT_SCAN_BATCH_SIZE, MAX_SCAN_BATCH_SIZE);
    const state = ensureScannerState(tradeEngine);
    ensureDigitZoneSignalState(state);
    const currentSymbol = rawConfig.currentSymbol || tradeEngine.options?.symbol || tradeEngine.symbol || '';
    const symbols = (await getAdvancedMarketGroupSymbols(group))
        .filter(market => !rawConfig.excludeCurrentSymbol || market.symbol !== currentSymbol)
        .slice(0, maxMarkets);

    state.cyclePhase = 'scanning_digit_zone_hedge';
    state.lastGroup = group;
    state.lastQuality = 'digit_zone_hedge_breakout';
    state.scannedAt = Date.now();
    state.errors = [];

    const marketEntries = await runInBatches(symbols, batchSize, async market => {
        try {
            const entry = await scanOneMarket(market, historyCount);
            return scoreDigitZoneHedgeCandidate(entry, rawConfig, state);
        } catch (error) {
            const reason = `${market.symbol}: ${error?.message || 'digit-zone scan unavailable'}`;
            state.errors.push(reason);
            return {
                ...market,
                digitZoneMatched: false,
                digits: [],
                historyCount: 0,
                latestDigits: [],
                prices: [],
                qualityReason: reason,
                qualityScore: 0,
                rfTicks: [],
            };
        }
    });

    state.markets = {
        ...(state.markets || {}),
        ...marketEntries.reduce((accumulator, market) => {
            accumulator[market.symbol] = {
                ...(state.markets?.[market.symbol] || {}),
                ...market,
            };
            return accumulator;
        }, {}),
    };

    const matchedMarkets = marketEntries.filter(market => market.digitZoneMatched && market.historyCount > 1);
    const best = matchedMarkets.sort((first, second) => {
        if (Number(second.middleDistribution) !== Number(first.middleDistribution)) {
            return Number(second.middleDistribution) - Number(first.middleDistribution);
        }
        if (second.qualityScore !== first.qualityScore) {
            return second.qualityScore - first.qualityScore;
        }
        return second.lastEpoch - first.lastEpoch;
    })[0];

    state.matchedCount = matchedMarkets.length;

    if (best) {
        lockBestMarket(state, {
            ...best,
            quality: 'digit_zone_hedge_breakout',
        });
        state.digitZoneHedge.lastSignal = {
            breakoutDigit: best.breakoutDigit,
            latestDigits: best.latestDigits,
            setupDigits: best.setupDigits,
            signalKey: best.signalKey,
            symbol: best.symbol,
            watchedDigits: best.watchedDigits,
        };
        state.digitZoneHedge.lastExecutedSignals[best.symbol] = best.signalKey;

        tradeEngine.setDigitZoneEvent?.({
            type: 'breakout',
            title: 'Multi-market digit hedge breakout',
            details: `${best.qualityReason} | latest digits: ${formatDigitList(best.latestDigits)}`,
            setupDigits: best.setupDigits,
            latestDigits: best.latestDigits,
            watchedDigits: best.watchedDigits,
            breakoutDigit: best.breakoutDigit,
            allowedBreakoutDigits: parseDigitList(rawConfig.breakoutDigits),
        });
    } else {
        state.bestSymbol = '';
        state.bestDisplayName = '';
        state.bestReason = `${ADVANCED_MARKET_GROUPS[group] || group}: no fresh digit-zone hedge breakout yet`;
        state.bestScore = 0;
        state.bestStrategy = '';
        state.cyclePhase = 'scanning_digit_zone_hedge';

        tradeEngine.setDigitZoneEvent?.({
            type: 'monitoring',
            title: 'Scanning digit hedge markets',
            details: state.bestReason,
            setupDigits: [],
            latestDigits: [],
            watchedDigits: parseDigitList(rawConfig.watchedDigits).length
                ? parseDigitList(rawConfig.watchedDigits)
                : ['4', '5'],
            breakoutDigit: '',
            allowedBreakoutDigits: parseDigitList(rawConfig.breakoutDigits),
        });
    }

    return {
        scanned: marketEntries.length,
        matched: matchedMarkets.length,
        bestSymbol: state.bestSymbol,
        bestDisplayName: state.bestDisplayName,
        bestReason: state.bestReason,
        bestScore: state.bestScore,
        errors: state.errors.length,
    };
};

const scoreOuterZoneHedgeCandidate = (entry, config) => {
    const rankCount = normalizePositiveInt(config.rankCount, 3, 10);
    const watchedDigits = parseDigitList(config.watchedDigits).length
        ? parseDigitList(config.watchedDigits)
        : ['0', '1', '8', '9'];
    const preferredDigits = parseDigitList(config.preferredDigits).length
        ? parseDigitList(config.preferredDigits)
        : ['0', '9'];
    const digits = (entry.digits || []).map(String);
    const latestDigits = digits.slice(-20);

    if (digits.length < 2) {
        return {
            ...entry,
            outerZoneMatched: false,
            latestDigits,
            qualityReason: `${entry.displayName}: waiting for digit history`,
            qualityScore: 0,
        };
    }

    const topDigits = getRankedDigits(digits, 'top')
        .slice(0, rankCount)
        .map(item => item.digit);
    const watchedInTop = watchedDigits.some(digit => topDigits.includes(String(digit)));
    const fallingWatchedDigits = watchedDigits.filter(digit => isDigitFalling(digits, digit));
    const preferredFallingDigits = preferredDigits.filter(digit => isDigitFalling(digits, digit));
    const preferredFallingBackToBack = preferredDigits.every(digit => isDigitFalling(digits, digit));
    const matched = !watchedInTop && fallingWatchedDigits.length > 0;

    const fallingScore = fallingWatchedDigits.length * 20;
    const preferredScore = preferredFallingDigits.length * 35 + (preferredFallingBackToBack ? 80 : 0);
    const topPenalty = watchedInTop ? 200 : 0;
    const freshnessScore = Number(entry.lastEpoch || 0) / 1000000000;
    const score = preferredScore + fallingScore + entry.movementScore + freshnessScore - topPenalty;
    const reason = matched
        ? `${entry.displayName}: outer-zone qualified; top ${rankCount} excludes ${formatDigitList(
              watchedDigits
          )}; falling ${formatDigitList(fallingWatchedDigits)}; preferred ${
              preferredFallingBackToBack
                  ? `${formatDigitList(preferredDigits)} falling back-to-back`
                  : `${formatDigitList(preferredFallingDigits)} falling`
          }; chain ${formatDigitList(latestDigits)}`
        : `${entry.displayName}: waiting; top ${rankCount} ${
              watchedInTop ? `contains ${formatDigitList(watchedDigits)}` : `excludes ${formatDigitList(watchedDigits)}`
          }; falling ${formatDigitList(fallingWatchedDigits)}; chain ${formatDigitList(latestDigits)}`;

    return {
        ...entry,
        outerZoneMatched: matched,
        latestDigits,
        watchedDigits,
        fallingWatchedDigits,
        preferredFallingBackToBack,
        qualityReason: reason,
        qualityScore: score,
    };
};

export const advancedScanOuterZoneHedgeMarkets = async (tradeEngine, rawConfig = {}) => {
    const group = rawConfig.group || 'digit_supported_indices';
    const maxMarkets = normalizePositiveInt(rawConfig.maxMarkets, MAX_SCAN_LIMIT, MAX_SCAN_LIMIT);
    const historyCount = normalizePositiveInt(rawConfig.historyCount, DEFAULT_QUALITY_HISTORY_COUNT, MAX_HISTORY_COUNT);
    const batchSize = rawConfig.parallelAllMarkets
        ? MAX_SCAN_BATCH_SIZE
        : normalizePositiveInt(rawConfig.batchSize, DEFAULT_SCAN_BATCH_SIZE, MAX_SCAN_BATCH_SIZE);
    const state = ensureScannerState(tradeEngine);
    const currentSymbol = rawConfig.currentSymbol || tradeEngine.options?.symbol || tradeEngine.symbol || '';
    const symbols = (await getAdvancedMarketGroupSymbols(group))
        .filter(market => !rawConfig.excludeCurrentSymbol || market.symbol !== currentSymbol)
        .slice(0, maxMarkets);

    state.cyclePhase = 'scanning_outer_zone_hedge';
    state.lastGroup = group;
    state.lastQuality = 'outer_zone_over_under_hedge';
    state.scannedAt = Date.now();
    state.errors = [];

    const marketEntries = await runInBatches(symbols, batchSize, async market => {
        try {
            const entry = await scanOneMarket(market, historyCount);
            return scoreOuterZoneHedgeCandidate(entry, rawConfig);
        } catch (error) {
            const reason = `${market.symbol}: ${error?.message || 'outer-zone scan unavailable'}`;
            state.errors.push(reason);
            return {
                ...market,
                outerZoneMatched: false,
                digits: [],
                historyCount: 0,
                latestDigits: [],
                prices: [],
                qualityReason: reason,
                qualityScore: 0,
                rfTicks: [],
            };
        }
    });

    state.markets = {
        ...(state.markets || {}),
        ...marketEntries.reduce((accumulator, market) => {
            accumulator[market.symbol] = {
                ...(state.markets?.[market.symbol] || {}),
                ...market,
            };
            return accumulator;
        }, {}),
    };

    const matchedMarkets = marketEntries.filter(market => market.outerZoneMatched && market.historyCount > 1);
    const best = matchedMarkets.sort((first, second) => {
        if (Number(second.preferredFallingBackToBack) !== Number(first.preferredFallingBackToBack)) {
            return Number(second.preferredFallingBackToBack) - Number(first.preferredFallingBackToBack);
        }
        if (second.qualityScore !== first.qualityScore) {
            return second.qualityScore - first.qualityScore;
        }
        return second.lastEpoch - first.lastEpoch;
    })[0];

    state.matchedCount = matchedMarkets.length;

    if (best) {
        lockBestMarket(state, {
            ...best,
            quality: 'outer_zone_over_under_hedge',
        });
    } else {
        state.bestSymbol = '';
        state.bestDisplayName = '';
        state.bestReason = `${ADVANCED_MARKET_GROUPS[group] || group}: no outer-zone market qualified yet`;
        state.bestScore = 0;
        state.bestStrategy = '';
        state.cyclePhase = 'scanning_outer_zone_hedge';
    }

    return {
        scanned: marketEntries.length,
        matched: matchedMarkets.length,
        bestSymbol: state.bestSymbol,
        bestDisplayName: state.bestDisplayName,
        bestReason: state.bestReason,
        bestScore: state.bestScore,
        errors: state.errors.length,
    };
};

const ensureDigitOverUnderFilterState = state => {
    if (!state.digitOverUnderFilter) {
        state.digitOverUnderFilter = {
            enabled: false,
            lockedRun: 0,
            selectedSide: '',
        };
    }

    return state.digitOverUnderFilter;
};

const scoreOverUnderDistributionSide = (entry, rawConfig, side) => {
    const digits = (entry.digits || []).map(String);
    const rankCount = normalizePositiveInt(rawConfig.rankCount, 3, 10);
    const weakDistance = normalizePositiveInt(rawConfig.weakDistance, 3, 7);
    const excludedDigits =
        side === 'under'
            ? parseDigitList(rawConfig.underExcludedDigits).length
                ? parseDigitList(rawConfig.underExcludedDigits)
                : ['7', '8', '9']
            : parseDigitList(rawConfig.overExcludedDigits).length
              ? parseDigitList(rawConfig.overExcludedDigits)
              : ['0', '1', '2'];
    const weakByRank = areDigitsWeakByDistribution(digits, excludedDigits, rankCount, weakDistance);
    const fallingDigits = excludedDigits.filter(digit => isDigitFalling(digits, digit));
    const allFalling = fallingDigits.length === excludedDigits.length;
    const topDigits = getRankedDigits(digits, 'top')
        .slice(0, rankCount)
        .map(item => item.digit);
    const rankPositions = excludedDigits.map(digit => getDigitRankPosition(digits, digit, 'top'));
    const rankDistanceScore = rankPositions.reduce((total, rank) => total + Math.max(0, rank - rankCount), 0);
    const fallingScore = fallingDigits.length * 30 + (allFalling ? 60 : 0);
    const weakScore = weakByRank ? 160 : 0;
    const freshnessScore = Number(entry.lastEpoch || 0) / 1000000000;
    const score = weakScore + rankDistanceScore * 12 + fallingScore + entry.movementScore + freshnessScore;
    const entryDigits = side === 'under' ? ['1', '3', '5'] : ['4', '6', '8'];
    const entryPatternReady = digits.slice(-2).every(digit => entryDigits.includes(String(digit))) && digits.length >= 2;
    const matched = Boolean(weakByRank && fallingDigits.length > 0 && entryPatternReady);
    const scanQualified = Boolean(weakByRank && entry.historyCount > 1);
    const latestDigits = digits.slice(-10);
    const sideLabel = side === 'under' ? 'UNDER 7' : 'OVER 2';

    return {
        ...entry,
        directionSide: side,
        excludedDigits,
        fallingDigits,
        latestDigits,
        matched,
        scanQualified,
        entryPatternReady,
        quality: 'digit_over_under_distribution_filter',
        qualityReason: matched
            ? `${entry.displayName}: ${sideLabel} preferred; top ${rankCount} excludes ${formatDigitList(
                  excludedDigits
              )}; ranks ${formatDigitList(rankPositions)}; falling ${formatDigitList(
                  fallingDigits
              )}; entry digits ${formatDigitList(entryDigits)} ready; latest ${formatDigitList(latestDigits)}`
            : scanQualified
              ? `${entry.displayName}: ${sideLabel} distribution qualified; waiting for entry digits ${formatDigitList(
                    entryDigits
                )}; excluded digits ${formatDigitList(
                    excludedDigits
                )} are weak by rank; ranks ${formatDigitList(rankPositions)}; latest ${formatDigitList(latestDigits)}`
            : `${entry.displayName}: ${sideLabel} waiting; top ${rankCount} ${topDigits.some(digit =>
                  excludedDigits.includes(digit)
              )
                  ? `contains ${formatDigitList(excludedDigits)}`
                  : `excludes ${formatDigitList(excludedDigits)}`}; ranks ${formatDigitList(
                  rankPositions
              )}; falling ${formatDigitList(fallingDigits)}; latest ${formatDigitList(latestDigits)}`,
        qualityScore: score,
    };
};

export const advancedScanDigitOverUnderDistributionMarkets = async (tradeEngine, rawConfig = {}) => {
    const enabled = rawConfig.enabled !== false;
    const state = ensureScannerState(tradeEngine);
    const filterState = ensureDigitOverUnderFilterState(state);
    const runsBeforeRescan = normalizePositiveInt(rawConfig.runsBeforeRescan, 3, 1000);
    const currentRuns = Number(tradeEngine.sessionRuns || 0);

    filterState.enabled = enabled;

    if (!enabled) {
        filterState.selectedSide = '';
        return {
            scanned: 0,
            matched: 0,
            bestSymbol: state.bestSymbol,
            bestDisplayName: state.bestDisplayName,
            bestSide: '',
            errors: 0,
        };
    }

    if (tradeEngine.isLastContractResult?.('loss')) {
        releaseScannerLock(state);
        filterState.selectedSide = '';
        state.bestReason = 'Last trade closed in loss; re-analysing markets for a fresh Over/Under entry pattern';
    } else if (
        state.lockedSymbol &&
        filterState.selectedSide &&
        currentRuns - Number(filterState.lockedRun || 0) < runsBeforeRescan
    ) {
        state.cyclePhase = 'digit_over_under_locked';
        return {
            scanned: 0,
            matched: state.matchedCount || 0,
            bestSymbol: state.bestSymbol,
            bestDisplayName: state.bestDisplayName,
            bestReason: state.bestReason,
            bestScore: state.bestScore,
            bestSide: filterState.selectedSide,
            errors: 0,
            locked: true,
            sleeping: true,
        };
    }

    releaseScannerLock(state);
    filterState.selectedSide = '';

    const group = rawConfig.group || 'digit_supported_indices';
    const maxMarkets = normalizePositiveInt(rawConfig.maxMarkets, MAX_SCAN_LIMIT, MAX_SCAN_LIMIT);
    const historyCount = normalizePositiveInt(rawConfig.historyCount, 1000, 1000);
    const batchSize = normalizePositiveInt(rawConfig.batchSize, 3, MAX_SCAN_BATCH_SIZE);
    const scanSeconds = Math.min(15, Math.max(10, Number(rawConfig.scanSeconds) || 12));
    const symbols = (await getAdvancedMarketGroupSymbols(group)).slice(0, maxMarkets);

    state.cyclePhase = 'scanning_digit_over_under_distribution';
    state.lastGroup = group;
    state.lastQuality = 'digit_over_under_distribution_filter';
    state.scannedAt = Date.now();
    state.errors = [];
    state.bestReason = `${ADVANCED_MARKET_GROUPS[group] || group}: analysing ${symbols.length} markets for ${scanSeconds}s`;

    await new Promise(resolve => setTimeout(resolve, scanSeconds * 1000));

    const marketEntries = await runInBatches(symbols, batchSize, async market => {
        try {
            const entry = await scanOneMarket(market, historyCount);
            const under = scoreOverUnderDistributionSide(entry, rawConfig, 'under');
            const over = scoreOverUnderDistributionSide(entry, rawConfig, 'over');
            return [under, over];
        } catch (error) {
            const reason = `${market.symbol}: ${error?.message || 'Over/Under distribution scan unavailable'}`;
            state.errors.push(reason);
            return [
                {
                    ...market,
                    directionSide: 'under',
                    digits: [],
                    historyCount: 0,
                    latestDigits: [],
                    matched: false,
                    scanQualified: false,
                    qualityReason: reason,
                    qualityScore: 0,
                    rfTicks: [],
                },
                {
                    ...market,
                    directionSide: 'over',
                    digits: [],
                    historyCount: 0,
                    latestDigits: [],
                    matched: false,
                    scanQualified: false,
                    qualityReason: reason,
                    qualityScore: 0,
                    rfTicks: [],
                },
            ];
        }
    });
    const sideEntries = marketEntries.flat();

    state.markets = {
        ...(state.markets || {}),
        ...sideEntries.reduce((accumulator, market) => {
            accumulator[market.symbol] = {
                ...(state.markets?.[market.symbol] || {}),
                ...market,
            };
            return accumulator;
        }, {}),
    };

    const matchedMarkets = sideEntries.filter(market => market.matched && market.historyCount > 1);
    const sortBestOverUnderMarket = (first, second) => {
        if (second.qualityScore !== first.qualityScore) {
            return second.qualityScore - first.qualityScore;
        }
        return second.lastEpoch - first.lastEpoch;
    };
    const waitingMarkets = sideEntries.filter(market => market.scanQualified && market.historyCount > 1);
    const bestWaiting = waitingMarkets.sort(sortBestOverUnderMarket)[0];
    const best = matchedMarkets.sort(sortBestOverUnderMarket)[0];

    state.matchedCount = matchedMarkets.length;

    if (best) {
        lockBestMarket(state, best);
        filterState.selectedSide = best.directionSide;
        filterState.lockedRun = currentRuns;
        state.bestTrend = best.directionSide;
        state.bestReason = best.qualityReason;
        switchToAdvancedMarket(tradeEngine, best.symbol);
        await tradeEngine.watchTicks?.(best.symbol);
    } else {
        releaseScannerLock(state);
        state.bestReason = bestWaiting
            ? `${ADVANCED_MARKET_GROUPS[group] || group}: ${bestWaiting.qualityReason}; no entry-ready market yet, re-analysing`
            : `${ADVANCED_MARKET_GROUPS[group] || group}: no Over/Under market met the entry-ready quality filter; re-analysing`;
        state.bestTrend = '';
        filterState.selectedSide = '';
    }

    return {
        scanned: symbols.length,
        matched: matchedMarkets.length,
        bestSymbol: state.bestSymbol,
        bestDisplayName: state.bestDisplayName,
        bestReason: state.bestReason,
        bestScore: state.bestScore,
        bestSide: filterState.selectedSide,
        errors: state.errors.length,
    };
};

export const isAdvancedDigitOverUnderSide = (tradeEngine, side) => {
    const state = ensureScannerState(tradeEngine);
    const filterState = ensureDigitOverUnderFilterState(state);

    return !filterState.enabled || filterState.selectedSide === side;
};

export const getAdvancedDigitOverUnderSide = tradeEngine => {
    const state = ensureScannerState(tradeEngine);
    const filterState = ensureDigitOverUnderFilterState(state);

    return filterState.selectedSide || '';
};

export const resetAdvancedDigitZoneHedgeSignals = tradeEngine => {
    const state = ensureScannerState(tradeEngine);
    state.digitZoneHedge = {
        lastExecutedSignals: {},
        lastSignal: null,
    };
};

const scoreQualityMarket = async (market, rawConfig, historyCount, granularity) => {
    const quality = rawConfig.quality || 'strongest_movement';
    const entry = await scanOneMarket(market, historyCount);
    const period = normalizePositiveInt(rawConfig.period, 10, 200);
    const deviation = Number.isFinite(Number(rawConfig.deviation)) ? Number(rawConfig.deviation) : 0.9;
    const shift = Math.max(0, Math.floor(Number(rawConfig.shift) || 0));
    const candleCount = Math.max(DEFAULT_CANDLE_COUNT, period + shift + 10);
    let score = entry.movementScore;
    let matched = entry.historyCount > 1;
    let reason = `${entry.displayName}: movement score ${score.toFixed(5)}`;

    if (quality === 'digit_balance') {
        score = scoreDigitBalance(entry.digits);
        matched = entry.historyCount > 1;
        reason = `${entry.displayName}: digit balance score ${score.toFixed(2)} from ${entry.historyCount} ticks`;
    }

    if (
        quality === 'bollinger_rise_breakout' ||
        quality === 'bollinger_fall_breakout' ||
        quality === 'bollinger_rise_breakout_sr' ||
        quality === 'bollinger_fall_breakout_sr'
    ) {
        const candles = await fetchCandleHistory({
            symbol: market.symbol,
            count: candleCount,
            granularity,
        });
        const bollingerConfig = {
            applyTo: rawConfig.applyTo || 'close',
            deviation,
            period,
            shift,
        };
        const bands = calculateBollingerAt(candles, bollingerConfig);
        const isRise = quality === 'bollinger_rise_breakout' || quality === 'bollinger_rise_breakout_sr';
        const usesSupportResistance =
            quality === 'bollinger_rise_breakout_sr' || quality === 'bollinger_fall_breakout_sr';
        const breakoutConfirmed = isBreakoutCandle(bands, isRise);
        const breakoutDistance = breakoutConfirmed ? Math.abs(bands.price - (isRise ? bands.upper : bands.lower)) : 0;
        const priorClose = Number(candles[candles.length - 3 - shift]?.close);
        const momentumScore =
            breakoutConfirmed && Number.isFinite(priorClose)
                ? Math.max(0, isRise ? bands.price - priorClose : priorClose - bands.price)
                : 0;
        const followThroughCount = breakoutConfirmed
            ? getBollingerFollowThroughCount(candles, bollingerConfig, isRise)
            : 0;
        const supportResistance = usesSupportResistance
            ? getSupportResistanceQuality(Number(bands?.price), candles, isRise)
            : { bonus: 0, label: '' };
        const followThroughBonus = followThroughCount > 1 ? followThroughCount * 10 : 0;

        score = breakoutDistance + momentumScore + entry.movementScore + followThroughBonus + supportResistance.bonus;
        matched = breakoutConfirmed;
        reason = breakoutConfirmed
            ? `${entry.displayName}: ${isRise ? 'closed above upper' : 'closed below lower'} Bollinger Band${
                  usesSupportResistance ? `, follow-through ${followThroughCount}, ${supportResistance.label}` : ''
              }, score ${score.toFixed(5)}`
            : `${entry.displayName}: no confirmed ${isRise ? 'Rise' : 'Fall'} Bollinger breakout`;

        return {
            ...entry,
            candles,
            bollingerRiseConfirmed: isRise ? breakoutConfirmed : false,
            bollingerFallConfirmed: isRise ? false : breakoutConfirmed,
            breakoutDistance,
            followThroughCount,
            lastEpoch: Number(bands?.targetCandle?.epoch) || entry.lastEpoch,
            matched,
            movementScore: score,
            nearestResistance: supportResistance.nearestResistance,
            nearestSupport: supportResistance.nearestSupport,
            quality,
            qualityReason: reason,
            qualityScore: score,
            supportResistanceStatus: supportResistance.label,
        };
    }

    return {
        ...entry,
        matched,
        quality,
        qualityReason: reason,
        qualityScore: score,
    };
};

export const advancedScanMarket = async (tradeEngine, rawConfig = {}) => {
    const requestedSymbol = rawConfig.symbol || tradeEngine.options?.symbol || tradeEngine.symbol;
    const historyCount = normalizePositiveInt(rawConfig.historyCount, DEFAULT_HISTORY_COUNT, MAX_HISTORY_COUNT);
    const state = ensureScannerState(tradeEngine);

    if (!requestedSymbol) {
        state.errors = ['No market symbol selected'];
        return {
            scanned: 0,
            bestSymbol: state.bestSymbol || '',
            bestDisplayName: state.bestDisplayName || '',
            errors: 1,
        };
    }

    const activeSymbols = await getActiveSymbols();
    const activeSymbol = activeSymbols.find(symbol => getSymbolCode(symbol) === requestedSymbol) || {};
    const market = {
        symbol: requestedSymbol,
        displayName: activeSymbol.display_name || activeSymbol.symbol_display_name || requestedSymbol,
        market: activeSymbol.market_display_name || activeSymbol.market || '',
        submarket: activeSymbol.submarket_display_name || activeSymbol.submarket || '',
        pipSize: Number(activeSymbol.pip_size ?? activeSymbol.pip ?? 2),
    };

    state.scannedAt = Date.now();
    state.errors = [];

    try {
        const entry = await scanOneMarket(market, historyCount);
        state.markets = {
            ...state.markets,
            [entry.symbol]: entry,
        };
        state.bestSymbol = entry.symbol;
        state.bestDisplayName = entry.displayName;

        return {
            scanned: 1,
            bestSymbol: state.bestSymbol,
            bestDisplayName: state.bestDisplayName,
            errors: 0,
        };
    } catch (error) {
        state.errors = [`${requestedSymbol}: ${error?.message || 'history unavailable'}`];

        return {
            scanned: 0,
            bestSymbol: state.bestSymbol || '',
            bestDisplayName: state.bestDisplayName || '',
            errors: 1,
        };
    }
};

export const advancedScanMarkets = async (tradeEngine, rawConfig = {}) => {
    const group = rawConfig.group || 'continuous_indices';
    const maxMarkets = normalizePositiveInt(rawConfig.maxMarkets, DEFAULT_SCAN_LIMIT, MAX_SCAN_LIMIT);
    const historyCount = normalizePositiveInt(rawConfig.historyCount, DEFAULT_HISTORY_COUNT, MAX_HISTORY_COUNT);
    const state = ensureScannerState(tradeEngine);
    const symbols = (await getAdvancedMarketGroupSymbols(group)).slice(0, maxMarkets);

    state.lastGroup = group;
    state.scannedAt = Date.now();
    state.errors = [];

    const marketEntries = await Promise.all(
        symbols.map(async market => {
            try {
                return await scanOneMarket(market, historyCount);
            } catch (error) {
                state.errors.push(`${market.symbol}: ${error?.message || 'history unavailable'}`);
                return {
                    ...market,
                    prices: [],
                    digits: [],
                    rfTicks: [],
                    lastEpoch: 0,
                    movementScore: 0,
                    historyCount: 0,
                };
            }
        })
    );

    state.markets = marketEntries.reduce((accumulator, market) => {
        accumulator[market.symbol] = market;
        return accumulator;
    }, {});

    const best = marketEntries
        .filter(market => market.historyCount > 1)
        .sort((first, second) => {
            if (second.movementScore !== first.movementScore) {
                return second.movementScore - first.movementScore;
            }

            return second.lastEpoch - first.lastEpoch;
        })[0];

    state.bestSymbol = best?.symbol || '';
    state.bestDisplayName = best?.displayName || state.bestSymbol;

    return {
        scanned: marketEntries.length,
        bestSymbol: state.bestSymbol,
        bestDisplayName: state.bestDisplayName,
        errors: state.errors.length,
    };
};

export const advancedScanMarketGroupQuality = async (tradeEngine, rawConfig = {}) => {
    const group = rawConfig.group || 'continuous_indices';
    const maxMarkets = normalizePositiveInt(rawConfig.maxMarkets, MAX_SCAN_LIMIT, MAX_SCAN_LIMIT);
    const historyCount = normalizePositiveInt(rawConfig.historyCount, DEFAULT_QUALITY_HISTORY_COUNT, MAX_HISTORY_COUNT);
    const batchSize = normalizePositiveInt(rawConfig.batchSize, DEFAULT_SCAN_BATCH_SIZE, 10);
    const timeframe = rawConfig.timeframe || 'default';
    const granularity = timeframe === 'default' ? tradeEngine.options?.candleInterval || 60 : timeframe;
    const state = ensureScannerState(tradeEngine);

    if (shouldReleaseScannerLock(tradeEngine) || isScannerLockStale(tradeEngine, state)) {
        releaseScannerLock(state);
        tradeEngine._advancedMarketScannerWake = null;
    } else if (state.lockedSymbol && rawConfig.sleepDuringTrade !== false) {
        return getLockedScanResult(state);
    } else if (hasActiveBollingerCycle(tradeEngine) && state.bestSymbol && rawConfig.sleepDuringTrade !== false) {
        state.cyclePhase = 'trading';
        return getLockedScanResult(state);
    }

    const symbols = (await getAdvancedMarketGroupSymbols(group)).slice(0, maxMarkets);

    state.cyclePhase = 'scanning';
    state.lastGroup = group;
    state.lastQuality = rawConfig.quality || 'strongest_movement';
    state.scannedAt = Date.now();
    state.errors = [];

    const marketEntries = await runInBatches(symbols, batchSize, async market => {
        try {
            return await scoreQualityMarket(market, rawConfig, historyCount, granularity);
        } catch (error) {
            const reason = `${market.symbol}: ${error?.message || 'quality scan unavailable'}`;
            state.errors.push(reason);
            return {
                ...market,
                prices: [],
                digits: [],
                rfTicks: [],
                lastEpoch: 0,
                matched: false,
                movementScore: 0,
                quality: rawConfig.quality || 'strongest_movement',
                qualityReason: reason,
                qualityScore: 0,
                historyCount: 0,
            };
        }
    });

    state.markets = {
        ...(state.markets || {}),
        ...marketEntries.reduce((accumulator, market) => {
            accumulator[market.symbol] = {
                ...(state.markets?.[market.symbol] || {}),
                ...market,
            };
            return accumulator;
        }, {}),
    };

    const matchedMarkets = marketEntries.filter(market => market.matched && market.historyCount > 1);
    const best = matchedMarkets.sort((first, second) => {
        if (second.qualityScore !== first.qualityScore) {
            return second.qualityScore - first.qualityScore;
        }

        return second.lastEpoch - first.lastEpoch;
    })[0];

    state.matchedCount = matchedMarkets.length;

    if (best) {
        lockBestMarket(state, best);
    } else {
        state.bestSymbol = '';
        state.bestDisplayName = '';
        state.bestReason = `${ADVANCED_MARKET_GROUPS[group] || group}: no market matched the selected quality`;
        state.bestScore = 0;
        state.bestStrategy = '';
        state.cyclePhase = 'scanning';
    }

    return {
        scanned: marketEntries.length,
        matched: matchedMarkets.length,
        bestSymbol: state.bestSymbol,
        bestDisplayName: state.bestDisplayName,
        bestReason: state.bestReason,
        bestScore: state.bestScore,
        errors: state.errors.length,
    };
};

const advancedScanBollingerBreakoutMarkets = async (tradeEngine, rawConfig = {}, direction = 'rise') => {
    const group = rawConfig.group || 'continuous_indices';
    const maxMarkets = normalizePositiveInt(rawConfig.maxMarkets, DEFAULT_SCAN_LIMIT, MAX_SCAN_LIMIT);
    const period = normalizePositiveInt(rawConfig.period, 10, 200);
    const deviation = Number.isFinite(Number(rawConfig.deviation)) ? Number(rawConfig.deviation) : 0.9;
    const shift = Math.max(0, Math.floor(Number(rawConfig.shift) || 0));
    const timeframe = rawConfig.timeframe || 'default';
    const granularity = timeframe === 'default' ? tradeEngine.options?.candleInterval || 60 : timeframe;
    const candleCount = Math.max(DEFAULT_CANDLE_COUNT, period + shift + 10);
    const state = ensureScannerState(tradeEngine);
    const isRise = direction !== 'fall';
    const strategyName = isRise ? 'bollinger_rise_breakout' : 'bollinger_fall_breakout';

    if (hasActiveBollingerCycle(tradeEngine) && state.bestSymbol) {
        return {
            scanned: 0,
            matched: state.bestStrategy === strategyName ? 1 : 0,
            bestSymbol: state.bestSymbol,
            bestDisplayName: state.bestDisplayName,
            errors: 0,
            sleeping: true,
        };
    }

    const symbols = (await getAdvancedMarketGroupSymbols(group)).slice(0, maxMarkets);

    state.lastGroup = group;
    state.scannedAt = Date.now();
    state.errors = [];

    const marketEntries = await Promise.all(
        symbols.map(async market => {
            try {
                const candles = await fetchCandleHistory({
                    symbol: market.symbol,
                    count: candleCount,
                    granularity,
                });
                const bands = calculateBollingerAt(candles, {
                    applyTo: rawConfig.applyTo || 'close',
                    deviation,
                    period,
                    shift,
                });
                const breakoutConfirmed = Boolean(
                    bands && (isRise ? bands.price > bands.upper : bands.price < bands.lower)
                );
                const breakoutDistance = breakoutConfirmed
                    ? Math.abs(bands.price - (isRise ? bands.upper : bands.lower))
                    : 0;
                const priorClose = Number(candles[candles.length - 3 - shift]?.close);
                const momentumScore =
                    breakoutConfirmed && Number.isFinite(priorClose)
                        ? Math.max(0, isRise ? bands.price - priorClose : priorClose - bands.price)
                        : 0;

                return {
                    ...market,
                    candles,
                    historyCount: candles.length,
                    bollingerRiseConfirmed: isRise ? breakoutConfirmed : false,
                    bollingerFallConfirmed: isRise ? false : breakoutConfirmed,
                    breakoutDistance,
                    movementScore: breakoutDistance + momentumScore,
                    lastEpoch: Number(bands?.targetCandle?.epoch) || 0,
                };
            } catch (error) {
                state.errors.push(`${market.symbol}: ${error?.message || 'candle history unavailable'}`);
                return {
                    ...market,
                    candles: [],
                    historyCount: 0,
                    bollingerRiseConfirmed: false,
                    bollingerFallConfirmed: false,
                    breakoutDistance: 0,
                    movementScore: 0,
                    lastEpoch: 0,
                };
            }
        })
    );

    state.markets = {
        ...(state.markets || {}),
        ...marketEntries.reduce((accumulator, market) => {
            accumulator[market.symbol] = {
                ...(state.markets?.[market.symbol] || {}),
                ...market,
            };
            return accumulator;
        }, {}),
    };

    const best = marketEntries
        .filter(market => (isRise ? market.bollingerRiseConfirmed : market.bollingerFallConfirmed))
        .sort((first, second) => {
            if (second.movementScore !== first.movementScore) {
                return second.movementScore - first.movementScore;
            }

            return second.lastEpoch - first.lastEpoch;
        })[0];

    state.bestSymbol = best?.symbol || '';
    state.bestDisplayName = best?.displayName || state.bestSymbol;
    state.bestStrategy = best ? strategyName : '';

    return {
        scanned: marketEntries.length,
        matched: marketEntries.filter(market =>
            isRise ? market.bollingerRiseConfirmed : market.bollingerFallConfirmed
        ).length,
        bestSymbol: state.bestSymbol,
        bestDisplayName: state.bestDisplayName,
        errors: state.errors.length,
    };
};

export const advancedScanBollingerRiseMarkets = (tradeEngine, rawConfig = {}) =>
    advancedScanBollingerBreakoutMarkets(tradeEngine, rawConfig, 'rise');

export const advancedScanBollingerFallMarkets = (tradeEngine, rawConfig = {}) =>
    advancedScanBollingerBreakoutMarkets(tradeEngine, rawConfig, 'fall');

export const advancedScanIndependentDualHedgeMarkets = async (tradeEngine, rawConfig = {}) => {
    const group = rawConfig.group || 'continuous_indices';
    const maxMarkets = normalizePositiveInt(rawConfig.maxMarkets, MAX_SCAN_LIMIT, MAX_SCAN_LIMIT);
    const historyCount = normalizePositiveInt(rawConfig.historyCount, DEFAULT_QUALITY_HISTORY_COUNT, MAX_HISTORY_COUNT);
    const batchSize = normalizePositiveInt(rawConfig.batchSize, DEFAULT_SCAN_BATCH_SIZE, 10);
    const period = normalizePositiveInt(rawConfig.period, 10, 200);
    const fastMaPeriod = normalizePositiveInt(rawConfig.fastMaPeriod, 14, 300);
    const slowMaPeriod = normalizePositiveInt(rawConfig.slowMaPeriod, 50, 500);
    const deviation = Number.isFinite(Number(rawConfig.deviation)) ? Number(rawConfig.deviation) : 0.9;
    const shift = Math.max(0, Math.floor(Number(rawConfig.shift) || 0));
    const timeframe = rawConfig.timeframe || 'default';
    const granularity = timeframe === 'default' ? tradeEngine.options?.candleInterval || 60 : timeframe;
    const candleCount = Math.max(DEFAULT_CANDLE_COUNT, historyCount, slowMaPeriod + period + shift + 10);
    const state = ensureScannerState(tradeEngine);

    if (shouldReleaseScannerLock(tradeEngine) || isScannerLockStale(tradeEngine, state)) {
        releaseScannerLock(state);
        tradeEngine._advancedMarketScannerWake = null;
    } else if (state.lockedSymbol && rawConfig.sleepDuringTrade !== false) {
        return getLockedScanResult(state);
    }

    const symbols = (await getAdvancedMarketGroupSymbols(group)).slice(0, maxMarkets);
    const bollingerConfig = {
        applyTo: rawConfig.applyTo || 'close',
        deviation,
        period,
        shift,
    };

    state.cyclePhase = 'scanning_independent_dual_hedge';
    state.lastGroup = group;
    state.lastQuality = 'independent_dual_hedge';
    state.scannedAt = Date.now();
    state.errors = [];

    const marketEntries = await runInBatches(symbols, batchSize, async market => {
        try {
            const candles = await fetchCandleHistory({
                symbol: market.symbol,
                count: candleCount,
                granularity,
            });
            const bands = calculateBollingerAt(candles, bollingerConfig);
            const fastMa = calculateSimpleMa(candles, fastMaPeriod, rawConfig.applyTo || 'close', shift);
            const slowMa = calculateSimpleMa(candles, slowMaPeriod, rawConfig.applyTo || 'close', shift);
            const isUptrend = Number.isFinite(fastMa) && Number.isFinite(slowMa) && fastMa > slowMa;
            const isDowntrend = Number.isFinite(fastMa) && Number.isFinite(slowMa) && fastMa < slowMa;
            const riseBreakout = isBreakoutCandle(bands, true);
            const fallBreakout = isBreakoutCandle(bands, false);
            const riseMatched = isUptrend && riseBreakout;
            const fallMatched = isDowntrend && fallBreakout;
            const riseFollowThrough = riseMatched ? getBollingerFollowThroughCount(candles, bollingerConfig, true) : 0;
            const fallFollowThrough = fallMatched ? getBollingerFollowThroughCount(candles, bollingerConfig, false) : 0;
            const breakoutDistance = riseMatched
                ? Math.abs(bands.price - bands.upper)
                : fallMatched
                  ? Math.abs(bands.price - bands.lower)
                  : 0;
            const score =
                breakoutDistance +
                Math.abs(Number(fastMa || 0) - Number(slowMa || 0)) +
                Math.max(riseFollowThrough, fallFollowThrough) * 10;
            const direction = riseMatched ? 'uptrend' : fallMatched ? 'downtrend' : '';
            const reason = direction
                ? `${market.displayName}: ${direction}, MA${fastMaPeriod} ${
                      direction === 'uptrend' ? '>' : '<'
                  } MA${slowMaPeriod}, confirmed Bollinger ${
                      direction === 'uptrend' ? 'upper' : 'lower'
                  } close, follow-through ${Math.max(riseFollowThrough, fallFollowThrough)}, score ${score.toFixed(5)}`
                : `${market.displayName}: waiting for MA${fastMaPeriod}/MA${slowMaPeriod} + Bollinger close`;

            return {
                ...market,
                candles,
                historyCount: candles.length,
                matched: Boolean(direction),
                movementScore: score,
                lastEpoch: Number(bands?.targetCandle?.epoch) || 0,
                quality: direction ? `independent_dual_hedge_${direction}` : 'independent_dual_hedge',
                qualityReason: reason,
                qualityScore: score,
                independentDualHedgeTrend: direction,
            };
        } catch (error) {
            const reason = `${market.symbol}: ${error?.message || 'independent dual hedge scan unavailable'}`;
            state.errors.push(reason);
            return {
                ...market,
                candles: [],
                historyCount: 0,
                matched: false,
                movementScore: 0,
                lastEpoch: 0,
                quality: 'independent_dual_hedge',
                qualityReason: reason,
                qualityScore: 0,
                independentDualHedgeTrend: '',
            };
        }
    });

    state.markets = {
        ...(state.markets || {}),
        ...marketEntries.reduce((accumulator, market) => {
            accumulator[market.symbol] = {
                ...(state.markets?.[market.symbol] || {}),
                ...market,
            };
            return accumulator;
        }, {}),
    };

    const matchedMarkets = marketEntries.filter(market => market.matched);
    const best = matchedMarkets.sort((first, second) => {
        if (second.qualityScore !== first.qualityScore) {
            return second.qualityScore - first.qualityScore;
        }

        return second.lastEpoch - first.lastEpoch;
    })[0];

    state.matchedCount = matchedMarkets.length;

    if (best) {
        lockBestMarket(state, best);
        state.bestTrend = best.independentDualHedgeTrend || '';
    } else {
        releaseScannerLock(state);
        state.bestReason = `${ADVANCED_MARKET_GROUPS[group] || group}: no independent dual-hedge market qualified yet`;
        state.bestTrend = '';
    }

    return {
        scanned: marketEntries.length,
        matched: matchedMarkets.length,
        bestSymbol: state.bestSymbol,
        bestDisplayName: state.bestDisplayName,
        bestReason: state.bestReason,
        bestScore: state.bestScore,
        bestTrend: state.bestTrend,
        errors: state.errors.length,
    };
};

const getMarketState = (tradeEngine, symbol) => {
    const state = ensureScannerState(tradeEngine);
    const marketSymbol = symbol || state.bestSymbol;
    return marketSymbol ? state.markets[marketSymbol] : null;
};

export const getAdvancedBestMarketSymbol = tradeEngine => ensureScannerState(tradeEngine).bestSymbol || '';

export const getAdvancedBestMarketName = tradeEngine => ensureScannerState(tradeEngine).bestDisplayName || '';

export const getAdvancedBestMarketFound = tradeEngine => Boolean(ensureScannerState(tradeEngine).bestSymbol);

export const getAdvancedBestMarketScore = tradeEngine => ensureScannerState(tradeEngine).bestScore || 0;

export const getAdvancedBestMarketReason = tradeEngine => ensureScannerState(tradeEngine).bestReason || '';

export const getAdvancedBestMarketStrategy = tradeEngine => ensureScannerState(tradeEngine).bestStrategy || '';

export const getAdvancedBestMarketTrend = tradeEngine => ensureScannerState(tradeEngine).bestTrend || '';

export const getAdvancedScanSummary = tradeEngine => {
    const state = ensureScannerState(tradeEngine);
    const marketCount = Object.keys(state.markets || {}).length;
    const groupName = ADVANCED_MARKET_GROUPS[state.lastGroup] || state.lastGroup || 'Markets';

    if (state.lockedSymbol) {
        return `${groupName}: locked ${state.lockedDisplayName || state.lockedSymbol}, scanner sleeping`;
    }

    if (!marketCount) {
        return `${groupName}: no scanned markets yet`;
    }

    return `${groupName}: scanned ${marketCount}, matched ${state.matchedCount || 0}, best ${
        state.bestDisplayName || state.bestSymbol || 'none'
    }`;
};

export const getAdvancedQualityScanDetails = tradeEngine => {
    const state = ensureScannerState(tradeEngine);
    const summary = getAdvancedScanSummary(tradeEngine);
    const reason = state.bestReason || 'No quality reason yet';

    return `${summary}. ${reason}`;
};

export const getAdvancedLatestRfTicks = (tradeEngine, count, symbol = '') => {
    const limit = normalizePositiveInt(count, 20, MAX_HISTORY_COUNT);
    const market = getMarketState(tradeEngine, symbol);

    return (market?.rfTicks || []).slice(-limit).join(' ');
};

export const getAdvancedLatestDigits = (tradeEngine, count, symbol = '') => {
    const limit = normalizePositiveInt(count, 20, MAX_HISTORY_COUNT);
    const market = getMarketState(tradeEngine, symbol);
    const marketSymbol = symbol || ensureScannerState(tradeEngine).bestSymbol;

    if (!symbol && marketSymbol && marketSymbol === tradeEngine?.symbol && tradeEngine.getCachedLastDigitList) {
        const activeDigits = tradeEngine.getCachedLastDigitList().slice(-limit);

        if (activeDigits.length > 1) {
            return activeDigits.join(' ');
        }
    }

    const liveDigits = getCachedDigitsForSymbol(tradeEngine, marketSymbol, market?.pipSize || 2);

    if (liveDigits.length > 1) {
        return liveDigits.slice(-limit).join(' ');
    }

    if (marketSymbol) {
        return '';
    }

    return (market?.digits || []).slice(-limit).join(' ');
};

export const switchToAdvancedMarket = (tradeEngine, symbol) => {
    const marketSymbol = symbol || getAdvancedBestMarketSymbol(tradeEngine);

    if (!marketSymbol) {
        return false;
    }

    tradeEngine.init(api_base.token, {
        ...tradeEngine.options,
        symbol: marketSymbol,
        contractTypes: tradeEngine.options?.contractTypes || window.BinaryBotPrivateContractTypes || [],
        candleInterval: tradeEngine.options?.candleInterval || window.BinaryBotPrivateCandleInterval || 'FALSE',
        shouldRestartOnError:
            tradeEngine.options?.shouldRestartOnError || window.BinaryBotPrivateRestartOnError || false,
        timeMachineEnabled: tradeEngine.options?.timeMachineEnabled || window.BinaryBotPrivateTimeMachine || false,
        fastTickExecutionEnabled:
            tradeEngine.options?.fastTickExecutionEnabled || window.BinaryBotPrivateFastTickExecutionEnabled || false,
    });

    if (tradeEngine.tradeOptions) {
        tradeEngine.tradeOptions = {
            ...tradeEngine.tradeOptions,
            symbol: marketSymbol,
        };
    }

    return true;
};

export const switchToAdvancedBestMarket = tradeEngine =>
    switchToAdvancedMarket(tradeEngine, getAdvancedBestMarketSymbol(tradeEngine));

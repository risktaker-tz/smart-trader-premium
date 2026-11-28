import { LogTypes } from '../../../constants/messages';
import { api_base } from '../../api/api-base';
import { observer as globalObserver } from '../../../utils/observer';
import { contractStatus, info, log, notify } from '../utils/broadcast';
import { getAdvancedMarketGroupSymbols } from '../utils/advanced-market-scanner';
import { doUntilDone, getUUID, recoverFromError, tradeOptionToBuy, getOppositeContractType } from '../utils/helpers';
import {
    applyCustomHedgeLegTradeOptions,
    resolveLosingHedgeDirectionChange,
    resolveRankedDigitMatch,
} from '../utils/prediction-hedge-runtime';
import { purchaseSuccessful } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';

let delayIndex = 0;
let purchase_reference;
export const CONTINUITY_PURCHASE_ERROR_CODES = [
    'PriceMoved',
    'InvalidContractProposal',
    'ContractCreationFailure',
    'InvalidtoBuy',
    'BuyContractFailure',
];
const BOLLINGER_SCAN_CACHE_TTL_MS = 25000;
const BOLLINGER_SCAN_CACHE_LIMIT = 8;
const TOP_DOWN_ALIGNMENT_CACHE_TTL_MS = 10 * 60 * 1000;
const TOP_DOWN_ALIGNMENT_CACHE_LIMIT = 160;
const bollingerScanCache = new Map();
const topDownAlignmentCache = new Map();

const toNumber = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
};

const hasValue = value =>
    value !== undefined && value !== null && !(typeof value === 'object' && Object.keys(value).length === 0);

export const isContinuityPurchaseError = error => {
    const code = error?.error?.code || error?.code || error?.name || '';
    return CONTINUITY_PURCHASE_ERROR_CODES.includes(code);
};

const durationToMilliseconds = (duration, durationUnit, fallback = 10000) => {
    const value = Math.max(1, Math.floor(toNumber(duration, 1)));
    const unit = String(durationUnit || 't').toLowerCase();
    const multipliers = {
        s: 1000,
        m: 60 * 1000,
        h: 60 * 60 * 1000,
        d: 24 * 60 * 60 * 1000,
    };

    if (multipliers[unit]) {
        return value * multipliers[unit];
    }

    return fallback;
};

const formatDurationLabel = (duration, durationUnit) => {
    const value = Math.max(1, Math.floor(toNumber(duration, 1)));
    const unit = String(durationUnit || 't').toLowerCase();
    const labels = {
        d: value === 1 ? 'day' : 'days',
        h: value === 1 ? 'hour' : 'hours',
        m: value === 1 ? 'minute' : 'minutes',
        s: value === 1 ? 'second' : 'seconds',
        t: value === 1 ? 'tick' : 'ticks',
    };

    return `${value} ${labels[unit] || 'ticks'}`;
};

const getCoordinatedHedgeStartEpoch = (leadSeconds = 3) =>
    Math.floor(Date.now() / 1000) + Math.max(1, Math.floor(toNumber(leadSeconds, 3)));

const formatCandleMonitorInterval = seconds => {
    const value = Math.max(1, Math.floor(toNumber(seconds, 60)));

    if (value % 86400 === 0) return `${value / 86400}d`;
    if (value % 3600 === 0) return `${value / 3600}h`;
    if (value % 60 === 0) return `${value / 60}m`;
    return `${value}s`;
};

const getResolvedCurrency = tradeEngine =>
    tradeEngine?.tradeOptions?.currency ||
    tradeEngine?.accountInfo?.currency ||
    api_base.account_info?.currency ||
    api_base.account_info?.currency_type ||
    'USD';

const normalizePositiveInt = (value, fallback, max = 1000) => {
    const number = Math.floor(Number(value));
    if (!Number.isFinite(number) || number <= 0) {
        return fallback;
    }
    return Math.min(number, max);
};

const candleValue = (candle, applyTo = 'close') => {
    const key = ['open', 'high', 'low', 'close'].includes(applyTo) ? applyTo : 'close';
    return Number(candle?.[key]);
};

const calculateBollingerFromCandles = (candles, config) => {
    const period = normalizePositiveInt(config.period, 10, 200);
    const deviation = Number.isFinite(Number(config.deviation)) ? Number(config.deviation) : 0.9;
    const shift = Math.max(0, Math.floor(Number(config.shift) || 0));
    const targetIndex = candles.length - 2 - shift;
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
    const previousClose = Number(candles[targetIndex - 1]?.close);

    return {
        lower,
        middle,
        previousClose,
        price,
        targetCandle,
        upper,
    };
};

const getLastClosedCandle = candles => candles?.[Math.max(0, candles.length - 2)] || null;

const getCandleBias = candle => {
    const open = Number(candle?.open);
    const close = Number(candle?.close);

    if (!Number.isFinite(open) || !Number.isFinite(close)) {
        return '';
    }

    if (close > open) return 'rise';
    if (close < open) return 'fall';
    return 'neutral';
};

const fetchCandleHistory = async (symbol, granularity, count) => {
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

const getTopDownAlignment = async (market, config) => {
    if (!config.topDownEnabled || !market?.symbol) {
        return {
            rise: true,
            fall: true,
        };
    }

    const cacheKey = [
        market.symbol,
        config.bollingerPeriod,
        config.bollingerDeviation,
        config.bollingerShift,
        config.bollingerApplyTo,
    ].join('|');
    const cachedAlignment = topDownAlignmentCache.get(cacheKey);

    if (cachedAlignment && Date.now() - cachedAlignment.timestamp < TOP_DOWN_ALIGNMENT_CACHE_TTL_MS) {
        return cachedAlignment.result;
    }

    const period = normalizePositiveInt(config.bollingerPeriod, 10, 200);
    const shift = Math.max(0, Math.floor(Number(config.bollingerShift) || 0));
    const deviation = Number.isFinite(Number(config.bollingerDeviation)) ? Number(config.bollingerDeviation) : 0.9;
    const [dailyCandles, fourHourCandles, oneHourCandles] = await Promise.all([
        fetchCandleHistory(market.symbol, 86400, 4),
        fetchCandleHistory(market.symbol, 14400, 6),
        fetchCandleHistory(market.symbol, 3600, Math.max(60, period + shift + 10)),
    ]);
    const dailyBias = getCandleBias(getLastClosedCandle(dailyCandles));
    const fourHourBias = getCandleBias(getLastClosedCandle(fourHourCandles));
    const oneHourBands = calculateBollingerFromCandles(oneHourCandles, {
        applyTo: config.bollingerApplyTo || 'close',
        deviation,
        period,
        shift,
    });
    const oneHourPrice = Number(oneHourBands?.price);
    const oneHourUpper = Number(oneHourBands?.upper);
    const oneHourLower = Number(oneHourBands?.lower);
    const rise = dailyBias === 'rise' && fourHourBias === 'rise' && oneHourPrice > oneHourUpper;
    const fall = dailyBias === 'fall' && fourHourBias === 'fall' && oneHourPrice < oneHourLower;

    const result = {
        rise,
        fall,
    };

    topDownAlignmentCache.set(cacheKey, {
        result,
        timestamp: Date.now(),
    });

    while (topDownAlignmentCache.size > TOP_DOWN_ALIGNMENT_CACHE_LIMIT) {
        topDownAlignmentCache.delete(topDownAlignmentCache.keys().next().value);
    }

    return result;
};

const getCandleDirectionQuality = (candles, targetCandle, side) => {
    const targetEpoch = Number(targetCandle?.epoch) || 0;
    const targetIndex = candles.findIndex(candle => Number(candle?.epoch) === targetEpoch);
    const endIndex = targetIndex >= 0 ? targetIndex : candles.length - 2;
    const recentCandles = candles.slice(Math.max(0, endIndex - 5), endIndex + 1);

    if (!recentCandles.length) {
        return {
            directionalCount: 0,
            bodyScore: 0,
            consecutiveScore: 0,
        };
    }

    let directionalCount = 0;
    let bodyScore = 0;
    let consecutiveScore = 0;

    for (let index = recentCandles.length - 1; index >= 0; index -= 1) {
        const candle = recentCandles[index];
        const open = Number(candle?.open);
        const close = Number(candle?.close);
        const high = Number(candle?.high);
        const low = Number(candle?.low);

        if (![open, close, high, low].every(Number.isFinite)) {
            continue;
        }

        const range = Math.max(Math.abs(high - low), Number.EPSILON);
        const body = Math.abs(close - open);
        const bullish = close > open;
        const bearish = close < open;
        const matchesSide = side === 'rise' ? bullish : bearish;

        if (matchesSide) {
            directionalCount += 1;
            bodyScore += body / range;
            if (index === recentCandles.length - 1 - consecutiveScore) {
                consecutiveScore += 1;
            }
        } else if (index === recentCandles.length - 1 - consecutiveScore) {
            break;
        }
    }

    return {
        directionalCount,
        bodyScore,
        consecutiveScore,
    };
};

const getRiseFallSideFromContracts = (contractTypes = [], fallbackContractType = '') => {
    const types = Array.isArray(contractTypes) ? contractTypes.map(type => String(type).toUpperCase()) : [];
    const hasRise = types.includes('CALL');
    const hasFall = types.includes('PUT');

    if (hasRise && !hasFall) return 'rise';
    if (hasFall && !hasRise) return 'fall';
    if (hasRise && hasFall) return 'auto';

    const fallback = String(fallbackContractType || '').toUpperCase();
    if (fallback === 'PUT') return 'fall';
    if (fallback === 'CALL') return 'rise';

    return 'auto';
};

const getContractTypeFromSide = side => (side === 'fall' ? 'PUT' : 'CALL');

const getIndependentRecoveryLockedSide = recovery => {
    if (!recovery?.enabled || !recovery?.lockedMarkets) {
        return '';
    }

    const lockedKeys = Object.keys(recovery.lockedMarkets);
    const hasRiseLock = lockedKeys.some(key => String(key).toUpperCase().includes(':CALL'));
    const hasFallLock = lockedKeys.some(key => String(key).toUpperCase().includes(':PUT'));

    if (hasRiseLock && !hasFallLock) return 'rise';
    if (hasFallLock && !hasRiseLock) return 'fall';

    return '';
};

const getIndependentRecoveryLockForPosition = (recovery, contractType, index = 0) => {
    if (!recovery?.enabled || !recovery?.lockedMarkets) {
        return null;
    }

    const type = String(contractType || '').toUpperCase();
    const position = Math.max(0, Math.floor(Number(index) || 0)) + 1;
    const positionMarker = `:POSITION-${position}:`;

    const match = Object.entries(recovery.lockedMarkets).find(([key, lockedMarket]) => {
        const normalizedKey = String(key || '').toUpperCase();
        const lockedType = String(lockedMarket?.contractType || '').toUpperCase();
        return (
            lockedMarket?.symbol &&
            normalizedKey.includes(positionMarker) &&
            (normalizedKey.endsWith(`:${type}`) || lockedType === type)
        );
    });

    return match ? { key: match[0], ...match[1] } : null;
};

const getBollingerSideStrength = (markets, side, requestedCount = 1) => {
    const scoreKey = side === 'fall' ? 'fallScore' : 'riseScore';
    const qualityKey = side === 'fall' ? 'fallQuality' : 'riseQuality';
    const sorted = [...markets].sort((first, second) => Number(second[scoreKey] || 0) - Number(first[scoreKey] || 0));
    const topMarkets = sorted.slice(0, 5);

    if (!topMarkets.length) {
        return 0;
    }

    const topScore = Number(topMarkets[0]?.[scoreKey] || 0);
    const qualityBonus = topMarkets.reduce((total, market) => {
        const quality = market?.[qualityKey] || {};
        return (
            total +
            Number(quality.directionalCount || 0) * 0.5 +
            Number(quality.bodyScore || 0) +
            Number(quality.consecutiveScore || 0)
        );
    }, 0);
    const usableCount = Math.min(markets.length, Math.max(1, requestedCount));

    return usableCount * 10000 + topScore * 2 + qualityBonus + topMarkets.length * 0.25;
};

const getMarketName = market => market?.displayName || market?.name || market?.symbol || 'selected market';

const getCandidateSummary = (markets = [], side = 'rise', limit = 3) => {
    const scoreKey = side === 'fall' ? 'fallScore' : 'riseScore';
    return [...markets]
        .sort((first, second) => Number(second[scoreKey] || 0) - Number(first[scoreKey] || 0))
        .slice(0, limit)
        .map(getMarketName)
        .join(', ');
};

const getDirectionTone = side => (side === 'fall' ? 'downward' : 'upward');

const getRequestedMarketCount = config => {
    const maxMarketCount = Math.min(Math.max(1, Math.floor(Number(config?.maxMarketCount) || 20)), 30);
    return Math.min(Math.max(1, Math.floor(Number(config?.marketCount) || 2)), maxMarketCount);
};

const getMinutePhaseContext = scanContext => {
    const granularity = normalizePositiveInt(scanContext?.granularity, 60, 31536000);
    const totalPhases = Math.max(1, Math.ceil(granularity / 60));
    const phaseRemaining = Math.max(
        1,
        Math.min(totalPhases, Math.ceil(Number(scanContext?.secondsToNextCandle || 0) / 60))
    );
    const phaseNumber = Math.max(1, Math.min(totalPhases, totalPhases - phaseRemaining + 1));

    return {
        isFinalMinute: phaseRemaining <= 1,
        phaseNumber,
        phaseRemaining,
        totalPhases,
    };
};

const getMarketEvaluationPhaseLabel = phaseContext =>
    phaseContext.totalPhases > 1 ? `phase ${phaseContext.phaseNumber}/${phaseContext.totalPhases}` : 'now';

const getGranularityFromBollingerConfig = (tradeEngine, config) => {
    const timeframe = config.bollingerTimeframe || 'default';
    if (timeframe !== 'default') {
        return normalizePositiveInt(timeframe, 60, 31536000);
    }

    return normalizePositiveInt(tradeEngine.options?.candleInterval, 60, 31536000);
};

const getBollingerScanCacheKey = (markets, config, granularity) =>
    [
        markets
            .map(market => market.symbol)
            .filter(Boolean)
            .sort()
            .join(','),
        config.bollingerPeriod,
        config.bollingerDeviation,
        config.bollingerShift,
        config.bollingerApplyTo,
        config.topDownEnabled ? 'topdown' : 'standard',
        granularity,
    ].join('|');

const rememberBollingerScan = (key, result) => {
    bollingerScanCache.set(key, {
        result,
        timestamp: Date.now(),
    });

    while (bollingerScanCache.size > BOLLINGER_SCAN_CACHE_LIMIT) {
        bollingerScanCache.delete(bollingerScanCache.keys().next().value);
    }
};

const scanBollingerQualifiedMarkets = async (tradeEngine, markets, config) => {
    const period = normalizePositiveInt(config.bollingerPeriod, 10, 200);
    const shift = Math.max(0, Math.floor(Number(config.bollingerShift) || 0));
    const deviation = Number.isFinite(Number(config.bollingerDeviation)) ? Number(config.bollingerDeviation) : 0.9;
    const granularity = getGranularityFromBollingerConfig(tradeEngine, config);
    const candleCount = Math.max(60, period + shift + 10);
    const cacheKey = getBollingerScanCacheKey(markets, config, granularity);
    const cachedScan = bollingerScanCache.get(cacheKey);

    if (cachedScan && Date.now() - cachedScan.timestamp < BOLLINGER_SCAN_CACHE_TTL_MS) {
        return cachedScan.result;
    }

    const errors = [];
    const entries = [];

    for (let index = 0; index < markets.length; index += 8) {
        const batch = markets.slice(index, index + 8);
        const batchEntries = await Promise.all(
            batch.map(async market => {
                try {
                    const candles = await fetchCandleHistory(market.symbol, granularity, candleCount);
                    const bands = calculateBollingerFromCandles(candles, {
                        applyTo: config.bollingerApplyTo || 'close',
                        deviation,
                        period,
                        shift,
                    });

                    if (!bands) {
                        return {
                            ...market,
                            bollingerRiseConfirmed: false,
                            bollingerFallConfirmed: false,
                            riseScore: 0,
                            fallScore: 0,
                            lastEpoch: 0,
                        };
                    }

                    const topDownAlignment = await getTopDownAlignment(market, config);
                    const riseConfirmed = bands.price > bands.upper && topDownAlignment.rise;
                    const fallConfirmed = bands.price < bands.lower && topDownAlignment.fall;
                    const riseDistance = riseConfirmed ? Math.abs(bands.price - bands.upper) : 0;
                    const fallDistance = fallConfirmed ? Math.abs(bands.lower - bands.price) : 0;
                    const bandWidth = Math.max(Math.abs(bands.upper - bands.lower), Number.EPSILON);
                    const targetHigh = Number(bands.targetCandle?.high);
                    const targetLow = Number(bands.targetCandle?.low);
                    const rawCandleRange =
                        Number.isFinite(targetHigh) && Number.isFinite(targetLow)
                            ? Math.abs(targetHigh - targetLow)
                            : 0;
                    const candleRange = Math.max(rawCandleRange, bandWidth, Number.EPSILON);
                    const riseMomentum = Number.isFinite(bands.previousClose)
                        ? Math.max(0, bands.price - bands.previousClose)
                        : 0;
                    const fallMomentum = Number.isFinite(bands.previousClose)
                        ? Math.max(0, bands.previousClose - bands.price)
                        : 0;
                    const riseQuality = riseConfirmed
                        ? getCandleDirectionQuality(candles, bands.targetCandle, 'rise')
                        : { directionalCount: 0, bodyScore: 0, consecutiveScore: 0 };
                    const fallQuality = fallConfirmed
                        ? getCandleDirectionQuality(candles, bands.targetCandle, 'fall')
                        : { directionalCount: 0, bodyScore: 0, consecutiveScore: 0 };

                    return {
                        ...market,
                        topDownRiseAligned: topDownAlignment.rise,
                        topDownFallAligned: topDownAlignment.fall,
                        bollingerRiseConfirmed: riseConfirmed,
                        bollingerFallConfirmed: fallConfirmed,
                        riseScore:
                            (riseDistance / bandWidth) * 4 +
                            (riseMomentum / candleRange) * 2 +
                            riseQuality.directionalCount * 0.75 +
                            riseQuality.bodyScore * 2 +
                            riseQuality.consecutiveScore * 2.5,
                        fallScore:
                            (fallDistance / bandWidth) * 4 +
                            (fallMomentum / candleRange) * 2 +
                            fallQuality.directionalCount * 0.75 +
                            fallQuality.bodyScore * 2 +
                            fallQuality.consecutiveScore * 2.5,
                        riseQuality,
                        fallQuality,
                        lastEpoch: Number(bands.targetCandle?.epoch) || 0,
                    };
                } catch (error) {
                    errors.push(`${market.symbol}: ${error?.message || 'candle history unavailable'}`);
                    return {
                        ...market,
                        bollingerRiseConfirmed: false,
                        bollingerFallConfirmed: false,
                        riseScore: 0,
                        fallScore: 0,
                        lastEpoch: 0,
                    };
                }
            })
        );

        entries.push(...batchEntries);
    }

    const result = { entries, errors, granularity };
    rememberBollingerScan(cacheKey, result);

    return result;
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

const marketGroupMatches = (symbol, group) => {
    const text = normalizeSymbolText(symbol);
    const code = getSymbolCode(symbol);

    switch (group) {
        case 'continuous_indices':
            return (
                text.includes('continuous') ||
                text.includes('random_index') ||
                text.includes('volatility') ||
                /^r_\d+/i.test(code) ||
                /^1hz\d+v$/i.test(code)
            );
        case 'daily_reset_indices':
            return text.includes('daily') || text.includes('reset_index') || text.includes('daily_reset');
        case 'jump_indices':
            return text.includes('jump');
        case 'step_indices':
            return text.includes('step');
        default:
            return true;
    }
};

const getCandleValue = (candle, key = 'close') => {
    const value = Number(candle?.[key]);
    return Number.isFinite(value) ? value : Number(candle?.close);
};

const calculateBollingerBands = (candles, config, isRise) => {
    const period = Math.max(2, Math.min(200, Math.floor(Number(config?.period) || 10)));
    const deviation = Number.isFinite(Number(config?.deviation)) ? Number(config.deviation) : 0.9;
    const shift = Math.max(0, Math.floor(Number(config?.shift) || 0));
    const targetIndex = candles.length - 2 - shift;
    const startIndex = targetIndex - period + 1;

    if (startIndex < 0 || targetIndex < 0) {
        return null;
    }

    const values = candles
        .slice(startIndex, targetIndex + 1)
        .map(candle => getCandleValue(candle, config?.applyTo || 'close'))
        .filter(Number.isFinite);

    if (values.length < period) {
        return null;
    }

    const middle = values.reduce((total, value) => total + value, 0) / values.length;
    const variance = values.reduce((total, value) => total + (value - middle) ** 2, 0) / values.length;
    const standardDeviation = Math.sqrt(variance);
    const upper = middle + standardDeviation * deviation;
    const lower = middle - standardDeviation * deviation;
    const price = values[values.length - 1];
    const previousClose = Number(candles[targetIndex - 1]?.close);
    const breakoutDistance = isRise ? price - upper : lower - price;
    const momentum = Number.isFinite(previousClose) ? (isRise ? price - previousClose : previousClose - price) : 0;

    return {
        confirmed: isRise ? price > upper : price < lower,
        score: Math.max(0, breakoutDistance) + Math.max(0, momentum),
        targetEpoch: Number(candles[targetIndex]?.epoch) || 0,
    };
};

export default Engine =>
    class Purchase extends Engine {
        getHedgePairEvent() {
            return (
                this.hedgePairEvent || {
                    status: 'idle',
                    title: 'Hedge pair idle',
                    details: '',
                }
            );
        }

        consumeHedgePairEvent() {
            const event = this.getHedgePairEvent();
            this.hedgePairEvent = {
                status: 'idle',
                title: 'Hedge pair idle',
                details: '',
            };
            return event;
        }

        setHedgePairEvent(event) {
            this.hedgePairEvent = {
                status: event.status || 'idle',
                title: event.title || '',
                details: event.details || '',
            };
        }

        stopAfterFailedHedge() {
            contractStatus({
                id: 'contract.purchase_failed',
            });
            setTimeout(() => globalObserver.emit('bot.click_stop'), 0);
        }

        resetHedgeResult() {
            this.lastHedgeResult = null;
            this.activeHedgePair = null;
            this.setHedgePairEvent({
                status: 'idle',
                title: 'Hedge result reset',
                details: '',
            });
        }

        getHedgeResult() {
            return this.lastHedgeResult?.result || '';
        }

        isHedgeResult(result) {
            return this.getHedgeResult() === result;
        }

        isHedgeCompleted() {
            return Boolean(this.lastHedgeResult?.completed);
        }

        hasActiveSynchronizedPositions() {
            const contractIds = Array.isArray(this.activeHedgePair?.contractIds)
                ? this.activeHedgePair.contractIds
                : [];
            if (!contractIds.length) {
                return false;
            }

            const soldContracts = this.activeHedgePair?.soldContracts || {};
            return contractIds.some(contractId => !soldContracts[String(contractId)] && !soldContracts[contractId]);
        }

        waitForActiveSynchronizedPositions(details = 'Waiting for active positions to settle before next cycle.') {
            if (!this.hasActiveSynchronizedPositions()) {
                return false;
            }

            this.candleOpenWaitingForEntry = true;
            this.setHedgePairEvent({
                status: 'active_positions_waiting',
                title: 'Active positions settling',
                details,
            });
            notify('journal__text--info', details, {
                replace_key: 'active-positions-settlement-wait',
            });
            return true;
        }

        isHedgePartiallyPlaced() {
            return Boolean(this.lastHedgeResult?.partial);
        }

        getHedgeProfit() {
            return Number(this.lastHedgeResult?.profit || 0);
        }

        getHedgeLeg(side) {
            const normalizedSide = String(side || '').toLowerCase();
            return this.lastHedgeResult?.legs?.[normalizedSide] || null;
        }

        getHedgeLegProfit(side) {
            return Number(this.getHedgeLeg(side)?.profit || 0);
        }

        getHedgeLegResult(side) {
            return this.getHedgeLeg(side)?.result || '';
        }

        isHedgeLegResult(side, result) {
            return this.getHedgeLegResult(side) === result;
        }

        buyWithFastContractStream(request, beforeSubmit) {
            const send = payload => beforeSubmit ? api_base.api.send(payload, beforeSubmit) : api_base.api.send(payload);
            const should_subscribe_contract = Boolean(this.options?.fastTickExecutionEnabled);

            if (!should_subscribe_contract) {
                return send(request);
            }

            const fast_request = { ...request, subscribe: 1 };

            return send(fast_request).catch(error => {
                const error_text = `${error?.error?.code ?? ''} ${error?.error?.message ?? ''}`.toLowerCase();
                const is_subscribe_rejected =
                    error_text.includes('subscribe') || error_text.includes('unknown contract proposal');

                if (is_subscribe_rejected) {
                    return send(request);
                }

                throw error;
            });
        }

        getPurchaseRuntimeSessionId() {
            return Number(this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0) || 0;
        }

        isPurchaseRunCurrent(runtimeSessionId) {
            return (
                Number(runtimeSessionId) === this.getPurchaseRuntimeSessionId() &&
                !this.runtimeMonitorsStopped &&
                !this.$scope?.stopped &&
                !api_base.is_stopping
            );
        }

        isPurchaseRuntimeCurrent(runtimeSessionId) {
            // Fast-tick overlaps contracts: an open-contract update can legally
            // move the scope to DURING_PURCHASE while a buy response is in
            // flight, and a settlement sell can transiently park it on STOP
            // between cycles. Session currency — not the transient scope value
            // — decides whether a fast-tick response belongs to the live run.
            // Detaching a live response orphans the contract outside totals,
            // recovery state, and the strategy chain, which stalls the cycle
            // after a few trades. Normal mode keeps the strict scope contract.
            if (this.options?.fastTickExecutionEnabled) {
                return this.isPurchaseRunCurrent(runtimeSessionId);
            }
            return this.isPurchaseRunCurrent(runtimeSessionId) && this.store?.getState?.().scope === BEFORE_PURCHASE;
        }

        assertPurchaseRuntimeCurrent(runtimeSessionId) {
            if (this.isPurchaseRuntimeCurrent(runtimeSessionId)) return;

            const error = new Error('This purchase belongs to an inactive bot session.');
            error.code = 'RuntimeSessionExpired';
            throw error;
        }

        buyForRuntime(request, runtimeSessionId) {
            this.assertPurchaseRuntimeCurrent(runtimeSessionId);
            return this.buyWithFastContractStream(request);
        }

        recordLatePurchaseResponse(response, contractType, runtimeSessionId) {
            const buy = response?.buy || response;
            if (!buy?.contract_id) return response;

            contractStatus({
                id: 'contract.purchase_received',
                data: buy.transaction_id,
                buy,
            });
            this.detachedRuntimeContractIds = this.detachedRuntimeContractIds || new Set();
            this.detachedRuntimeContractIds.add(String(buy.contract_id));
            this.subscribeOpenContractSilently(buy.contract_id);
            log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
            this.logDefaultBotRuntime?.('late-purchase-response-isolated', {
                contract: contractType,
                contractId: buy.contract_id,
                purchaseRuntimeSessionId: runtimeSessionId,
            });
            return response;
        }

        subscribeOpenContractSilently(contractId) {
            if (!contractId) {
                return;
            }

            doUntilDone(() =>
                api_base.api.send({
                    proposal_open_contract: 1,
                    contract_id: contractId,
                    subscribe: 1,
                })
            )
                .then(response => {
                    // Track the server-side stream id so stop() can forget it;
                    // untracked streams kept flowing in the background after
                    // the bot stopped.
                    const subscriptionId = response?.subscription?.id;
                    if (subscriptionId) {
                        this.silentOpenContractStreamIds = this.silentOpenContractStreamIds || new Set();
                        this.silentOpenContractStreamIds.add(String(subscriptionId));
                    }
                    const contract = response?.proposal_open_contract;
                    if (contract?.contract_id) {
                        this.handleOpenContract?.(contract);
                    }
                })
                .catch(() => null);
        }

        createDirectHedgeBuyRequest({
            contractType,
            barrier,
            barrier2,
            amount,
            duration,
            durationUnit,
            selectedTick,
            dateStart,
            ignoreDateStart,
        }) {
            const tradeOption = this.tradeOptions;
            const parameters = {
                amount,
                basis: tradeOption.basis,
                contract_type: contractType,
                currency: tradeOption.currency,
                duration: duration || tradeOption.duration,
                duration_unit: durationUnit || tradeOption.duration_unit,
                symbol: tradeOption.symbol,
            };

            if (hasValue(barrier)) {
                parameters.barrier = String(barrier);
            }
            if (hasValue(barrier2)) {
                parameters.barrier2 = String(barrier2);
            }
            if (hasValue(selectedTick)) {
                parameters.selected_tick = String(selectedTick);
            }

            if (hasValue(tradeOption.app_markup_percentage)) {
                parameters.app_markup_percentage = tradeOption.app_markup_percentage;
            }
            if (hasValue(tradeOption.product_type)) {
                parameters.product_type = tradeOption.product_type;
            }
            if (!ignoreDateStart && hasValue(dateStart || tradeOption.date_start)) {
                parameters.date_start = dateStart || tradeOption.date_start;
            }
            if (hasValue(tradeOption.date_expiry)) {
                parameters.date_expiry = tradeOption.date_expiry;
            }

            return {
                buy: '1',
                price: amount,
                parameters,
            };
        }

        createHedgeLegBuyRequest({ contractType, barrier, amount }) {
            return this.createDirectHedgeBuyRequest({ contractType, barrier, amount });
        }

        normalizeHedgeLegStake(totalStake) {
            return Number(Math.max(0.35, totalStake / 2).toFixed(2));
        }

        isRetryableHedgeBuyError(result) {
            const code = result.error?.error?.code || result.error?.code || '';
            return ['PriceMoved', 'InvalidContractProposal'].includes(code);
        }

        buyHedgeLegOnce(label, request) {
            return this.buyWithFastContractStream(request)
                .then(response => ({ label, response }))
                .catch(error => ({ label, error }));
        }

        buyHedgePairTogether(legs, attempt = 1) {
            return Promise.all(legs.map(({ label, request }) => this.buyHedgeLegOnce(label, request))).then(results => {
                const successful = results.filter(result => result.response?.buy);
                const failed = results.filter(result => result.error || !result.response?.buy);
                const shouldRetryPair =
                    attempt < 3 &&
                    successful.length === 0 &&
                    failed.length === legs.length &&
                    failed.every(result => this.isRetryableHedgeBuyError(result));

                if (shouldRetryPair) {
                    return this.buyHedgePairTogether(legs, attempt + 1);
                }

                return results;
            });
        }

        normalizeHedgeDuration(value, fallback = this.tradeOptions.duration) {
            return Math.max(1, Math.floor(toNumber(value, fallback || 1)));
        }

        formatHedgeBarrierDetails({ barrier, barrier2, selectedTick }) {
            const details = [];

            if (hasValue(barrier)) {
                details.push(`barrier ${barrier}`);
            }
            if (hasValue(barrier2)) {
                details.push(`barrier2 ${barrier2}`);
            }
            if (hasValue(selectedTick)) {
                details.push(`selected tick ${selectedTick}`);
            }

            return details.length ? ` (${details.join(', ')})` : '';
        }

        purchaseDualContractHedge(rawConfig = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (this.isHedgePairExecuting) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Dual hedge blocked',
                    details: 'Another hedge pair is already executing.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            this.isHedgePairExecuting = true;

            const currency = this.tradeOptions.currency;
            const totalStake = Math.max(0, toNumber(rawConfig.totalStake, this.tradeOptions.amount));
            const legStake = this.normalizeHedgeLegStake(totalStake);
            const effectiveTotalStake = Number((legStake * 2).toFixed(2));
            const firstLeg = {
                label: rawConfig.labelA || rawConfig.contractTypeA || 'FIRST LEG',
                contractType: rawConfig.contractTypeA || 'CALL',
                barrier: rawConfig.barrierA,
                barrier2: rawConfig.barrier2A,
                selectedTick: rawConfig.selectedTickA,
                duration: this.normalizeHedgeDuration(rawConfig.durationA),
                durationUnit: rawConfig.durationUnitA || 't',
            };
            const secondLeg = {
                label: rawConfig.labelB || rawConfig.contractTypeB || 'SECOND LEG',
                contractType: rawConfig.contractTypeB || 'PUT',
                barrier: rawConfig.barrierB,
                barrier2: rawConfig.barrier2B,
                selectedTick: rawConfig.selectedTickB,
                duration: this.normalizeHedgeDuration(rawConfig.durationB),
                durationUnit: rawConfig.durationUnitB || 't',
            };

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;
            const coordinatedStartEpoch = getCoordinatedHedgeStartEpoch();

            const requests = [firstLeg, secondLeg].map(leg => ({
                label: leg.label,
                leg,
                request: this.createDirectHedgeBuyRequest({
                    contractType: leg.contractType,
                    barrier: leg.barrier,
                    barrier2: leg.barrier2,
                    selectedTick: leg.selectedTick,
                    amount: legStake,
                    duration: leg.duration,
                    durationUnit: leg.durationUnit,
                    dateStart: coordinatedStartEpoch,
                }),
            }));

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTotalStake,
            });

            return this.buyHedgePairTogether(requests)
                .then(results => {
                    const successful = results.filter(result => result.response?.buy);
                    const failed = results.filter(result => result.error || !result.response?.buy);

                    successful.forEach(result => {
                        const { buy } = result.response;
                        const sourceLeg = requests.find(request => request.label === result.label)?.leg || {};

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => null);
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type: sourceLeg.contractType || result.label,
                            buy_price: buy.buy_price,
                        });
                    });

                    if (successful.length) {
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.contractId = this.bulkContractIds[this.bulkContractIds.length - 1];
                    }

                    const legSummary = requests
                        .map(({ leg }) => {
                            const barrierDetails = this.formatHedgeBarrierDetails(leg);
                            return `${leg.label}: ${leg.contractType}${barrierDetails}, ${leg.duration}${leg.durationUnit}`;
                        })
                        .join(' + ');

                    if (successful.length === 2) {
                        this.activeHedgePair = {
                            contractIds: [...this.bulkContractIds],
                            coordinatedStartEpoch,
                            soldContracts: {},
                            legs: {
                                first: { ...firstLeg, stake: legStake },
                                second: { ...secondLeg, stake: legStake },
                            },
                        };
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'success',
                            title: 'Dual hedge placed',
                            details: `${legSummary}, ${legStake.toFixed(2)} ${currency} each leg.`,
                        });
                    } else if (successful.length === 1) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'partial',
                            title: 'Dual hedge partially placed',
                            details: `${successful[0].label} leg placed, ${failed
                                .map(result => result.label)
                                .join(', ')} leg failed. Strategy paused for safety.`,
                        });
                    } else {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: false,
                            result: 'failed',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = [];
                        this.contractId = '';
                        this.setHedgePairEvent({
                            status: 'error',
                            title: 'Dual hedge failed',
                            details: failed
                                .map(result => result.error?.error?.message || result.error?.message || result.label)
                                .join(' | '),
                        });
                        this.stopAfterFailedHedge();
                    }

                    return this.getHedgePairEvent();
                })
                .finally(() => {
                    this.isHedgePairExecuting = false;
                });
        }

        purchaseIndependentRiseFallHedge(rawConfig = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (this.hedgeStrategyStopRequested) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Independent Rise/Fall hedge stopped',
                    details: 'The strategy stop condition has been reached. No new hedge will be placed.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            if (this.isHedgePairExecuting) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Independent Rise/Fall hedge blocked',
                    details: 'Another hedge pair is already executing.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            this.isHedgePairExecuting = true;

            const currency = this.tradeOptions.currency;
            const riseStake = Number(
                Math.max(0.35, toNumber(rawConfig.riseStake, this.tradeOptions.amount)).toFixed(2)
            );
            const fallStake = Number(
                Math.max(0.35, toNumber(rawConfig.fallStake, this.tradeOptions.amount)).toFixed(2)
            );
            const riseDuration = this.normalizeHedgeDuration(rawConfig.riseDuration, 1);
            const fallDuration = this.normalizeHedgeDuration(rawConfig.fallDuration, 1);
            const riseDurationUnit = rawConfig.riseDurationUnit || 't';
            const fallDurationUnit = rawConfig.fallDurationUnit || 't';
            const trend = rawConfig.trend === 'downtrend' ? 'downtrend' : 'uptrend';
            const effectiveTotalStake = Number((riseStake + fallStake).toFixed(2));

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;

            const riseLeg = {
                key: 'rise',
                label: 'RISE',
                contractType: 'CALL',
                stake: riseStake,
                duration: riseDuration,
                durationUnit: riseDurationUnit,
                trend,
            };
            const fallLeg = {
                key: 'fall',
                label: 'FALL',
                contractType: 'PUT',
                stake: fallStake,
                duration: fallDuration,
                durationUnit: fallDurationUnit,
                trend,
            };
            const orderedLegs = trend === 'downtrend' ? [fallLeg, riseLeg] : [riseLeg, fallLeg];
            const requests = orderedLegs.map(leg => ({
                label: leg.label,
                leg,
                request: this.createDirectHedgeBuyRequest({
                    contractType: leg.contractType,
                    amount: leg.stake,
                    duration: leg.duration,
                    durationUnit: leg.durationUnit,
                }),
            }));

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTotalStake,
            });

            return this.buyHedgePairTogether(requests)
                .then(results => {
                    const successful = results.filter(result => result.response?.buy);
                    const failed = results.filter(result => result.error || !result.response?.buy);

                    successful.forEach(result => {
                        const { buy } = result.response;
                        const sourceLeg = requests.find(request => request.label === result.label)?.leg || {};

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => null);
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type: sourceLeg.contractType || result.label,
                            buy_price: buy.buy_price,
                        });
                    });

                    if (successful.length) {
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.contractId = this.bulkContractIds[this.bulkContractIds.length - 1];
                    }

                    if (successful.length === 2) {
                        const legsByContractId = {};

                        successful.forEach(result => {
                            const sourceLeg = requests.find(request => request.label === result.label)?.leg;
                            if (sourceLeg) {
                                legsByContractId[result.response.buy.contract_id] = sourceLeg.key;
                            }
                        });

                        this.activeHedgePair = {
                            contractIds: [...this.bulkContractIds],
                            soldContracts: {},
                            legsByContractId,
                            legs: {
                                rise: { ...riseLeg },
                                fall: { ...fallLeg },
                            },
                        };
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'success',
                            title: 'Independent Rise/Fall hedge placed',
                            details: `${trend}: RISE ${riseDuration}${riseDurationUnit} @ ${riseStake.toFixed(
                                2
                            )} ${currency} + FALL ${fallDuration}${fallDurationUnit} @ ${fallStake.toFixed(2)} ${currency}.`,
                        });
                    } else if (successful.length === 1) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'partial',
                            title: 'Independent hedge partially placed',
                            details: `${successful[0].label} leg placed, ${failed
                                .map(result => result.label)
                                .join(', ')} leg failed. Strategy paused for safety.`,
                        });
                    } else {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: false,
                            result: 'failed',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = [];
                        this.contractId = '';
                        this.setHedgePairEvent({
                            status: 'error',
                            title: 'Independent Rise/Fall hedge failed',
                            details: failed
                                .map(result => result.error?.error?.message || result.error?.message || result.label)
                                .join(' | '),
                        });
                        this.stopAfterFailedHedge();
                    }

                    return this.getHedgePairEvent();
                })
                .finally(() => {
                    this.isHedgePairExecuting = false;
                });
        }

        purchaseIndependentEvenOddHedge(rawConfig = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (this.isHedgePairExecuting) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Independent Even/Odd hedge blocked',
                    details: 'Another hedge pair is already executing.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            this.isHedgePairExecuting = true;

            const currency = this.tradeOptions.currency;
            const evenStake = Number(
                Math.max(0.35, toNumber(rawConfig.evenStake, this.tradeOptions.amount)).toFixed(2)
            );
            const oddStake = Number(Math.max(0.35, toNumber(rawConfig.oddStake, this.tradeOptions.amount)).toFixed(2));
            const duration = this.normalizeHedgeDuration(rawConfig.duration, 1);
            const durationUnit = rawConfig.durationUnit || 't';
            const effectiveTotalStake = Number((evenStake + oddStake).toFixed(2));

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;

            const evenLeg = {
                key: 'even',
                label: 'EVEN',
                contractType: 'DIGITEVEN',
                stake: evenStake,
                duration,
                durationUnit,
            };
            const oddLeg = {
                key: 'odd',
                label: 'ODD',
                contractType: 'DIGITODD',
                stake: oddStake,
                duration,
                durationUnit,
            };
            const requests = [evenLeg, oddLeg].map(leg => ({
                label: leg.label,
                leg,
                request: this.createDirectHedgeBuyRequest({
                    contractType: leg.contractType,
                    amount: leg.stake,
                    duration: leg.duration,
                    durationUnit: leg.durationUnit,
                }),
            }));

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTotalStake,
            });

            return this.buyHedgePairTogether(requests)
                .then(results => {
                    const successful = results.filter(result => result.response?.buy);
                    const failed = results.filter(result => result.error || !result.response?.buy);

                    successful.forEach(result => {
                        const { buy } = result.response;
                        const sourceLeg = requests.find(request => request.label === result.label)?.leg || {};

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => null);
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type: sourceLeg.contractType || result.label,
                            buy_price: buy.buy_price,
                        });
                    });

                    if (successful.length) {
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.contractId = this.bulkContractIds[this.bulkContractIds.length - 1];
                    }

                    if (successful.length === 2) {
                        const legsByContractId = {};

                        successful.forEach(result => {
                            const sourceLeg = requests.find(request => request.label === result.label)?.leg;
                            if (sourceLeg) {
                                legsByContractId[result.response.buy.contract_id] = sourceLeg.key;
                            }
                        });

                        this.activeHedgePair = {
                            contractIds: [...this.bulkContractIds],
                            soldContracts: {},
                            legsByContractId,
                            legs: {
                                even: { ...evenLeg },
                                odd: { ...oddLeg },
                            },
                        };
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'success',
                            title: 'Independent Even/Odd hedge placed',
                            details: `EVEN ${duration}${durationUnit} @ ${evenStake.toFixed(
                                2
                            )} ${currency} + ODD ${duration}${durationUnit} @ ${oddStake.toFixed(2)} ${currency}.`,
                        });
                    } else if (successful.length === 1) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'partial',
                            title: 'Independent Even/Odd hedge partially placed',
                            details: `${successful[0].label} leg placed, ${failed
                                .map(result => result.label)
                                .join(', ')} leg failed. Strategy paused for safety.`,
                        });
                    } else {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: false,
                            result: 'failed',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = [];
                        this.contractId = '';
                        this.setHedgePairEvent({
                            status: 'error',
                            title: 'Independent Even/Odd hedge failed',
                            details: failed
                                .map(result => result.error?.error?.message || result.error?.message || result.label)
                                .join(' | '),
                        });
                        this.stopAfterFailedHedge();
                    }

                    return this.getHedgePairEvent();
                })
                .finally(() => {
                    this.isHedgePairExecuting = false;
                });
        }

        purchaseIndependentOverEvenHedge(rawConfig = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (this.waitForActiveSynchronizedPositions?.('Waiting for the active Over/Even hedge legs to settle.')) {
                return Promise.resolve(this.getHedgePairEvent());
            }

            if (this.isHedgePairExecuting) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Independent Over/Even hedge blocked',
                    details: 'Another hedge pair is already executing.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            this.isHedgePairExecuting = true;

            const currency = this.tradeOptions.currency;
            const normalizeContractType = (value, allowed, fallback) => {
                const contractType = String(value || fallback).toUpperCase();
                return allowed.includes(contractType) ? contractType : fallback;
            };
            const barrierContractType = normalizeContractType(
                rawConfig.barrierContractType || rawConfig.overContractType,
                ['DIGITOVER', 'DIGITUNDER'],
                'DIGITOVER'
            );
            const parityContractType = normalizeContractType(
                rawConfig.parityContractType || rawConfig.evenContractType,
                ['DIGITEVEN', 'DIGITODD'],
                'DIGITEVEN'
            );
            const overBarrier = Math.min(9, Math.max(0, Math.floor(toNumber(rawConfig.overBarrier, 0))));
            const barrierKey =
                this.normalizeIndependentPositionKey?.(barrierContractType, 0) || `${barrierContractType}_0`;
            const parityKey =
                this.normalizeIndependentPositionKey?.(parityContractType, 1) || `${parityContractType}_1`;
            const barrierStakeFallback =
                this.getIndependentPositionStake?.(barrierContractType, 0) || this.tradeOptions.amount;
            const parityStakeFallback =
                this.getIndependentPositionStake?.(parityContractType, 1) || this.tradeOptions.amount;
            const overStake = Number(Math.max(0.35, toNumber(rawConfig.overStake, barrierStakeFallback)).toFixed(2));
            const evenStake = Number(Math.max(0.35, toNumber(rawConfig.evenStake, parityStakeFallback)).toFixed(2));
            const overFactor = Math.max(0.01, toNumber(rawConfig.overFactor, 3));
            const evenFactor = Math.max(0.01, toNumber(rawConfig.evenFactor, 2));
            const duration = this.normalizeHedgeDuration(rawConfig.duration, 1);
            const durationUnit = rawConfig.durationUnit || 't';
            const effectiveTotalStake = Number((overStake + evenStake).toFixed(2));

            if (this.independentPositionRecovery?.enabled) {
                this.independentPositionRecovery.positionFactors =
                    this.independentPositionRecovery.positionFactors || {};
                this.independentPositionRecovery.positionFactors[barrierKey] = overFactor;
                this.independentPositionRecovery.positionFactors[parityKey] = evenFactor;
            }

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;

            const barrierLabel = `${barrierContractType === 'DIGITUNDER' ? 'UNDER' : 'OVER'} ${overBarrier}`;
            const parityLabel = parityContractType === 'DIGITODD' ? 'ODD' : 'EVEN';
            const barrierLeg = {
                key: barrierKey,
                alias: barrierContractType === 'DIGITUNDER' ? 'under' : 'over',
                label: barrierLabel,
                contractType: barrierContractType,
                barrier: overBarrier,
                stake: overStake,
                factor: overFactor,
                duration,
                durationUnit,
            };
            const parityLeg = {
                key: parityKey,
                alias: parityContractType === 'DIGITODD' ? 'odd' : 'even',
                label: parityLabel,
                contractType: parityContractType,
                stake: evenStake,
                factor: evenFactor,
                duration,
                durationUnit,
            };
            const requests = [barrierLeg, parityLeg].map(leg => ({
                label: leg.label,
                leg,
                request: this.createDirectHedgeBuyRequest({
                    contractType: leg.contractType,
                    barrier: leg.barrier,
                    amount: leg.stake,
                    duration: leg.duration,
                    durationUnit: leg.durationUnit,
                    ignoreDateStart: true,
                }),
            }));

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTotalStake,
            });

            return this.buyHedgePairTogether(requests)
                .then(results => {
                    const successful = results.filter(result => result.response?.buy);
                    const failed = results.filter(result => result.error || !result.response?.buy);

                    successful.forEach(result => {
                        const { buy } = result.response;
                        const sourceLeg = requests.find(request => request.label === result.label)?.leg || {};

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => null);
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type: sourceLeg.contractType || result.label,
                            buy_price: buy.buy_price,
                        });
                    });

                    if (successful.length) {
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.contractId = this.bulkContractIds[this.bulkContractIds.length - 1];
                    }

                    if (successful.length === 2) {
                        const legsByContractId = {};

                        successful.forEach(result => {
                            const sourceLeg = requests.find(request => request.label === result.label)?.leg;
                            if (sourceLeg) {
                                legsByContractId[result.response.buy.contract_id] = sourceLeg.key;
                            }
                        });

                        this.activeHedgePair = {
                            type: 'independent_over_even_hedge',
                            startedAt: Date.now(),
                            contractIds: [...this.bulkContractIds],
                            soldContracts: {},
                            legsByContractId,
                            legs: {
                                [barrierKey]: { ...barrierLeg },
                                [parityKey]: { ...parityLeg },
                            },
                        };
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'success',
                            title: 'Independent hybrid digit hedge placed',
                            details: `${barrierLabel} ${duration}${durationUnit} @ ${overStake.toFixed(
                                2
                            )} ${currency} x${overFactor} + ${parityLabel} ${duration}${durationUnit} @ ${evenStake.toFixed(
                                2
                            )} ${currency} x${evenFactor}.`,
                        });
                    } else if (successful.length === 1) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'partial',
                            title: 'Independent hybrid digit hedge partially placed',
                            details: `${successful[0].label} leg placed, ${failed
                                .map(result => result.label)
                                .join(', ')} leg failed. Strategy paused for safety.`,
                        });
                    } else {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: false,
                            result: 'failed',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = [];
                        this.contractId = '';
                        this.setHedgePairEvent({
                            status: 'error',
                            title: 'Independent hybrid digit hedge failed',
                            details: failed
                                .map(result => result.error?.error?.message || result.error?.message || result.label)
                                .join(' | '),
                        });
                        this.stopAfterFailedHedge();
                    }

                    return this.getHedgePairEvent();
                })
                .finally(() => {
                    this.isHedgePairExecuting = false;
                });
        }

        purchaseOverUnderHedge(rawConfig = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (this.isHedgePairExecuting) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Hedge pair blocked',
                    details: 'Another hedge pair is already executing.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            this.isHedgePairExecuting = true;

            const underBarrier = toNumber(rawConfig.underBarrier, 4);
            const overBarrier = toNumber(rawConfig.overBarrier, 5);
            const totalStake = Math.max(0, toNumber(rawConfig.totalStake, this.tradeOptions.amount));
            const currency = this.tradeOptions.currency;
            const hasCustomLegStakes = hasValue(rawConfig.underStake) || hasValue(rawConfig.overStake);
            const defaultLegStake = this.normalizeHedgeLegStake(totalStake);
            const underStake = hasCustomLegStakes
                ? this.normalizeHedgeLegStake(toNumber(rawConfig.underStake, defaultLegStake) * 2)
                : defaultLegStake;
            const overStake = hasCustomLegStakes
                ? this.normalizeHedgeLegStake(toNumber(rawConfig.overStake, defaultLegStake) * 2)
                : defaultLegStake;
            const effectiveTotalStake = Number((underStake + overStake).toFixed(2));

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;

            const underRequest = this.createHedgeLegBuyRequest({
                contractType: 'DIGITUNDER',
                barrier: underBarrier,
                amount: underStake,
            });
            const overRequest = this.createHedgeLegBuyRequest({
                contractType: 'DIGITOVER',
                barrier: overBarrier,
                amount: overStake,
            });

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTotalStake,
            });

            return this.buyHedgePairTogether([
                { label: 'UNDER', request: underRequest },
                { label: 'OVER', request: overRequest },
            ])
                .then(results => {
                    const successful = results.filter(result => result.response?.buy);
                    const failed = results.filter(result => result.error || !result.response?.buy);

                    successful.forEach(result => {
                        const { buy } = result.response;

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => null);
                        } else {
                            this.subscribeOpenContractSilently(buy.contract_id);
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type: result.label === 'UNDER' ? 'DIGITUNDER' : 'DIGITOVER',
                            buy_price: buy.buy_price,
                        });
                    });

                    if (successful.length) {
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.contractId = this.bulkContractIds[this.bulkContractIds.length - 1];
                    }

                    if (successful.length === 2) {
                        const legsByContractId = {};
                        successful.forEach(result => {
                            legsByContractId[result.response.buy.contract_id] =
                                result.label === 'UNDER' ? 'under' : 'over';
                        });
                        this.activeHedgePair = {
                            contractIds: [...this.bulkContractIds],
                            soldContracts: {},
                            legsByContractId,
                            legs: {
                                under: { barrier: underBarrier, stake: underStake },
                                over: { barrier: overBarrier, stake: overStake },
                            },
                        };
                        this.store.dispatch(purchaseSuccessful());
                        if (this.options?.fastTickExecutionEnabled) {
                            this.prepareFastTickNextPurchase?.();
                        }
                        this.setHedgePairEvent({
                            status: 'success',
                            title: 'Hedge pair placed',
                            details: `UNDER ${underBarrier} ${underStake.toFixed(2)} ${currency} + OVER ${overBarrier} ${overStake.toFixed(2)} ${currency}.`,
                        });
                    } else if (successful.length === 1) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.store.dispatch(purchaseSuccessful());
                        if (this.options?.fastTickExecutionEnabled) {
                            this.prepareFastTickNextPurchase?.();
                        }
                        this.setHedgePairEvent({
                            status: 'partial',
                            title: 'Hedge pair partially placed',
                            details: `${successful[0].label} leg placed, ${failed
                                .map(result => result.label)
                                .join(', ')} leg failed. Strategy paused for safety.`,
                        });
                    } else {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: false,
                            result: 'failed',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = [];
                        this.contractId = '';
                        this.setHedgePairEvent({
                            status: 'error',
                            title: 'Hedge pair failed',
                            details: failed
                                .map(result => result.error?.error?.message || result.error?.message || result.label)
                                .join(' | '),
                        });
                        this.stopAfterFailedHedge();
                    }

                    return this.getHedgePairEvent();
                })
                .finally(() => {
                    this.isHedgePairExecuting = false;
                });
        }

        purchaseDigitOverUnder(rawConfig = {}) {
            const requestedContractType = String(rawConfig.contractType || 'DIGITUNDER').toUpperCase();
            const contractType = requestedContractType === 'DIGITOVER' ? 'DIGITOVER' : 'DIGITUNDER';
            return this.purchaseSingleDigitContract(contractType, rawConfig);
        }

        purchaseSingleDigitContract(contractType, rawConfig, beforeSubmit) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) return Promise.resolve();

            const label = { DIGITOVER: 'OVER', DIGITUNDER: 'UNDER', DIGITDIFF: 'DIFFERS' }[contractType];
            if (!label) throw new RangeError('Unsupported digit contract.');
            const barrier = Math.max(
                0,
                Math.min(9, Math.floor(toNumber(rawConfig.barrier, contractType === 'DIGITOVER' ? 2 : 7)))
            );
            const amount = Number(Math.max(0.35, toNumber(rawConfig.stake, this.tradeOptions.amount)).toFixed(2));
            const currency = this.tradeOptions.currency;

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;

            const request = this.createDirectHedgeBuyRequest({
                contractType,
                barrier,
                amount,
            });

            contractStatus({
                id: 'contract.purchase_sent',
                data: amount,
            });

            const buyPromise = beforeSubmit
                ? Promise.resolve().then(() => this.buyWithFastContractStream(request, beforeSubmit))
                : this.buyWithFastContractStream(request);

            return buyPromise
                .then(response => {
                    const { buy } = response;

                    contractStatus({
                        id: 'contract.purchase_received',
                        data: buy.transaction_id,
                        buy,
                    });

                    if (!this.options?.fastTickExecutionEnabled) {
                        doUntilDone(() =>
                            api_base.api.send({
                                proposal_open_contract: 1,
                                contract_id: buy.contract_id,
                                subscribe: 1,
                            })
                        ).catch(() => null);
                    }

                    this.contractId = buy.contract_id;
                    this.bulkContractIds = [];
                    this.store.dispatch(purchaseSuccessful());

                    log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                    info({
                        accountID: this.accountInfo.loginid,
                        totalRuns: this.updateAndReturnTotalRuns(),
                        transaction_ids: { buy: buy.transaction_id },
                        contract_type: contractType,
                        buy_price: buy.buy_price,
                    });

                    this.setHedgePairEvent({
                        status: 'success',
                        title: `Digit ${label} ${barrier} placed`,
                        details: `${contractType} ${barrier} bought for ${amount.toFixed(2)} ${currency}.`,
                    });

                    return this.getHedgePairEvent();
                })
                .catch(error => {
                    if (beforeSubmit && error?.code === 'LeastDigitOrderStale') return { code: error.code };
                    this.setHedgePairEvent({
                        status: 'error',
                        ...(beforeSubmit && error?.code === 'LeastDigitOrderStale' ? { code: error.code } : {}),
                        title: `Digit ${label} ${barrier} failed`,
                        details: error?.error?.message || error?.message || 'Trade request failed.',
                    });

                    return this.getHedgePairEvent();
                });
        }

        purchaseDigitMatchHedge(rawConfig = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (this.isHedgePairExecuting) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Digit match hedge blocked',
                    details: 'Another hedge is already executing.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            const predictions = [
                ...new Set(
                    (rawConfig.predictions || [])
                        .map(prediction => Math.floor(toNumber(prediction, NaN)))
                        .filter(prediction => Number.isFinite(prediction) && prediction >= 0 && prediction <= 9)
                ),
            ].slice(0, 10);

            if (!predictions.length) {
                this.setHedgePairEvent({
                    status: 'error',
                    title: 'Digit match hedge failed',
                    details: 'No valid digit predictions were provided.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            this.isHedgePairExecuting = true;

            const currency = this.tradeOptions.currency;
            const legStake = Number(
                Math.max(0.35, toNumber(rawConfig.stakePerPrediction, this.tradeOptions.amount)).toFixed(2)
            );
            const duration = this.normalizeHedgeDuration(rawConfig.duration);
            const durationUnit = rawConfig.durationUnit || this.tradeOptions.duration_unit || 't';
            const effectiveTotalStake = Number((legStake * predictions.length).toFixed(2));

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;

            const requests = predictions.map(prediction => ({
                label: `MATCH ${prediction}`,
                leg: { contractType: 'DIGITMATCH', barrier: prediction, stake: legStake },
                request: this.createDirectHedgeBuyRequest({
                    contractType: 'DIGITMATCH',
                    barrier: prediction,
                    amount: legStake,
                    duration,
                    durationUnit,
                }),
            }));

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTotalStake,
            });

            return this.buyHedgePairTogether(requests)
                .then(results => {
                    const successful = results.filter(result => result.response?.buy);
                    const failed = results.filter(result => result.error || !result.response?.buy);

                    successful.forEach(result => {
                        const { buy } = result.response;
                        const sourceLeg = requests.find(request => request.label === result.label)?.leg || {};

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => null);
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type: 'DIGITMATCH',
                            buy_price: buy.buy_price,
                            barrier: sourceLeg.barrier,
                        });
                    });

                    if (successful.length) {
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.contractId = this.bulkContractIds[this.bulkContractIds.length - 1];
                    }

                    const predictionSummary = predictions.join(', ');

                    if (successful.length === predictions.length) {
                        this.activeHedgePair = {
                            contractIds: [...this.bulkContractIds],
                            soldContracts: {},
                            legs: Object.fromEntries(
                                predictions.map(prediction => [
                                    `match_${prediction}`,
                                    { contractType: 'DIGITMATCH', barrier: prediction, stake: legStake },
                                ])
                            ),
                        };
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'success',
                            title: 'Digit match hedge placed',
                            details: `MATCH ${predictionSummary}, ${legStake.toFixed(2)} ${currency} each prediction.`,
                        });
                    } else if (successful.length > 0) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'partial',
                            title: 'Digit match hedge partially placed',
                            details: `${successful.length}/${predictions.length} predictions placed. Strategy paused for safety.`,
                        });
                    } else {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: false,
                            result: 'failed',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = [];
                        this.contractId = '';
                        this.setHedgePairEvent({
                            status: 'error',
                            title: 'Digit match hedge failed',
                            details: failed
                                .map(result => result.error?.error?.message || result.error?.message || result.label)
                                .join(' | '),
                        });
                        this.stopAfterFailedHedge();
                    }

                    return this.getHedgePairEvent();
                })
                .finally(() => {
                    this.isHedgePairExecuting = false;
                });
        }

        purchaseOnlyRunsHedge(rawConfig = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            if (this.isHedgePairExecuting) {
                this.setHedgePairEvent({
                    status: 'blocked',
                    title: 'Only Ups/Downs hedge blocked',
                    details: 'Another hedge pair is already executing.',
                });
                return Promise.resolve(this.getHedgePairEvent());
            }

            this.isHedgePairExecuting = true;

            const durationTicks = Math.max(2, Math.floor(toNumber(rawConfig.durationTicks, 2)));
            const totalStake = Math.max(0, toNumber(rawConfig.totalStake, this.tradeOptions.amount));
            const currency = this.tradeOptions.currency;
            const legStake = this.normalizeHedgeLegStake(totalStake);
            const effectiveTotalStake = Number((legStake * 2).toFixed(2));

            this.accountInfo = api_base.account_info;
            this.token = api_base.token;
            this.isSold = false;

            const onlyUpsRequest = this.createDirectHedgeBuyRequest({
                contractType: 'RUNHIGH',
                amount: legStake,
                duration: durationTicks,
                durationUnit: 't',
            });
            const onlyDownsRequest = this.createDirectHedgeBuyRequest({
                contractType: 'RUNLOW',
                amount: legStake,
                duration: durationTicks,
                durationUnit: 't',
            });

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTotalStake,
            });

            return this.buyHedgePairTogether([
                { label: 'ONLY UPS', request: onlyUpsRequest },
                { label: 'ONLY DOWNS', request: onlyDownsRequest },
            ])
                .then(results => {
                    const successful = results.filter(result => result.response?.buy);
                    const failed = results.filter(result => result.error || !result.response?.buy);

                    successful.forEach(result => {
                        const { buy } = result.response;

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => null);
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type: result.label === 'ONLY UPS' ? 'RUNHIGH' : 'RUNLOW',
                            buy_price: buy.buy_price,
                        });
                    });

                    if (successful.length) {
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.contractId = this.bulkContractIds[this.bulkContractIds.length - 1];
                    }

                    if (successful.length === 2) {
                        this.activeHedgePair = {
                            contractIds: [...this.bulkContractIds],
                            soldContracts: {},
                            legs: {
                                onlyUps: { stake: legStake, durationTicks },
                                onlyDowns: { stake: legStake, durationTicks },
                            },
                        };
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'success',
                            title: 'Only Ups/Downs hedge placed',
                            details: `ONLY UPS + ONLY DOWNS, ${durationTicks} ticks, ${legStake.toFixed(
                                2
                            )} ${currency} each leg.`,
                        });
                    } else if (successful.length === 1) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = successful.map(result => result.response.buy.contract_id);
                        this.store.dispatch(purchaseSuccessful());
                        this.setHedgePairEvent({
                            status: 'partial',
                            title: 'Only Ups/Downs hedge partially placed',
                            details: `${successful[0].label} leg placed, ${failed
                                .map(result => result.label)
                                .join(', ')} leg failed. Strategy paused for safety.`,
                        });
                    } else {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: false,
                            result: 'failed',
                            profit: 0,
                        };
                        this.activeHedgePair = null;
                        this.bulkContractIds = [];
                        this.contractId = '';
                        this.setHedgePairEvent({
                            status: 'error',
                            title: 'Only Ups/Downs hedge failed',
                            details: failed
                                .map(result => result.error?.error?.message || result.error?.message || result.label)
                                .join(' | '),
                        });
                        this.stopAfterFailedHedge();
                    }

                    return this.getHedgePairEvent();
                })
                .finally(() => {
                    this.isHedgePairExecuting = false;
                });
        }

        purchaseDefaultStrategyActions(fallback_contract_type) {
            const pending = this.defaultBotStrategyPendingExecution;
            const actions =
                Array.isArray(pending?.actions) && pending.actions.length
                    ? pending.actions.map(action => ({ ...action }))
                    : [{ contract: fallback_contract_type }];
            const autoMarketPurchase = this.beginPredictionHedgeAutoMarketPurchase?.();
            const clearPending = () => {
                if (this.defaultBotStrategyPendingExecution === pending) {
                    this.defaultBotStrategyPendingExecution = null;
                }
            };

            this.logDefaultBotRuntime?.('strategy-purchase-dispatch', {
                actionCount: actions.length,
                contracts: actions.map(action => action.contract),
                pathId: pending?.pathId || '',
                symbol: autoMarketPurchase?.symbol || pending?.symbol || this.tradeOptions?.symbol || '',
            });

            return Promise.resolve(
                this.purchase(actions[0].contract || fallback_contract_type, {
                    autoMarketPurchase,
                    strategyAction: actions[0],
                    strategyExecution: pending,
                })
            ).finally(clearPending);
        }

        purchase(contract_type, runtime = {}) {
            // Prevent calling purchase twice
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            const runtimeSessionId = Number(runtime?.runtimeSessionId ?? this.getPurchaseRuntimeSessionId());
            if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) {
                this.logDefaultBotRuntime?.('stale-purchase-blocked', {
                    contract: contract_type,
                    purchaseRuntimeSessionId: runtimeSessionId,
                });
                return Promise.resolve();
            }

            this.prepareManagedStakeForPurchase?.();

            const autoMarketPurchase = runtime?.autoMarketPurchase || this.beginPredictionHedgeAutoMarketPurchase?.();
            const strategyAction = runtime?.strategyAction || null;
            const strategyExecution = runtime?.strategyExecution || null;
            const isNormalSinglePurchase =
                !this.options?.fastTickExecutionEnabled &&
                !autoMarketPurchase &&
                !strategyAction &&
                !this.predictionHedgeConfig?.enabled &&
                (!this.defaultBotExecutionConfig?.enabled ||
                    this.defaultBotExecutionConfig.predictionMode === 'normal');
            const normalOpenContractStream = isNormalSinglePurchase ? this.ensureOpenContractStream?.() : null;
            const effectiveTradeOptions = {
                ...this.tradeOptions,
                symbol:
                    autoMarketPurchase?.symbol ||
                    strategyExecution?.symbol ||
                    this.tradeOptions?.symbol ||
                    this.options?.symbol ||
                    this.symbol,
            };
            const executionAttempt = runtime?.executionAttempt ||
                this.beginPredictionHedgeExecutionAttempt?.(effectiveTradeOptions.symbol) || {
                    accepted: true,
                    controlled: false,
                };
            if (executionAttempt.controlled && !executionAttempt.accepted) {
                this.logDefaultBotRuntime?.('purchase-blocked-by-execution-state', {
                    contract: contract_type,
                    symbol: effectiveTradeOptions.symbol,
                });
                if (autoMarketPurchase) this.completePredictionHedgeAutoMarketPurchase?.('execution-state-blocked');
                return Promise.resolve();
            }
            if (strategyAction && strategyAction.prediction !== undefined) {
                effectiveTradeOptions.prediction = strategyAction.prediction;
            }
            const finishAutoMarketPurchase = promise =>
                autoMarketPurchase
                    ? Promise.resolve(promise).finally(() => {
                          if (this.isPurchaseRunCurrent(runtimeSessionId)) {
                              this.completePredictionHedgeAutoMarketPurchase?.('single-purchase-request-finished');
                          }
                      })
                    : promise;
            const finishPurchase = promise =>
                Promise.resolve(finishAutoMarketPurchase(promise)).catch(error => {
                    this.releasePredictionHedgeExecutionAttempt?.(executionAttempt, 'purchase-failed');
                    throw error;
                });

            this.logDefaultBotRuntime?.('purchase-dispatch', {
                contract: contract_type,
                route: autoMarketPurchase ? 'auto-market-direct' : strategyAction ? 'strategy-direct' : 'legacy',
                symbol: effectiveTradeOptions.symbol,
            });

            // Change Direction button: swap to opposite direction if user toggled it
            if (window.BinaryBotDirectionReversed) {
                const opposite = getOppositeContractType(contract_type);
                if (opposite !== contract_type) {
                    contract_type = opposite;
                }
            }

            let copyContractParameters = null;
            const onSuccess = response => {
                if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) {
                    return this.recordLatePurchaseResponse(response, contract_type, runtimeSessionId);
                }
                // Don't unnecessarily send a forget request for a purchased contract.
                const { buy } = response;

                contractStatus({
                    id: 'contract.purchase_received',
                    data: buy.transaction_id,
                    buy,
                });

                // Fast tick can start another contract before the previous one settles, so keep every active id tracked.
                this.contractId = buy.contract_id;
                if (this.options?.fastTickExecutionEnabled) {
                    this.bulkContractIds = Array.isArray(this.bulkContractIds) ? this.bulkContractIds : [];
                    if (!this.bulkContractIds.some(contract_id => String(contract_id) === String(buy.contract_id))) {
                        this.bulkContractIds.push(buy.contract_id);
                    }
                } else {
                    this.bulkContractIds = [];
                }
                this.store.dispatch(purchaseSuccessful());
                this.markPredictionHedgeExecutionAwaitingSettlement?.(executionAttempt);
                if (strategyExecution) {
                    this.registerDefaultBotStrategyContract?.(buy.contract_id, strategyExecution);
                }
                if (this.options?.fastTickExecutionEnabled) {
                    this.prepareFastTickNextPurchase?.();
                }

                if (normalOpenContractStream) {
                    Promise.resolve(normalOpenContractStream).then(isActive => {
                        if (!isActive && this.isPurchaseRunCurrent(runtimeSessionId)) {
                            this.subscribeOpenContractSilently(buy.contract_id);
                        }
                    });
                } else {
                    this.subscribeOpenContractSilently(buy.contract_id);
                }

                if (this.is_proposal_subscription_required) {
                    this.renewProposalsAfterPurchase();
                }

                delayIndex = 0;
                log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type,
                    buy_price: buy.buy_price,
                });
                if (copyContractParameters && buy.transaction_id) {
                    import('@/services/copy-trading-service')
                        .then(({ notifyCopyTradingPurchase }) =>
                            notifyCopyTradingPurchase(copyContractParameters, buy.transaction_id)
                        )
                        .catch(() => undefined);
                }
            };

            if (this.is_proposal_subscription_required && !autoMarketPurchase && !strategyAction) {
                let proposalInfo;
                try {
                    proposalInfo = this.selectProposal(contract_type);
                } catch (e) {
                    // Direction was reversed but opposite proposal doesn't exist (single-direction config).
                    // Fall through to direct buy path which works without proposal subscription.
                    proposalInfo = null;
                }

                if (proposalInfo) {
                    const { id, askPrice } = proposalInfo;
                    const directTradeOption = tradeOptionToBuy(contract_type, effectiveTradeOptions);
                    copyContractParameters = directTradeOption.parameters;

                    this.logDefaultBotRuntime?.('proposal-selected', {
                        contract: contract_type,
                        symbol: effectiveTradeOptions.symbol,
                    });

                    const action = () => {
                        // Update accountInfo and token to ensure we use the current active account
                        this.accountInfo = api_base.account_info;
                        this.token = api_base.token;
                        return this.buyForRuntime({ buy: id, price: askPrice }, runtimeSessionId).catch(error => {
                            if (!isContinuityPurchaseError(error)) throw error;

                            // A streamed proposal can expire between selection and purchase. Retry the
                            // same configured trade directly so the interpreter, locked market, and
                            // recovery cycle remain intact.
                            this.logDefaultBotRuntime?.('purchase-retry-direct', {
                                contract: contract_type,
                                error: error?.error?.code || error?.code || error?.name || 'unknown',
                                symbol: effectiveTradeOptions.symbol,
                            });
                            return this.buyForRuntime(directTradeOption, runtimeSessionId);
                        });
                    };

                    this.isSold = false;

                    contractStatus({
                        id: 'contract.purchase_sent',
                        data: askPrice,
                    });

                    if (!this.options.timeMachineEnabled) {
                        return finishPurchase(
                            doUntilDone(action, CONTINUITY_PURCHASE_ERROR_CODES, api_base).then(onSuccess)
                        );
                    }

                    return finishPurchase(
                        recoverFromError(
                            action,
                            (errorCode, makeDelay) => {
                                // if disconnected no need to resubscription (handled by live-api)
                                if (errorCode !== 'DisconnectError') {
                                    this.renewProposalsAfterPurchase();
                                } else {
                                    this.clearProposals();
                                }

                                const tryRevert = () => {
                                    const { scope, proposalsReady } = this.store.getState();
                                    if (scope === BEFORE_PURCHASE && proposalsReady) {
                                        makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                        unsubscribe();
                                    }
                                };
                                tryRevert();
                                const unsubscribe = this.store.subscribe(tryRevert);
                            },
                            CONTINUITY_PURCHASE_ERROR_CODES,
                            delayIndex++
                        ).then(onSuccess)
                    );
                }
            }
            const trade_option = tradeOptionToBuy(contract_type, effectiveTradeOptions);
            copyContractParameters = trade_option.parameters;
            this.logDefaultBotRuntime?.('proposal-created', {
                contract: contract_type,
                symbol: effectiveTradeOptions.symbol,
            });
            const action = () => {
                return this.buyForRuntime(trade_option, runtimeSessionId);
            };

            this.isSold = false;

            contractStatus({
                id: 'contract.purchase_sent',
                data: effectiveTradeOptions.amount,
            });

            if (!this.options.timeMachineEnabled) {
                return finishPurchase(doUntilDone(action, CONTINUITY_PURCHASE_ERROR_CODES, api_base).then(onSuccess));
            }

            return finishPurchase(
                recoverFromError(
                    action,
                    (errorCode, makeDelay) => {
                        if (errorCode === 'DisconnectError') {
                            this.clearProposals();
                        }
                        const unsubscribe = this.store.subscribe(() => {
                            const { scope } = this.store.getState();
                            if (scope === BEFORE_PURCHASE) {
                                makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                unsubscribe();
                            }
                        });
                    },
                    CONTINUITY_PURCHASE_ERROR_CODES,
                    delayIndex++
                ).then(onSuccess)
            );
        }
        purchaseBulk(contract_type, count) {
            const defaultBulkCount = 5;
            const maxBulkCount = 10;
            const requestedBulkCount = Number(count);
            const normalizedBulkCount = Number.isFinite(requestedBulkCount) ? requestedBulkCount : defaultBulkCount;
            const bulkCount = Math.max(1, Math.min(maxBulkCount, Math.floor(normalizedBulkCount)));

            // Prevent calling purchase twice
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            const runtimeSessionId = this.getPurchaseRuntimeSessionId();
            if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) return Promise.resolve();

            // Change Direction button: swap to opposite direction if user toggled it
            if (window.BinaryBotDirectionReversed) {
                const opposite = getOppositeContractType(contract_type);
                if (opposite !== contract_type) {
                    contract_type = opposite;
                }
            }

            // For single contract, use regular purchase
            if (bulkCount === 1) {
                return this.purchase(contract_type);
            }

            this.prepareManagedStakeForPurchase?.();

            this.bulkContractIds = [];

            this.isSold = false;
            contractStatus({
                id: 'contract.purchase_sent',
                data: this.tradeOptions.amount,
            });

            const isRetryableBulkError = error => {
                const code = error?.error?.code || error?.code || error?.name || '';
                const message = error?.error?.message || error?.message || '';
                const errorText = `${code} ${message}`.toLowerCase();

                return (
                    errorText.includes('unknown contract proposal') ||
                    errorText.includes('invalidcontractproposal') ||
                    errorText.includes('price moved') ||
                    errorText.includes('wrongresponse') ||
                    errorText.includes('buycontractfailure') ||
                    errorText.includes('getproposalfailure')
                );
            };

            const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

            const buyBulkLeg = async index => {
                let lastError = null;

                for (let attempt = 0; attempt < 3; attempt++) {
                    try {
                        this.accountInfo = api_base.account_info;
                        this.token = api_base.token;

                        const trade_option = tradeOptionToBuy(contract_type, this.tradeOptions);
                        const response = await this.buyForRuntime(trade_option, runtimeSessionId);
                        const buy = response?.buy || response;

                        if (!buy?.contract_id || !buy?.transaction_id) {
                            throw new Error('Bulk buy response did not include contract details.');
                        }

                        if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) {
                            this.recordLatePurchaseResponse(response, contract_type, runtimeSessionId);
                            return { buy, index, detached: true };
                        }

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        this.bulkContractIds.push(buy.contract_id);
                        this.contractId = buy.contract_id;
                        this.subscribeOpenContractSilently(buy.contract_id);

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type,
                            buy_price: buy.buy_price,
                        });

                        return { buy, index };
                    } catch (error) {
                        lastError = error;
                        if (!isRetryableBulkError(error) || attempt === 2) {
                            throw error;
                        }
                        await wait(150 + attempt * 150);
                    }
                }

                throw lastError || new Error('Bulk buy failed.');
            };

            return Promise.all([...Array(bulkCount)].map((_, index) => buyBulkLeg(index)))
                .then(responses => {
                    if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) return [];
                    const orderedContractIds = responses
                        .sort((left, right) => left.index - right.index)
                        .map(response => response.buy.contract_id);

                    this.bulkContractIds = orderedContractIds;
                    this.contractId = orderedContractIds[orderedContractIds.length - 1];

                    this.store.dispatch(purchaseSuccessful());
                    if (this.options?.fastTickExecutionEnabled) {
                        this.prepareFastTickNextPurchase?.();
                    }

                    if (this.is_proposal_subscription_required) {
                        this.renewProposalsAfterPurchase();
                    }

                    delayIndex = 0;
                    return responses;
                })
                .catch(error => {
                    if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) return [];
                    throw error;
                });
        }
        purchaseConfiguredContracts(fallback_contract_type, runtime = {}) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            const runtimeSessionId = Number(runtime?.runtimeSessionId ?? this.getPurchaseRuntimeSessionId());
            if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) {
                this.logDefaultBotRuntime?.('stale-coordinated-purchase-blocked', {
                    purchaseRuntimeSessionId: runtimeSessionId,
                });
                return Promise.resolve();
            }

            const isBatchRetry = runtime?.batchRetry === true;
            if (!isBatchRetry) this.prepareManagedStakeForPurchase?.();
            if (this.configuredHedgePurchasePending && !isBatchRetry) {
                notify('journal__text--info', 'Duplicate synchronized hedge purchase was blocked.', {
                    replace_key: 'configured-hedge-purchase-pending',
                });
                return Promise.resolve();
            }
            if (!isBatchRetry) this.configuredHedgePurchasePending = true;

            const autoMarketPurchase = runtime?.autoMarketPurchase || this.beginPredictionHedgeAutoMarketPurchase?.();
            const executionSymbol =
                autoMarketPurchase?.symbol || this.tradeOptions?.symbol || this.options?.symbol || this.symbol;

            const directionChangeRequest = Number(window.BinaryBotHedgeDirectionChangeRequest || 0);
            if (
                this.predictionHedgeConfig?.enabled &&
                directionChangeRequest &&
                directionChangeRequest !== this.lastHandledHedgeDirectionChangeRequest
            ) {
                const reversingDirection = Boolean(window.BinaryBotDirectionReversed);
                if (!reversingDirection) {
                    this.lastHandledHedgeDirectionChangeRequest = directionChangeRequest;
                    const originalContracts = this.predictionHedgeDirectionOriginalContracts;
                    if (Array.isArray(originalContracts) && originalContracts.length) {
                        this.predictionHedgeConfig.contracts = [...originalContracts];
                        this.options.contractTypes = [...originalContracts];
                        window.BinaryBotPrivateContractTypes = [...originalContracts];
                        if (Array.isArray(this.predictionHedgeDirectionOriginalPredictions)) {
                            this.predictionHedgeConfig.predictions = [
                                ...this.predictionHedgeDirectionOriginalPredictions,
                            ];
                        }
                        if (Array.isArray(this.predictionHedgeDirectionOriginalPredictionSources)) {
                            this.predictionHedgeConfig.predictionSources =
                                this.predictionHedgeDirectionOriginalPredictionSources.map(source => ({
                                    ...source,
                                }));
                        }
                        this.predictionHedgeDirectionOriginalContracts = null;
                        this.predictionHedgeDirectionOriginalPredictions = null;
                        this.predictionHedgeDirectionOriginalPredictionSources = null;
                        notify('journal__text--info', 'Hedge direction restored to the original configured contracts.');
                    }
                } else {
                    const directionChange = resolveLosingHedgeDirectionChange(
                        this.predictionHedgeConfig,
                        this.lastHedgeResult,
                        getOppositeContractType
                    );

                    if (directionChange) {
                        this.lastHandledHedgeDirectionChangeRequest = directionChangeRequest;
                        this.predictionHedgeDirectionOriginalContracts = this
                            .predictionHedgeDirectionOriginalContracts || [...this.predictionHedgeConfig.contracts];
                        this.predictionHedgeDirectionOriginalPredictions = this
                            .predictionHedgeDirectionOriginalPredictions || [
                            ...(this.predictionHedgeConfig.predictions || []),
                        ];
                        this.predictionHedgeDirectionOriginalPredictionSources =
                            this.predictionHedgeDirectionOriginalPredictionSources ||
                            (this.predictionHedgeConfig.predictionSources || []).map(source => ({
                                ...source,
                            }));
                        this.predictionHedgeConfig.contracts = directionChange.contracts;
                        this.predictionHedgeConfig.predictions = directionChange.predictions;
                        this.predictionHedgeConfig.predictionSources = directionChange.predictionSources;
                        this.options.contractTypes = [...directionChange.contracts];
                        window.BinaryBotPrivateContractTypes = [...directionChange.contracts];
                        const changedLegs = directionChange.changes
                            .map(
                                change =>
                                    `leg ${change.index + 1} from ${change.from} to ${change.to}${
                                        change.mirroredBarrier ? ` with mirrored barrier ${change.prediction}` : ''
                                    }`
                            )
                            .join(', ');
                        notify(
                            'journal__text--info',
                            `Hedge direction changed for ${changedLegs}. Winning hedge legs remain unchanged.`
                        );
                    } else if (this.lastHedgeResult?.completed) {
                        this.lastHandledHedgeDirectionChangeRequest = directionChangeRequest;
                        notify(
                            'journal__text--info',
                            'Hedge direction was not changed because no settled losing leg with an opposite contract is available.'
                        );
                    } else {
                        notify(
                            'journal__text--info',
                            'Change Direction queued. Losing hedge legs will reverse after the active contracts settle.',
                            { replace_key: 'hedge-direction-change-queued' }
                        );
                    }
                }
            }

            const strategyActions = Array.isArray(runtime?.strategyActions)
                ? runtime.strategyActions.filter(action => action?.contract)
                : [];
            // Custom Hedging owns its leg contracts. The parent Trade Parameters
            // contract list is only a fallback for legacy/non-hedging execution.
            const configuredContractTypes =
                this.predictionHedgeConfig?.enabled && Array.isArray(this.predictionHedgeConfig.contracts)
                    ? this.predictionHedgeConfig.contracts
                    : Array.isArray(this.options?.contractTypes)
                      ? this.options.contractTypes
                      : [];
            const contractTypes = strategyActions.length
                ? strategyActions.map(action => String(action.contract).toUpperCase())
                : configuredContractTypes.filter(Boolean);

            this.logDefaultBotRuntime?.('coordinated-purchase-dispatch', {
                contracts: contractTypes,
                strategyActionCount: strategyActions.length,
                symbol: executionSymbol,
            });

            if (contractTypes.length <= 1 && !this.predictionHedgeConfig?.enabled) {
                return Promise.resolve(
                    this.purchase(contractTypes[0] || fallback_contract_type, {
                        autoMarketPurchase,
                        strategyAction: strategyActions[0],
                    })
                ).finally(() => {
                    this.configuredHedgePurchasePending = false;
                });
            }

            const executionAttempt = runtime?.executionAttempt ||
                this.beginPredictionHedgeExecutionAttempt?.(executionSymbol) || {
                    accepted: true,
                    controlled: false,
                };
            if (executionAttempt.controlled && !executionAttempt.accepted) {
                this.configuredHedgePurchasePending = false;
                if (autoMarketPurchase) this.completePredictionHedgeAutoMarketPurchase?.('execution-state-blocked');
                return Promise.resolve();
            }

            const tickOnlyContracts = new Set([
                'DIGITOVER',
                'DIGITUNDER',
                'DIGITMATCH',
                'DIGITDIFF',
                'DIGITEVEN',
                'DIGITODD',
                'TICKHIGH',
                'TICKLOW',
                'RUNHIGH',
                'RUNLOW',
            ]);
            const hasTickBasedLeg =
                String(this.tradeOptions?.duration_unit || '').toLowerCase() === 't' ||
                contractTypes.some(contractType => tickOnlyContracts.has(String(contractType || '').toUpperCase()));
            const coordinatedStartEpoch = hasTickBasedLeg ? undefined : getCoordinatedHedgeStartEpoch();

            this.isSold = false;

            contractStatus({
                id: 'contract.purchase_sent',
                data: this.tradeOptions.amount,
            });

            const createCoordinatedTradeOption = (contract_type, index) => {
                const coordinatedTradeOptions = {
                    ...this.tradeOptions,
                    amount: this.getConfiguredHedgeLegStake?.(contract_type, index) || this.tradeOptions.amount,
                    date_start: coordinatedStartEpoch,
                    symbol: executionSymbol,
                };
                const strategyAction = strategyActions[index];
                if (strategyAction?.prediction !== undefined) {
                    coordinatedTradeOptions.prediction = strategyAction.prediction;
                }
                if (this.predictionHedgeConfig?.enabled) {
                    const normalizedContractType = String(contract_type).toUpperCase();
                    const predictionContracts = [
                        'DIGITOVER',
                        'DIGITUNDER',
                        'DIGITMATCH',
                        'DIGITDIFF',
                        'TICKHIGH',
                        'TICKLOW',
                    ];
                    if (predictionContracts.includes(normalizedContractType)) {
                        const predictionSource = this.predictionHedgeConfig.predictionSources?.[index];
                        const rankedPrediction =
                            predictionSource?.target && predictionSource.target !== 'custom'
                                ? resolveRankedDigitMatch(
                                      (autoMarketPurchase?.digits?.length
                                          ? autoMarketPurchase.digits
                                          : this.getCachedLastDigitList().map(String)
                                      ).slice(-predictionSource.lookback),
                                      predictionSource.target
                                  )[0]
                                : undefined;
                        coordinatedTradeOptions.prediction =
                            rankedPrediction ??
                            this.predictionHedgeConfig.predictions?.[index] ??
                            coordinatedTradeOptions.prediction;
                    } else {
                        coordinatedTradeOptions.prediction = undefined;
                    }

                    if (this.predictionHedgeConfig.mode === 'custom') {
                        const legTradeOptions = this.predictionHedgeConfig.legTradeOptions?.[index] || {};
                        Object.assign(
                            coordinatedTradeOptions,
                            applyCustomHedgeLegTradeOptions(
                                coordinatedTradeOptions,
                                normalizedContractType,
                                legTradeOptions,
                                coordinatedTradeOptions.prediction
                            )
                        );
                    }
                }

                if (String(coordinatedTradeOptions.duration_unit || '').toLowerCase() === 't') {
                    coordinatedTradeOptions.date_start = undefined;
                }

                this.logDefaultBotRuntime?.('coordinated-hedge-leg-ready', {
                    contract: String(contract_type || '').toUpperCase(),
                    index,
                    prediction: coordinatedTradeOptions.prediction,
                    scheduledStart: coordinatedTradeOptions.date_start || null,
                    symbol: executionSymbol,
                });

                return tradeOptionToBuy(contract_type, coordinatedTradeOptions);
            };
            const coordinatedTradeOptions = contractTypes.map(createCoordinatedTradeOption);

            const createPurchasePromise = (contract_type, index) =>
                new Promise((resolve, reject) => {
                    const onSuccess = response => {
                        if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) {
                            resolve(this.recordLatePurchaseResponse(response, contract_type, runtimeSessionId));
                            return;
                        }
                        const { buy } = response;

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => {});
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type,
                            buy_price: buy.buy_price,
                        });

                        resolve(response);
                    };

                    const onError = error => {
                        this.logDefaultBotRuntime?.('coordinated-hedge-leg-failed', {
                            contract: String(contract_type || '').toUpperCase(),
                            errorCode: error?.error?.code || error?.code || '',
                            index,
                            symbol: executionSymbol,
                        });
                        reject(error);
                    };

                    // A hedge leg must never retry after its siblings have entered. A delayed
                    // single-leg retry creates a different entry tick and an unmanaged hedge.
                    this.buyForRuntime(coordinatedTradeOptions[index], runtimeSessionId).then(onSuccess).catch(onError);
                });

            return Promise.allSettled(
                contractTypes.map((contractType, index) => createPurchasePromise(contractType, index))
            )
                .then(results => {
                    if (!this.isPurchaseRuntimeCurrent(runtimeSessionId)) return [];
                    const successfulResults = results
                        .map((result, index) => ({ result, index }))
                        .filter(({ result }) => result.status === 'fulfilled');
                    const failedResults = results
                        .map((result, index) => ({ result, index }))
                        .filter(({ result }) => result.status === 'rejected');
                    const responses = successfulResults.map(({ result }) => result.value);
                    const purchasedContractTypes = successfulResults.map(({ index }) => contractTypes[index]);

                    if (!responses.length) {
                        const firstError =
                            failedResults[0]?.result?.reason || new Error('All synchronized hedge legs failed.');
                        const retryCount = Math.max(0, Number(this.configuredHedgeBatchRetryCount) || 0);
                        if (retryCount < 2 && this.store.getState().scope === BEFORE_PURCHASE) {
                            this.configuredHedgeBatchRetryCount = retryCount + 1;
                            notify(
                                'journal__text--info',
                                `Coordinated hedge entry retry ${this.configuredHedgeBatchRetryCount}/2. No leg was purchased, so the full batch will retry together.`,
                                { replace_key: 'configured-hedge-batch-retry' }
                            );
                            return new Promise(resolve => setTimeout(resolve, 250)).then(() =>
                                this.purchaseConfiguredContracts(fallback_contract_type, {
                                    batchRetry: true,
                                    autoMarketPurchase,
                                    executionAttempt,
                                    runtimeSessionId,
                                    strategyActions,
                                })
                            );
                        }
                        this.configuredHedgeBatchRetryCount = 0;
                        this.stopAfterFailedHedge();
                        throw firstError;
                    }

                    this.configuredHedgeBatchRetryCount = 0;
                    delayIndex = 0;
                    const legs = {};
                    const legsByContractId = {};
                    const contractIds = responses.map((response, index) => {
                        const originalIndex = successfulResults[index].index;
                        const contract_type = purchasedContractTypes[index];
                        const contractId = response.buy.contract_id;
                        const legKey =
                            this.normalizeConfiguredHedgeLegKey?.(contract_type, originalIndex) ||
                            `${contract_type}_${originalIndex}`;

                        legs[legKey] = {
                            contractType: contract_type,
                            label: contract_type,
                            stake: Number(response.buy.buy_price || this.tradeOptions.amount || 0),
                            result: '',
                            profit: 0,
                            contractId,
                        };
                        legsByContractId[contractId] = legKey;

                        return contractId;
                    });

                    this.activeHedgePair = {
                        type: 'configured_contracts',
                        symbol: executionSymbol,
                        startedAt: Date.now(),
                        coordinatedStartEpoch,
                        contractIds,
                        soldContracts: {},
                        legs,
                        legsByContractId,
                        partial: failedResults.length > 0,
                    };
                    this.bulkContractIds = contractIds;
                    const lastResponse = responses[responses.length - 1];
                    this.contractId = lastResponse.buy.contract_id;
                    this.scheduleHedgePairSettlementRecovery?.(
                        durationToMilliseconds(this.tradeOptions?.duration, this.tradeOptions?.duration_unit, 15000) +
                            (coordinatedStartEpoch ? Math.max(0, coordinatedStartEpoch * 1000 - Date.now()) : 0) +
                            8000
                    );
                    this.store.dispatch(purchaseSuccessful());
                    this.markPredictionHedgeExecutionAwaitingSettlement?.(executionAttempt);

                    if (failedResults.length) {
                        this.lastHedgeResult = {
                            completed: false,
                            partial: true,
                            result: 'partial',
                            profit: 0,
                            contractIds: [...contractIds],
                            legs,
                        };
                        notify(
                            'journal__text--error',
                            `${failedResults.length} hedge leg(s) failed before the coordinated entry. Successful legs are being tracked and no late retry will be placed.`
                        );
                        this.stopAfterFailedHedge();
                    }

                    return responses;
                })
                .catch(error => {
                    this.releasePredictionHedgeExecutionAttempt?.(executionAttempt, 'coordinated-purchase-failed');
                    throw error;
                })
                .finally(() => {
                    if (this.isPurchaseRunCurrent(runtimeSessionId)) {
                        this.configuredHedgePurchasePending = false;
                    }
                    if (autoMarketPurchase && this.isPurchaseRunCurrent(runtimeSessionId)) {
                        this.completePredictionHedgeAutoMarketPurchase?.('purchase-request-finished');
                    }
                });
        }

        async purchaseMultiMarketSynchronizedEntry(fallback_contract_type) {
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }

            const resolvedConfig = this.getMultiMarketSynchronizedEntryConfig?.() || {};

            if (!resolvedConfig?.enabled) {
                return this.purchase(fallback_contract_type);
            }

            if (this.waitForActiveSynchronizedPositions?.()) {
                return Promise.resolve();
            }

            const requestedCount = getRequestedMarketCount(resolvedConfig);
            const scannerLockedExecution = Boolean(resolvedConfig.scannerLockedExecution);
            const lockedCandidates = this.multiMarketSynchronizedEntryLocked;
            const enabledGroups = (Array.isArray(resolvedConfig.groups) ? resolvedConfig.groups : [])
                .filter(groupConfig => groupConfig?.enabled)
                .map(groupConfig => groupConfig.group)
                .filter(Boolean);

            if (!enabledGroups.length && !scannerLockedExecution) {
                const details =
                    'No enabled Rise/Fall market groups are available. Waiting without using the chart symbol.';
                this.setHedgePairEvent({
                    status: 'multi_market_waiting',
                    title: 'Multi-market entry waiting',
                    details,
                });
                notify('journal__text--info', `Market filter waiting: ${details}`, {
                    replace_key: 'multi-market-pre-entry-scan',
                });
                return Promise.resolve();
            }

            const groupMarkets = scannerLockedExecution
                ? []
                : await Promise.all(enabledGroups.map(group => getAdvancedMarketGroupSymbols(group).catch(() => [])));
            const uniqueMarkets = [];
            const seenSymbols = new Set();

            groupMarkets.flat().forEach(market => {
                const symbol = market?.symbol;
                if (!symbol || seenSymbols.has(symbol)) {
                    return;
                }
                seenSymbols.add(symbol);
                uniqueMarkets.push(market);
            });

            if (scannerLockedExecution && lockedCandidates?.candidates?.length) {
                lockedCandidates.candidates.forEach(market => {
                    const symbol = market?.symbol;
                    if (!symbol || seenSymbols.has(symbol)) {
                        return;
                    }
                    seenSymbols.add(symbol);
                    uniqueMarkets.push(market);
                });
            }

            if (!uniqueMarkets.length) {
                const details = scannerLockedExecution
                    ? 'The scanner did not pass any locked markets to the XML execution engine. Run a fresh scan first.'
                    : 'No open Rise/Fall markets were found in the enabled groups. Waiting without using the chart symbol.';
                this.setHedgePairEvent({
                    status: 'multi_market_waiting',
                    title: 'Multi-market entry waiting',
                    details,
                });
                if (scannerLockedExecution) {
                    notify(
                        'journal__text--warn',
                        'Scanner execution waiting: no locked markets were received. Run a fresh scan before execution.'
                    );
                    return Promise.resolve();
                }
                notify('journal__text--info', `Market filter waiting: ${details}`, {
                    replace_key: 'multi-market-pre-entry-scan',
                });
                return Promise.resolve();
            }

            let effectiveContractType = fallback_contract_type;
            let candidateMarkets = uniqueMarkets;
            const lockedCandidatesFresh =
                (scannerLockedExecution || resolvedConfig.bollingerFilterEnabled) &&
                lockedCandidates?.candidates?.length &&
                (scannerLockedExecution || Date.now() - Number(lockedCandidates.timestamp || 0) < 2 * 60 * 1000);

            if (lockedCandidatesFresh) {
                candidateMarkets = lockedCandidates.candidates;
                const lockedMixedDirections = scannerLockedExecution && Boolean(lockedCandidates.allowMixedDirections);
                effectiveContractType = lockedMixedDirections
                    ? getContractTypeFromSide(candidateMarkets.find(market => market?.side)?.side || 'rise')
                    : getContractTypeFromSide(lockedCandidates.side);
                this.multiMarketSynchronizedEntry = {
                    ...(this.multiMarketSynchronizedEntry || resolvedConfig),
                    lastEffectiveSide: lockedMixedDirections ? 'mixed' : lockedCandidates.side,
                };
                notify(
                    'journal__text--info',
                    lockedMixedDirections
                        ? `Execution lock active: mixed best opportunities selected on ${candidateMarkets
                              .slice(0, requestedCount)
                              .map(
                                  market =>
                                      `${market.displayName || market.display_name || market.symbol} ${
                                          market.side === 'fall' ? 'Fall' : 'Rise'
                                      }`
                              )
                              .join(', ')}.`
                        : `Execution lock active: ${lockedCandidates.side === 'fall' ? 'Fall' : 'Rise'} selected on ${getCandidateSummary(
                              candidateMarkets,
                              lockedCandidates.side,
                              requestedCount
                          )}.`,
                    {
                        replace_key: 'multi-market-execution-lock',
                    }
                );
            } else if (resolvedConfig.bollingerFilterEnabled) {
                const configuredFilter = this.getBollingerSideFilterConfig?.() || {};
                const effectiveFilter = {
                    bollingerPeriod: Number(configuredFilter.period ?? resolvedConfig.bollingerPeriod) || 10,
                    bollingerDeviation: Number(configuredFilter.deviation ?? resolvedConfig.bollingerDeviation) || 0.9,
                    bollingerShift: Math.max(
                        0,
                        Math.floor(Number(configuredFilter.shift ?? resolvedConfig.bollingerShift) || 0)
                    ),
                    bollingerTimeframe: configuredFilter.timeframe || resolvedConfig.bollingerTimeframe || 'default',
                    bollingerApplyTo: configuredFilter.applyTo || resolvedConfig.bollingerApplyTo || 'close',
                    topDownEnabled: Boolean(configuredFilter.topDownEnabled),
                };
                const selectedSideFromContract = getRiseFallSideFromContracts(
                    this.options?.contractTypes,
                    fallback_contract_type
                );
                const configuredSide =
                    configuredFilter.enabled && ['auto', 'rise', 'fall'].includes(configuredFilter.mode)
                        ? configuredFilter.mode
                        : selectedSideFromContract;
                if (effectiveFilter.topDownEnabled) {
                    notify('journal__text--info', 'Top-down market alignment is being evaluated.', {
                        replace_key: 'multi-market-top-down-alignment',
                    });
                }
                notify('journal__text--info', 'Direction check: evaluating market strength.', {
                    replace_key: 'multi-market-direction-check',
                });
                const { entries, errors, granularity } = await scanBollingerQualifiedMarkets(
                    this,
                    uniqueMarkets,
                    effectiveFilter
                );
                const riseMarkets = entries
                    .filter(market => market.bollingerRiseConfirmed)
                    .sort((first, second) => second.riseScore - first.riseScore || second.lastEpoch - first.lastEpoch);
                const fallMarkets = entries
                    .filter(market => market.bollingerFallConfirmed)
                    .sort((first, second) => second.fallScore - first.fallScore || second.lastEpoch - first.lastEpoch);
                const hasHigherTimeframeAlignment =
                    effectiveFilter.topDownEnabled &&
                    entries.some(market => market.topDownRiseAligned || market.topDownFallAligned);
                if (hasHigherTimeframeAlignment) {
                    notify(
                        'journal__text--info',
                        'Qualified higher-timeframe structure found; waiting for execution-window confirmation.',
                        {
                            replace_key: 'multi-market-top-down-qualified',
                        }
                    );
                }
                const recoveryLockedSide = getIndependentRecoveryLockedSide(this.independentPositionRecovery);
                let effectiveSide = recoveryLockedSide;

                if (!effectiveSide) {
                    if (configuredSide === 'rise' || configuredSide === 'fall') {
                        effectiveSide = configuredSide;
                    } else if (riseMarkets.length || fallMarkets.length) {
                        const riseStrength = getBollingerSideStrength(riseMarkets, 'rise', requestedCount);
                        const fallStrength = getBollingerSideStrength(fallMarkets, 'fall', requestedCount);
                        effectiveSide = riseStrength >= fallStrength ? 'rise' : 'fall';
                    }
                }

                candidateMarkets = effectiveSide === 'fall' ? fallMarkets : riseMarkets;

                if (!candidateMarkets.length) {
                    const sideLabel =
                        configuredSide === 'auto' && !recoveryLockedSide
                            ? 'Rise or Fall'
                            : effectiveSide === 'fall'
                              ? 'Fall'
                              : 'Rise';
                    const waitingSummary = `No ${sideLabel} markets currently have a confirmed closed-candle setup.`;
                    const details = `${waitingSummary} Scanned ${entries.length} market(s) on ${granularity}s candles.`;
                    this.setHedgePairEvent({
                        status: 'multi_market_bollinger_waiting',
                        title: 'Market filter waiting',
                        details,
                    });
                    notify('journal__text--info', `Market filter waiting: ${waitingSummary}`, {
                        replace_key: 'multi-market-pre-entry-scan',
                    });
                    if (errors.length) {
                        notify(
                            'journal__text--info',
                            `Market evaluation skipped ${Math.min(errors.length, 3)} delayed data request(s).`,
                            {
                                replace_key: 'multi-market-pre-entry-errors',
                            }
                        );
                    }
                    return Promise.resolve();
                }

                effectiveContractType = getContractTypeFromSide(effectiveSide);
                notify('journal__text--info', `Direction check: ${effectiveSide === 'fall' ? 'Fall' : 'Rise'}.`, {
                    replace_key: 'multi-market-direction-check-result',
                });
                if (candidateMarkets.length >= requestedCount) {
                    const lockedCandidateMarkets = candidateMarkets.slice(0, requestedCount);
                    this.multiMarketSynchronizedEntryLocked = {
                        timestamp: Date.now(),
                        side: effectiveSide,
                        candidates: lockedCandidateMarkets,
                    };
                    candidateMarkets = lockedCandidateMarkets;
                    notify(
                        'journal__text--info',
                        `Locked watchlist (${requestedCount}/${requestedCount}): ${getCandidateSummary(
                            candidateMarkets,
                            effectiveSide,
                            requestedCount
                        )}.`,
                        {
                            replace_key: 'multi-market-locked-watchlist',
                        }
                    );
                } else {
                    this.multiMarketSynchronizedEntryLocked = null;
                }
                this.multiMarketSynchronizedEntry = {
                    ...(this.multiMarketSynchronizedEntry || resolvedConfig),
                    lastEffectiveSide: effectiveSide,
                };
                const sideReason = recoveryLockedSide ? 'Recovery lock is active' : 'Market evaluation selected';
                const directionLabel = effectiveSide === 'fall' ? 'downward momentum' : 'upward momentum';
                const selectedMarketCount = Math.min(candidateMarkets.length, requestedCount);
                notify(
                    'journal__text--info',
                    `${sideReason}: ${directionLabel} across ${selectedMarketCount} qualified market(s).`,
                    {
                        replace_key: 'multi-market-evaluation-summary',
                    }
                );
            }

            const usesLockedMarketFilter = scannerLockedExecution || resolvedConfig.bollingerFilterEnabled;
            const orderedMarkets = usesLockedMarketFilter
                ? candidateMarkets
                : [...candidateMarkets].sort(() => Math.random() - 0.5);
            const selectedMarkets = [];
            const selectedSymbols = new Set();
            const lockedMarketMessages = [];

            const cancelCandleOpenTradeWindow = details => {
                const pendingCountdown = this.activeCandleOpenTradeCountdown;
                const pendingReplaceKey = pendingCountdown?.replaceKey;
                const pendingBlockId = pendingCountdown?.blockId;
                this.clearCandleOpenTradeCountdown?.();
                if (typeof this.candleOpenWaitingForEntry !== 'undefined') {
                    this.candleOpenWaitingForEntry = true;
                }
                if (pendingCountdown?.closeEpoch && pendingCountdown?.granularity) {
                    this.startCandleOpenMonitorCountdown?.({
                        blockId: pendingBlockId,
                        direction: pendingCountdown.direction,
                        directionLabel: pendingCountdown.directionLabel,
                        granularity: pendingCountdown.granularity,
                        intervalLabel:
                            pendingCountdown.intervalLabel || formatCandleMonitorInterval(pendingCountdown.granularity),
                        keepFutureOpen: true,
                        nextOpenEpoch: pendingCountdown.closeEpoch,
                        replaceKey:
                            pendingCountdown.monitorReplaceKey || pendingCountdown.stateKey || 'candle-open-entry-held',
                    });
                }
                if (pendingReplaceKey && details) {
                    notify('journal__text--info', `Candle-open entry held: ${details}`, {
                        block_id: pendingBlockId,
                        replace_key: pendingReplaceKey,
                    });
                } else if (details) {
                    notify('journal__text--info', `Candle-open entry held: ${details}`, {
                        replace_key: 'candle-open-entry-held',
                    });
                }
            };

            if (usesLockedMarketFilter && candidateMarkets.length < requestedCount) {
                const candidateSummary = getCandidateSummary(
                    candidateMarkets,
                    effectiveContractType === 'PUT' ? 'fall' : 'rise',
                    requestedCount
                );
                const details = `Need ${requestedCount} qualified market(s), but only ${candidateMarkets.length} are ready${
                    candidateSummary ? `: ${candidateSummary}` : ''
                }. Waiting for the next evaluation window.`;
                cancelCandleOpenTradeWindow(details);
                this.setHedgePairEvent({
                    status: 'multi_market_waiting',
                    title: 'Multi-market entry waiting',
                    details,
                });
                return Promise.resolve();
            }

            if (this.independentPositionRecovery?.enabled) {
                for (let index = 0; index < requestedCount; index += 1) {
                    const lockedPosition = getIndependentRecoveryLockForPosition(
                        this.independentPositionRecovery,
                        effectiveContractType,
                        index
                    );
                    const lockedSymbol = lockedPosition?.symbol;

                    if (!lockedSymbol) {
                        continue;
                    }

                    const lockedLabel = lockedPosition.displayName || lockedPosition.label || lockedSymbol;
                    const lockedMarket = uniqueMarkets.find(market => market.symbol === lockedSymbol);
                    lockedMarketMessages.push(
                        `position ${index + 1} -> ${lockedMarket?.displayName || lockedLabel || lockedSymbol}`
                    );

                    if (!lockedMarket) {
                        this.setHedgePairEvent({
                            status: 'multi_market_recovery_waiting',
                            title: 'Recovery market locked',
                            details: `Position ${index + 1} is recovering on ${lockedLabel}, but that market is not available now. Waiting without switching.`,
                        });
                        notify(
                            'journal__text--info',
                            `Recovery market lock active: position ${index + 1} -> ${lockedLabel}.`,
                            {
                                replace_key: 'recovery-market-lock-active',
                            }
                        );
                        notify(
                            'journal__text--warn',
                            `Recovery market locked: position ${index + 1} must recover on ${lockedLabel}. Waiting without switching.`,
                            {
                                replace_key: 'recovery-market-lock-waiting',
                            }
                        );
                        return Promise.resolve();
                    }

                    selectedMarkets[index] = lockedMarket;
                    selectedSymbols.add(lockedMarket.symbol);
                }
            }

            orderedMarkets.forEach(market => {
                if (selectedMarkets.filter(Boolean).length >= requestedCount) {
                    return;
                }
                if (!market?.symbol || selectedSymbols.has(market.symbol)) {
                    return;
                }
                const emptyIndex = Array.from({ length: requestedCount }).findIndex(
                    (_, index) => !selectedMarkets[index]
                );
                if (emptyIndex < 0) {
                    return;
                }
                selectedMarkets[emptyIndex] = market;
                selectedSymbols.add(market.symbol);
            });

            const selectedEntries = selectedMarkets
                .map((market, positionIndex) => ({ market, positionIndex }))
                .filter(entry => Boolean(entry.market));
            const compactSelectedMarkets = selectedEntries.map(entry => entry.market);

            if (!compactSelectedMarkets.length) {
                const details = `Need ${requestedCount} qualified market(s), but only 0 are ready. Waiting for the next evaluation window.`;
                cancelCandleOpenTradeWindow(details);
                this.setHedgePairEvent({
                    status: 'multi_market_waiting',
                    title: 'Multi-market entry waiting',
                    details,
                });
                return Promise.resolve();
            }

            if (lockedMarketMessages.length) {
                notify('journal__text--info', `Recovery market lock active: ${lockedMarketMessages.join(' | ')}.`, {
                    replace_key: 'recovery-market-lock-active',
                });
            }
            if (selectedEntries.length < requestedCount) {
                const selectedSummary = selectedEntries
                    .map(entry => entry.market.displayName || entry.market.symbol)
                    .join(', ');
                const details = `Need ${requestedCount} qualified market(s), but only ${selectedEntries.length} are ready${
                    selectedSummary ? `: ${selectedSummary}` : ''
                }. Waiting for the next evaluation window.`;
                cancelCandleOpenTradeWindow(details);
                this.setHedgePairEvent({
                    status: 'multi_market_waiting',
                    title: 'Multi-market entry waiting',
                    details,
                });
                return Promise.resolve();
            }

            const coordinatedStartEpoch = getCoordinatedHedgeStartEpoch();

            this.isSold = false;
            this.setHedgePairEvent({
                status: 'multi_market_selected',
                title: 'Synchronized market entry',
                details: `Selected ${compactSelectedMarkets
                    .map(market => {
                        const sideLabel =
                            scannerLockedExecution && lockedCandidates?.allowMixedDirections && market.side
                                ? market.side === 'fall'
                                    ? 'Fall'
                                    : 'Rise'
                                : effectiveContractType === 'PUT'
                                  ? 'Fall'
                                  : 'Rise';
                        return `${market.displayName || market.symbol} ${sideLabel}`;
                    })
                    .join(', ')} for synchronized execution.`,
            });

            notify(
                'journal__text--info',
                `Synchronized market entry: selected ${compactSelectedMarkets
                    .map(market => {
                        const sideLabel =
                            scannerLockedExecution && lockedCandidates?.allowMixedDirections && market.side
                                ? market.side === 'fall'
                                    ? 'Fall'
                                    : 'Rise'
                                : effectiveContractType === 'PUT'
                                  ? 'Fall'
                                  : 'Rise';
                        return `${market.displayName || market.symbol} ${sideLabel}`;
                    })
                    .join(', ')}. Duration: ${formatDurationLabel(
                    this.tradeOptions?.duration,
                    this.tradeOptions?.duration_unit
                )}.`
            );
            contractStatus({
                id: 'contract.purchase_sent',
                data: this.tradeOptions.amount,
            });

            const createPurchasePromise = ({ market, positionIndex }) =>
                new Promise((resolve, reject) => {
                    const index = positionIndex;
                    const contract_type =
                        scannerLockedExecution && lockedCandidates?.allowMixedDirections && market.side
                            ? getContractTypeFromSide(market.side)
                            : effectiveContractType;
                    const legKey =
                        (this.independentPositionRecovery?.enabled
                            ? this.normalizeIndependentPositionKey?.(contract_type, index, market.symbol)
                            : this.normalizeConfiguredHedgeLegKey?.(contract_type, index, market.symbol)) ||
                        `${market.symbol}:${contract_type}:${index}`;
                    const tradeOptions = {
                        ...this.tradeOptions,
                        symbol: market.symbol,
                        currency: getResolvedCurrency(this),
                        amount:
                            (this.independentPositionRecovery?.enabled
                                ? this.getIndependentPositionStake?.(contract_type, index, market.symbol)
                                : this.getConfiguredHedgeLegStake?.(contract_type, index, market.symbol)) ||
                            this.tradeOptions.amount,
                        date_start: coordinatedStartEpoch,
                    };
                    const tradeOption = tradeOptionToBuy(contract_type, tradeOptions);
                    const action = () => {
                        this.accountInfo = api_base.account_info || this.accountInfo;
                        this.token = api_base.token || this.token;
                        return this.buyWithFastContractStream(tradeOption);
                    };
                    const onSuccess = response => {
                        const { buy } = response;

                        contractStatus({
                            id: 'contract.purchase_received',
                            data: buy.transaction_id,
                            buy,
                        });

                        if (!this.options?.fastTickExecutionEnabled) {
                            doUntilDone(() =>
                                api_base.api.send({
                                    proposal_open_contract: 1,
                                    contract_id: buy.contract_id,
                                    subscribe: 1,
                                })
                            ).catch(() => {});
                        }

                        log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                        info({
                            accountID: this.accountInfo.loginid,
                            totalRuns: this.updateAndReturnTotalRuns(),
                            transaction_ids: { buy: buy.transaction_id },
                            contract_type,
                            buy_price: buy.buy_price,
                        });

                        resolve({ ...response, market, contract_type, index, legKey });
                    };

                    const rejectWithMarketContext = error => {
                        const marketName = market.displayName || market.symbol;
                        const reason = error?.error?.message || error?.message || 'purchase failed';
                        reject(new Error(`${marketName}: ${reason}`));
                    };

                    if (!this.options.timeMachineEnabled) {
                        doUntilDone(action).then(onSuccess).catch(rejectWithMarketContext);
                    } else {
                        recoverFromError(
                            action,
                            (errorCode, makeDelay) => {
                                if (errorCode === 'DisconnectError') {
                                    this.clearProposals();
                                }
                                const unsubscribe = this.store.subscribe(() => {
                                    const { scope } = this.store.getState();
                                    if (scope === BEFORE_PURCHASE) {
                                        makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                        unsubscribe();
                                    }
                                });
                            },
                            ['PriceMoved', 'InvalidContractProposal'],
                            delayIndex++
                        )
                            .then(onSuccess)
                            .catch(rejectWithMarketContext);
                    }
                });

            return Promise.all(selectedEntries.map(entry => createPurchasePromise(entry)))
                .then(results => {
                    delayIndex = 0;
                    const legs = {};
                    const legsByContractId = {};
                    const contractIds = results.map(response => {
                        const contractId = response.buy.contract_id;
                        const legKey =
                            response.legKey ||
                            (this.independentPositionRecovery?.enabled
                                ? this.normalizeIndependentPositionKey?.(
                                      response.contract_type,
                                      response.index,
                                      response.market.symbol
                                  )
                                : this.normalizeConfiguredHedgeLegKey?.(
                                      response.contract_type,
                                      response.index,
                                      response.market.symbol
                                  )) ||
                            `${response.market.symbol}_${response.contract_type}_${response.index}`;

                        legs[legKey] = {
                            contractType: response.contract_type,
                            label: `${response.market.displayName || response.market.symbol} ${response.contract_type}`,
                            displayName: response.market.displayName || response.market.symbol,
                            symbol: response.market.symbol,
                            stake: Number(response.buy.buy_price || this.tradeOptions.amount || 0),
                            result: '',
                            profit: 0,
                            contractId,
                        };
                        legsByContractId[contractId] = legKey;

                        return contractId;
                    });

                    this.activeHedgePair = {
                        type: 'multi_market_synchronized_entry',
                        startedAt: Date.now(),
                        coordinatedStartEpoch,
                        contractIds,
                        activePositions: legs,
                        soldContracts: {},
                        legs,
                        legsByContractId,
                    };
                    this.bulkContractIds = contractIds;
                    const lastResponse = results[results.length - 1];
                    this.contractId = lastResponse.buy.contract_id;
                    this.scheduleHedgePairSettlementRecovery?.(
                        durationToMilliseconds(this.tradeOptions?.duration, this.tradeOptions?.duration_unit, 15000) +
                            (coordinatedStartEpoch ? Math.max(0, coordinatedStartEpoch * 1000 - Date.now()) : 0) +
                            8000
                    );
                    this.store.dispatch(purchaseSuccessful());

                    this.setHedgePairEvent({
                        status: 'multi_market_opened',
                        title: 'Multi-market synchronized entry placed',
                        details: `${results.length} market contract(s) were placed together. Waiting for all settlements.`,
                    });
                    notify(
                        'journal__text--success',
                        `Multi-market synchronized entry placed: ${results.length} contract(s) opened together.`
                    );

                    return results;
                })
                .catch(error => {
                    this.setHedgePairEvent({
                        status: 'multi_market_error',
                        title: 'Multi-market entry failed',
                        details: error?.message || 'One of the synchronized market purchases failed.',
                    });
                    notify(
                        'journal__text--error',
                        `Multi-market entry failed: ${error?.message || 'one synchronized market purchase failed.'}`
                    );
                    throw error;
                });
        }

        async prepareMultiMarketSynchronizedEntryScan(scanContext = {}) {
            const resolvedConfig = this.getMultiMarketSynchronizedEntryConfig?.() || {};

            if (this.isRuntimeMonitorStopped?.()) {
                return false;
            }

            if (!resolvedConfig?.enabled || !resolvedConfig?.bollingerFilterEnabled) {
                return false;
            }

            if (this.waitForActiveSynchronizedPositions?.()) {
                return false;
            }

            if (this.multiMarketSynchronizedEntryScanInProgress) {
                const phaseContext = getMinutePhaseContext(scanContext);
                const phaseLabel = getMarketEvaluationPhaseLabel(phaseContext);
                const locked = this.multiMarketSynchronizedEntryLocked;
                const lockedMessage =
                    locked?.candidates?.length && locked?.side
                        ? `${getDirectionTone(locked.side)} side locked on ${getCandidateSummary(
                              locked.candidates,
                              locked.side,
                              locked.candidates.length
                          )}.`
                        : 'Deep scan is still completing; countdown remains armed.';

                notify('journal__text--info', `Market evaluation ${phaseLabel}: ${lockedMessage}`, {
                    replace_key: 'multi-market-pre-entry-scan',
                });
                return false;
            }

            const enabledGroups = (Array.isArray(resolvedConfig.groups) ? resolvedConfig.groups : [])
                .filter(groupConfig => groupConfig?.enabled)
                .map(groupConfig => groupConfig.group)
                .filter(Boolean);

            if (!enabledGroups.length) {
                return false;
            }

            const scanToken = `${Date.now()}:${Math.random()}`;
            this.pendingMultiMarketScanToken = scanToken;
            this.multiMarketSynchronizedEntryScanInProgress = true;
            const phaseContext = getMinutePhaseContext(scanContext);
            const requestedCount = getRequestedMarketCount(resolvedConfig);
            const phaseLabel = getMarketEvaluationPhaseLabel(phaseContext);

            notify('journal__text--info', 'Market evaluation started across enabled Rise/Fall groups.', {
                replace_key: 'multi-market-evaluation-started',
            });
            notify(
                'journal__text--info',
                `Market evaluation ${phaseLabel}: checking market strength for the next candle window.`,
                {
                    replace_key: 'multi-market-pre-entry-scan',
                }
            );

            try {
                const groupMarkets = await Promise.all(
                    enabledGroups.map(group => getAdvancedMarketGroupSymbols(group).catch(() => []))
                );
                const uniqueMarkets = [];
                const seenSymbols = new Set();

                groupMarkets.flat().forEach(market => {
                    const symbol = market?.symbol;
                    if (!symbol || seenSymbols.has(symbol)) {
                        return;
                    }
                    seenSymbols.add(symbol);
                    uniqueMarkets.push(market);
                });

                if (!uniqueMarkets.length) {
                    if (this.isRuntimeMonitorStopped?.() || this.pendingMultiMarketScanToken !== scanToken) {
                        return false;
                    }
                    notify(
                        'journal__text--info',
                        `Market evaluation ${phaseLabel}: waiting; no open markets are ready yet.`,
                        {
                            replace_key: 'multi-market-pre-entry-scan',
                        }
                    );
                    return false;
                }

                const configuredFilter = this.getBollingerSideFilterConfig?.() || {};
                const effectiveFilter = {
                    bollingerPeriod: Number(configuredFilter.period ?? resolvedConfig.bollingerPeriod) || 10,
                    bollingerDeviation: Number(configuredFilter.deviation ?? resolvedConfig.bollingerDeviation) || 0.9,
                    bollingerShift: Math.max(
                        0,
                        Math.floor(Number(configuredFilter.shift ?? resolvedConfig.bollingerShift) || 0)
                    ),
                    bollingerTimeframe: configuredFilter.timeframe || resolvedConfig.bollingerTimeframe || 'default',
                    bollingerApplyTo: configuredFilter.applyTo || resolvedConfig.bollingerApplyTo || 'close',
                    topDownEnabled: Boolean(configuredFilter.topDownEnabled),
                };
                if (effectiveFilter.topDownEnabled) {
                    notify('journal__text--info', 'Top-down market alignment is being evaluated.', {
                        replace_key: 'multi-market-top-down-alignment',
                    });
                }
                const { entries, errors } = await scanBollingerQualifiedMarkets(this, uniqueMarkets, effectiveFilter);

                if (this.isRuntimeMonitorStopped?.() || this.pendingMultiMarketScanToken !== scanToken) {
                    return false;
                }

                const selectedSideFromContract = getRiseFallSideFromContracts(this.options?.contractTypes);
                const configuredSide =
                    configuredFilter.enabled && ['auto', 'rise', 'fall'].includes(configuredFilter.mode)
                        ? configuredFilter.mode
                        : selectedSideFromContract;
                const riseMarkets = entries
                    .filter(market => market.bollingerRiseConfirmed)
                    .sort((first, second) => second.riseScore - first.riseScore || second.lastEpoch - first.lastEpoch);
                const fallMarkets = entries
                    .filter(market => market.bollingerFallConfirmed)
                    .sort((first, second) => second.fallScore - first.fallScore || second.lastEpoch - first.lastEpoch);
                const hasHigherTimeframeAlignment =
                    effectiveFilter.topDownEnabled &&
                    entries.some(market => market.topDownRiseAligned || market.topDownFallAligned);
                if (hasHigherTimeframeAlignment) {
                    notify(
                        'journal__text--info',
                        'Qualified higher-timeframe structure found; waiting for execution-window confirmation.',
                        {
                            replace_key: 'multi-market-top-down-qualified',
                        }
                    );
                }
                const recoveryLockedSide = getIndependentRecoveryLockedSide(this.independentPositionRecovery);
                let effectiveSide = recoveryLockedSide;

                if (!effectiveSide) {
                    if (configuredSide === 'rise' || configuredSide === 'fall') {
                        effectiveSide = configuredSide;
                    } else if (riseMarkets.length || fallMarkets.length) {
                        const riseStrength = getBollingerSideStrength(riseMarkets, 'rise', requestedCount);
                        const fallStrength = getBollingerSideStrength(fallMarkets, 'fall', requestedCount);
                        effectiveSide = riseStrength >= fallStrength ? 'rise' : 'fall';
                    }
                }

                const candidateMarkets = effectiveSide === 'fall' ? fallMarkets : riseMarkets;
                const candidateSummary = getCandidateSummary(candidateMarkets, effectiveSide, requestedCount);
                const directionTone = getDirectionTone(effectiveSide);

                if (effectiveSide) {
                    this.multiMarketSynchronizedEntry = {
                        ...(this.multiMarketSynchronizedEntry || resolvedConfig),
                        lastEffectiveSide: effectiveSide,
                    };
                    notify('journal__text--info', `Direction check: ${effectiveSide === 'fall' ? 'Fall' : 'Rise'}.`, {
                        replace_key: 'multi-market-direction-check-result',
                    });
                }

                if (effectiveSide && candidateMarkets.length >= requestedCount) {
                    const lockedCandidateMarkets = candidateMarkets.slice(0, requestedCount);
                    this.multiMarketSynchronizedEntryLocked = {
                        timestamp: Date.now(),
                        side: effectiveSide,
                        candidates: lockedCandidateMarkets,
                    };
                    notify(
                        'journal__text--info',
                        `Locked watchlist (${requestedCount}/${requestedCount}): ${getCandidateSummary(
                            lockedCandidateMarkets,
                            effectiveSide,
                            requestedCount
                        )}.`,
                        {
                            replace_key: 'multi-market-locked-watchlist',
                        }
                    );
                } else {
                    this.multiMarketSynchronizedEntryLocked = null;
                }

                const evaluationMessage = candidateMarkets.length
                    ? candidateMarkets.length >= requestedCount
                        ? phaseContext.isFinalMinute
                            ? `Market evaluation ${phaseLabel}: ready; ${directionTone} side locked on ${candidateSummary}. Candle-open execution is armed.`
                            : `Market evaluation ${phaseLabel}: locked; ${directionTone} side has ${requestedCount}/${requestedCount} qualified market(s): ${candidateSummary}. Waiting for the candle window.`
                        : `Market evaluation ${phaseLabel}: ${directionTone} side has ${candidateMarkets.length}/${requestedCount} qualified market(s): ${candidateSummary}. Waiting for full execution count.`
                    : `Market evaluation ${phaseLabel}: waiting; no qualified market is locked yet. Monitoring continues.`;

                notify('journal__text--info', evaluationMessage, {
                    replace_key: 'multi-market-pre-entry-scan',
                });

                if (errors.length) {
                    notify(
                        'journal__text--info',
                        `Market evaluation skipped ${Math.min(errors.length, 3)} delayed data request(s).`,
                        {
                            replace_key: 'multi-market-pre-entry-errors',
                        }
                    );
                }

                return true;
            } finally {
                if (this.pendingMultiMarketScanToken === scanToken) {
                    this.multiMarketSynchronizedEntryScanInProgress = false;
                    this.pendingMultiMarketScanToken = null;
                }
            }
        }
        getPurchaseReference = () => purchase_reference;
        regeneratePurchaseReference = () => {
            purchase_reference = getUUID();
        };
    };

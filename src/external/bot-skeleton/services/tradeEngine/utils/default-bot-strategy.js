import {
    getCandleTimeframeSeconds,
    getDigitsFromQuotes,
    getRankedDigitsFromDigits,
    parseDigitGroup,
} from '@/pages/digit-trading-lab/strategy-builder-engine';
import { evaluateIndicatorCondition } from '@/pages/digit-trading-lab/strategy-market-analysis';
import { normalizeAutoMarketGroups } from './auto-market-groups';

const MAX_TICK_HISTORY = 20000;
const MAX_CANDLE_HISTORY = 1200;
const MIN_PERCENTAGE_HISTORY = 10;
const PERCENTAGE_RANK_PATTERN = /^(?:(?:most|least)_(?:10|[1-9])|(?:top|bottom)_[2-5])$/;

const clampInteger = (value, min, max, fallback) => {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

const normalizeDirection = value => (value === 'fall' ? 'fall' : 'rise');

const LANDING_RULE_TYPES = [
    'any',
    'rise',
    'fall',
    'even',
    'odd',
    'equal',
    'differs',
    'above',
    'below',
    'within_group',
    'ranked',
];

/* The evaluator re-normalizes the already-normalized strategy config on every
 * tick, so normalization must be idempotent. The flat legacy fields only carry
 * the any/rise/fall subset (normalizeCondition coerces everything else to
 * 'any' and drops the flat value/group/rank/lookback fields), so the canonical
 * `${prefix}LandingRule` object must win whenever it exists. Reading the flat
 * fields first degraded within_group/equal/even/odd/ranked landing rules to
 * type 'any' from the second evaluation onward — the bot then traded on the
 * first setup exit tick regardless of the configured landing digits. */
const normalizeLanding = (raw = {}, prefix = 'breakout') => {
    const canonical = raw[`${prefix}LandingRule`];
    const legacyType = raw[`${prefix}Landing`];
    const canonicalType = LANDING_RULE_TYPES.includes(canonical?.type) ? canonical.type : null;
    const legacyAllowedType = LANDING_RULE_TYPES.includes(legacyType) ? legacyType : null;
    const type = canonicalType || legacyAllowedType || 'any';
    const valueSource = canonical ? canonical.value : raw[`${prefix}LandingValue`];
    const groupSource = canonical ? canonical.group : raw[`${prefix}LandingGroup`];
    const rankSource = canonical ? canonical.rank : raw[`${prefix}LandingRank`];
    const lookbackSource = canonical ? canonical.lookback : raw[`${prefix}LandingLookback`];
    const rank = String(rankSource || 'most_1');
    return {
        type,
        value: clampInteger(valueSource, 0, 9, 0),
        group: String(groupSource || '0,1,2,3,4'),
        rank: /^((most|least)_(10|[1-9]))$/.test(rank) ? rank : 'most_1',
        lookback: clampInteger(lookbackSource, MIN_PERCENTAGE_HISTORY, MAX_TICK_HISTORY, 1000),
    };
};

const normalizeCondition = (raw = {}, index = 0) => ({
    id: String(raw.id || `condition-${index}`),
    source: ['moves', 'candles', 'indicator', 'digits', 'percentage'].includes(raw.source) ? raw.source : 'moves',
    lookback: clampInteger(raw.lookback, 1, MAX_TICK_HISTORY, 2),
    countMode: raw.countMode === 'at_least' ? 'at_least' : 'exact',
    movement: normalizeDirection(raw.movement),
    digitLookback: clampInteger(raw.digitLookback, 1, MAX_TICK_HISTORY, 2),
    digitCountMode: raw.digitCountMode === 'at_least' ? 'at_least' : 'exact',
    digitOperator: [
        'even',
        'odd',
        'over',
        'under',
        'equal',
        'match',
        'differs',
        'above_barrier',
        'below_barrier',
        'less_or_equal',
        'greater_or_equal',
        'range',
        'within_group',
    ].includes(raw.digitOperator)
        ? raw.digitOperator
        : 'even',
    digitValue: clampInteger(raw.digitValue, 0, 9, 0),
    digitValueMax: clampInteger(raw.digitValueMax, 0, 9, 9),
    digitGroup: String(raw.digitGroup || '0,1,2,3,4'),
    percentageLookback: clampInteger(raw.percentageLookback, MIN_PERCENTAGE_HISTORY, MAX_TICK_HISTORY, 1000),
    percentageRank: PERCENTAGE_RANK_PATTERN.test(String(raw.percentageRank)) ? String(raw.percentageRank) : 'most_1',
    percentageTest: [
        'even',
        'odd',
        'above',
        'below',
        'exact',
        'differs',
        'exact_even',
        'exact_odd',
        'within_group',
    ].includes(raw.percentageTest)
        ? raw.percentageTest
        : 'even',
    percentageScope: raw.percentageScope === 'all' ? 'all' : 'any',
    percentageValue: clampInteger(raw.percentageValue, 0, 9, 0),
    percentageTargetMode: raw.percentageTargetMode === 'ranked' ? 'ranked' : 'fixed',
    percentageTargetRank: PERCENTAGE_RANK_PATTERN.test(String(raw.percentageTargetRank))
        ? String(raw.percentageTargetRank)
        : 'most_1',
    percentageGroup: String(raw.percentageGroup || '0,1,2,3,4'),
    candleReference: raw.candleReference === 'current' ? 'current' : 'last',
    candleCount: clampInteger(raw.candleCount, 1, 500, 1),
    candleCountMode: raw.candleCountMode === 'at_least' ? 'at_least' : 'exact',
    candleTimeframe: clampInteger(raw.candleTimeframe, 1, 9999, 1),
    candleTimeframeUnit: ['s', 'm', 'h', 'd'].includes(raw.candleTimeframeUnit) ? raw.candleTimeframeUnit : 'm',
    candleDirection: raw.candleDirection === 'bearish' ? 'bearish' : 'bullish',
    indicatorLeft: ['price', 'moving_average', 'bollinger_upper', 'bollinger_middle', 'bollinger_lower'].includes(
        raw.indicatorLeft
    )
        ? raw.indicatorLeft
        : 'price',
    indicatorComparison: raw.indicatorComparison === 'below' ? 'below' : 'above',
    indicatorRight: ['price', 'moving_average', 'bollinger_upper', 'bollinger_middle', 'bollinger_lower'].includes(
        raw.indicatorRight
    )
        ? raw.indicatorRight
        : 'bollinger_upper',
    indicatorTimeframe: clampInteger(raw.indicatorTimeframe, 1, 9999, 1),
    indicatorTimeframeUnit: ['s', 'm', 'h', 'd'].includes(raw.indicatorTimeframeUnit)
        ? raw.indicatorTimeframeUnit
        : 'm',
    indicatorPriceApplied: ['open', 'high', 'low', 'close', 'median', 'typical', 'weighted'].includes(
        raw.indicatorPriceApplied
    )
        ? raw.indicatorPriceApplied
        : 'close',
    bollingerPeriod: clampInteger(raw.bollingerPeriod, 2, 500, 20),
    bollingerDeviation: Math.min(100, Math.max(0.001, Number(raw.bollingerDeviation) || 2)),
    bollingerShift: clampInteger(raw.bollingerShift, 0, 500, 0),
    bollingerAppliedPrice: ['open', 'high', 'low', 'close', 'median', 'typical', 'weighted'].includes(
        raw.bollingerAppliedPrice
    )
        ? raw.bollingerAppliedPrice
        : 'close',
    movingAveragePeriod: clampInteger(raw.movingAveragePeriod, 2, 500, 50),
    movingAverageShift: clampInteger(raw.movingAverageShift, 0, 500, 0),
    movingAverageMethod: ['simple', 'exponential', 'smoothed', 'linear_weighted'].includes(raw.movingAverageMethod)
        ? raw.movingAverageMethod
        : 'simple',
    movingAverageAppliedPrice: ['open', 'high', 'low', 'close', 'median', 'typical', 'weighted'].includes(
        raw.movingAverageAppliedPrice
    )
        ? raw.movingAverageAppliedPrice
        : 'close',
    confirmation: {
        mode: [
            'none',
            'breakout',
            'reappearance',
            'breakout_reappearance',
            'breakout_reappearance_second_breakout',
            'digit_breakout',
            'digit_breakout_reappearance',
        ].includes(raw.confirmation?.mode)
            ? raw.confirmation.mode
            : 'none',
        breakoutLanding: ['any', 'rise', 'fall'].includes(raw.confirmation?.breakoutLanding)
            ? raw.confirmation.breakoutLanding
            : 'any',
        breakoutTimeout: clampInteger(raw.confirmation?.breakoutTimeout, 1, MAX_TICK_HISTORY, 1),
        reappearanceLanding: ['any', 'rise', 'fall'].includes(raw.confirmation?.reappearanceLanding)
            ? raw.confirmation.reappearanceLanding
            : 'any',
        reappearanceTimeout: clampInteger(raw.confirmation?.reappearanceTimeout, 1, MAX_TICK_HISTORY, 1),
        secondBreakoutTimeout: clampInteger(raw.confirmation?.secondBreakoutTimeout, 1, MAX_TICK_HISTORY, 1),
        breakoutLandingRule: normalizeLanding(raw.confirmation, 'breakout'),
        reappearanceLandingRule: normalizeLanding(raw.confirmation, 'reappearance'),
        secondBreakoutLandingRule: normalizeLanding(raw.confirmation, 'secondBreakout'),
    },
    routes: {
        confirmed: ['next', 'execute', 'reset'].includes(raw.routes?.confirmed) ? raw.routes.confirmed : 'next',
        expired: ['next', 'reset'].includes(raw.routes?.expired) ? raw.routes.expired : 'reset',
    },
});

const normalizeActionRoute = (raw, actionCount) => {
    if (raw === 'stay') return 'stay';
    if (raw && typeof raw === 'object' && Number.isInteger(Number(raw.goto))) {
        return { goto: clampInteger(raw.goto, 0, Math.max(0, actionCount - 1), 0) };
    }
    return 'primary';
};

const normalizeAction = (raw = {}, index = 0, actions = []) => ({
    id: String(raw.id || `action-${index}`),
    contract: String(raw.contract || 'CALL').toUpperCase(),
    prediction: clampInteger(raw.prediction, 0, 9, 0),
    activateAfterAction: index > 0 ? clampInteger(raw.activateAfterAction, 0, Math.max(0, index - 1), index - 1) : 0,
    activateOnResult: ['win', 'loss', 'any'].includes(raw.activateOnResult) ? raw.activateOnResult : 'loss',
    activateOnCount: clampInteger(raw.activateOnCount, 1, 1000, 1),
    executionMode: raw.executionMode === 'conditional' ? 'conditional' : 'immediate',
    onWinRoute: normalizeActionRoute(raw.onWinRoute, actions.length),
    onLossRoute: normalizeActionRoute(raw.onLossRoute, actions.length),
});

export const normalizeDefaultBotStrategyConfig = (raw = {}) => {
    const paths = (Array.isArray(raw.paths) ? raw.paths : []).map((path, pathIndex) => ({
        id: String(path?.id || `path-${pathIndex}`),
        chainMode: path?.chainMode === 'custom' ? 'custom' : 'sequential',
        conditions: (Array.isArray(path?.conditions) ? path.conditions : []).map(normalizeCondition),
        actions: (Array.isArray(path?.actions) ? path.actions : []).map(normalizeAction),
    }));
    const normalized = {
        enabled: Boolean(raw.enabled),
        mode: raw.mode === 'advanced_synchronized' ? 'advanced_synchronized' : 'strategy_builder',
        blockId: String(raw.blockId || 'default-bot-strategy'),
        autoMarketMonitor: Boolean(raw.autoMarketMonitor),
        autoMarketGroups: normalizeAutoMarketGroups(raw.autoMarketGroups),
        paths,
    };
    normalized.signature = JSON.stringify(normalized);
    return normalized;
};

export const getDefaultBotStrategyContracts = config =>
    Array.from(
        new Set(
            normalizeDefaultBotStrategyConfig(config).paths.flatMap(path =>
                path.actions.map(action => action.contract).filter(Boolean)
            )
        )
    );

export const getDefaultBotStrategyTickHistory = config =>
    normalizeDefaultBotStrategyConfig(config).paths.reduce(
        (maximum, path) =>
            path.conditions.reduce(
                (conditionMaximum, condition) =>
                    Math.max(
                        conditionMaximum,
                        condition.lookback + 2,
                        condition.digitLookback + 1,
                        condition.percentageLookback,
                        condition.confirmation.breakoutTimeout +
                            condition.confirmation.reappearanceTimeout +
                            condition.confirmation.secondBreakoutTimeout +
                            2,
                        condition.confirmation.breakoutLandingRule.lookback,
                        condition.confirmation.reappearanceLandingRule.lookback,
                        condition.confirmation.secondBreakoutLandingRule.lookback
                    ),
                maximum
            ),
        10
    );

export const getDefaultBotStrategyCandleRequirements = config => {
    const requirements = new Map();
    normalizeDefaultBotStrategyConfig(config).paths.forEach(path =>
        path.conditions.forEach(condition => {
            if (!['candles', 'indicator'].includes(condition.source)) return;
            const granularity =
                condition.source === 'indicator'
                    ? getCandleTimeframeSeconds(condition.indicatorTimeframe, condition.indicatorTimeframeUnit)
                    : getCandleTimeframeSeconds(condition.candleTimeframe, condition.candleTimeframeUnit);
            const requiredCount =
                condition.source === 'indicator'
                    ? Math.max(
                          2,
                          [condition.indicatorLeft, condition.indicatorRight].some(operand =>
                              String(operand).startsWith('bollinger_')
                          )
                              ? condition.bollingerPeriod + condition.bollingerShift + 2
                              : 0,
                          [condition.indicatorLeft, condition.indicatorRight].includes('moving_average')
                              ? condition.movingAveragePeriod + condition.movingAverageShift + 2
                              : 0
                      )
                    : condition.candleCount + (condition.candleCountMode === 'exact' ? 2 : 1);
            requirements.set(granularity, Math.max(requirements.get(granularity) || 0, 10, requiredCount));
        })
    );
    return Array.from(requirements, ([granularity, count]) => ({ granularity, count }));
};

const createConditionRuntime = () => ({
    phase: 'setup',
    armedRevision: 0,
    breakoutRevision: 0,
    reappearanceRevision: 0,
});

export const createDefaultBotStrategyMarketState = ({ symbol = '', displayName = '', decimalPlaces = 2 } = {}) => ({
    symbol,
    displayName: displayName || symbol,
    decimalPlaces,
    quotes: [],
    epochs: [],
    candlesByGranularity: new Map(),
    revision: 0,
    lastTickKey: '',
    pathStates: new Map(),
});

export const resetDefaultBotStrategyMarketRuntime = state => {
    if (!state) return;
    state.pathStates = new Map();
    state.revision = 0;
};

export const seedDefaultBotStrategyTicks = (state, prices = [], epochs = [], maximum = MAX_TICK_HISTORY) => {
    state.quotes = prices.map(Number).filter(Number.isFinite).slice(-maximum);
    state.epochs = epochs.map(Number).filter(Number.isFinite).slice(-maximum);
    state.revision = state.quotes.length;
    const lastQuote = state.quotes[state.quotes.length - 1];
    const lastEpoch = state.epochs[state.epochs.length - 1];
    state.lastTickKey = `${lastEpoch || ''}:${lastQuote ?? ''}`;
    return state;
};

export const seedDefaultBotStrategyCandles = (state, granularity, candles = []) => {
    state.candlesByGranularity.set(
        Number(granularity),
        candles
            .map(candle => ({
                epoch: Number(candle.epoch),
                open: Number(candle.open),
                high: Number(candle.high),
                low: Number(candle.low),
                close: Number(candle.close),
            }))
            .filter(
                candle =>
                    Number.isFinite(candle.epoch) &&
                    [candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)
            )
            .sort((left, right) => left.epoch - right.epoch)
            .slice(-MAX_CANDLE_HISTORY)
    );
};

const updateCandlesFromTick = (state, quote, epoch) => {
    state.candlesByGranularity.forEach((candles, granularity) => {
        const candleEpoch = Math.floor(epoch / granularity) * granularity;
        const current = candles[candles.length - 1];
        if (!current || current.epoch < candleEpoch) {
            candles.push({ epoch: candleEpoch, open: quote, high: quote, low: quote, close: quote });
        } else if (current.epoch === candleEpoch) {
            current.high = Math.max(current.high, quote);
            current.low = Math.min(current.low, quote);
            current.close = quote;
        }
        if (candles.length > MAX_CANDLE_HISTORY) candles.splice(0, candles.length - MAX_CANDLE_HISTORY);
    });
};

export const ingestDefaultBotStrategyTick = (state, tick, maximum = MAX_TICK_HISTORY) => {
    const quote = Number(tick?.quote);
    const epoch = Number(tick?.epoch);
    const tickKey = `${epoch || ''}:${quote ?? ''}`;
    if (!Number.isFinite(quote) || !Number.isFinite(epoch) || tickKey === state.lastTickKey) return false;
    state.lastTickKey = tickKey;
    state.quotes.push(quote);
    state.epochs.push(epoch);
    if (state.quotes.length > maximum) state.quotes.splice(0, state.quotes.length - maximum);
    if (state.epochs.length > maximum) state.epochs.splice(0, state.epochs.length - maximum);
    state.revision += 1;
    updateCandlesFromTick(state, quote, epoch);
    return true;
};

/* Replays every cached tick the market state has not seen yet. Ticks that
 * arrive while a contract is open (settlement gap) must still reach the
 * strategy buffers, otherwise movement/lookback conditions evaluate across a
 * discontinuity and a satisfied condition can stay undetected. Alignment is by
 * tick epoch so a shared cache that was trimmed from the front, or one that
 * advanced past the state, never re-ingests old ticks. */
export const ingestDefaultBotStrategyCachedTicks = (state, cachedTicks = [], maximum = MAX_TICK_HISTORY) => {
    if (!Array.isArray(cachedTicks) || !cachedTicks.length) return 0;
    const lastEpoch = Number(state.epochs[state.epochs.length - 1] || 0);
    const firstFreshIndex = cachedTicks.findIndex(tick => Number(tick?.epoch || 0) > lastEpoch);
    const freshTicks =
        firstFreshIndex >= 0
            ? cachedTicks.slice(firstFreshIndex)
            : cachedTicks.slice(-1).filter(tick => {
                  // The cache never advanced past the ingested state; only a
                  // different latest quote on the same epoch is a real update.
                  const key = `${Number(tick?.epoch) || 0}:${tick?.quote ?? ''}`;
                  return Number(tick?.epoch || 0) === lastEpoch && key !== state.lastTickKey;
              });
    let ingested = 0;
    freshTicks.forEach(tick => {
        if (ingestDefaultBotStrategyTick(state, tick, maximum)) ingested += 1;
    });
    return ingested;
};

const getDirections = quotes => {
    const directions = [];
    for (let index = 1; index < quotes.length; index++) {
        if (quotes[index] > quotes[index - 1]) directions.push('rise');
        else if (quotes[index] < quotes[index - 1]) directions.push('fall');
        else directions.push('flat');
    }
    return directions;
};

const runMatches = (values, lookback, expected, countMode) => {
    if (values.length < lookback) return false;
    const recent = values.slice(-lookback);
    if (!recent.every(value => expected(value))) return false;
    if (countMode !== 'exact' || values.length <= lookback) return true;
    return !expected(values[values.length - lookback - 1]);
};

const matchesDigitOperator = (digit, condition) => {
    if (condition.digitOperator === 'even') return digit % 2 === 0;
    if (condition.digitOperator === 'odd') return digit % 2 !== 0;
    if (['over', 'above_barrier'].includes(condition.digitOperator)) return digit > condition.digitValue;
    if (['under', 'below_barrier'].includes(condition.digitOperator)) return digit < condition.digitValue;
    if (['equal', 'match'].includes(condition.digitOperator)) return digit === condition.digitValue;
    if (condition.digitOperator === 'differs') return digit !== condition.digitValue;
    if (condition.digitOperator === 'less_or_equal') return digit <= condition.digitValue;
    if (condition.digitOperator === 'greater_or_equal') return digit >= condition.digitValue;
    if (condition.digitOperator === 'range') {
        const lower = Math.min(condition.digitValue, condition.digitValueMax);
        const upper = Math.max(condition.digitValue, condition.digitValueMax);
        return digit >= lower && digit <= upper;
    }
    return parseDigitGroup('custom', condition.digitGroup).includes(digit);
};

const evaluateSetupCondition = (condition, state) => {
    if (condition.source === 'moves') {
        return runMatches(
            getDirections(state.quotes),
            condition.lookback,
            direction => direction === condition.movement,
            condition.countMode
        );
    }

    const digits = getDigitsFromQuotes(state.quotes, state.decimalPlaces, MAX_TICK_HISTORY);
    if (condition.source === 'digits') {
        return runMatches(
            digits,
            condition.digitLookback,
            digit => matchesDigitOperator(digit, condition),
            condition.digitCountMode
        );
    }

    if (condition.source === 'percentage') {
        const ranked = getRankedDigitsFromDigits(digits, condition.percentageLookback, condition.percentageRank);
        if (!ranked.length) return false;
        const targets =
            condition.percentageTargetMode === 'ranked'
                ? getRankedDigitsFromDigits(digits, condition.percentageLookback, condition.percentageTargetRank)
                : [condition.percentageValue];
        const group = parseDigitGroup('custom', condition.percentageGroup);
        const test = digit => {
            if (condition.percentageTest === 'even') return digit % 2 === 0;
            if (condition.percentageTest === 'odd') return digit % 2 !== 0;
            if (condition.percentageTest === 'above') return digit > condition.percentageValue;
            if (condition.percentageTest === 'below') return digit < condition.percentageValue;
            if (condition.percentageTest === 'exact') return targets.includes(digit);
            if (condition.percentageTest === 'differs') return !targets.includes(digit);
            if (condition.percentageTest === 'exact_even') return digit % 2 === 0 && targets.includes(digit);
            if (condition.percentageTest === 'exact_odd') return digit % 2 !== 0 && targets.includes(digit);
            return group.includes(digit);
        };
        const results = ranked.map(test);
        return condition.percentageScope === 'all' ? results.every(Boolean) : results.some(Boolean);
    }

    if (condition.source === 'indicator') {
        const granularity = getCandleTimeframeSeconds(condition.indicatorTimeframe, condition.indicatorTimeframeUnit);
        const candles = state.candlesByGranularity.get(granularity) || [];
        const serverEpoch = state.epochs[state.epochs.length - 1] || 0;
        if (!candles.length || !serverEpoch) return false;
        return evaluateIndicatorCondition(candles, granularity, serverEpoch, {
            left: condition.indicatorLeft,
            comparison: condition.indicatorComparison,
            right: condition.indicatorRight,
            priceApplied: condition.indicatorPriceApplied,
            bollinger: {
                period: condition.bollingerPeriod,
                deviation: condition.bollingerDeviation,
                shift: condition.bollingerShift,
                appliedPrice: condition.bollingerAppliedPrice,
            },
            movingAverage: {
                period: condition.movingAveragePeriod,
                shift: condition.movingAverageShift,
                method: condition.movingAverageMethod,
                appliedPrice: condition.movingAverageAppliedPrice,
            },
        }).matched;
    }

    const granularity = getCandleTimeframeSeconds(condition.candleTimeframe, condition.candleTimeframeUnit);
    const candles = state.candlesByGranularity.get(granularity) || [];
    if (!candles.length) return false;
    const latestEpoch = state.epochs[state.epochs.length - 1] || 0;
    const currentCandleEpoch = Math.floor(latestEpoch / granularity) * granularity;
    const directionMatches = candle =>
        condition.candleDirection === 'bullish' ? candle.close > candle.open : candle.close < candle.open;
    if (condition.candleReference === 'current') {
        const current = candles.find(item => item.epoch === currentCandleEpoch);
        return Boolean(current && directionMatches(current));
    }
    const closed = candles
        .filter(item => item.epoch < currentCandleEpoch)
        .sort((left, right) => left.epoch - right.epoch);
    return runMatches(closed, condition.candleCount, directionMatches, condition.candleCountMode);
};

const evaluateCurrentCondition = (condition, state) => {
    if (condition.source === 'moves') {
        return getDirections(state.quotes).slice(-1)[0] === condition.movement;
    }
    if (condition.source !== 'digits') return evaluateSetupCondition(condition, state);
    const digit = getDigitsFromQuotes(state.quotes, state.decimalPlaces, 1).slice(-1)[0];
    if (!Number.isInteger(digit)) return false;
    return matchesDigitOperator(digit, condition);
};

const latestMovementMatches = (state, expected) => {
    if (expected === 'any') return state.quotes.length >= 2;
    const directions = getDirections(state.quotes);
    return directions[directions.length - 1] === expected;
};

const latestLandingMatches = (state, landing) => {
    if (['any', 'rise', 'fall'].includes(landing.type)) {
        return landing.type === 'any' ? state.quotes.length > 0 : latestMovementMatches(state, landing.type);
    }
    const digits = getDigitsFromQuotes(state.quotes, state.decimalPlaces, MAX_TICK_HISTORY);
    const digit = digits[digits.length - 1];
    if (!Number.isInteger(digit)) return false;
    if (landing.type === 'even') return digit % 2 === 0;
    if (landing.type === 'odd') return digit % 2 !== 0;
    if (landing.type === 'equal') return digit === landing.value;
    if (landing.type === 'differs') return digit !== landing.value;
    if (landing.type === 'above') return digit > landing.value;
    if (landing.type === 'below') return digit < landing.value;
    if (landing.type === 'within_group') return parseDigitGroup('custom', landing.group).includes(digit);
    return getRankedDigitsFromDigits(digits, landing.lookback, landing.rank).includes(digit);
};

const advanceCondition = (condition, setupMatched, state, previousRuntime) => {
    const runtime = previousRuntime ? { ...previousRuntime } : createConditionRuntime();
    const revision = state.revision;
    const confirmation = condition.confirmation;
    if (runtime.phase === 'setup') {
        if (!setupMatched) return { runtime, event: null };
        if (confirmation.mode === 'none') return { runtime: createConditionRuntime(), event: 'confirmed' };
        return {
            runtime: {
                ...createConditionRuntime(),
                phase: confirmation.mode === 'reappearance' ? 'reappearance_departure' : 'breakout',
                armedRevision: revision,
            },
            event: null,
        };
    }
    if (runtime.phase === 'reappearance_departure') {
        if (revision <= runtime.armedRevision || evaluateCurrentCondition(condition, state)) {
            return { runtime, event: null };
        }
        return {
            runtime: { ...runtime, phase: 'reappearance', breakoutRevision: revision },
            event: null,
        };
    }
    if (runtime.phase === 'breakout') {
        if (revision - runtime.armedRevision > confirmation.breakoutTimeout) {
            return { runtime: createConditionRuntime(), event: 'expired' };
        }
        const leftSetup = !evaluateCurrentCondition(condition, state);
        const breakoutMatched = latestLandingMatches(state, confirmation.breakoutLandingRule);
        if (revision <= runtime.armedRevision || !leftSetup || !breakoutMatched) {
            return { runtime, event: null };
        }
        if (['breakout', 'digit_breakout'].includes(confirmation.mode)) {
            return { runtime: createConditionRuntime(), event: 'confirmed' };
        }
        return {
            runtime: { ...runtime, phase: 'reappearance', breakoutRevision: revision },
            event: null,
        };
    }
    if (runtime.phase === 'second_breakout') {
        if (revision - runtime.reappearanceRevision > confirmation.secondBreakoutTimeout) {
            return { runtime: createConditionRuntime(), event: 'expired' };
        }
        const leftSetupAgain = !evaluateCurrentCondition(condition, state);
        const secondBreakoutMatched = latestLandingMatches(state, confirmation.secondBreakoutLandingRule);
        if (revision <= runtime.reappearanceRevision || !leftSetupAgain || !secondBreakoutMatched) {
            return { runtime, event: null };
        }
        return { runtime: createConditionRuntime(), event: 'confirmed' };
    }
    if (revision - runtime.breakoutRevision > confirmation.reappearanceTimeout) {
        return { runtime: createConditionRuntime(), event: 'expired' };
    }
    const returnedToSetup = evaluateCurrentCondition(condition, state);
    const reappearanceMatched = latestLandingMatches(state, confirmation.reappearanceLandingRule);
    if (revision <= runtime.breakoutRevision || !returnedToSetup || !reappearanceMatched) {
        return { runtime, event: null };
    }
    if (confirmation.mode === 'breakout_reappearance_second_breakout') {
        return {
            runtime: { ...runtime, phase: 'second_breakout', reappearanceRevision: revision },
            event: null,
        };
    }
    return { runtime: createConditionRuntime(), event: 'confirmed' };
};

const getPathRuntime = (state, path) => {
    if (!state.pathStates.has(path.id)) {
        state.pathStates.set(path.id, {
            activeConditionIndex: 0,
            conditionRuntime: createConditionRuntime(),
            latched: false,
            activeActionIndex: 0,
            actionConsecutiveWins: 0,
            actionConsecutiveLosses: 0,
            actionSequence: 0,
            awaitingSettlement: false,
            minimumSignalRevision: 0,
            pendingActionReady: false,
            requiresConditionCheck: true,
        });
    }
    return state.pathStates.get(path.id);
};

const getActionSignal = (config, state, path, pathRuntime) => {
    const actionIndex = Math.min(path.actions.length - 1, Math.max(0, pathRuntime.activeActionIndex || 0));
    const action = path.actions[actionIndex];
    if (!action) return null;
    return {
        matched: true,
        pathId: path.id,
        actionIndex,
        actions: [{ ...action }],
        signalKey: `${config.signature}:${state.symbol}:${path.id}:action-${actionIndex}:${pathRuntime.actionSequence}`,
    };
};

export const markDefaultBotStrategyActionDispatched = (state, pathId, actionIndex) => {
    const pathRuntime = state?.pathStates?.get?.(pathId);
    if (!pathRuntime || Number(pathRuntime.activeActionIndex) !== Number(actionIndex)) return false;
    pathRuntime.pendingActionReady = false;
    pathRuntime.awaitingSettlement = true;
    return true;
};

export const discardDefaultBotStrategySignal = (state, pathId) => {
    const pathRuntime = state?.pathStates?.get?.(pathId);
    if (!pathRuntime || pathRuntime.awaitingSettlement || !pathRuntime.pendingActionReady) return false;
    pathRuntime.pendingActionReady = false;
    pathRuntime.requiresConditionCheck = true;
    pathRuntime.minimumSignalRevision = Math.max(
        pathRuntime.minimumSignalRevision || 0,
        Number(state.revision || 0) + 1
    );
    pathRuntime.activeConditionIndex = 0;
    pathRuntime.conditionRuntime = createConditionRuntime();
    pathRuntime.latched = false;
    return true;
};

export const shouldReplaceDefaultBotAutoMarketCandidate = (currentCandidate, nextCandidate) => {
    if (!currentCandidate) return true;
    if (currentCandidate.consumed) return false;
    const currentEpoch = Number(String(currentCandidate.tickKey || '').split(':')[0]);
    const nextEpoch = Number(String(nextCandidate?.tickKey || '').split(':')[0]);
    if (Number.isFinite(currentEpoch) && Number.isFinite(nextEpoch)) return nextEpoch >= currentEpoch;
    return true;
};

export const advanceDefaultBotStrategyAction = (
    rawConfig,
    state,
    pathId,
    actionIndex,
    isWin,
    { checkEntryConditions = true } = {}
) => {
    const config = normalizeDefaultBotStrategyConfig(rawConfig);
    const path = config.paths.find(item => item.id === pathId);
    if (!path?.actions?.length) return null;
    const pathRuntime = getPathRuntime(state, path);
    if (!pathRuntime.awaitingSettlement || Number(pathRuntime.activeActionIndex) !== Number(actionIndex)) return null;

    if (isWin) {
        pathRuntime.actionConsecutiveWins += 1;
        pathRuntime.actionConsecutiveLosses = 0;
    } else {
        pathRuntime.actionConsecutiveLosses += 1;
        pathRuntime.actionConsecutiveWins = 0;
    }

    const nextActionIndex = path.actions.findIndex((candidate, index) => {
        if (index === 0 || candidate.activateAfterAction !== actionIndex) return false;
        const resultMatches =
            candidate.activateOnResult === 'any' || (candidate.activateOnResult === 'win' ? isWin : !isWin);
        const count = isWin ? pathRuntime.actionConsecutiveWins : pathRuntime.actionConsecutiveLosses;
        return resultMatches && count >= candidate.activateOnCount;
    });

    let resolvedIndex = actionIndex;
    if (nextActionIndex > 0) {
        resolvedIndex = nextActionIndex;
    } else if (actionIndex === 0) {
        resolvedIndex = 0;
    } else {
        const settledAction = path.actions[actionIndex];
        const route = isWin ? settledAction.onWinRoute : settledAction.onLossRoute;
        resolvedIndex =
            route === 'stay'
                ? actionIndex
                : route && typeof route === 'object'
                  ? clampInteger(route.goto, 0, path.actions.length - 1, 0)
                  : 0;
    }

    const transitioned = resolvedIndex !== actionIndex;
    if (transitioned) {
        pathRuntime.actionConsecutiveWins = 0;
        pathRuntime.actionConsecutiveLosses = 0;
    }
    pathRuntime.activeActionIndex = resolvedIndex;
    pathRuntime.awaitingSettlement = false;
    pathRuntime.actionSequence += 1;
    const nextAction = path.actions[resolvedIndex];
    pathRuntime.requiresConditionCheck =
        checkEntryConditions && (resolvedIndex === 0 || nextAction.executionMode === 'conditional');
    pathRuntime.pendingActionReady = !pathRuntime.requiresConditionCheck;
    pathRuntime.minimumSignalRevision = pathRuntime.requiresConditionCheck ? state.revision + 1 : state.revision;
    pathRuntime.activeConditionIndex = 0;
    pathRuntime.conditionRuntime = createConditionRuntime();
    pathRuntime.latched = false;

    return {
        actionIndex: resolvedIndex,
        action: { ...nextAction },
        immediate: pathRuntime.pendingActionReady,
        requiresConditionCheck: pathRuntime.requiresConditionCheck,
        transitioned,
    };
};

export const defaultBotStrategyHasActionablePaths = rawConfig =>
    normalizeDefaultBotStrategyConfig(rawConfig).paths.some(path => path.actions.length > 0);

export const evaluateDefaultBotStrategy = (rawConfig, state) => {
    const config = normalizeDefaultBotStrategyConfig(rawConfig);
    if (!config.enabled) return { matched: false, reason: 'disabled' };
    for (const path of config.paths) {
        if (!path.actions.length) continue;
        const pathRuntime = getPathRuntime(state, path);
        if (pathRuntime.awaitingSettlement) continue;
        if (pathRuntime.pendingActionReady && !pathRuntime.requiresConditionCheck) {
            return getActionSignal(config, state, path, pathRuntime) || { matched: false, reason: 'waiting' };
        }
        if (state.revision < pathRuntime.minimumSignalRevision) continue;
        // A path without entry conditions follows the established no-condition
        // behavior: it qualifies immediately instead of waiting forever for a
        // condition or confirmation that was never configured.
        if (!path.conditions.length) {
            pathRuntime.activeConditionIndex = 0;
            pathRuntime.conditionRuntime = createConditionRuntime();
            pathRuntime.pendingActionReady = true;
            return getActionSignal(config, state, path, pathRuntime) || { matched: false, reason: 'waiting' };
        }
        const firstSetupMatched = evaluateSetupCondition(path.conditions[0], state);
        if (pathRuntime.latched) {
            if (!firstSetupMatched) {
                pathRuntime.latched = false;
            } else if (!pathRuntime.awaitingSettlement) {
                // The qualified signal is still armed and the setup still holds.
                // Keep it available so a deferred dispatch (blocked purchase,
                // synchronized/sniper window) can consume it without waiting for
                // the setup to break and re-form. Dispatch itself remains
                // one-shot per signal via awaitingSettlement and the execution
                // state machine, so the same event cannot purchase twice.
                return getActionSignal(config, state, path, pathRuntime) || { matched: false, reason: 'waiting' };
            } else {
                continue;
            }
        }
        let remainingConditions = path.conditions.length;
        while (remainingConditions > 0) {
            remainingConditions -= 1;
            const conditionIndex = Math.min(path.conditions.length - 1, pathRuntime.activeConditionIndex);
            const condition = path.conditions[conditionIndex];
            const setupMatched = conditionIndex === 0 ? firstSetupMatched : evaluateSetupCondition(condition, state);
            const advanced = advanceCondition(condition, setupMatched, state, pathRuntime.conditionRuntime);
            pathRuntime.conditionRuntime = advanced.runtime;
            if (!advanced.event) break;

            const route =
                path.chainMode === 'custom'
                    ? condition.routes[advanced.event] || (advanced.event === 'confirmed' ? 'next' : 'reset')
                    : advanced.event === 'confirmed'
                      ? 'next'
                      : 'reset';
            if (route === 'reset') {
                pathRuntime.activeConditionIndex = 0;
                pathRuntime.conditionRuntime = createConditionRuntime();
                break;
            }
            const shouldExecute = route === 'execute' || conditionIndex >= path.conditions.length - 1;
            if (shouldExecute) {
                pathRuntime.activeConditionIndex = 0;
                pathRuntime.conditionRuntime = createConditionRuntime();
                pathRuntime.latched = true;
                pathRuntime.pendingActionReady = true;
                return getActionSignal(config, state, path, pathRuntime) || { matched: false, reason: 'waiting' };
            }
            pathRuntime.activeConditionIndex = conditionIndex + 1;
            pathRuntime.conditionRuntime = createConditionRuntime();
        }
    }
    return { matched: false, reason: 'waiting' };
};

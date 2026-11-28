import { normalizeAutoMarketGroups } from './auto-market-groups';

const HEDGE_MONEY_MANAGEMENT_SYSTEMS = ['martingale', 'percentage', 'add', 'compound_win', 'compound_loss', 'cwr'];
const SELECTED_TICK_CONTRACTS = new Set(['TICKHIGH', 'TICKLOW']);
const DIGIT_PREDICTION_CONTRACTS = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']);
const TICK_DURATION_CONTRACTS = new Set(['TICKHIGH', 'TICKLOW', 'RUNHIGH', 'RUNLOW']);
const ONLY_RUNS_CONTRACTS = new Set(['RUNHIGH', 'RUNLOW']);
const SINGLE_BARRIER_CONTRACTS = new Set(['HIGHER', 'LOWER', 'ONETOUCH', 'NOTOUCH']);
const DOUBLE_BARRIER_CONTRACTS = new Set(['EXPIRYRANGE', 'EXPIRYMISS', 'RANGE', 'UPORDOWN']);
const ENTRY_TRIGGER_MODES = new Set([
    'none',
    'last_digit_equals',
    'distribution_rank',
    'ranked_group',
    'rise_fall_streak',
    'strategy_condition',
]);
const DIGIT_CONDITION_OPERATORS = new Set([
    'equal',
    'not_equal',
    'even',
    'odd',
    'over',
    'under',
    'above_barrier',
    'below_barrier',
    'match',
    'within_group',
]);
const RANKED_DIGIT_TARGET_PATTERN = /^(?:custom|most_(?:10|[1-9])|least_(?:10|[1-9])|top_group|bottom_group)$/;
const DEFAULT_CUSTOM_DIGIT_GROUP = '0,1,2,3,4';

const clampInteger = (value, minimum, maximum, fallback) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
};

const normalizeBarrier = value => {
    const barrier = String(value ?? '');
    return /^[+-]?\d+(?:\.\d+)?$/.test(barrier) ? barrier : undefined;
};

// Mirrors Trading Lab's custom digit-group parser: comma/space separated,
// unique, sorted, and restricted to valid Deriv digits.
export const parsePredictionHedgeDigitGroup = value =>
    Array.from(
        new Set(
            (Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/))
                .filter(item => String(item).trim() !== '')
                .map(item => Number(item))
                .filter(item => Number.isInteger(item) && item >= 0 && item <= 9)
        )
    ).sort((left, right) => left - right);

const normalizeDigitGroupText = value => parsePredictionHedgeDigitGroup(value).join(',');

const normalizeLandingRule = rule => ({
    // 'exact' (Specific digit) is a legitimate UI landing type — dropping it
    // silently degraded "breakout lands on digit X" to type 'any', which let
    // trades fire on digits that never matched the configured rule.
    type: ['any', 'even', 'odd', 'over', 'under', 'matches', 'differs', 'exact', 'ranked'].includes(rule?.type)
        ? rule.type
        : 'any',
    value: clampInteger(rule?.value, 0, 9, 0),
    rank: RANKED_DIGIT_TARGET_PATTERN.test(String(rule?.rank)) ? String(rule.rank) : 'most_1',
    lookback: clampInteger(rule?.lookback, 10, 20000, 1000),
    groupSize: clampInteger(rule?.groupSize, 1, 10, 2),
});

export const normalizePredictionHedgeCondition = (condition = {}) => {
    const rawCustomGroup =
        condition.customGroup ?? condition.groupDigits ?? condition.group ?? DEFAULT_CUSTOM_DIGIT_GROUP;
    const customGroup = normalizeDigitGroupText(rawCustomGroup) || DEFAULT_CUSTOM_DIGIT_GROUP;
    const operator = DIGIT_CONDITION_OPERATORS.has(condition.operator) ? condition.operator : 'equal';

    return {
        source: condition.source === 'percentage' ? 'percentage' : 'digits',
        count: clampInteger(condition.count, 1, 20000, 2),
        countMode: condition.countMode === 'at_least' ? 'at_least' : 'exact',
        operator,
        value: clampInteger(condition.value, 0, 9, 0),
        groupPreset: 'custom',
        customGroup,
        matchTarget: RANKED_DIGIT_TARGET_PATTERN.test(String(condition.matchTarget))
            ? String(condition.matchTarget)
            : 'custom',
        matchDigit: clampInteger(condition.matchDigit, 0, 9, 0),
        matchLookback: clampInteger(condition.matchLookback, 10, 20000, 1000),
        matchGroupSize: clampInteger(condition.matchGroupSize, 1, 10, 2),
        percentageLookback: clampInteger(condition.percentageLookback, 10, 20000, 1000),
        percentageOrder: condition.percentageOrder === 'least' ? 'least' : 'most',
        percentageRank: clampInteger(condition.percentageRank, 1, 10, 1),
        percentageOperator: DIGIT_CONDITION_OPERATORS.has(condition.percentageOperator)
            ? condition.percentageOperator
            : ['frequency_within'].includes(condition.percentageOperator)
              ? condition.percentageOperator
              : 'equal',
        percentageValue: clampInteger(condition.percentageValue, 0, 9, 0),
        percentageTarget: RANKED_DIGIT_TARGET_PATTERN.test(String(condition.percentageTarget))
            ? String(condition.percentageTarget)
            : 'custom',
        percentageTargetDigit: clampInteger(condition.percentageTargetDigit, 0, 9, 0),
        percentageTargetGroupSize: clampInteger(condition.percentageTargetGroupSize, 1, 10, 2),
        percentageTolerance: Math.max(0, Math.min(100, Number(condition.percentageTolerance) || 0.2)),
        percentageLastDigitEnabled: condition.percentageLastDigitEnabled === true,
        percentageLastDigitTarget: RANKED_DIGIT_TARGET_PATTERN.test(String(condition.percentageLastDigitTarget))
            ? String(condition.percentageLastDigitTarget)
            : 'custom',
        percentageLastDigitValue: clampInteger(condition.percentageLastDigitValue, 0, 9, 0),
        percentageLastDigitGroupSize: clampInteger(condition.percentageLastDigitGroupSize, 1, 10, 2),
        confirmation: ['breakout', 'breakout_reappearance'].includes(condition.confirmation)
            ? condition.confirmation
            : 'none',
        breakoutTicks: clampInteger(condition.breakoutTicks, 1, 20, 1),
        reappearanceTicks: clampInteger(condition.reappearanceTicks, 1, 20, 1),
        breakoutLandingEnabled: condition.breakoutLandingEnabled === true,
        breakoutLanding: normalizeLandingRule(condition.breakoutLanding),
        reappearanceLandingEnabled: condition.reappearanceLandingEnabled === true,
        reappearanceLanding: normalizeLandingRule(condition.reappearanceLanding),
    };
};

export const combinePredictionHedgeConditionResults = (results = [], logic = 'all') => {
    const normalizedResults = Array.isArray(results) ? results.map(Boolean) : [];
    if (!normalizedResults.length) return false;
    return logic === 'any' ? normalizedResults.some(Boolean) : normalizedResults.every(Boolean);
};

export const normalizePredictionHedgeEntryTrigger = (entryTrigger = {}) => {
    const rawConditions =
        Array.isArray(entryTrigger.conditions) && entryTrigger.conditions.length
            ? entryTrigger.conditions
            : [entryTrigger.condition || {}];
    const conditions = rawConditions.slice(0, 20).map(normalizePredictionHedgeCondition);

    return {
        mode: ENTRY_TRIGGER_MODES.has(entryTrigger.mode) ? entryTrigger.mode : 'none',
        checkEachTrade: entryTrigger.checkEachTrade !== false,
        recoverFirstBeforeRecheckingEntry: entryTrigger.recoverFirstBeforeRecheckingEntry === true,
        digit: clampInteger(entryTrigger.digit, 0, 9, 0),
        lookback: clampInteger(entryTrigger.lookback, 1, 20000, 1000),
        order: ['most', 'least', 'top', 'bottom'].includes(entryTrigger.order) ? entryTrigger.order : 'most',
        rank: clampInteger(entryTrigger.rank, 1, 10, 1),
        groupSize: clampInteger(entryTrigger.groupSize, 2, 10, 2),
        riseFallDirection: entryTrigger.riseFallDirection === 'fall' ? 'fall' : 'rise',
        riseFallCount: clampInteger(entryTrigger.riseFallCount, 1, 20, 2),
        conditionLogic: entryTrigger.conditionLogic === 'any' ? 'any' : 'all',
        condition: conditions[0],
        conditions,
        autoMarketMonitor: entryTrigger.autoMarketMonitor === true,
        autoMarketGroups: normalizeAutoMarketGroups(entryTrigger.autoMarketGroups),
    };
};

export const matchesPredictionHedgeDigitCondition = (digit, condition = {}, sourceDigits = []) => {
    const numericDigit = Number(digit);
    if (!Number.isInteger(numericDigit) || numericDigit < 0 || numericDigit > 9) return false;

    const operator = DIGIT_CONDITION_OPERATORS.has(condition.operator) ? condition.operator : 'equal';
    const value = clampInteger(condition.value, 0, 9, 0);
    if (operator === 'match') {
        return resolveRankedDigitMatch(
            sourceDigits,
            condition.matchTarget,
            condition.matchGroupSize,
            condition.matchDigit
        ).includes(String(numericDigit));
    }
    if (operator === 'within_group') {
        return parsePredictionHedgeDigitGroup(condition.customGroup).includes(numericDigit);
    }
    if (operator === 'not_equal') return numericDigit !== value;
    if (operator === 'even') return numericDigit % 2 === 0;
    if (operator === 'odd') return numericDigit % 2 !== 0;
    if (operator === 'over' || operator === 'above_barrier') return numericDigit > value;
    if (operator === 'under' || operator === 'below_barrier') return numericDigit < value;
    return numericDigit === value;
};

export const resolveRankedDigitMatch = (digits, target = 'custom', groupSize = 2, customDigit = 0) => {
    if (target === 'custom') {
        return [String(Math.max(0, Math.min(9, Math.floor(Number(customDigit) || 0))))];
    }

    const normalizedDigits = Array.isArray(digits) ? digits.map(String) : [];
    const frequency = Array.from({ length: 10 }, (_, digit) => ({
        digit: String(digit),
        count: normalizedDigits.filter(item => item === String(digit)).length,
    }));
    const leastFirst = target.startsWith('least_') || target === 'bottom_group';
    const ranked = frequency.sort((left, right) => {
        const countSort = leastFirst ? left.count - right.count : right.count - left.count;
        return countSort || Number(left.digit) - Number(right.digit);
    });

    if (target === 'top_group' || target === 'bottom_group') {
        const size = Math.max(1, Math.min(10, Math.floor(Number(groupSize) || 2)));
        return ranked.slice(0, size).map(item => item.digit);
    }

    const rankMatch = /^(?:most|least)_(10|[1-9])$/.exec(String(target));
    const rank = rankMatch ? Number(rankMatch[1]) : 1;
    return ranked[rank - 1] ? [ranked[rank - 1].digit] : [];
};

export const matchesPredictionHedgeLandingRule = (rule = {}, digits = []) => {
    const normalizedDigits = Array.isArray(digits) ? digits.map(String) : [];
    const currentDigit = Number(normalizedDigits[normalizedDigits.length - 1]);
    if (!Number.isInteger(currentDigit)) return false;

    const type = String(rule.type || 'any');
    const value = Math.max(0, Math.min(9, Math.floor(Number(rule.value) || 0)));
    if (type === 'any') return true;
    if (type === 'even') return currentDigit % 2 === 0;
    if (type === 'odd') return currentDigit % 2 !== 0;
    if (type === 'over') return currentDigit > value;
    if (type === 'under') return currentDigit < value;
    if (type === 'differs') return currentDigit !== value;
    if (type === 'ranked') {
        const lookback = Math.max(10, Math.min(20000, Math.floor(Number(rule.lookback) || 1000)));
        return resolveRankedDigitMatch(
            normalizedDigits.slice(-lookback),
            rule.rank || 'most_1',
            rule.groupSize,
            value
        ).includes(String(currentDigit));
    }
    return currentDigit === value;
};

export const applyCustomHedgeLegTradeOptions = (baseOptions, contractType, legOptions = {}, prediction) => {
    const contract = String(contractType || '').toUpperCase();
    const options = { ...baseOptions };

    options.prediction =
        DIGIT_PREDICTION_CONTRACTS.has(contract) || SELECTED_TICK_CONTRACTS.has(contract) ? prediction : undefined;
    if (TICK_DURATION_CONTRACTS.has(contract)) {
        const minimumDuration = ONLY_RUNS_CONTRACTS.has(contract) ? 2 : 1;
        const maximumDuration = ONLY_RUNS_CONTRACTS.has(contract) ? 5 : 10;
        options.duration = Math.max(
            minimumDuration,
            Math.min(maximumDuration, Math.floor(Number(legOptions.duration) || 2))
        );
        options.duration_unit = 't';
    }
    // Deriv rejects date_start on tick contracts. Keeping it would make an otherwise
    // valid synchronized custom leg disappear before purchase.
    if (String(options.duration_unit || '').toLowerCase() === 't') {
        options.date_start = undefined;
    }
    if (SINGLE_BARRIER_CONTRACTS.has(contract)) {
        options.barrierOffset = normalizeBarrier(legOptions.barrierOffset);
        options.secondBarrierOffset = undefined;
    } else if (DOUBLE_BARRIER_CONTRACTS.has(contract)) {
        options.barrierOffset = normalizeBarrier(legOptions.barrierOffset);
        options.secondBarrierOffset = normalizeBarrier(legOptions.secondBarrierOffset);
    } else {
        options.barrierOffset = undefined;
        options.secondBarrierOffset = undefined;
    }
    return options;
};

export const resolveLosingHedgeDirectionChange = (config = {}, hedgeResult = {}, getOppositeContractType) => {
    const contracts = Array.isArray(config.contracts) ? [...config.contracts] : [];
    const predictions = Array.isArray(config.predictions) ? [...config.predictions] : [];
    const predictionSources = Array.isArray(config.predictionSources)
        ? config.predictionSources.map(source => ({ ...source }))
        : [];
    const settledLegs = Object.values(hedgeResult?.legs || {});
    const losingLegs = settledLegs
        .map((leg, index) => ({ ...leg, index, profit: Number(leg?.profit || 0) }))
        .filter(leg => leg.result === 'loss' || leg.profit < 0);

    if (!hedgeResult?.completed || !losingLegs.length || typeof getOppositeContractType !== 'function') {
        return null;
    }

    const changes = losingLegs.reduce((resolvedChanges, losingLeg) => {
        if (losingLeg.index >= contracts.length) {
            return resolvedChanges;
        }

        const currentContract = String(contracts[losingLeg.index] || '').toUpperCase();
        const oppositeContract = getOppositeContractType(currentContract);
        if (!oppositeContract || oppositeContract === currentContract) {
            return resolvedChanges;
        }

        contracts[losingLeg.index] = oppositeContract;
        const usesManualBarrier =
            !predictionSources[losingLeg.index] || predictionSources[losingLeg.index].target === 'custom';
        if (usesManualBarrier && (currentContract === 'DIGITOVER' || currentContract === 'DIGITUNDER')) {
            const currentPrediction = Math.max(0, Math.min(9, Math.floor(Number(predictions[losingLeg.index]) || 0)));
            predictions[losingLeg.index] = 9 - currentPrediction;
        }
        resolvedChanges.push({
            index: losingLeg.index,
            from: currentContract,
            to: oppositeContract,
            profit: losingLeg.profit,
            prediction: predictions[losingLeg.index],
            mirroredBarrier: usesManualBarrier && (currentContract === 'DIGITOVER' || currentContract === 'DIGITUNDER'),
        });
        return resolvedChanges;
    }, []);

    if (!changes.length) {
        return null;
    }

    return {
        contracts,
        predictions,
        predictionSources,
        changes,
    };
};

export const normalizePredictionHedgeConfig = (config = {}) => {
    const rawContracts = Array.isArray(config.contracts)
        ? config.contracts.map(value => String(value || '').toUpperCase())
        : [];
    const activeLegIndexes = rawContracts
        .map((value, index) => ({ value, index }))
        .filter(item => Boolean(item.value) && item.value !== 'NONE')
        .slice(0, 10)
        .map(item => item.index);
    const contracts = activeLegIndexes.map(index => rawContracts[index]);
    const predictions = Array.isArray(config.predictions)
        ? activeLegIndexes.map((sourceIndex, index) =>
              SELECTED_TICK_CONTRACTS.has(contracts[index])
                  ? Math.max(1, Math.min(10, Math.floor(Number(config.predictions[sourceIndex]) || 1)))
                  : Math.max(0, Math.min(9, Math.floor(Number(config.predictions[sourceIndex]) || 0)))
          )
        : [];
    const predictionSources = Array.isArray(config.predictionSources)
        ? activeLegIndexes
              .map(sourceIndex => config.predictionSources[sourceIndex])
              .map(item => ({
                  target: /^(?:custom|most_(?:10|[1-9])|least_(?:10|[1-9]))$/.test(String(item?.target))
                      ? String(item.target)
                      : 'custom',
                  lookback: Math.max(10, Math.min(20000, Math.floor(Number(item?.lookback) || 1000))),
              }))
        : [];
    const legTradeOptions = Array.isArray(config.legTradeOptions)
        ? activeLegIndexes
              .map(sourceIndex => config.legTradeOptions[sourceIndex])
              .map(item => ({
                  duration: Math.max(1, Math.min(10, Math.floor(Number(item?.duration) || 2))),
                  duration_unit: 't',
                  barrierOffset: normalizeBarrier(item?.barrierOffset),
                  secondBarrierOffset: normalizeBarrier(item?.secondBarrierOffset),
              }))
        : [];
    const legConfigs = Array.isArray(config.legConfigs)
        ? activeLegIndexes
              .map(sourceIndex => config.legConfigs[sourceIndex])
              .map(item => ({
                  system: HEDGE_MONEY_MANAGEMENT_SYSTEMS.includes(item?.system) ? item.system : 'martingale',
                  parameter: ['compound_win', 'compound_loss'].includes(item?.system)
                      ? 1
                      : Math.max(0.01, Number(item?.parameter) || 2),
                  recoveryMode:
                      item?.system === 'cwr' && ['martingale', 'add', 'percentage'].includes(item?.recoveryMode)
                          ? item.recoveryMode
                          : 'martingale',
              }))
        : [];
    const enabled = Boolean(config.enabled && contracts.length >= 1);

    return {
        enabled,
        mode:
            enabled && ['standard', 'mirror', 'custom'].includes(config.mode)
                ? config.mode
                : enabled
                  ? 'mirror'
                  : 'none',
        contracts,
        predictions,
        predictionSources,
        legTradeOptions,
        legConfigs,
        checkConditionsEachTrade: config.checkConditionsEachTrade !== false,
        recoverFirstBeforeRecheckingEntry: config.recoverFirstBeforeRecheckingEntry === true,
        autoMarketGroups: normalizeAutoMarketGroups(config.autoMarketGroups || config.entryTrigger?.autoMarketGroups),
        entryTrigger: normalizePredictionHedgeEntryTrigger(config.entryTrigger),
    };
};

export const syncPredictionHedgeContractTypes = (tradeEngine, contracts, enabled) => {
    if (!tradeEngine?.options) return;

    const wasEnabled = Boolean(tradeEngine.predictionHedgeConfig?.enabled);

    if (enabled && !wasEnabled) {
        tradeEngine.predictionHedgeOriginalContractTypes = Array.isArray(tradeEngine.options.contractTypes)
            ? [...tradeEngine.options.contractTypes]
            : [];
    }

    const restoredContractTypes = Array.isArray(tradeEngine.predictionHedgeOriginalContractTypes)
        ? [...tradeEngine.predictionHedgeOriginalContractTypes]
        : Array.isArray(tradeEngine.options.contractTypes)
          ? [...tradeEngine.options.contractTypes]
          : [];

    tradeEngine.options.contractTypes = enabled ? [...contracts] : restoredContractTypes;
    window.BinaryBotPrivateContractTypes = [...tradeEngine.options.contractTypes];
};

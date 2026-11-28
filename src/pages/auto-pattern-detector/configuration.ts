import {
    getAutoMarketGroup,
    isAutoMarketGroupEnabled,
    normalizeAutoMarketGroups,
} from '@/external/bot-skeleton/services/tradeEngine/utils/auto-market-groups';
import type {
    APDConfig,
    APDDiffersRank,
    APDMarketGroup,
    APDMoneyManagementConfig,
    APDPredictionKind,
    APDPredictionTarget,
    APDResolvedTarget,
} from './types';

export const APD_STORAGE_KEY = 'digit_auto_pattern_detector_config_v2';
export const APD_MIN_HISTORY = 100;
export const APD_MAX_HISTORY = 5_000;
export const APD_MIN_STAKE = 0.35;
export const APD_MARKET_GROUP_OPTIONS: Array<{ value: APDMarketGroup; label: string }> = [
    { value: 'continuous_indices', label: 'Continuous indices' },
    { value: 'daily_reset_indices', label: 'Daily reset indices' },
    { value: 'jump_indices', label: 'Jump indices' },
    { value: 'include_1s_indices', label: 'Include 1-second indices' },
];

export const DEFAULT_APD_MARKET_GROUPS = normalizeAutoMarketGroups() as Record<APDMarketGroup, boolean>;

const DEFAULT_MM = (parameter: number): APDMoneyManagementConfig => ({
    enabled: false,
    type: 'none',
    parameter,
    activationTrigger: 'loss',
    activationCount: 1,
    cwrRecoveryMode: 'martingale',
    cwrRecoveryParameter: 2,
});

const makeBarrierTarget = (kind: 'over' | 'under', barrier: number, parameter: number): APDPredictionTarget => ({
    id: `${kind}:${barrier}`,
    enabled: true,
    kind,
    barrier,
    moneyManagement: DEFAULT_MM(parameter),
});

export const DEFAULT_APD_PREDICTIONS: APDPredictionTarget[] = [
    makeBarrierTarget('over', 1, 3.5),
    makeBarrierTarget('over', 2, 3),
    makeBarrierTarget('over', 3, 2),
    makeBarrierTarget('under', 8, 3.5),
    makeBarrierTarget('under', 7, 3),
    makeBarrierTarget('under', 6, 2),
    {
        id: 'differs:least_1',
        enabled: true,
        kind: 'differs',
        rank: 'least_1',
        moneyManagement: DEFAULT_MM(15),
    },
    {
        id: 'even',
        enabled: false,
        kind: 'even',
        moneyManagement: DEFAULT_MM(1.5),
    },
    {
        id: 'odd',
        enabled: false,
        kind: 'odd',
        moneyManagement: DEFAULT_MM(1.5),
    },
];

export const DEFAULT_APD_CONFIG: APDConfig = {
    historySize: 1_000,
    duration: 1,
    baseStake: APD_MIN_STAKE,
    stakeMode: 'fixed',
    percentageStake: 10,
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
    maximumActiveTrades: 0,
    maximumNormalRounds: 3,
    maximumImmediateRecoveryAttempts: 1,
    recoveryMode: 'immediate',
    trendFilterEnabled: false,
    signalQualityFilterEnabled: false,
    signalQualityMinimumPercent: 75,
    signalQualityMaximumPercent: 80,
    marketGroups: DEFAULT_APD_MARKET_GROUPS,
    dryRun: false,
    predictions: DEFAULT_APD_PREDICTIONS,
    detector: {
        minimumObservations: 70,
        confidenceThreshold: 0.755,
        minimumEdge: 0.05,
        maximumContextDepth: 2,
        maximumPatternAgeTicks: 160,
        regimeChangeThreshold: 0.12,
    },
};

const cloneDefaults = (): APDConfig => JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG)) as APDConfig;

const normalizeRank = (rank: unknown): APDDiffersRank => {
    const value = String(rank || 'least_1');
    const match = value.match(/^(least|most)_(\d+)$/);
    const position = Math.min(10, Math.max(1, Number(match?.[2] || 1)));
    return `${match?.[1] === 'most' ? 'most' : 'least'}_${position}` as APDDiffersRank;
};

export const isSignalQualificationDigitInRange = (kind: 'over' | 'under', digit: number): boolean =>
    kind === 'over' ? digit >= 0 && digit <= 8 : digit >= 1 && digit <= 9;

export const resolveSignalQualificationKind = (
    target: Pick<APDPredictionTarget, 'kind' | 'signalQualificationKind'>
): 'over' | 'under' | undefined => {
    if (target.signalQualificationKind === 'over' || target.signalQualificationKind === 'under') {
        return target.signalQualificationKind;
    }
    return target.kind === 'over' || target.kind === 'under' ? target.kind : undefined;
};

export const getSignalQualificationOptions = (
    target: APDPredictionTarget
): Array<{ kind: 'over' | 'under'; digit: number }> => {
    if (target.kind !== 'over' && target.kind !== 'under') return [];
    const options: Array<{ kind: 'over' | 'under'; digit: number }> = [];
    (['over', 'under'] as const).forEach(kind => {
        const digits =
            kind === 'over'
                ? Array.from({ length: 9 }, (_, digit) => digit)
                : Array.from({ length: 9 }, (_, index) => index + 1);
        digits.forEach(digit => {
            if (kind === target.kind && digit === target.barrier) return;
            options.push({ kind, digit });
        });
    });
    return options;
};

export const resolveSignalQualificationDigit = (target: APDPredictionTarget): number | undefined => {
    const qualificationKind = resolveSignalQualificationKind(target);
    const digit = target.signalQualificationDigit;
    if (!qualificationKind || !Number.isInteger(digit)) return undefined;
    if (!isSignalQualificationDigitInRange(qualificationKind, digit!)) return undefined;
    if (qualificationKind === target.kind && digit === target.barrier) return undefined;
    return digit;
};

export const getSignalQualificationTargetId = (target: APDPredictionTarget): string => {
    const qualificationKind = resolveSignalQualificationKind(target);
    const digit = resolveSignalQualificationDigit(target);
    return qualificationKind && digit !== undefined ? `${qualificationKind}:${digit}` : target.id;
};

const resolveStoredSignalQualification = (
    storedKind: APDPredictionKind,
    stored?: Partial<APDPredictionTarget>
): { kind?: 'over' | 'under'; digit?: number } => {
    const kind = resolveSignalQualificationKind({
        kind: storedKind,
        signalQualificationKind: stored?.signalQualificationKind,
    });
    const digit = stored?.signalQualificationDigit;
    if (!kind || !Number.isInteger(digit) || !isSignalQualificationDigitInRange(kind, digit!)) return {};
    return { kind, digit };
};

const normalizePrediction = (
    stored: Partial<APDPredictionTarget>,
    fallback: APDPredictionTarget
): APDPredictionTarget => {
    const kind = stored.kind || fallback.kind;
    const barrier =
        kind === 'over' || kind === 'under'
            ? Math.round(Number(stored.barrier ?? fallback.barrier ?? (kind === 'over' ? 3 : 7)))
            : undefined;
    const rank = kind === 'differs' ? normalizeRank(stored.rank ?? fallback.rank) : undefined;
    const id =
        kind === 'over' || kind === 'under' ? `${kind}:${barrier}` : kind === 'differs' ? `differs:${rank}` : kind;
    const storedQualification = resolveStoredSignalQualification(kind, stored);
    const explicitQualificationKind =
        stored?.signalQualificationKind === 'over' || stored?.signalQualificationKind === 'under'
            ? stored.signalQualificationKind
            : undefined;
    const qualificationIsOwnEquivalent = storedQualification.kind === kind && storedQualification.digit === barrier;
    const signalQualificationDigit =
        storedQualification.digit !== undefined && !qualificationIsOwnEquivalent
            ? storedQualification.digit
            : undefined;
    const signalQualificationKind = signalQualificationDigit === undefined ? undefined : explicitQualificationKind;
    return {
        ...fallback,
        ...stored,
        id,
        kind,
        barrier,
        rank,
        signalQualificationDigit,
        signalQualificationKind,
        enabled: stored.enabled ?? fallback.enabled,
        moneyManagement: (() => {
            const explicitlyEnabled = stored.moneyManagement?.enabled === true;
            const storedType = stored.moneyManagement?.type ?? fallback.moneyManagement.type;
            const type = explicitlyEnabled && storedType !== 'none' ? storedType : 'none';
            return {
                ...fallback.moneyManagement,
                ...stored.moneyManagement,
                enabled: type !== 'none',
                type,
            };
        })(),
    };
};

export const mergeAPDConfig = (stored?: Partial<APDConfig> | null): APDConfig => {
    const defaults = cloneDefaults();
    if (!stored) return defaults;
    const storedPredictions = Array.isArray(stored.predictions) ? stored.predictions : [];
    const fallbackById = new Map(defaults.predictions.map(target => [target.id, target]));
    const predictions = storedPredictions.length
        ? storedPredictions.map((target, index) =>
              normalizePrediction(
                  target,
                  fallbackById.get(target.id) || defaults.predictions[index] || defaults.predictions[0]
              )
          )
        : defaults.predictions;
    return {
        ...defaults,
        ...stored,
        trendFilterEnabled: stored.trendFilterEnabled === true,
        predictions,
        detector: { ...defaults.detector, ...stored.detector },
        marketGroups: normalizeAutoMarketGroups(stored.marketGroups) as Record<APDMarketGroup, boolean>,
    };
};

export const loadAPDConfig = (): APDConfig => {
    try {
        return mergeAPDConfig(JSON.parse(localStorage.getItem(APD_STORAGE_KEY) || 'null'));
    } catch {
        return cloneDefaults();
    }
};

export const saveAPDConfig = (config: APDConfig): void => {
    try {
        localStorage.setItem(APD_STORAGE_KEY, JSON.stringify(config));
    } catch {
        // A storage failure must not alter the active runtime configuration.
    }
};

export const getEnabledPredictions = (config: APDConfig): APDPredictionTarget[] =>
    config.predictions.filter(target => target.enabled);

export const validateAPDConfig = (config: APDConfig): string[] => {
    const errors: string[] = [];
    if (!getEnabledPredictions(config).length) errors.push('Enable at least one prediction before starting APD.');
    if (
        !Number.isInteger(config.historySize) ||
        config.historySize < APD_MIN_HISTORY ||
        config.historySize > APD_MAX_HISTORY
    ) {
        errors.push(`Tick history must be a whole number from ${APD_MIN_HISTORY} to ${APD_MAX_HISTORY}.`);
    }
    if (!Number.isInteger(config.duration) || config.duration < 1 || config.duration > 10) {
        errors.push('Digit duration must be a whole number from 1 to 10 ticks.');
    }
    if (!Number.isFinite(config.baseStake) || config.baseStake < APD_MIN_STAKE) {
        errors.push(`Fixed stake must be at least ${APD_MIN_STAKE.toFixed(2)}.`);
    }
    if (!Number.isFinite(config.percentageStake) || config.percentageStake < 0.01 || config.percentageStake > 100) {
        errors.push('Balance percentage must be from 0.01% to 100%.');
    }
    if (!Number.isInteger(config.maximumActiveTrades) || config.maximumActiveTrades < 0) {
        errors.push('Maximum active trades must be zero or a positive whole number.');
    }
    if (
        !Number.isInteger(config.maximumNormalRounds) ||
        config.maximumNormalRounds < 1 ||
        config.maximumNormalRounds > 3
    ) {
        errors.push('Maximum normal rounds must be from 1 to 3.');
    }
    if (
        config.recoveryMode === 'immediate' &&
        (!Number.isInteger(config.maximumImmediateRecoveryAttempts) ||
            config.maximumImmediateRecoveryAttempts < 1 ||
            config.maximumImmediateRecoveryAttempts > 20)
    ) {
        errors.push('Immediate recovery attempts must be from 1 to 20.');
    }
    if (config.signalQualityFilterEnabled) {
        if (
            !Number.isFinite(config.signalQualityMinimumPercent) ||
            config.signalQualityMinimumPercent < 1 ||
            config.signalQualityMinimumPercent > 100 ||
            !Number.isFinite(config.signalQualityMaximumPercent) ||
            config.signalQualityMaximumPercent < 1 ||
            config.signalQualityMaximumPercent > 100
        ) {
            errors.push('Signal quality range must use percentages from 1% to 100%.');
        } else if (config.signalQualityMinimumPercent > config.signalQualityMaximumPercent) {
            errors.push('Minimum signal quality cannot be greater than maximum signal quality.');
        }
    }
    const marketGroups = normalizeAutoMarketGroups(config.marketGroups) as Record<APDMarketGroup, boolean>;
    if (!APD_MARKET_GROUP_OPTIONS.some(option => option.value !== 'include_1s_indices' && marketGroups[option.value])) {
        errors.push('Enable at least one market group before starting APD.');
    }
    if (config.takeProfit < 0 || config.stopLoss < 0 || config.tradeLimit < 0) {
        errors.push('Take profit, stop loss, and trade limit cannot be negative.');
    }
    if (config.detector.minimumObservations < 10 || config.detector.minimumObservations > config.historySize) {
        errors.push('Minimum observations must be at least 10 and no larger than tick history.');
    }
    if (config.detector.confidenceThreshold < 0.5 || config.detector.confidenceThreshold > 0.99) {
        errors.push('Confidence threshold must be from 0.50 to 0.99.');
    }
    if (config.detector.maximumContextDepth < 1 || config.detector.maximumContextDepth > 3) {
        errors.push('Maximum context depth must be from 1 to 3 digits.');
    }

    const ids = new Set<string>();
    config.predictions.forEach(target => {
        if (ids.has(target.id)) errors.push(`Prediction ${target.id} is configured more than once.`);
        ids.add(target.id);
        if (
            (target.kind === 'over' || target.kind === 'under') &&
            (!Number.isInteger(target.barrier) || target.barrier! < 0 || target.barrier! > 9)
        ) {
            errors.push(`${target.id} requires a digit barrier from 0 to 9.`);
        }
        if (target.kind === 'over' && target.barrier === 9)
            errors.push('Over 9 cannot produce a valid digit contract.');
        if (target.kind === 'under' && target.barrier === 0)
            errors.push('Under 0 cannot produce a valid digit contract.');
        if (
            target.moneyManagement.enabled &&
            (!Number.isFinite(target.moneyManagement.parameter) || target.moneyManagement.parameter < 0)
        ) {
            errors.push(`${target.id} money-management value cannot be negative.`);
        }
    });
    return Array.from(new Set(errors));
};

export const getAPDMarketGroup = (symbol: string): string => getAutoMarketGroup({ symbol });

export const isAPDMarketEnabled = (config: APDConfig, symbol: string): boolean =>
    isAutoMarketGroupEnabled({ symbol }, normalizeAutoMarketGroups(config.marketGroups));

export const isAPDSignalQualityEligible = (config: APDConfig, confidence: number): boolean => {
    if (!config.signalQualityFilterEnabled) return true;
    const percentage = Number(confidence) * 100;
    const tolerance = 1e-9;
    return (
        Number.isFinite(percentage) &&
        percentage + tolerance >= config.signalQualityMinimumPercent &&
        percentage - tolerance <= config.signalQualityMaximumPercent
    );
};

export const predictionLabel = (target: Pick<APDPredictionTarget, 'kind' | 'barrier' | 'rank'>): string => {
    if (target.kind === 'over') return `Over ${target.barrier}`;
    if (target.kind === 'under') return `Under ${target.barrier}`;
    if (target.kind === 'differs') {
        const [direction, rawPosition] = normalizeRank(target.rank).split('_');
        const position = Number(rawPosition);
        const suffix = position === 1 ? 'st' : position === 2 ? 'nd' : position === 3 ? 'rd' : 'th';
        return `Differs ${position}${suffix} ${direction} appearing digit`;
    }
    return target.kind === 'even' ? 'Even' : 'Odd';
};

export const resolveRankedDigit = (counts: number[], rank: APDDiffersRank): number => {
    const [direction, rawPosition] = normalizeRank(rank).split('_');
    const position = Math.min(10, Math.max(1, Number(rawPosition))) - 1;
    const ranked = counts
        .map((count, digit) => ({ count, digit }))
        .sort((left, right) =>
            direction === 'most'
                ? right.count - left.count || left.digit - right.digit
                : left.count - right.count || left.digit - right.digit
        );
    return ranked[position]?.digit ?? 0;
};

export const resolvePredictionTarget = (target: APDPredictionTarget, counts: number[]): APDResolvedTarget => {
    if (target.kind === 'differs') {
        const barrier = resolveRankedDigit(counts, target.rank || 'least_1');
        return { targetId: target.id, kind: target.kind, barrier, label: `Differs ${barrier}` };
    }
    return {
        targetId: target.id,
        kind: target.kind,
        barrier: target.barrier,
        label: predictionLabel(target),
    };
};

export const evaluatePrediction = (target: APDResolvedTarget, digit: number): boolean => {
    switch (target.kind) {
        case 'over':
            return digit > Number(target.barrier);
        case 'under':
            return digit < Number(target.barrier);
        case 'differs':
            return digit !== Number(target.barrier);
        case 'even':
            return digit % 2 === 0;
        case 'odd':
            return digit % 2 === 1;
    }
};

export const contractTypeForPrediction = (target: Pick<APDResolvedTarget, 'kind'>): string => {
    switch (target.kind) {
        case 'over':
            return 'DIGITOVER';
        case 'under':
            return 'DIGITUNDER';
        case 'differs':
            return 'DIGITDIFF';
        case 'even':
            return 'DIGITEVEN';
        case 'odd':
            return 'DIGITODD';
    }
};

export const getEffectiveAPDBaseStake = (config: APDConfig, balance: number): number => {
    const rawStake =
        config.stakeMode === 'percentage'
            ? (balance * Math.min(100, Math.max(0.01, config.percentageStake))) / 100
            : config.baseStake;
    return Math.round(Math.max(APD_MIN_STAKE, rawStake) * 100) / 100;
};

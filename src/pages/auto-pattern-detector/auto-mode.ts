import type { MmType, StakeMode } from '../digit-trading-lab/digit-trading-engine';
import { DEFAULT_APD_CONFIG, mergeAPDConfig, validateAPDConfig } from './configuration';
import type {
    APDAutoRiskPreference,
    APDConfig,
    APDMoneyManagementConfig,
    APDPredictionTarget,
    APDRecoveryMode,
    APDSignal,
} from './types';

export type APDAutoSetupStep =
    | 'stake'
    | 'money_management'
    | 'recovery'
    | 'recovery_attempts'
    | 'limits'
    | 'risk'
    | 'review';

export interface APDAutoModeConfig {
    version: 1;
    stakeMode: StakeMode;
    baseStake: number;
    percentageStake: number;
    duration: number;
    dryRun: boolean;
    moneyManagement: APDMoneyManagementConfig;
    recoveryEnabled: boolean;
    recoveryMode: APDRecoveryMode;
    maximumRecoveryAttempts: number;
    takeProfit: number;
    stopLoss: number;
    riskPreference: APDAutoRiskPreference;
    trendFilterEnabled: boolean;
    lastStep: APDAutoSetupStep;
}

export type APDAutoQualificationBand = {
    family: 'over';
    qualificationMinimum: number;
    qualificationMaximum: number;
    executionCandidates: number[];
    policyVersion: string;
};

export const APD_AUTO_MODE_STORAGE_KEY = 'digit_auto_pattern_detector_auto_mode_v1';
export const APD_AUTO_POLICY_VERSION = 'apd-auto-qualification-v3';

const DEFAULT_AUTO_MM: APDMoneyManagementConfig = {
    enabled: false,
    type: 'none',
    parameter: 2,
    activationTrigger: 'loss',
    activationCount: 1,
    cwrRecoveryMode: 'martingale',
    cwrRecoveryParameter: 2,
};

export const DEFAULT_APD_AUTO_MODE_CONFIG: APDAutoModeConfig = {
    version: 1,
    stakeMode: DEFAULT_APD_CONFIG.stakeMode,
    baseStake: DEFAULT_APD_CONFIG.baseStake,
    percentageStake: DEFAULT_APD_CONFIG.percentageStake,
    duration: DEFAULT_APD_CONFIG.duration,
    dryRun: DEFAULT_APD_CONFIG.dryRun,
    moneyManagement: DEFAULT_AUTO_MM,
    recoveryEnabled: false,
    recoveryMode: DEFAULT_APD_CONFIG.recoveryMode,
    maximumRecoveryAttempts: DEFAULT_APD_CONFIG.maximumImmediateRecoveryAttempts,
    takeProfit: DEFAULT_APD_CONFIG.takeProfit,
    stopLoss: DEFAULT_APD_CONFIG.stopLoss,
    riskPreference: 'low',
    trendFilterEnabled: false,
    lastStep: 'stake',
};

export const APD_AUTO_QUALIFICATION_BANDS: readonly APDAutoQualificationBand[] = [
    {
        family: 'over',
        qualificationMinimum: 3,
        qualificationMaximum: 4,
        executionCandidates: [0, 1],
        policyVersion: APD_AUTO_POLICY_VERSION,
    },
    {
        family: 'over',
        qualificationMinimum: 4,
        qualificationMaximum: 6,
        executionCandidates: [1, 2, 3],
        policyVersion: APD_AUTO_POLICY_VERSION,
    },
    {
        family: 'over',
        qualificationMinimum: 6,
        qualificationMaximum: 8,
        executionCandidates: [3, 4],
        policyVersion: APD_AUTO_POLICY_VERSION,
    },
    {
        family: 'over',
        qualificationMinimum: 7,
        qualificationMaximum: 8,
        executionCandidates: [5],
        policyVersion: APD_AUTO_POLICY_VERSION,
    },
] as const;

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const clampWhole = (value: unknown, minimum: number, maximum: number, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, Math.round(parsed))) : fallback;
};
const clampNumber = (value: unknown, minimum: number, maximum: number, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
};

const normalizeMoneyManagement = (stored?: Partial<APDMoneyManagementConfig>): APDMoneyManagementConfig => {
    const type = (stored?.type ?? DEFAULT_AUTO_MM.type) as MmType;
    return {
        ...DEFAULT_AUTO_MM,
        ...stored,
        type,
        enabled: type !== 'none',
        parameter: Math.max(0, Number(stored?.parameter ?? DEFAULT_AUTO_MM.parameter)),
        activationCount: Math.max(0.01, Number(stored?.activationCount ?? DEFAULT_AUTO_MM.activationCount)),
        cwrRecoveryParameter: Math.max(0, Number(stored?.cwrRecoveryParameter ?? DEFAULT_AUTO_MM.cwrRecoveryParameter)),
    };
};

export const mergeAPDAutoModeConfig = (stored?: Partial<APDAutoModeConfig> | null): APDAutoModeConfig => ({
    ...clone(DEFAULT_APD_AUTO_MODE_CONFIG),
    ...stored,
    version: 1,
    stakeMode: stored?.stakeMode === 'percentage' ? 'percentage' : 'fixed',
    baseStake: clampNumber(stored?.baseStake, 0.35, Number.MAX_SAFE_INTEGER, DEFAULT_APD_AUTO_MODE_CONFIG.baseStake),
    percentageStake: clampNumber(stored?.percentageStake, 0.01, 100, DEFAULT_APD_AUTO_MODE_CONFIG.percentageStake),
    duration: clampWhole(stored?.duration, 1, 10, DEFAULT_APD_AUTO_MODE_CONFIG.duration),
    dryRun: stored?.dryRun === true,
    moneyManagement: normalizeMoneyManagement(stored?.moneyManagement),
    recoveryEnabled: stored?.recoveryEnabled === true,
    recoveryMode:
        stored?.recoveryMode === 'matching_signal' || stored?.recoveryMode === 'systematic'
            ? stored.recoveryMode
            : 'immediate',
    maximumRecoveryAttempts: clampWhole(
        stored?.maximumRecoveryAttempts,
        1,
        20,
        DEFAULT_APD_AUTO_MODE_CONFIG.maximumRecoveryAttempts
    ),
    takeProfit: Math.max(0, Number(stored?.takeProfit ?? DEFAULT_APD_AUTO_MODE_CONFIG.takeProfit)),
    stopLoss: Math.max(0, Number(stored?.stopLoss ?? DEFAULT_APD_AUTO_MODE_CONFIG.stopLoss)),
    riskPreference:
        stored?.riskPreference === 'medium' || stored?.riskPreference === 'high' ? stored.riskPreference : 'low',
    trendFilterEnabled: stored?.trendFilterEnabled === true,
    lastStep: [
        'stake',
        'money_management',
        'recovery',
        'recovery_attempts',
        'limits',
        'risk',
        'review',
    ].includes(String(stored?.lastStep))
        ? (stored?.lastStep as APDAutoSetupStep)
        : String(stored?.lastStep) === 'markets'
          ? 'risk'
        : 'stake',
});

export const loadAPDAutoModeConfig = (): APDAutoModeConfig => {
    try {
        return mergeAPDAutoModeConfig(JSON.parse(localStorage.getItem(APD_AUTO_MODE_STORAGE_KEY) || 'null'));
    } catch {
        return clone(DEFAULT_APD_AUTO_MODE_CONFIG);
    }
};

export const saveAPDAutoModeConfig = (config: APDAutoModeConfig): void => {
    try {
        localStorage.setItem(APD_AUTO_MODE_STORAGE_KEY, JSON.stringify(mergeAPDAutoModeConfig(config)));
    } catch {
        // Storage failure must not mutate the active Auto session.
    }
};

const mirrorUnderBarrier = (overBarrier: number): number => 9 - overBarrier;

export const getAutoExecutionCandidates = (kind: 'over' | 'under', qualificationBarrier: number): number[] => {
    const overQualification = kind === 'over' ? qualificationBarrier : mirrorUnderBarrier(qualificationBarrier);
    const candidates = new Set<number>();
    APD_AUTO_QUALIFICATION_BANDS.forEach(band => {
        if (overQualification < band.qualificationMinimum || overQualification > band.qualificationMaximum) return;
        band.executionCandidates.forEach(barrier =>
            candidates.add(kind === 'over' ? barrier : mirrorUnderBarrier(barrier))
        );
    });
    return Array.from(candidates).sort((left, right) => (kind === 'over' ? left - right : right - left));
};

export const getAutoRiskEnvelope = (kind: 'over' | 'under', riskPreference: APDAutoRiskPreference): number[] => {
    const overBarriers =
        riskPreference === 'low' ? [0, 1, 2] : riskPreference === 'medium' ? [1, 2, 3, 4] : [2, 3, 4, 5];
    return kind === 'over' ? overBarriers : overBarriers.map(mirrorUnderBarrier).sort((left, right) => right - left);
};

const qualificationBarriers = (kind: 'over' | 'under'): number[] =>
    kind === 'over' ? [3, 4, 5, 6, 7, 8] : [6, 5, 4, 3, 2, 1];

export const buildAutoModePredictions = (config: APDAutoModeConfig): APDPredictionTarget[] => {
    const targets: APDPredictionTarget[] = [];
    (['over', 'under'] as const).forEach(kind => {
        const riskEnvelope = new Set(getAutoRiskEnvelope(kind, config.riskPreference));
        qualificationBarriers(kind).forEach(qualificationBarrier => {
            getAutoExecutionCandidates(kind, qualificationBarrier)
                .filter(executionBarrier => riskEnvelope.has(executionBarrier))
                .forEach(executionBarrier => {
                    targets.push({
                        id: `auto:${kind}:q${qualificationBarrier}:e${executionBarrier}`,
                        enabled: true,
                        kind,
                        barrier: executionBarrier,
                        signalQualificationKind: kind,
                        signalQualificationDigit: qualificationBarrier,
                        moneyManagement: clone(config.moneyManagement),
                    });
                });
        });
    });
    return targets;
};

export const buildAutoModeRuntimeConfig = (auto: APDAutoModeConfig, manual: APDConfig): APDConfig => {
    const normalized = mergeAPDAutoModeConfig(auto);
    return {
        ...mergeAPDConfig(manual),
        runtimeMode: 'auto',
        autoRiskPreference: normalized.riskPreference,
        autoPolicyVersion: APD_AUTO_POLICY_VERSION,
        stakeMode: normalized.stakeMode,
        baseStake: normalized.baseStake,
        percentageStake: normalized.percentageStake,
        duration: normalized.duration,
        dryRun: normalized.dryRun,
        takeProfit: normalized.takeProfit,
        stopLoss: normalized.stopLoss,
        tradeLimit: 0,
        maximumActiveTrades: 1,
        maximumNormalRounds: 1,
        maximumImmediateRecoveryAttempts: normalized.maximumRecoveryAttempts,
        recoveryMode: normalized.recoveryMode,
        recoveryEnabled: normalized.recoveryEnabled,
        trendFilterEnabled: normalized.trendFilterEnabled,
        signalQualityFilterEnabled: false,
        predictions: buildAutoModePredictions(normalized),
    };
};

export const validateAPDAutoModeConfig = (auto: APDAutoModeConfig, manual: APDConfig): string[] => {
    const normalized = mergeAPDAutoModeConfig(auto);
    const errors = validateAPDConfig(buildAutoModeRuntimeConfig(normalized, manual));
    if (!buildAutoModePredictions(normalized).length)
        errors.push('The selected Auto risk ceiling has no eligible contracts.');
    return Array.from(new Set(errors));
};

const getQualificationBarrier = (signal: APDSignal): number =>
    Number(signal.qualificationTarget?.barrier ?? signal.target.barrier ?? 0);

const getBarrierRisk = (signal: APDSignal): number => {
    const barrier = Number(signal.target.barrier ?? 0);
    return signal.target.kind === 'under' ? 9 - barrier : barrier;
};

const getRiskPreferenceTier = (signal: APDSignal, riskPreference: APDAutoRiskPreference): number => {
    const barrierRisk = getBarrierRisk(signal);
    if (riskPreference === 'low') return barrierRisk <= 2 ? 0 : 1;
    if (barrierRisk === 2 || barrierRisk === 3) return 0;
    if (riskPreference === 'medium') return barrierRisk === 1 ? 1 : 2;
    return barrierRisk === 4 ? 1 : 2;
};

export const scoreAutoModeSignal = (signal: APDSignal, now = Date.now()): number => {
    const qualificationBarrier = getQualificationBarrier(signal);
    const qualificationStrictness =
        signal.target.kind === 'under' ? (9 - qualificationBarrier) / 8 : qualificationBarrier / 8;
    const sampleStrength = Math.min(1, signal.sampleSize / 250);
    const freshness = Math.max(0, 1 - (now - signal.createdAt) / 5_000);
    const trendAlignment = signal.trendAlignment === 'aligned' ? 0.04 : 0;
    return (
        signal.confidence * 0.5 +
        signal.hitRate * 0.2 +
        sampleStrength * 0.1 +
        qualificationStrictness * 0.11 +
        freshness * 0.05 +
        trendAlignment
    );
};

export const compareAutoModeSignals = (
    left: APDSignal,
    right: APDSignal,
    now = Date.now(),
    riskPreference: APDAutoRiskPreference = 'low'
): number => {
    const scoreDifference = scoreAutoModeSignal(right, now) - scoreAutoModeSignal(left, now);
    if (Math.abs(scoreDifference) > 0.015) return scoreDifference;
    const preferenceDifference =
        getRiskPreferenceTier(left, riskPreference) - getRiskPreferenceTier(right, riskPreference);
    if (preferenceDifference !== 0) return preferenceDifference;
    const safetyDifference = getBarrierRisk(left) - getBarrierRisk(right);
    if (safetyDifference !== 0) return safetyDifference;
    const qualificationDifference = getQualificationBarrier(right) - getQualificationBarrier(left);
    if (qualificationDifference !== 0) return qualificationDifference;
    return right.createdAt - left.createdAt || left.activationId.localeCompare(right.activationId);
};

export const describeAutoSignalRoute = (signal: APDSignal): string => {
    const qualification = signal.qualificationTarget;
    if (!qualification) return signal.target.label;
    return `${qualification.label} qualification → ${signal.target.label} execution`;
};

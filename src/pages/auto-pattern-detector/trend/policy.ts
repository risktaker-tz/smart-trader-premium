export interface DigitTrendPolicy {
    version: string;
    /** Maximum live evidence retained per market worker. */
    analysisWindow: number;
    recentWindow: number;
    windows: {
        overUnder: readonly number[];
        differs: readonly number[];
        parity: readonly number[];
    };
    adaptive: {
        agreementConfidenceBonus: number;
        disagreementConfidencePenalty: number;
    };
    hierarchy: {
        strengthRatio: number;
        patternRatio: number;
        minimumMajorBias: number;
        minimumDirectionalWeight: number;
        minimumBroadAgreement: number;
        broadRefreshDivisor: number;
        maximumBroadRefreshTicks: number;
    };
    entry: {
        minimumConfidence: number;
        minimumHorizonAgreement: number;
    };
    minimumMaturitySamples: number;
    transitionConfirmationSamples: number;
    transitionConfidenceDecay: number;
    exitConfidenceFloor: number;
    flatRateTolerance: number;
    overUnder: {
        strongMinRun: number;
        strongMaxInterruption: number;
        strongMinResidence: number;
        mediumMinRun: number;
        mediumMaxRun: number;
        mediumMaxInterruption: number;
        mediumMinResidence: number;
        weakMinRun: number;
        weakMaxRun: number;
        weakMinResidence: number;
        consolidationMinTransitionRate: number;
        consolidationMaxResidenceImbalance: number;
    };
    differs: {
        strongMinGap: number;
        strongMinAverageGap: number;
        mediumMinGap: number;
        mediumMinAverageGap: number;
        weakMinGap: number;
        minimumDecline: number;
    };
    parity: {
        strongMinRun: number;
        strongMaxInterruption: number;
        strongMinResidence: number;
        mediumMinRun: number;
        mediumMaxRun: number;
        mediumMaxInterruption: number;
        mediumMinResidence: number;
        weakMinRun: number;
        consolidationMinTransitionRate: number;
    };
}

export const DIGIT_TREND_POLICY_V1: Readonly<DigitTrendPolicy> = Object.freeze({
    version: 'apd-digit-trend-v4',
    // APD still owns the user-configured history (1,000 by default). The
    // trend worker retains at most this bounded evidence set from that same
    // canonical history, with no extra request or subscription.
    analysisWindow: 20_000,
    recentWindow: 40,
    windows: {
        // Run-based families react on the short horizon and require broader
        // residence agreement before confidence can increase.
        overUnder: [40, 120, 360],
        // Recurrence and distribution patterns require more evidence than a
        // run, so Differs may use the full default 1,000-tick history.
        differs: [100, 300, 1_000],
        parity: [40, 120, 360],
    },
    adaptive: {
        agreementConfidenceBonus: 0.05,
        disagreementConfidencePenalty: 0.2,
    },
    hierarchy: {
        strengthRatio: 1 / 2,
        patternRatio: 1 / 4,
        minimumMajorBias: 0.04,
        minimumDirectionalWeight: 0.5,
        minimumBroadAgreement: 2 / 3,
        broadRefreshDivisor: 100,
        maximumBroadRefreshTicks: 100,
    },
    entry: {
        minimumConfidence: 0.45,
        minimumHorizonAgreement: 2 / 3,
    },
    minimumMaturitySamples: 30,
    transitionConfirmationSamples: 3,
    transitionConfidenceDecay: 0.08,
    exitConfidenceFloor: 0.25,
    flatRateTolerance: 0.005,
    overUnder: {
        strongMinRun: 11,
        strongMaxInterruption: 3,
        strongMinResidence: 0.58,
        mediumMinRun: 4,
        mediumMaxRun: 7,
        mediumMaxInterruption: 2,
        mediumMinResidence: 0.54,
        weakMinRun: 2,
        weakMaxRun: 3,
        weakMinResidence: 0.5,
        consolidationMinTransitionRate: 0.45,
        consolidationMaxResidenceImbalance: 0.12,
    },
    differs: {
        strongMinGap: 7,
        strongMinAverageGap: 5,
        mediumMinGap: 4,
        mediumMinAverageGap: 3,
        weakMinGap: 2,
        minimumDecline: 0.01,
    },
    parity: {
        strongMinRun: 5,
        strongMaxInterruption: 2,
        strongMinResidence: 0.56,
        mediumMinRun: 3,
        mediumMaxRun: 4,
        mediumMaxInterruption: 2,
        mediumMinResidence: 0.53,
        weakMinRun: 2,
        consolidationMinTransitionRate: 0.55,
    },
});

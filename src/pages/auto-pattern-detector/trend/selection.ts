import type { APDPattern, APDPredictionTarget, APDResolvedTarget } from '../types';
import { DIGIT_TREND_POLICY_V1, type DigitTrendPolicy } from './policy';
import type { AnyDigitTrendState, DiffersTrendEvidence, DigitTrendSnapshot, DigitTrendStrength } from './types';

export const NO_TREND_COMPATIBLE_ENTRY = 'NO TREND-COMPATIBLE ENTRY';

export interface DigitTrendSelection {
    state: AnyDigitTrendState | null;
    reason: 'eligible' | typeof NO_TREND_COMPATIBLE_ENTRY;
}

export interface DigitTrendEntryDecision {
    allowed: boolean;
    state: AnyDigitTrendState | null;
    reason:
        | 'trend-aligned'
        | 'unsupported-target'
        | 'insufficient-evidence'
        | 'consolidating'
        | 'user-pattern-countertrend'
        | 'cross-horizon-conflict'
        | 'low-confidence'
        | 'entry-pattern-pending';
}

const strengthRank: Record<DigitTrendStrength, number> = {
    strong: 4,
    medium: 3,
    weak: 2,
    consolidation: 1,
    insufficient: 0,
};

const familyRank: Record<AnyDigitTrendState['family'], number> = {
    over_under: 0,
    parity: 1,
    differs: 2,
};

const compareStates = (left: AnyDigitTrendState, right: AnyDigitTrendState): number =>
    strengthRank[right.strength] - strengthRank[left.strength] ||
    right.confidence - left.confidence ||
    familyRank[left.family] - familyRank[right.family] ||
    (left.family === 'differs' ? (left.evidence as DiffersTrendEvidence).targetDigit : -1) -
        (right.family === 'differs' ? (right.evidence as DiffersTrendEvidence).targetDigit : -1);

export const selectUserEligibleTrend = (
    snapshot: DigitTrendSnapshot,
    configuredTargets: APDPredictionTarget[]
): DigitTrendSelection => {
    const targets = configuredTargets.filter(target => target.enabled);
    const enabledKinds = new Set(targets.map(target => target.kind));
    const candidates: AnyDigitTrendState[] = [];

    if (
        (snapshot.overUnder.direction === 'over' && enabledKinds.has('over')) ||
        (snapshot.overUnder.direction === 'under' && enabledKinds.has('under')) ||
        ((['consolidation', 'insufficient'] as const).includes(
            snapshot.overUnder.direction as 'consolidation' | 'insufficient'
        ) &&
            (enabledKinds.has('over') || enabledKinds.has('under')))
    ) {
        candidates.push(snapshot.overUnder);
    }

    if (
        (snapshot.parity.direction === 'even' && enabledKinds.has('even')) ||
        (snapshot.parity.direction === 'odd' && enabledKinds.has('odd')) ||
        ((['consolidation', 'insufficient'] as const).includes(
            snapshot.parity.direction as 'consolidation' | 'insufficient'
        ) &&
            (enabledKinds.has('even') || enabledKinds.has('odd')))
    ) {
        candidates.push(snapshot.parity);
    }

    targets
        .filter(target => target.kind === 'differs')
        .forEach(target => {
            if (Number.isInteger(target.barrier) && target.barrier! >= 0 && target.barrier! <= 9) {
                candidates.push(snapshot.differsByDigit[target.barrier!]);
                return;
            }
            candidates.push(...Object.values(snapshot.differsByDigit));
        });

    const uniqueCandidates = Array.from(new Set(candidates)).sort(compareStates);
    return uniqueCandidates.length
        ? { state: uniqueCandidates[0], reason: 'eligible' }
        : { state: null, reason: NO_TREND_COMPATIBLE_ENTRY };
};

const trendForTarget = (snapshot: DigitTrendSnapshot, target: APDResolvedTarget): AnyDigitTrendState | null => {
    if (target.kind === 'over' || target.kind === 'under') return snapshot.overUnder;
    if (target.kind === 'even' || target.kind === 'odd') return snapshot.parity;
    if (target.kind === 'differs' && Number.isInteger(target.barrier) && target.barrier! >= 0 && target.barrier! <= 9) {
        return snapshot.differsByDigit[target.barrier!] ?? null;
    }
    return null;
};

export const evaluateTrendEntry = (
    snapshot: DigitTrendSnapshot,
    target: APDResolvedTarget,
    policy: DigitTrendPolicy = DIGIT_TREND_POLICY_V1
): DigitTrendEntryDecision => {
    const state = trendForTarget(snapshot, target);
    if (!state) return { allowed: false, state: null, reason: 'unsupported-target' };
    if (state.direction === 'insufficient' || state.phase === 'building') {
        return { allowed: false, state, reason: 'insufficient-evidence' };
    }
    if (state.direction === 'consolidation' || state.phase === 'consolidating') {
        return { allowed: false, state, reason: 'consolidating' };
    }
    const expectedDirection = target.kind === 'differs' ? 'differs' : target.kind;
    if (state.horizonAgreement < policy.entry.minimumHorizonAgreement) {
        return { allowed: false, state, reason: 'cross-horizon-conflict' };
    }
    if (state.confidence < policy.entry.minimumConfidence) {
        return { allowed: false, state, reason: 'low-confidence' };
    }
    // Trend mode never rewrites the user's contract. A configured target that
    // opposes the classified regime is rejected instead of being substituted
    // or allowed through as a noisy countertrend entry.
    if (state.direction !== expectedDirection) {
        return { allowed: false, state, reason: 'user-pattern-countertrend' };
    }
    if (!state.hierarchy.entryReady) {
        return { allowed: false, state, reason: 'entry-pattern-pending' };
    }
    return { allowed: true, state, reason: 'trend-aligned' };
};

export const filterTrendEligiblePatterns = (
    snapshot: DigitTrendSnapshot,
    patterns: APDPattern[],
    policy: DigitTrendPolicy = DIGIT_TREND_POLICY_V1
): APDPattern[] => patterns.filter(pattern => evaluateTrendEntry(snapshot, pattern.target, policy).allowed);

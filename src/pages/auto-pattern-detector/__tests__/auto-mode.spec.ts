jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import {
    APD_AUTO_POLICY_VERSION,
    buildAutoModePredictions,
    buildAutoModeRuntimeConfig,
    compareAutoModeSignals,
    DEFAULT_APD_AUTO_MODE_CONFIG,
    getAutoExecutionCandidates,
    getAutoRiskEnvelope,
    mergeAPDAutoModeConfig,
} from '../auto-mode';
import { DEFAULT_APD_CONFIG } from '../configuration';
import type { APDSignal } from '../types';

const makeSignal = (input: {
    id: string;
    kind: 'over' | 'under';
    qualification: number;
    execution: number;
    createdAt?: number;
}): APDSignal => ({
    id: input.id,
    activationId: input.id,
    sessionId: 'auto-run',
    market: 'R_100',
    marketName: 'Volatility 100 Index',
    patternId: 'pattern-1',
    patternVersion: 1,
    target: {
        targetId: `${input.kind}:${input.execution}`,
        kind: input.kind,
        barrier: input.execution,
        label: `${input.kind} ${input.execution}`,
    },
    qualificationTarget: {
        targetId: `${input.kind}:${input.qualification}`,
        kind: input.kind,
        barrier: input.qualification,
        label: `${input.kind} ${input.qualification}`,
    },
    trigger: 5,
    context: [1, 2, 3],
    confidence: 0.8,
    hitRate: 0.78,
    sampleSize: 120,
    allowedRounds: 1,
    tickIndex: 100,
    epoch: 1_000,
    createdAt: input.createdAt ?? 10_000,
});

describe('APD guided Auto Mode policy', () => {
    it('defaults to conservative settings with Trend and recovery disabled', () => {
        const config = mergeAPDAutoModeConfig(null);

        expect(config.riskPreference).toBe('low');
        expect(config.trendFilterEnabled).toBe(false);
        expect(config.recoveryEnabled).toBe(false);
        expect(config.moneyManagement.type).toBe('none');
    });

    it('implements the approved overlapping Over qualification bands', () => {
        expect(getAutoExecutionCandidates('over', 3)).toEqual([0, 1]);
        expect(getAutoExecutionCandidates('over', 4)).toEqual([0, 1, 2, 3]);
        expect(getAutoExecutionCandidates('over', 5)).toEqual([1, 2, 3]);
        expect(getAutoExecutionCandidates('over', 6)).toEqual([1, 2, 3, 4]);
        expect(getAutoExecutionCandidates('over', 7)).toEqual([3, 4, 5]);
        expect(getAutoExecutionCandidates('over', 8)).toEqual([3, 4, 5]);
    });

    it('mirrors the qualification and execution barriers for Under', () => {
        expect(getAutoExecutionCandidates('under', 6)).toEqual([9, 8]);
        expect(getAutoExecutionCandidates('under', 5)).toEqual([9, 8, 7, 6]);
        expect(getAutoExecutionCandidates('under', 4)).toEqual([8, 7, 6]);
        expect(getAutoExecutionCandidates('under', 3)).toEqual([8, 7, 6, 5]);
        expect(getAutoExecutionCandidates('under', 2)).toEqual([6, 5, 4]);
        expect(getAutoExecutionCandidates('under', 1)).toEqual([6, 5, 4]);
    });

    it('intersects generated candidates with the selected risk ceiling', () => {
        expect(getAutoRiskEnvelope('over', 'low')).toEqual([0, 1, 2]);
        expect(getAutoRiskEnvelope('under', 'low')).toEqual([9, 8, 7]);
        expect(getAutoRiskEnvelope('over', 'medium')).toEqual([1, 2, 3, 4]);
        expect(getAutoRiskEnvelope('under', 'medium')).toEqual([8, 7, 6, 5]);
        expect(getAutoRiskEnvelope('over', 'high')).toEqual([2, 3, 4, 5]);
        expect(getAutoRiskEnvelope('under', 'high')).toEqual([7, 6, 5, 4]);

        const lowTargets = buildAutoModePredictions({ ...DEFAULT_APD_AUTO_MODE_CONFIG, riskPreference: 'low' });
        expect(new Set(lowTargets.map(target => target.kind))).toEqual(new Set(['over', 'under']));
        expect(lowTargets.every(target => target.kind === 'over' || target.kind === 'under')).toBe(true);
        expect(lowTargets.filter(target => target.kind === 'over').every(target => Number(target.barrier) <= 2)).toBe(
            true
        );
        expect(lowTargets.filter(target => target.kind === 'under').every(target => Number(target.barrier) >= 7)).toBe(
            true
        );
    });

    it('compiles Auto into the existing APD runtime with one settled trade per signal', () => {
        const runtime = buildAutoModeRuntimeConfig(DEFAULT_APD_AUTO_MODE_CONFIG, DEFAULT_APD_CONFIG);

        expect(runtime.runtimeMode).toBe('auto');
        expect(runtime.autoPolicyVersion).toBe(APD_AUTO_POLICY_VERSION);
        expect(runtime.maximumActiveTrades).toBe(1);
        expect(runtime.maximumNormalRounds).toBe(1);
        expect(runtime.trendFilterEnabled).toBe(false);
        expect(runtime.recoveryEnabled).toBe(false);
        expect(runtime.predictions.every(target => target.kind === 'over' || target.kind === 'under')).toBe(true);
    });

    it('uses the existing Manual market-group scope without creating a second Auto scope', () => {
        const manual = {
            ...DEFAULT_APD_CONFIG,
            marketGroups: { ...DEFAULT_APD_CONFIG.marketGroups, jump_indices: false },
        };
        const runtime = buildAutoModeRuntimeConfig(DEFAULT_APD_AUTO_MODE_CONFIG, manual);

        expect(runtime.marketGroups.jump_indices).toBe(false);
        expect(runtime.marketGroups.daily_reset_indices).toBe(true);
    });

    it('uses the safer eligible barrier as the deterministic tie breaker', () => {
        const now = 10_000;
        const overOne = makeSignal({ id: 'over-one', kind: 'over', qualification: 4, execution: 1 });
        const overThree = makeSignal({ id: 'over-three', kind: 'over', qualification: 4, execution: 3 });
        const underEight = makeSignal({ id: 'under-eight', kind: 'under', qualification: 5, execution: 8 });
        const underSix = makeSignal({ id: 'under-six', kind: 'under', qualification: 5, execution: 6 });

        expect([overThree, overOne].sort((left, right) => compareAutoModeSignals(left, right, now))[0].id).toBe(
            'over-one'
        );
        expect([underSix, underEight].sort((left, right) => compareAutoModeSignals(left, right, now))[0].id).toBe(
            'under-eight'
        );
    });

    it('prefers each selected mode normal range while retaining qualified advanced barriers', () => {
        const now = 10_000;
        const overOne = makeSignal({ id: 'over-one', kind: 'over', qualification: 6, execution: 1 });
        const overTwo = makeSignal({ id: 'over-two', kind: 'over', qualification: 6, execution: 2 });
        const overFour = makeSignal({ id: 'over-four', kind: 'over', qualification: 6, execution: 4 });
        const overFive = makeSignal({ id: 'over-five', kind: 'over', qualification: 7, execution: 5 });
        const underEight = makeSignal({ id: 'under-eight', kind: 'under', qualification: 3, execution: 8 });
        const underSeven = makeSignal({ id: 'under-seven', kind: 'under', qualification: 3, execution: 7 });
        const underFive = makeSignal({ id: 'under-five', kind: 'under', qualification: 3, execution: 5 });
        const underFour = makeSignal({ id: 'under-four', kind: 'under', qualification: 2, execution: 4 });

        expect(
            [overFour, overOne, overTwo].sort((left, right) => compareAutoModeSignals(left, right, now, 'medium'))[0]
                .id
        ).toBe('over-two');
        expect(
            [underFive, underEight, underSeven].sort((left, right) =>
                compareAutoModeSignals(left, right, now, 'medium')
            )[0].id
        ).toBe('under-seven');
        expect(
            [overFive, overFour, overTwo].sort((left, right) => compareAutoModeSignals(left, right, now, 'high'))[0]
                .id
        ).toBe('over-two');
        expect(
            [underFour, underFive, underSeven].sort((left, right) =>
                compareAutoModeSignals(left, right, now, 'high')
            )[0].id
        ).toBe('under-seven');
    });
});

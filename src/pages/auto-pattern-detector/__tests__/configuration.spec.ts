jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import {
    DEFAULT_APD_CONFIG,
    evaluatePrediction,
    getAPDMarketGroup,
    getEnabledPredictions,
    getSignalQualificationOptions,
    getSignalQualificationTargetId,
    isAPDMarketEnabled,
    isAPDSignalQualityEligible,
    mergeAPDConfig,
    resolveRankedDigit,
    validateAPDConfig,
} from '../configuration';
import type { APDPredictionTarget } from '../types';

describe('APD configuration', () => {
    it('starts with the required targets and leaves even and odd disabled', () => {
        expect(getEnabledPredictions(DEFAULT_APD_CONFIG).map(target => target.id)).toEqual([
            'over:1',
            'over:2',
            'over:3',
            'under:8',
            'under:7',
            'under:6',
            'differs:least_1',
        ]);
        expect(DEFAULT_APD_CONFIG.predictions.find(target => target.id === 'even')?.enabled).toBe(false);
        expect(DEFAULT_APD_CONFIG.predictions.find(target => target.id === 'odd')?.enabled).toBe(false);
        expect(DEFAULT_APD_CONFIG.predictions.every(target => target.moneyManagement.enabled === false)).toBe(true);
        expect(DEFAULT_APD_CONFIG.predictions.every(target => target.moneyManagement.type === 'none')).toBe(true);
        expect(DEFAULT_APD_CONFIG.dryRun).toBe(false);
        expect(DEFAULT_APD_CONFIG.maximumImmediateRecoveryAttempts).toBe(1);
        expect(DEFAULT_APD_CONFIG.trendFilterEnabled).toBe(false);
        expect(DEFAULT_APD_CONFIG.signalQualityFilterEnabled).toBe(false);
        expect(DEFAULT_APD_CONFIG.signalQualityMinimumPercent).toBe(75);
        expect(DEFAULT_APD_CONFIG.signalQualityMaximumPercent).toBe(80);
        expect(Object.values(DEFAULT_APD_CONFIG.marketGroups).every(Boolean)).toBe(true);
    });

    it('applies the optional signal-quality range inclusively', () => {
        const config = {
            ...DEFAULT_APD_CONFIG,
            signalQualityFilterEnabled: true,
            signalQualityMinimumPercent: 75,
            signalQualityMaximumPercent: 80,
        };

        expect(isAPDSignalQualityEligible(config, 0.75)).toBe(true);
        expect(isAPDSignalQualityEligible(config, 0.8)).toBe(true);
        expect(isAPDSignalQualityEligible(config, 0.749)).toBe(false);
        expect(isAPDSignalQualityEligible(config, 0.801)).toBe(false);
        expect(
            isAPDSignalQualityEligible(
                { ...config, signalQualityMinimumPercent: 29, signalQualityMaximumPercent: 29 },
                0.29
            )
        ).toBe(true);
        expect(validateAPDConfig({ ...config, signalQualityMinimumPercent: 81 })).toContain(
            'Minimum signal quality cannot be greater than maximum signal quality.'
        );
    });

    it('migrates older saved settings to one immediate recovery attempt', () => {
        const migrated = mergeAPDConfig({ recoveryMode: 'immediate' });
        expect(migrated.maximumImmediateRecoveryAttempts).toBe(1);
        expect(migrated.trendFilterEnabled).toBe(false);
        expect(Object.values(migrated.marketGroups).every(Boolean)).toBe(true);
    });

    it('preserves explicit digit trend filter opt-in', () => {
        expect(mergeAPDConfig({ trendFilterEnabled: true }).trendFilterEnabled).toBe(true);
    });

    it('fails closed when legacy money-management settings have no explicit enablement', () => {
        const legacyMoneyManagement = { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement } as Partial<
            (typeof DEFAULT_APD_CONFIG.predictions)[number]['moneyManagement']
        >;
        delete legacyMoneyManagement.enabled;
        const migrated = mergeAPDConfig({
            predictions: [
                {
                    id: 'over:1',
                    kind: 'over',
                    barrier: 1,
                    enabled: true,
                    moneyManagement: {
                        ...legacyMoneyManagement,
                        type: 'martingale',
                        parameter: 4,
                    } as (typeof DEFAULT_APD_CONFIG.predictions)[number]['moneyManagement'],
                },
            ],
        });

        expect(migrated.predictions[0].moneyManagement.enabled).toBe(false);
        expect(migrated.predictions[0].moneyManagement.type).toBe('none');
        expect(migrated.predictions[0].moneyManagement.parameter).toBe(4);
    });

    it('uses the MM type as the single visible activation source', () => {
        const enabled = mergeAPDConfig({
            predictions: [
                {
                    ...DEFAULT_APD_CONFIG.predictions[0],
                    moneyManagement: {
                        ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement,
                        enabled: true,
                        type: 'add',
                        parameter: 0.5,
                    },
                },
            ],
        });
        const disabled = mergeAPDConfig({
            predictions: [
                {
                    ...DEFAULT_APD_CONFIG.predictions[0],
                    moneyManagement: {
                        ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement,
                        enabled: true,
                        type: 'none',
                    },
                },
            ],
        });

        expect(enabled.predictions[0].moneyManagement).toMatchObject({ enabled: true, type: 'add', parameter: 0.5 });
        expect(disabled.predictions[0].moneyManagement).toMatchObject({ enabled: false, type: 'none' });
    });

    it('does not throw while validating an already-mounted legacy config without market groups', () => {
        const legacyConfig = { ...DEFAULT_APD_CONFIG, marketGroups: undefined } as unknown as typeof DEFAULT_APD_CONFIG;

        expect(() => validateAPDConfig(legacyConfig)).not.toThrow();
    });

    it('classifies APD market groups without mixing derived families', () => {
        expect(getAPDMarketGroup('R_100')).toBe('continuous_indices');
        expect(getAPDMarketGroup('1HZ25V')).toBe('continuous_indices');
        expect(getAPDMarketGroup('RDBULL')).toBe('daily_reset_indices');
        expect(getAPDMarketGroup('BOOM500')).toBe('crash_boom');
        expect(getAPDMarketGroup('JD50')).toBe('jump_indices');
        expect(getAPDMarketGroup('RB100')).toBe('range_break_indices');
        expect(getAPDMarketGroup('stpRNG3')).toBe('step_indices');
        expect(getAPDMarketGroup('WLDEUR')).toBe('forex_basket');
        expect(getAPDMarketGroup('WLDXAU')).toBe('commodity_basket');
        expect(
            isAPDMarketEnabled(
                {
                    ...DEFAULT_APD_CONFIG,
                    marketGroups: { ...DEFAULT_APD_CONFIG.marketGroups, include_1s_indices: false },
                },
                '1HZ25V'
            )
        ).toBe(false);
    });

    it('rejects a configuration with no enabled prediction', () => {
        const config = {
            ...DEFAULT_APD_CONFIG,
            predictions: DEFAULT_APD_CONFIG.predictions.map(target => ({ ...target, enabled: false })),
        };
        expect(validateAPDConfig(config)).toContain('Enable at least one prediction before starting APD.');
    });

    it('resolves ranked digits deterministically with digit order as the tie breaker', () => {
        const counts = [1, 1, 5, 5, 3, 3, 3, 2, 2, 2];
        expect(resolveRankedDigit(counts, 'least_1')).toBe(0);
        expect(resolveRankedDigit(counts, 'least_2')).toBe(1);
        expect(resolveRankedDigit(counts, 'most_1')).toBe(2);
        expect(resolveRankedDigit(counts, 'most_2')).toBe(3);
    });

    it('links signal qualification to the prediction digit by default', () => {
        DEFAULT_APD_CONFIG.predictions.forEach(target => {
            expect(target.signalQualificationDigit).toBeUndefined();
            expect(getSignalQualificationTargetId(target)).toBe(target.id);
        });
        const migrated = mergeAPDConfig({
            predictions: [{ id: 'over:4', kind: 'over', barrier: 4, enabled: true } as unknown as APDPredictionTarget],
        });
        expect(getSignalQualificationTargetId(migrated.predictions[0])).toBe('over:4');
    });

    it('keeps a valid custom signal qualification digit and strips invalid ones', () => {
        const customOver = mergeAPDConfig({
            predictions: [
                {
                    id: 'over:2',
                    kind: 'over',
                    barrier: 2,
                    enabled: true,
                    signalQualificationDigit: 4,
                    moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
                },
            ],
        });
        expect(customOver.predictions[0].signalQualificationDigit).toBe(4);
        expect(customOver.predictions[0].signalQualificationKind).toBeUndefined();
        expect(customOver.predictions[0]).toMatchObject({ id: 'over:2', barrier: 2 });
        expect(getSignalQualificationTargetId(customOver.predictions[0])).toBe('over:4');

        const stripped = mergeAPDConfig({
            predictions: [
                {
                    id: 'under:7',
                    kind: 'under',
                    barrier: 7,
                    enabled: true,
                    signalQualificationDigit: 0,
                    moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
                },
            ],
        });
        expect(stripped.predictions[0].signalQualificationDigit).toBeUndefined();
        expect(getSignalQualificationTargetId(stripped.predictions[0])).toBe('under:7');
    });

    it('supports cross-direction qualification digits from the full stack of paths', () => {
        const crossUnder = mergeAPDConfig({
            predictions: [
                {
                    id: 'over:2',
                    kind: 'over',
                    barrier: 2,
                    enabled: true,
                    signalQualificationDigit: 4,
                    signalQualificationKind: 'under',
                    moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
                },
            ],
        });
        expect(crossUnder.predictions[0]).toMatchObject({
            id: 'over:2',
            barrier: 2,
            signalQualificationDigit: 4,
            signalQualificationKind: 'under',
        });
        expect(getSignalQualificationTargetId(crossUnder.predictions[0])).toBe('under:4');

        const crossOver = mergeAPDConfig({
            predictions: [
                {
                    id: 'under:7',
                    kind: 'under',
                    barrier: 7,
                    enabled: true,
                    signalQualificationDigit: 8,
                    signalQualificationKind: 'over',
                    moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
                },
            ],
        });
        expect(getSignalQualificationTargetId(crossOver.predictions[0])).toBe('over:8');

        const invalidRange = mergeAPDConfig({
            predictions: [
                {
                    id: 'over:2',
                    kind: 'over',
                    barrier: 2,
                    enabled: true,
                    signalQualificationDigit: 0,
                    signalQualificationKind: 'under',
                    moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
                },
            ],
        });
        expect(invalidRange.predictions[0].signalQualificationDigit).toBeUndefined();
        expect(invalidRange.predictions[0].signalQualificationKind).toBeUndefined();

        const ownEquivalent = mergeAPDConfig({
            predictions: [
                {
                    id: 'over:2',
                    kind: 'over',
                    barrier: 2,
                    enabled: true,
                    signalQualificationDigit: 2,
                    signalQualificationKind: 'over',
                    moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
                },
            ],
        });
        expect(ownEquivalent.predictions[0].signalQualificationDigit).toBeUndefined();
        expect(getSignalQualificationTargetId(ownEquivalent.predictions[0])).toBe('over:2');
    });

    it('offers the full stack of qualification digits across both directions except the own equivalent', () => {
        const overTwo = { ...DEFAULT_APD_CONFIG.predictions[0], id: 'over:2', kind: 'over' as const, barrier: 2 };
        const underSeven = { ...DEFAULT_APD_CONFIG.predictions[0], id: 'under:7', kind: 'under' as const, barrier: 7 };
        const overOptions = getSignalQualificationOptions(overTwo);
        const underOptions = getSignalQualificationOptions(underSeven);
        expect(overOptions.filter(option => option.kind === 'over').map(option => option.digit)).toEqual([
            0, 1, 3, 4, 5, 6, 7, 8,
        ]);
        expect(overOptions.filter(option => option.kind === 'under').map(option => option.digit)).toEqual([
            1, 2, 3, 4, 5, 6, 7, 8, 9,
        ]);
        expect(underOptions.filter(option => option.kind === 'under').map(option => option.digit)).toEqual([
            1, 2, 3, 4, 5, 6, 8, 9,
        ]);
        expect(underOptions.filter(option => option.kind === 'over').map(option => option.digit)).toEqual([
            0, 1, 2, 3, 4, 5, 6, 7, 8,
        ]);
        expect(
            getSignalQualificationOptions(DEFAULT_APD_CONFIG.predictions.find(target => target.id === 'even')!)
        ).toEqual([]);
    });

    it('evaluates every supported prediction with exact digit semantics', () => {
        expect(evaluatePrediction({ targetId: 'over:3', kind: 'over', barrier: 3, label: 'Over 3' }, 4)).toBe(true);
        expect(evaluatePrediction({ targetId: 'under:7', kind: 'under', barrier: 7, label: 'Under 7' }, 7)).toBe(false);
        expect(
            evaluatePrediction({ targetId: 'differs:least_1', kind: 'differs', barrier: 4, label: 'Differs 4' }, 4)
        ).toBe(false);
        expect(evaluatePrediction({ targetId: 'even', kind: 'even', label: 'Even' }, 0)).toBe(true);
        expect(evaluatePrediction({ targetId: 'odd', kind: 'odd', label: 'Odd' }, 9)).toBe(true);
    });
});

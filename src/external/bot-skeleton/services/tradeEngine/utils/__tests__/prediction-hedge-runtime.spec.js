import {
    applyCustomHedgeLegTradeOptions,
    combinePredictionHedgeConditionResults,
    matchesPredictionHedgeDigitCondition,
    matchesPredictionHedgeLandingRule,
    normalizePredictionHedgeCondition,
    normalizePredictionHedgeConfig,
    normalizePredictionHedgeEntryTrigger,
    parsePredictionHedgeDigitGroup,
    resolveLosingHedgeDirectionChange,
    resolveRankedDigitMatch,
    syncPredictionHedgeContractTypes,
} from '../prediction-hedge-runtime';

describe('prediction hedge custom IF conditions', () => {
    it('parses the same comma-separated digit groups as Trading Lab', () => {
        expect(parsePredictionHedgeDigitGroup('4, 0, 2, 4, 9, invalid, 12')).toEqual([0, 2, 4, 9]);
        expect(parsePredictionHedgeDigitGroup('')).toEqual([]);
    });

    it('normalizes legacy and new condition values into one runtime shape', () => {
        expect(
            normalizePredictionHedgeCondition({
                count: 3,
                countMode: 'at_least',
                operator: 'within_group',
                customGroup: '4,0,2,4',
            })
        ).toMatchObject({
            source: 'digits',
            count: 3,
            countMode: 'at_least',
            operator: 'within_group',
            value: 0,
            groupPreset: 'custom',
            customGroup: '0,2,4',
        });
        expect(normalizePredictionHedgeCondition({ operator: 'within_group', customGroup: '' })).toMatchObject({
            operator: 'within_group',
            customGroup: '0,1,2,3,4',
        });
    });

    it('evaluates equal, barrier, and within-group filters using required user values', () => {
        expect(matchesPredictionHedgeDigitCondition('5', { operator: 'equal', value: 5 })).toBe(true);
        expect(matchesPredictionHedgeDigitCondition('5', { operator: 'equal', value: 4 })).toBe(false);
        expect(matchesPredictionHedgeDigitCondition('7', { operator: 'above_barrier', value: 5 })).toBe(true);
        expect(matchesPredictionHedgeDigitCondition('3', { operator: 'below_barrier', value: 5 })).toBe(true);
        expect(
            matchesPredictionHedgeDigitCondition('3', {
                operator: 'within_group',
                customGroup: '0,1,2,3,4',
            })
        ).toBe(true);
        expect(
            matchesPredictionHedgeDigitCondition('8', {
                operator: 'within_group',
                customGroup: '0,1,2,3,4',
            })
        ).toBe(false);
    });

    it('keeps auto-market and condition fields in normalized saved configuration', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            entryTrigger: {
                mode: 'strategy_condition',
                autoMarketMonitor: true,
                condition: {
                    operator: 'within_group',
                    customGroup: '0,1,2,3,4',
                    count: 4,
                },
            },
        });

        expect(config.entryTrigger).toMatchObject({
            mode: 'strategy_condition',
            autoMarketMonitor: true,
            condition: {
                operator: 'within_group',
                customGroup: '0,1,2,3,4',
                count: 4,
            },
        });
    });

    it('migrates one legacy condition into the multi-condition runtime shape', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            entryTrigger: {
                mode: 'strategy_condition',
                condition: { operator: 'equal', value: 7 },
            },
        });

        expect(config.entryTrigger.conditionLogic).toBe('all');
        expect(config.entryTrigger.conditions).toHaveLength(1);
        expect(config.entryTrigger.conditions[0]).toMatchObject({ operator: 'equal', value: 7 });
        expect(config.entryTrigger.condition).toEqual(config.entryTrigger.conditions[0]);
    });

    it('normalizes multiple conditions and combines ALL or ANY without ambiguity', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            entryTrigger: {
                mode: 'strategy_condition',
                conditionLogic: 'any',
                conditions: [
                    { operator: 'equal', value: 2 },
                    { operator: 'within_group', customGroup: '5,7,9' },
                ],
            },
        });

        expect(config.entryTrigger.conditionLogic).toBe('any');
        expect(config.entryTrigger.conditions).toHaveLength(2);
        expect(config.entryTrigger.condition).toEqual(config.entryTrigger.conditions[0]);
        expect(combinePredictionHedgeConditionResults([true, false], 'all')).toBe(false);
        expect(combinePredictionHedgeConditionResults([true, false], 'any')).toBe(true);
        expect(combinePredictionHedgeConditionResults([], 'any')).toBe(false);
    });

    it('migrates recover-first as off and preserves it only when explicitly enabled', () => {
        const legacy = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            entryTrigger: { mode: 'strategy_condition' },
        });
        const enabled = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            recoverFirstBeforeRecheckingEntry: true,
            entryTrigger: { mode: 'strategy_condition', recoverFirstBeforeRecheckingEntry: true },
        });

        expect(legacy.recoverFirstBeforeRecheckingEntry).toBe(false);
        expect(legacy.entryTrigger.recoverFirstBeforeRecheckingEntry).toBe(false);
        expect(enabled.recoverFirstBeforeRecheckingEntry).toBe(true);
        expect(enabled.entryTrigger.recoverFirstBeforeRecheckingEntry).toBe(true);
    });

    it('normalizes the normal-trade rise/fall streak without affecting other trigger modes', () => {
        expect(
            normalizePredictionHedgeEntryTrigger({
                mode: 'rise_fall_streak',
                riseFallDirection: 'fall',
                riseFallCount: 4,
            })
        ).toMatchObject({
            mode: 'rise_fall_streak',
            riseFallDirection: 'fall',
            riseFallCount: 4,
        });
        expect(normalizePredictionHedgeEntryTrigger({ mode: 'unknown' }).mode).toBe('none');
    });
});

describe('prediction hedge landing confirmation', () => {
    const digits = ['1', '3', '3', '4', '7'];

    it('supports optional direct digit landing rules', () => {
        expect(matchesPredictionHedgeLandingRule({ type: 'any' }, digits)).toBe(true);
        expect(matchesPredictionHedgeLandingRule({ type: 'odd' }, digits)).toBe(true);
        expect(matchesPredictionHedgeLandingRule({ type: 'even' }, digits)).toBe(false);
        expect(matchesPredictionHedgeLandingRule({ type: 'over', value: 5 }, digits)).toBe(true);
        expect(matchesPredictionHedgeLandingRule({ type: 'under', value: 5 }, digits)).toBe(false);
        expect(matchesPredictionHedgeLandingRule({ type: 'matches', value: 7 }, digits)).toBe(true);
        expect(matchesPredictionHedgeLandingRule({ type: 'differs', value: 7 }, digits)).toBe(false);
        expect(matchesPredictionHedgeLandingRule({ type: 'exact', value: 7 }, digits)).toBe(true);
        expect(matchesPredictionHedgeLandingRule({ type: 'exact', value: 3 }, digits)).toBe(false);
        expect(matchesPredictionHedgeLandingRule({ type: 'exact', value: 5 }, digits)).toBe(false);
    });

    it('keeps the "Specific digit" landing type through normalization instead of degrading it to any', () => {
        const normalized = normalizePredictionHedgeCondition({
            confirmation: 'breakout',
            breakoutLandingEnabled: true,
            breakoutLanding: { type: 'exact', value: 7 },
        });
        expect(normalized.breakoutLandingEnabled).toBe(true);
        expect(normalized.breakoutLanding).toMatchObject({ type: 'exact', value: 7 });
        // Re-normalization (the evaluator normalizes on every tick) must be a
        // fixed point.
        expect(normalizePredictionHedgeCondition(normalized).breakoutLanding).toMatchObject({
            type: 'exact',
            value: 7,
        });
        // A configured "lands on 7" rule must block a tick that landed on 3.
        expect(matchesPredictionHedgeLandingRule(normalized.breakoutLanding, ['1', '3'])).toBe(false);
        expect(matchesPredictionHedgeLandingRule(normalized.breakoutLanding, ['1', '7'])).toBe(true);
    });

    it('supports ranked and grouped landing rules from the same market buffer', () => {
        expect(
            matchesPredictionHedgeLandingRule({ type: 'ranked', rank: 'most_1', lookback: 10, groupSize: 2 }, [
                '3',
                '3',
                '7',
            ])
        ).toBe(false);
        expect(
            matchesPredictionHedgeLandingRule({ type: 'ranked', rank: 'top_group', lookback: 10, groupSize: 2 }, [
                '3',
                '3',
                '7',
            ])
        ).toBe(true);
    });
});

describe('prediction hedge runtime configuration', () => {
    const createEngine = () => ({
        options: { contractTypes: ['DIGITOVER'] },
        predictionHedgeConfig: { enabled: false },
    });

    afterEach(() => {
        delete window.BinaryBotPrivateContractTypes;
    });

    it('activates both configured contracts for synchronized purchasing', () => {
        const engine = createEngine();

        syncPredictionHedgeContractTypes(engine, ['DIGITOVER', 'DIGITUNDER'], true);

        expect(engine.options.contractTypes).toEqual(['DIGITOVER', 'DIGITUNDER']);
        expect(window.BinaryBotPrivateContractTypes).toEqual(['DIGITOVER', 'DIGITUNDER']);
    });

    it('restores the original single contract when hedging is disabled', () => {
        const engine = createEngine();

        syncPredictionHedgeContractTypes(engine, ['DIGITOVER', 'DIGITUNDER'], true);
        engine.predictionHedgeConfig.enabled = true;
        syncPredictionHedgeContractTypes(engine, [], false);

        expect(engine.options.contractTypes).toEqual(['DIGITOVER']);
        expect(window.BinaryBotPrivateContractTypes).toEqual(['DIGITOVER']);
    });

    it('leaves normal contract selection intact when hedging was never enabled', () => {
        const engine = createEngine();

        syncPredictionHedgeContractTypes(engine, [], false);

        expect(engine.options.contractTypes).toEqual(['DIGITOVER']);
        expect(window.BinaryBotPrivateContractTypes).toEqual(['DIGITOVER']);
    });

    it('preserves duplicate custom contracts with independent predictions', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITDIFF', 'DIGITDIFF'],
            predictions: [0, 9],
            legConfigs: [
                { system: 'martingale', parameter: 2 },
                { system: 'add', parameter: 1 },
            ],
        });

        expect(config.contracts).toEqual(['DIGITDIFF', 'DIGITDIFF']);
        expect(config.predictions).toEqual([0, 9]);
        expect(config.legConfigs).toEqual([
            { system: 'martingale', parameter: 2, recoveryMode: 'martingale' },
            { system: 'add', parameter: 1, recoveryMode: 'martingale' },
        ]);
        expect(config.enabled).toBe(true);
        expect(config.mode).toBe('custom');
    });

    it('preserves every repeated Matches leg and its configured barrier in order', () => {
        const predictions = [1, 2, 3, 4, 6];
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: predictions.map(() => 'DIGITMATCH'),
            predictions,
            legTradeOptions: predictions.map(() => ({ duration: 1 })),
            legConfigs: predictions.map(() => ({ system: 'martingale', parameter: 2 })),
        });

        expect(config.contracts).toEqual(predictions.map(() => 'DIGITMATCH'));
        expect(config.predictions).toEqual(predictions);
        expect(config.legTradeOptions).toHaveLength(predictions.length);
        expect(config.legConfigs).toHaveLength(predictions.length);
    });

    it('removes unrelated numeric parameters from compound win and loss policies', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            predictions: [5, 5],
            legConfigs: [
                { system: 'compound_win', parameter: 99 },
                { system: 'compound_loss', parameter: 0.25 },
            ],
        });

        expect(config.legConfigs).toEqual([
            { system: 'compound_win', parameter: 1, recoveryMode: 'martingale' },
            { system: 'compound_loss', parameter: 1, recoveryMode: 'martingale' },
        ]);
    });

    it('keeps the selected CWR recovery method and value', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            predictions: [5, 5],
            legConfigs: [
                { system: 'cwr', parameter: 0.5, recoveryMode: 'add' },
                { system: 'cwr', parameter: 10, recoveryMode: 'percentage' },
            ],
        });

        expect(config.legConfigs).toEqual([
            { system: 'cwr', parameter: 0.5, recoveryMode: 'add' },
            { system: 'cwr', parameter: 10, recoveryMode: 'percentage' },
        ]);
    });

    it('keeps every configured custom leg up to the supported synchronized limit', () => {
        const contracts = Array.from({ length: 12 }, (_, index) => (index % 2 ? 'DIGITOVER' : 'DIGITUNDER'));
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts,
            predictions: Array.from({ length: 12 }, (_, index) => index),
        });

        expect(config.contracts).toHaveLength(10);
        expect(config.predictions).toHaveLength(10);
        expect(config.contracts[0]).toBe('DIGITUNDER');
        expect(config.contracts[9]).toBe('DIGITOVER');
    });

    it('filters disabled hedge legs while allowing one active synchronized contract', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['NONE', 'DIGITMATCH'],
            predictions: [0, 7],
            predictionSources: [
                { target: 'custom', lookback: 1000 },
                { target: 'most_1', lookback: 2000 },
            ],
        });

        expect(config.enabled).toBe(true);
        expect(config.contracts).toEqual(['DIGITMATCH']);
        expect(config.predictions).toEqual([7]);
        expect(config.predictionSources).toEqual([{ target: 'most_1', lookback: 2000 }]);
    });

    it('normalizes ranked prediction sources without changing manual defaults', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITMATCH', 'DIGITDIFF'],
            predictions: [5, 4],
            predictionSources: [
                { target: 'most_1', lookback: 2000 },
                { target: 'invalid', lookback: 2 },
            ],
        });

        expect(config.predictionSources).toEqual([
            { target: 'most_1', lookback: 2000 },
            { target: 'custom', lookback: 10 },
        ]);
    });

    it('keeps selected tick and tick-only duration specific to High/Low Tick legs', () => {
        const options = applyCustomHedgeLegTradeOptions(
            { duration: 1, duration_unit: 'm', barrierOffset: '+5' },
            'TICKHIGH',
            { duration: 5 },
            4
        );

        expect(options).toMatchObject({
            duration: 5,
            duration_unit: 't',
            prediction: 4,
        });
        expect(options.barrierOffset).toBeUndefined();
        expect(options.secondBarrierOffset).toBeUndefined();
    });

    it('restricts Only Ups and Only Downs hedge legs to two through five ticks', () => {
        expect(applyCustomHedgeLegTradeOptions({}, 'RUNHIGH', { duration: 1 }).duration).toBe(2);
        expect(applyCustomHedgeLegTradeOptions({}, 'RUNLOW', { duration: 9 }).duration).toBe(5);
        expect(applyCustomHedgeLegTradeOptions({}, 'RUNHIGH', { duration: 4 }).duration).toBe(4);
    });

    it('removes unsupported scheduled starts from tick-based custom hedge legs', () => {
        const options = applyCustomHedgeLegTradeOptions(
            { duration: 1, duration_unit: 't', date_start: 1234567890 },
            'DIGITMATCH',
            { duration: 1 },
            6
        );

        expect(options).toMatchObject({ duration: 1, duration_unit: 't', prediction: 6 });
        expect(options.date_start).toBeUndefined();
    });

    it('changes every settled losing hedge leg and preserves winning legs', () => {
        const change = resolveLosingHedgeDirectionChange(
            {
                contracts: ['DIGITDIFF', 'DIGITEVEN', 'DIGITOVER'],
                predictions: [0, 0, 2],
                predictionSources: [
                    { target: 'custom', lookback: 1000 },
                    { target: 'custom', lookback: 1000 },
                    { target: 'custom', lookback: 1000 },
                ],
            },
            {
                completed: true,
                legs: {
                    DIGITDIFF_0: { result: 'win', profit: 0.2 },
                    DIGITEVEN_1: { result: 'loss', profit: -0.35 },
                    DIGITOVER_2: { result: 'loss', profit: -0.1 },
                },
            },
            contract => ({ DIGITEVEN: 'DIGITODD', DIGITOVER: 'DIGITUNDER' })[contract] || contract
        );

        expect(change.changes).toEqual([
            {
                index: 1,
                from: 'DIGITEVEN',
                to: 'DIGITODD',
                profit: -0.35,
                prediction: 0,
                mirroredBarrier: false,
            },
            {
                index: 2,
                from: 'DIGITOVER',
                to: 'DIGITUNDER',
                profit: -0.1,
                prediction: 7,
                mirroredBarrier: true,
            },
        ]);
        expect(change.contracts).toEqual(['DIGITDIFF', 'DIGITODD', 'DIGITUNDER']);
        expect(change.predictions).toEqual([0, 0, 7]);
        expect(change.predictionSources[2].target).toBe('custom');
    });

    it.each([
        [0, 9],
        [1, 8],
        [2, 7],
        [8, 1],
        [9, 0],
    ])('mirrors Over and Under barrier %s to %s when reversing', (prediction, expected) => {
        const change = resolveLosingHedgeDirectionChange(
            { contracts: ['DIGITOVER'], predictions: [prediction] },
            {
                completed: true,
                legs: {
                    DIGITOVER_0: { result: 'loss', profit: -0.35 },
                },
            },
            contract => (contract === 'DIGITOVER' ? 'DIGITUNDER' : contract)
        );

        expect(change.contracts).toEqual(['DIGITUNDER']);
        expect(change.predictions).toEqual([expected]);
    });

    it('does not force barrier mirroring for ranked Over and Under predictions', () => {
        const change = resolveLosingHedgeDirectionChange(
            {
                contracts: ['DIGITOVER'],
                predictions: [2],
                predictionSources: [{ target: 'most_1', lookback: 1000 }],
            },
            {
                completed: true,
                legs: {
                    DIGITOVER_0: { result: 'loss', profit: -0.35 },
                },
            },
            contract => (contract === 'DIGITOVER' ? 'DIGITUNDER' : contract)
        );

        expect(change.contracts).toEqual(['DIGITUNDER']);
        expect(change.predictions).toEqual([2]);
        expect(change.predictionSources).toEqual([{ target: 'most_1', lookback: 1000 }]);
        expect(change.changes[0].mirroredBarrier).toBe(false);
    });

    it('does not change hedge direction before a losing leg has settled', () => {
        expect(
            resolveLosingHedgeDirectionChange(
                { contracts: ['DIGITEVEN', 'DIGITODD'] },
                { completed: false, legs: {} },
                contract => contract
            )
        ).toBeNull();
    });

    it('keeps simple hedge money management systems free of CWR recovery settings', () => {
        const config = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            legConfigs: [
                { system: 'martingale', parameter: 3, recoveryMode: 'percentage' },
                { system: 'add', parameter: 1, recoveryMode: 'add' },
            ],
        });

        expect(config.legConfigs).toEqual([
            { system: 'martingale', parameter: 3, recoveryMode: 'martingale' },
            { system: 'add', parameter: 1, recoveryMode: 'martingale' },
        ]);
    });

    it('applies one or two barriers only to contracts that require them', () => {
        const touch = applyCustomHedgeLegTradeOptions({ duration: 5, duration_unit: 'm' }, 'ONETOUCH', {
            barrierOffset: '+0.5',
            secondBarrierOffset: '-0.5',
        });
        const range = applyCustomHedgeLegTradeOptions({ duration: 5, duration_unit: 'm' }, 'RANGE', {
            barrierOffset: '+0.5',
            secondBarrierOffset: '-0.5',
        });

        expect(touch.barrierOffset).toBe('+0.5');
        expect(touch.secondBarrierOffset).toBeUndefined();
        expect(range.barrierOffset).toBe('+0.5');
        expect(range.secondBarrierOffset).toBe('-0.5');
    });

    it('preserves the shared duration for ordinary duration-only contracts', () => {
        const rise = applyCustomHedgeLegTradeOptions(
            { duration: 3, duration_unit: 'm', barrierOffset: '+1' },
            'CALL',
            { duration: 8 },
            7
        );

        expect(rise.duration).toBe(3);
        expect(rise.duration_unit).toBe('m');
        expect(rise.prediction).toBeUndefined();
        expect(rise.barrierOffset).toBeUndefined();
    });

    it('resolves custom and all ranked digit match targets deterministically', () => {
        const digits = ['9', '9', '9', '4', '4', '2'];

        expect(resolveRankedDigitMatch(digits, 'custom', 2, 7)).toEqual(['7']);
        expect(resolveRankedDigitMatch(digits, 'most_1')).toEqual(['9']);
        expect(resolveRankedDigitMatch(digits, 'most_2')).toEqual(['4']);
        expect(resolveRankedDigitMatch(digits, 'least_1')).toEqual(['0']);
        expect(resolveRankedDigitMatch(digits, 'least_10')).toEqual(['9']);
        expect(resolveRankedDigitMatch(digits, 'top_group', 2)).toEqual(['9', '4']);
        expect(resolveRankedDigitMatch(digits, 'bottom_group', 3)).toEqual(['0', '1', '3']);
    });
});

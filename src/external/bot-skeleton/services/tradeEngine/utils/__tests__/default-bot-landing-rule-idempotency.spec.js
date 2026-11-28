/**
 * Repro: confirmation landing rules must survive repeated normalization.
 *
 * normalizeDefaultBotStrategyConfig runs on EVERY evaluation tick, so the
 * normalize output must be a fixed point of normalize. Before the fix, the
 * landing rule type was re-read from the flat `breakoutLanding` field, which
 * `normalizeCondition` coerces into ['any','rise','fall'] — degrading
 * 'within_group' / 'equal' / 'odd' / etc. to 'any' from the second pass on.
 */
import { normalizeDefaultBotStrategyConfig } from '../default-bot-strategy';

describe('landing rule normalization is idempotent', () => {
    const buildRawConfig = landing => ({
        enabled: true,
        mode: 'strategy_builder',
        paths: [
            {
                id: 'path-1',
                chainMode: 'sequential',
                conditions: [
                    {
                        id: 'condition-1',
                        source: 'digits',
                        digitOperator: 'even',
                        digitLookback: 2,
                        digitCountMode: 'exact',
                        confirmation: { mode: 'breakout', breakoutTimeout: 3, ...landing },
                    },
                ],
                actions: [{ id: 'action-1', contract: 'CALL' }],
            },
        ],
    });

    const landingCases = [
        {
            name: 'within_group 7,9 (breakout landing on digit 7 or 9)',
            landing: { breakoutLanding: 'within_group', breakoutLandingGroup: '7,9' },
            expected: { type: 'within_group', group: '7,9' },
        },
        {
            name: 'equal 7',
            landing: { breakoutLanding: 'equal', breakoutLandingValue: 7 },
            expected: { type: 'equal', value: 7 },
        },
        {
            name: 'odd',
            landing: { breakoutLanding: 'odd' },
            expected: { type: 'odd' },
        },
        {
            name: 'even',
            landing: { breakoutLanding: 'even' },
            expected: { type: 'even' },
        },
        {
            name: 'above 6',
            landing: { breakoutLanding: 'above', breakoutLandingValue: 6 },
            expected: { type: 'above', value: 6 },
        },
        {
            name: 'differs 5',
            landing: { breakoutLanding: 'differs', breakoutLandingValue: 5 },
            expected: { type: 'differs', value: 5 },
        },
        {
            name: 'ranked most_3',
            landing: { breakoutLanding: 'ranked', breakoutLandingRank: 'most_3', breakoutLandingLookback: 500 },
            expected: { type: 'ranked', rank: 'most_3', lookback: 500 },
        },
        {
            name: 'below 4',
            landing: { breakoutLanding: 'below', breakoutLandingValue: 4 },
            expected: { type: 'below', value: 4 },
        },
    ];

    landingCases.forEach(({ name, landing, expected }) => {
        it(`preserves ${name} across repeated normalization`, () => {
            const first = normalizeDefaultBotStrategyConfig(buildRawConfig(landing));
            const rule = first.paths[0].conditions[0].confirmation.breakoutLandingRule;
            expect(rule.type).toBe(expected.type);
            if ('value' in expected) expect(rule.value).toBe(expected.value);
            if ('group' in expected) expect(rule.group).toBe(expected.group);
            if ('rank' in expected) expect(rule.rank).toBe(expected.rank);
            if ('lookback' in expected) expect(rule.lookback).toBe(expected.lookback);

            // Second and third passes must be fixed points (the evaluator
            // re-normalizes the already-normalized config on every tick).
            const second = normalizeDefaultBotStrategyConfig(first);
            const secondRule = second.paths[0].conditions[0].confirmation.breakoutLandingRule;
            expect(secondRule.type).toBe(expected.type);
            if ('value' in expected) expect(secondRule.value).toBe(expected.value);
            if ('group' in expected) expect(secondRule.group).toBe(expected.group);
            if ('rank' in expected) expect(secondRule.rank).toBe(expected.rank);
            if ('lookback' in expected) expect(secondRule.lookback).toBe(expected.lookback);

            const third = normalizeDefaultBotStrategyConfig(second);
            expect(third.paths[0].conditions[0].confirmation.breakoutLandingRule).toEqual(secondRule);
        });
    });

    it('also preserves reappearance and second-breakout landing rules on re-normalization', () => {
        const raw = buildRawConfig({
            breakoutLanding: 'within_group',
            breakoutLandingGroup: '7,9',
            reappearanceLanding: 'equal',
            reappearanceLandingValue: 3,
            secondBreakoutLanding: 'odd',
        });
        const second = normalizeDefaultBotStrategyConfig(normalizeDefaultBotStrategyConfig(raw));
        const confirmation = second.paths[0].conditions[0].confirmation;
        expect(confirmation.breakoutLandingRule.type).toBe('within_group');
        expect(confirmation.breakoutLandingRule.group).toBe('7,9');
        expect(confirmation.reappearanceLandingRule.type).toBe('equal');
        expect(confirmation.reappearanceLandingRule.value).toBe(3);
        expect(confirmation.secondBreakoutLandingRule.type).toBe('odd');
    });
});

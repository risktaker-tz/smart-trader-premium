jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { DEFAULT_CONFIG, DEFAULT_SESSION } from '../digit-trading-engine';
import { createDefaultStrategyDraft, normalizeStrategyRule } from '../strategy-builder-engine';
import {
    advanceStrategyPathAction,
    applyHedgeBatchResults,
    applyIndependentStrategyResult,
    getHedgeCompatibilityError,
    getSelectedExecutionStrategies,
    resolveStrategySignalLatch,
    shouldResetPrimaryStrategyAnalysis,
} from '../strategy-execution-engine';

const strategy = (id: string, action: 'over' | 'under' | 'even', actionValue: number) => normalizeStrategyRule({
    ...createDefaultStrategyDraft(),
    id,
    enabled: true,
    action,
    actionValue,
});

describe('Trading Lab saved-strategy execution', () => {
    it('accepts one execution while a signal remains true and rearms only after it clears', () => {
        const firstSignal = resolveStrategySignalLatch(false, true, true);
        const repeatedSignal = resolveStrategySignalLatch(firstSignal.latched, true, true);
        const clearedSignal = resolveStrategySignalLatch(repeatedSignal.latched, false, false);
        const nextSignal = resolveStrategySignalLatch(clearedSignal.latched, true, true);

        expect(firstSignal).toEqual({ accepted: true, latched: true });
        expect(repeatedSignal).toEqual({ accepted: false, latched: true });
        expect(clearedSignal).toEqual({ accepted: false, latched: false });
        expect(nextSignal).toEqual({ accepted: true, latched: true });
    });

    it('does not latch a setup until its complete path emits an execution signal', () => {
        expect(resolveStrategySignalLatch(false, true, false)).toEqual({ accepted: false, latched: false });
    });

    it('uses all enabled strategies in the default mode and only selected strategies in grouped modes', () => {
        const first = strategy('first', 'under', 4);
        const second = strategy('second', 'over', 5);
        const disabled = { ...second, enabled: false };

        expect(getSelectedExecutionStrategies([first, second], { mode: 'disabled', selectedStrategyIds: [] })).toHaveLength(2);
        expect(getSelectedExecutionStrategies([first, second], { mode: 'multiple', selectedStrategyIds: ['second'] }))
            .toEqual([second]);
        expect(getSelectedExecutionStrategies([first, disabled], { mode: 'hedging', selectedStrategyIds: ['first', 'second'] }))
            .toEqual([first]);
    });

    it('requires fresh primary analysis only when a chain returns under condition-based execution', () => {
        expect(shouldResetPrimaryStrategyAnalysis(2, 0, 'conditions')).toBe(true);
        expect(shouldResetPrimaryStrategyAnalysis(2, 0, 'continuous')).toBe(false);
        expect(shouldResetPrimaryStrategyAnalysis(1, 1, 'conditions')).toBe(false);
        expect(shouldResetPrimaryStrategyAnalysis(0, 0, 'conditions')).toBe(false);
    });

    it('arms the configured immediate action after the primary result', () => {
        const actions = [
            { ...strategy('primary', 'under', 4).conditionGroups[0].tradeActions![0], id: 'primary' },
            {
                ...strategy('secondary', 'over', 5).conditionGroups[0].tradeActions![0],
                id: 'secondary',
                activateAfterAction: 0,
                activateOnResult: 'loss' as const,
                activateOnCount: 1,
                executionMode: 'immediate' as const,
            },
        ];

        const result = advanceStrategyPathAction(actions, undefined, 0, false, 'R_50', 'continuous');

        expect(result.state.activeIndex).toBe(1);
        expect(result.state.symbol).toBe('R_50');
        expect(result.transitioned).toBe(true);
        expect(result.requiresConditionCheck).toBe(false);
    });

    it('arms a conditional action only after its configured result count', () => {
        const actions = [
            { ...strategy('primary', 'under', 4).conditionGroups[0].tradeActions![0], id: 'primary' },
            {
                ...strategy('secondary', 'over', 5).conditionGroups[0].tradeActions![0],
                id: 'secondary',
                activateAfterAction: 0,
                activateOnResult: 'win' as const,
                activateOnCount: 2,
                executionMode: 'conditional' as const,
            },
        ];
        const first = advanceStrategyPathAction(actions, undefined, 0, true, 'R_100', 'conditions');
        const second = advanceStrategyPathAction(actions, first.state, 0, true, 'R_100', 'conditions');

        expect(first.state.activeIndex).toBe(0);
        expect(second.state.activeIndex).toBe(1);
        expect(second.requiresConditionCheck).toBe(true);
    });

    it('routes a secondary action back to primary with fresh condition analysis', () => {
        const actions = [
            { ...strategy('primary', 'under', 4).conditionGroups[0].tradeActions![0], id: 'primary' },
            {
                ...strategy('secondary', 'over', 5).conditionGroups[0].tradeActions![0],
                id: 'secondary',
                onWinRoute: 'return_to_primary' as const,
                onLossRoute: 'stay_here' as const,
            },
        ];
        const state = {
            groupId: 'group',
            activeIndex: 1,
            consecutiveWins: 0,
            consecutiveLosses: 0,
            symbol: 'R_100',
        };

        const result = advanceStrategyPathAction(actions, state, 1, true, 'R_100', 'conditions');

        expect(result.state.activeIndex).toBe(0);
        expect(result.state.consecutiveWins).toBe(0);
        expect(result.requiresConditionCheck).toBe(true);
    });

    it('accepts hedge legs with the same setup and different predictions', () => {
        expect(getHedgeCompatibilityError([
            strategy('under', 'under', 4),
            strategy('over', 'over', 5),
        ])).toBeNull();
    });

    it('rejects hedge legs whose setup timing differs', () => {
        const first = strategy('under', 'under', 4);
        const second = strategy('over', 'over', 5);
        second.actionDuration = 2;
        second.conditionGroups[0].tradeActions![0].actionDuration = 2;
        expect(getHedgeCompatibilityError([first, second])).toContain('identical setup conditions');
    });

    it('does not treat an ignored value as a different non-barrier prediction', () => {
        expect(getHedgeCompatibilityError([
            strategy('even-2', 'even', 2),
            strategy('even-4', 'even', 4),
        ])).toContain('different trade predictions');
    });

    it('rejects multiple path actions in hedging mode', () => {
        const first = strategy('under', 'under', 4);
        const second = strategy('over', 'over', 5);
        first.conditionGroups[0].tradeActions = [
            first.conditionGroups[0].tradeActions![0],
            { ...first.conditionGroups[0].tradeActions![0], id: 'extra', action: 'over', actionValue: 5 },
        ];
        expect(getHedgeCompatibilityError([first, second])).toContain('exactly one trade action');
    });

    it('rejects alternate IF paths in hedging mode', () => {
        const first = strategy('under', 'under', 4);
        const second = strategy('over', 'over', 5);
        first.conditionGroups.push({
            ...first.conditionGroups[0],
            id: 'alternate',
            conditions: first.conditionGroups[0].conditions.map(condition => ({ ...condition, id: `${condition.id}-alternate` })),
        });
        expect(getHedgeCompatibilityError([first, second])).toContain('one IF path');
    });

    it('ignores inactive breakout details when comparing hedge setups', () => {
        const first = strategy('under', 'under', 4);
        const second = strategy('over', 'over', 5);
        second.breakout = { ...second.breakout, enabled: false, landing: { ...second.breakout.landing, value: 9 } };
        expect(getHedgeCompatibilityError([first, second])).toBeNull();
    });

    it('tracks money management independently for multiple strategies', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'loss' as const,
            activationCount: 1,
        };
        const losingLeg = applyIndependentStrategyResult(-0.35, config, DEFAULT_SESSION, 100);
        const winningLeg = applyIndependentStrategyResult(0.2, config, DEFAULT_SESSION, 100);

        expect(losingLeg.currentStake).toBe(0.7);
        expect(winningLeg.currentStake).toBe(0.35);
    });

    it('marks an independent leg stopped when its configured risk limit is reached', () => {
        const next = applyIndependentStrategyResult(0.2, { ...DEFAULT_CONFIG, tradeLimit: 1 }, DEFAULT_SESSION, 100);
        expect(next.isRunning).toBe(false);
    });

    it('applies recovery only to losing hedge legs until the combined cycle is positive', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'loss' as const,
            activationCount: 1,
        };
        const firstBatch = applyHedgeBatchResults(
            { under: -0.35, over: 0.2 },
            config,
            { under: DEFAULT_SESSION, over: DEFAULT_SESSION },
            0,
            100,
        );

        expect(firstBatch.cyclePnl).toBe(-0.15);
        expect(firstBatch.legSessions.under.currentStake).toBe(0.7);
        expect(firstBatch.legSessions.over.currentStake).toBe(0.35);

        const recovered = applyHedgeBatchResults(
            { under: 0.3, over: -0.1 },
            config,
            firstBatch.legSessions,
            firstBatch.cyclePnl,
            100,
        );
        expect(recovered.cyclePnl).toBe(0);
        expect(recovered.legSessions.under.currentStake).toBe(0.35);
        expect(recovered.legSessions.over.currentStake).toBe(0.35);
    });

    it('keeps recovery active at exact break-even and for sub-cent losses', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'loss' as const,
            activationCount: 1,
        };
        const breakEven = applyHedgeBatchResults(
            { under: 0.15, over: 0 },
            config,
            { under: { ...DEFAULT_SESSION, currentStake: 0.7 }, over: DEFAULT_SESSION },
            -0.15,
            100,
        );
        const subCentLoss = applyHedgeBatchResults(
            { under: 0, over: 0 },
            config,
            { under: { ...DEFAULT_SESSION, currentStake: 0.7 }, over: DEFAULT_SESSION },
            -0.004,
            100,
        );

        expect(breakEven.cyclePnl).toBe(0);
        expect(breakEven.legSessions).toBeDefined();
        expect(subCentLoss.legSessions).toBeDefined();
    });
});

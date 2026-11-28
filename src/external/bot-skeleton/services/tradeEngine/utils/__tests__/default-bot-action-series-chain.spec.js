/**
 * Trade-action series chaining precision.
 *
 * With the builder defaulting every newly added action to reference the
 * PREVIOUS action (#1 → #2 → #3 → #4 → …), the engine must transition between
 * chained actions exactly as configured — the right successor fires on the
 * right result, counts accumulate per referenced action only, wins reset loss
 * streaks, and unmatched chains fall back through the configured routes.
 *
 * References below are engine-side 0-based indices, exactly what the UI's
 * 1-based "Activate after action #N" serializes to (N - 1).
 */
import {
    advanceDefaultBotStrategyAction,
    createDefaultBotStrategyMarketState,
    markDefaultBotStrategyActionDispatched,
    normalizeDefaultBotStrategyConfig,
} from '../default-bot-strategy';

const buildSeriesConfig = actionOverrides =>
    normalizeDefaultBotStrategyConfig({
        enabled: true,
        mode: 'strategy_builder',
        paths: [
            {
                id: 'path-1',
                chainMode: 'sequential',
                conditions: [],
                actions: actionOverrides.map((action, index) => ({
                    id: `action-${index}`,
                    contract: 'CALL',
                    // Default series reference: the previous action.
                    activateAfterAction: index > 0 ? index - 1 : 0,
                    activateOnResult: 'loss',
                    activateOnCount: 1,
                    executionMode: 'immediate',
                    onWinRoute: 'primary',
                    onLossRoute: 'primary',
                    ...action,
                })),
            },
        ],
    });

const createState = () => createDefaultBotStrategyMarketState({ symbol: 'R_100', decimalPlaces: 2 });

const settle = (config, state, actionIndex, isWin) => {
    const transition = advanceDefaultBotStrategyAction(config, state, 'path-1', actionIndex, isWin);
    if (!transition) return null;
    const dispatched = markDefaultBotStrategyActionDispatched(state, 'path-1', transition.actionIndex);
    expect(dispatched).toBe(true);
    return transition;
};

describe('trade action series chaining', () => {
    it('walks a five-action loss chain in exact series order 0→1→2→3→4', () => {
        const config = buildSeriesConfig([
            {},
            { activateAfterAction: 0 },
            { activateAfterAction: 1 },
            { activateAfterAction: 2 },
            { activateAfterAction: 3 },
        ]);
        const state = createState();
        state.pathStates.set('path-1', {
            activeActionIndex: 0,
            awaitingSettlement: true,
            pendingActionReady: false,
            actionSequence: 1,
            actionConsecutiveWins: 0,
            actionConsecutiveLosses: 0,
        });

        expect(settle(config, state, 0, false)?.actionIndex).toBe(1);
        expect(settle(config, state, 1, false)?.actionIndex).toBe(2);
        expect(settle(config, state, 2, false)?.actionIndex).toBe(3);
        expect(settle(config, state, 3, false)?.actionIndex).toBe(4);
        // Final action has no successor: falls back to its route (primary).
        const last = settle(config, state, 4, false);
        expect(last?.actionIndex).toBe(0);
        expect(last?.transitioned).toBe(true);
    });

    it('does not advance to a loss-gated successor when the referenced action wins', () => {
        const config = buildSeriesConfig([
            {},
            { activateAfterAction: 0, activateOnResult: 'loss' },
            { activateAfterAction: 1, activateOnResult: 'loss' },
        ]);
        const state = createState();
        state.pathStates.set('path-1', {
            activeActionIndex: 0,
            awaitingSettlement: true,
            pendingActionReady: false,
            actionSequence: 1,
            actionConsecutiveWins: 0,
            actionConsecutiveLosses: 0,
        });
        // Action 0 wins → loss-gated action 1 must NOT activate; route primary.
        const transition = settle(config, state, 0, true);
        expect(transition?.actionIndex).toBe(0);
        // Action 0 loses → action 1 activates.
        expect(settle(config, state, 0, false)?.actionIndex).toBe(1);
    });

    it('activates a win-gated successor only on a win of the referenced action', () => {
        const config = buildSeriesConfig([
            {},
            { activateAfterAction: 0, activateOnResult: 'win' },
            { activateAfterAction: 1, activateOnResult: 'any' },
        ]);
        const state = createState();
        state.pathStates.set('path-1', {
            activeActionIndex: 0,
            awaitingSettlement: true,
            pendingActionReady: false,
            actionSequence: 1,
            actionConsecutiveWins: 0,
            actionConsecutiveLosses: 0,
        });
        expect(settle(config, state, 0, false)?.actionIndex).toBe(0);
        expect(settle(config, state, 0, true)?.actionIndex).toBe(1);
        // 'any' fires regardless of the referenced action's result.
        expect(settle(config, state, 1, false)?.actionIndex).toBe(2);
    });

    it('honours activateOnCount on the referenced action and resets streaks on win', () => {
        const config = buildSeriesConfig([
            {},
            { activateAfterAction: 0, activateOnResult: 'loss', activateOnCount: 3 },
        ]);
        const state = createState();
        state.pathStates.set('path-1', {
            activeActionIndex: 0,
            awaitingSettlement: true,
            pendingActionReady: false,
            actionSequence: 1,
            actionConsecutiveWins: 0,
            actionConsecutiveLosses: 0,
        });
        // Two consecutive losses: not enough.
        expect(settle(config, state, 0, false)?.actionIndex).toBe(0);
        expect(settle(config, state, 0, false)?.actionIndex).toBe(0);
        // A win resets the consecutive-loss streak.
        expect(settle(config, state, 0, true)?.actionIndex).toBe(0);
        expect(settle(config, state, 0, false)?.actionIndex).toBe(0);
        expect(settle(config, state, 0, false)?.actionIndex).toBe(0);
        // Third consecutive loss → action 1 finally activates.
        expect(settle(config, state, 0, false)?.actionIndex).toBe(1);
    });

    it('ignores settlements for stale or mismatched action indices', () => {
        const config = buildSeriesConfig([{}, { activateAfterAction: 0 }]);
        const state = createState();
        state.pathStates.set('path-1', {
            activeActionIndex: 1,
            awaitingSettlement: true,
            pendingActionReady: false,
            actionSequence: 1,
            actionConsecutiveWins: 0,
            actionConsecutiveLosses: 0,
        });
        // Engine is awaiting action 1; a duplicate callback for action 0 must
        // not advance the chain.
        expect(advanceDefaultBotStrategyAction(config, state, 'path-1', 0, false)).toBeNull();
        expect(advanceDefaultBotStrategyAction(config, state, 'path-1', 1, false)?.actionIndex).toBe(0);
        // And once settled, a replayed settlement for the same index is inert.
        expect(advanceDefaultBotStrategyAction(config, state, 'path-1', 1, false)).toBeNull();
    });

    it('keeps a stay-routed action repeating instead of walking the series', () => {
        const config = buildSeriesConfig([
            {},
            { activateAfterAction: 0 },
            { activateAfterAction: 1, onLossRoute: 'stay' },
        ]);
        const state = createState();
        state.pathStates.set('path-1', {
            activeActionIndex: 2,
            awaitingSettlement: true,
            pendingActionReady: false,
            actionSequence: 1,
            actionConsecutiveWins: 0,
            actionConsecutiveLosses: 0,
        });
        // Action 2's successor search (refs action 2) finds nothing; its loss
        // route is 'stay', so it repeats rather than returning to primary.
        expect(settle(config, state, 2, false)?.actionIndex).toBe(2);
        expect(settle(config, state, 2, false)?.actionIndex).toBe(2);
    });

    it('requires a fresh entry qualification before the primary action after a chain ends', () => {
        const config = buildSeriesConfig([{}, { activateAfterAction: 0 }]);

        const chainEndState = () => {
            const state = createState();
            state.pathStates.set('path-1', {
                activeActionIndex: 1,
                awaitingSettlement: true,
                pendingActionReady: false,
                actionSequence: 1,
                actionConsecutiveWins: 0,
                actionConsecutiveLosses: 0,
            });
            return state;
        };

        const transition = advanceDefaultBotStrategyAction(config, chainEndState(), 'path-1', 1, false, {
            checkEntryConditions: true,
        });
        expect(transition?.actionIndex).toBe(0);
        expect(transition?.requiresConditionCheck).toBe(true);
        expect(transition?.immediate).toBe(false);

        const locked = advanceDefaultBotStrategyAction(config, chainEndState(), 'path-1', 1, false, {
            checkEntryConditions: false,
        });
        expect(locked?.requiresConditionCheck).toBe(false);
        expect(locked?.immediate).toBe(true);
    });
});

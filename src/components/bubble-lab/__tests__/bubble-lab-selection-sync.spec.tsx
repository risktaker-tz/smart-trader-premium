// MASTER INTEGRATION §3.2 — SOURCE-AWARE SELECTION SYNC (Phase 3/4).
//
// A deliberate user action on the Trading Lab moves Bubble Lab's unlocked
// selection. EVERYTHING ELSE — a Bot Builder start clobbering
// chart_store.symbol via updateSymbol, the lab's own scanner/automation
// market switches — must NEVER overwrite (or later replay onto) Bubble Lab's
// analytical selection. These specs pin the origin tagging (chart store) and
// the overlay-level apply/ignore semantics (userInitiated).

import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
    publishBubbleLabContext,
    registerBubbleLabSource,
    TBubbleLabContext,
    unregisterBubbleLabSource,
} from '../bubble-lab-bridge';
import { getBubbleLabConfigState, resetBubbleLabConfigForTests, seedBubbleLabCatalog } from '../bubble-lab-config';
import { clearInvalidFields } from '../bubble-lab-draft-validation';
import {
    BUBBLE_LAB_ENABLED_KEY,
    BUBBLE_LAB_PREFS_KEY,
    DEFAULT_PREFS,
    setBubbleLabEnabled,
    updateBubbleLabPrefs,
} from '../bubble-lab-preference';
import BubbleLabOverlay from '../BubbleLabOverlay';

const mock_store = mockStore(mock_ws as never);
mock_store.client.loginid = 'VRC12345';

const baseContext = (overrides: Partial<TBubbleLabContext> = {}): TBubbleLabContext => ({
    loginid: 'VRC12345',
    isVirtual: true,
    currency: 'USD',
    contractType: 'rise_fall',
    contractLabel: 'Rise/Fall',
    contractOptions: [
        {
            value: 'rise_fall',
            label: 'Rise/Fall',
            uses_prediction: true,
            uses_digit_barrier: false,
            has_dedicated_controls: false,
        },
    ],
    symbol: 'R_100',
    symbolName: 'Volatility 100 Index',
    marketOptions: [
        { symbol: 'R_100', name: 'Volatility 100 Index', groupLabel: 'Derived › Continuous Indices', status: 'open' },
    ],
    barrierDigit: 5,
    predictionOptions: [
        { value: 'rise', label: 'Rise' },
        { value: 'fall', label: 'Fall' },
    ],
    config: {
        baseStake: 1,
        stakeMode: 'fixed',
        percentageStake: 10,
        takeProfit: 0,
        stopLoss: 0,
        tradeLimit: 0,
        purchaseDuration: 5,
        durationUnit: 't',
        mmType: 'none',
        mmParam: 0,
        executionMode: 'continuous',
        tickSpeed: 'normal',
        prediction: 'rise',
    },
    session: {
        isRunning: false,
        isWaitingForSettlement: false,
        totalTrades: 0,
        wins: 0,
        losses: 0,
        sessionPnl: 0,
        grossWin: 0,
        grossLoss: 0,
        lastProfit: 0,
        currentStake: 0,
    },
    startBlockReason: null,
    // The lab's baseline selection (the overlay only ever applies DELTAS).
    labSelection: { contractType: 'rise_fall', symbol: 'R_100', barrierDigit: 5, userInitiated: false },
    ...overrides,
});

describe('chart-store symbol change origin tagging', () => {
    it('onSymbolChange tags USER, updateSymbol (Bot Builder workspace) tags BOT', () => {
        const store = mock_store;
        const chart = store.chart_store;
        chart.onSymbolChange('R_100');
        expect(chart.symbolChangeSource).toBe('user');
        // A Bot Builder workspace market block — exactly what a bot start reads.
        (window as unknown as { Blockly?: unknown }).Blockly = {
            derivWorkspace: {
                getAllBlocks: () => [
                    {
                        type: 'trade_definition_market',
                        getFieldValue: (field: string) => (field === 'SYMBOL_LIST' ? 'BOOM500' : null),
                    },
                ],
            },
        };
        try {
            chart.updateSymbol();
            expect(chart.symbol).toBe('BOOM500');
            expect(chart.symbolChangeSource).toBe('bot');
        } finally {
            delete (window as unknown as { Blockly?: unknown }).Blockly;
        }
    });
});

describe('overlay selection sync honours the change origin (Phase 3/4)', () => {
    let currentContext: TBubbleLabContext;

    const enableAndExpand = async () => {
        act(() => setBubbleLabEnabled(true));
        render(
            <StoreProvider mockStore={mock_store}>
                <BubbleLabOverlay />
            </StoreProvider>
        );
        fireEvent.click(await screen.findByRole('button', { name: /Bubble Lab/ }));
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        await screen.findByRole('tab', { name: 'Trade' });
    };

    beforeEach(() => {
        window.localStorage.clear();
        resetBubbleLabConfigForTests();
        act(() => {
            updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 });
            seedBubbleLabCatalog(
                {
                    rise_fall: { baseStake: 1, purchaseDuration: 5, durationUnit: 't', prediction: 'rise' },
                    over_under: { baseStake: 1, purchaseDuration: 5, durationUnit: 't', prediction: 'over' },
                },
                { contractType: 'rise_fall', symbol: 'R_100', barrierDigit: 5 }
            );
            currentContext = baseContext();
            publishBubbleLabContext(currentContext);
            registerBubbleLabSource({
                getContext: () => currentContext,
                getActions: () => ({
                    start: () => undefined,
                    stop: () => undefined,
                    resetSession: () => undefined,
                    sell: () => undefined,
                }),
            });
        });
    });

    afterEach(() => {
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        });
        unregisterBubbleLabSource();
        resetBubbleLabConfigForTests();
        clearInvalidFields();
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
    });

    it('a PROGRAMMATIC lab market change (bot start / scanner switch) never overwrites the Bubble Lab selection', async () => {
        await enableAndExpand();
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
        act(() => {
            currentContext = baseContext({
                labSelection: { contractType: 'rise_fall', symbol: 'BOOM500', barrierDigit: 5, userInitiated: false },
            });
            publishBubbleLabContext(currentContext);
        });
        // Remembered ONLY — Bubble Lab's analytical selection is untouched.
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
        expect(getBubbleLabConfigState().contractType).toBe('rise_fall');

        // No replay after unlocking either: the programmatic delta stays
        // consumed (a later unlocked publish with the same selection applies
        // nothing).
        act(() => {
            currentContext = baseContext({
                labSelection: { contractType: 'rise_fall', symbol: 'BOOM500', barrierDigit: 5, userInitiated: false },
            });
            publishBubbleLabContext(currentContext);
        });
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
    });

    it('a USER-driven lab selection change still moves the unlocked Bubble Lab selection', async () => {
        await enableAndExpand();
        act(() => {
            currentContext = baseContext({
                labSelection: { contractType: 'over_under', symbol: '1HZ15V', barrierDigit: 7, userInitiated: true },
            });
            publishBubbleLabContext(currentContext);
        });
        expect(getBubbleLabConfigState().contractType).toBe('over_under');
        expect(getBubbleLabConfigState().symbol).toBe('1HZ15V');
        expect(getBubbleLabConfigState().barrierDigit).toBe(7);
    });

    it('a programmatic change observed while run-locked is consumed, never replayed after Stop', async () => {
        await enableAndExpand();
        act(() => {
            currentContext = baseContext({
                selectionLocked: true,
                session: { ...baseContext().session, isRunning: true },
                labSelection: { contractType: 'rise_fall', symbol: 'BOOM500', barrierDigit: 5, userInitiated: false },
            });
            publishBubbleLabContext(currentContext);
        });
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
        act(() => {
            currentContext = baseContext({
                labSelection: { contractType: 'rise_fall', symbol: 'BOOM500', barrierDigit: 5, userInitiated: false },
            });
            publishBubbleLabContext(currentContext);
        });
        // Unlocked again — the consumed programmatic change stays inert.
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
    });

    it('a user-driven change observed while run-locked stays pending and applies after Stop (§3.4)', async () => {
        await enableAndExpand();
        act(() => {
            currentContext = baseContext({
                selectionLocked: true,
                session: { ...baseContext().session, isRunning: true },
                labSelection: { contractType: 'over_under', symbol: '1HZ15V', barrierDigit: 7, userInitiated: true },
            });
            publishBubbleLabContext(currentContext);
        });
        expect(getBubbleLabConfigState().contractType).toBe('rise_fall');
        act(() => {
            currentContext = baseContext({
                labSelection: { contractType: 'over_under', symbol: '1HZ15V', barrierDigit: 7, userInitiated: true },
            });
            publishBubbleLabContext(currentContext);
        });
        expect(getBubbleLabConfigState().contractType).toBe('over_under');
        expect(getBubbleLabConfigState().symbol).toBe('1HZ15V');
    });
});

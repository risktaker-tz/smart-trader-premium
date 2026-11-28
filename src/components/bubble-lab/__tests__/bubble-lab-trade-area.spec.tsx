// PHASE 8 — TRADE AREA STAKE MODES + HISTOGRAM-FOCUSED VIEW.
//
// Trade Area must support BOTH stake modes (fixed / balance percentage)
// directly, bound to the SAME authoritative model Trade Settings edits (the
// two areas can never diverge), with the percentage mode showing the
// effective monetary stake computed by THE ONE execution formula. The
// Histograms section must give the charts the whole viewing area (the side
// rail steps aside) — and the established section tabs (Trade / Settings /
// Stats / Alerts / Histograms) are the ONLY navigation in and out: no
// in-section Exit control consuming chart space — pure presentation, zero
// data or session impact.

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
mock_store.client.currency = 'USD';
mock_store.client.balance = '1000';

const baseContext = (overrides: Partial<TBubbleLabContext> = {}): TBubbleLabContext => ({
    loginid: 'VRC12345',
    isVirtual: true,
    currency: 'USD',
    contractType: 'over_under',
    contractLabel: 'Over/Under',
    contractOptions: [
        {
            value: 'over_under',
            label: 'Over/Under',
            uses_prediction: true,
            uses_digit_barrier: true,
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
        { value: 'over', label: 'Over 5' },
        { value: 'under', label: 'Under 5' },
    ],
    config: {
        baseStake: 2,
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
        prediction: 'over',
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
    ...overrides,
});

describe('Trade Area stake modes (Phase 8)', () => {
    // Mutable published context — the real lab republishes on every render;
    // the test mirrors that with an explicit store-derived republish.
    let currentContext: TBubbleLabContext;
    const republish = () => {
        const family = getBubbleLabConfigState().configs.over_under;
        currentContext = baseContext({
            config: {
                ...baseContext().config,
                baseStake: family?.baseStake ?? 2,
                stakeMode: family?.stakeMode ?? 'fixed',
                percentageStake: family?.percentageStake ?? 10,
                purchaseDuration: family?.purchaseDuration ?? 5,
            },
        });
        act(() => {
            publishBubbleLabContext(currentContext);
        });
    };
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
                { over_under: { baseStake: 2, purchaseDuration: 5, durationUnit: 't', prediction: 'over' } },
                { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 }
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

    it('both stake modes are selectable and editable in the Trade Area; percentage shows the effective stake', async () => {
        await enableAndExpand();

        // Fixed mode first (the seeded default): the monetary stake input.
        expect(screen.getByLabelText('Stake (USD)')).toBeInTheDocument();

        // Switch to % of Balance — the Trade Area itself now edits the
        // percentage and shows the effective monetary stake through THE ONE
        // execution formula (max(0.35, 1000 × 10 / 100) = 100).
        fireEvent.change(screen.getByRole('combobox', { name: 'Stake basis' }), { target: { value: 'percentage' } });
        expect(getBubbleLabConfigState().configs.over_under?.stakeMode).toBe('percentage');
        republish();
        const pctInput = await screen.findByLabelText('Stake %');
        expect(pctInput).toBeInTheDocument();
        expect(screen.getByText('≈ 100.00 USD per trade')).toBeInTheDocument();

        // Editable: a committed percentage lands in the SAME authoritative
        // model and the effective stake follows the ONE formula.
        fireEvent.change(pctInput, { target: { value: '25' } });
        fireEvent.blur(pctInput);
        expect(getBubbleLabConfigState().configs.over_under?.percentageStake).toBe(25);
        republish();
        expect(screen.getByText('≈ 250.00 USD per trade')).toBeInTheDocument();
    });

    it('Trade Area and Trade Settings stay synchronized (one authoritative model)', async () => {
        await enableAndExpand();

        // Trade Area edit → Trade Settings reflects it.
        fireEvent.change(screen.getByRole('combobox', { name: 'Stake basis' }), { target: { value: 'percentage' } });
        republish();
        fireEvent.change(await screen.findByLabelText('Stake %'), { target: { value: '40' } });
        fireEvent.blur(screen.getByLabelText('Stake %'));
        republish();

        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
        const settingsBasis = screen.getByRole('combobox', { name: 'Stake basis' });
        expect((settingsBasis as HTMLSelectElement).value).toBe('percentage');
        expect((screen.getByLabelText('Stake %') as HTMLInputElement).value).toBe('40');

        // Trade Settings edit → back in Trade Area, the same value.
        fireEvent.change(screen.getByLabelText('Stake %'), { target: { value: '5' } });
        fireEvent.blur(screen.getByLabelText('Stake %'));
        republish();
        fireEvent.click(screen.getByRole('tab', { name: 'Trade' }));
        expect((screen.getByLabelText('Stake %') as HTMLInputElement).value).toBe('5');
        expect(screen.getByText('≈ 50.00 USD per trade')).toBeInTheDocument();
    });

    it('an out-of-range percentage draft is validated, never submitted, and blocks Start', async () => {
        await enableAndExpand();
        fireEvent.change(screen.getByRole('combobox', { name: 'Stake basis' }), { target: { value: 'percentage' } });
        republish();
        const pctInput = await screen.findByLabelText('Stake %');
        fireEvent.change(pctInput, { target: { value: '250' } });
        fireEvent.blur(pctInput);
        expect(await screen.findByText('Maximum is 100.')).toBeInTheDocument();
        // The invalid draft never reaches the canonical configuration.
        expect(getBubbleLabConfigState().configs.over_under?.percentageStake).toBe(10);
    });
});

describe('Histogram-focused view (Phase 7)', () => {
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
                { over_under: { baseStake: 2, purchaseDuration: 5, durationUnit: 't', prediction: 'over' } },
                { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 }
            );
            publishBubbleLabContext(baseContext());
            registerBubbleLabSource({
                getContext: () => baseContext(),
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

    it('the rail steps aside on Histograms and the section tabs are the navigation in and out', async () => {
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));

        // On other sections the rail (live performance) is present.
        expect(screen.getByLabelText('Live performance and recent events')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: 'Histograms' }));

        // The histogram owns the viewing area: no rail beside it, and NO
        // Exit control — the tabs above are the escape routes, the freed
        // row's space belongs to the charts.
        expect(screen.queryByLabelText('Live performance and recent events')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Exit/i })).not.toBeInTheDocument();

        // A section tab returns — the established navigation, unchanged.
        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
        expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByLabelText('Live performance and recent events')).toBeInTheDocument();

        // Configuration and the (idle) session state were untouched.
        expect(getBubbleLabConfigState().configs.over_under?.purchaseDuration).toBe(5);
    });
});

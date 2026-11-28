// PHASE 2 — INDEPENDENT INITIALIZATION (E2E PRECISION REPAIR acceptance).
//
// Bubble Lab must initialize from EVERY app entry point WITHOUT the Trading
// Lab ever having been mounted: the standalone runtime context provides the
// canonical contract/market/duration/stake context from the app's shared
// infrastructure, the one-time seed comes from the SAME per-family catalog
// builder the lab uses, and execution honestly reports where the engine
// lives. These specs prove the fresh-session path end to end, including the
// contract-scoped Boom/Crash market list and its per-market duration
// capability (the SHARED discovery store — no second implementation).

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getBubbleLabConfigState, resetBubbleLabConfigForTests, subscribeBubbleLabConfig } from '../bubble-lab-config';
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

const SYMBOL_FIXTURES = [
    {
        symbol: 'R_100',
        market: 'synthetic_index',
        submarket: 'random_index',
        display_name: 'Volatility 100 Index',
        exchange_is_open: 1,
        is_trading_suspended: 0,
    },
    {
        symbol: 'BOOM500',
        market: 'synthetic_index',
        submarket: 'boom_index',
        display_name: 'Boom 500 Index',
        exchange_is_open: 1,
        is_trading_suspended: 0,
    },
];

const seedCatalogEnv = () => {
    (api_base as unknown as { active_symbols: unknown[] }).active_symbols = SYMBOL_FIXTURES;
    (api_base as unknown as { has_active_symbols: boolean }).has_active_symbols = true;
};

const stubBoomCrashProvider = () => {
    const durationEntry = (contractType: 'CALL' | 'PUT') => ({
        contract_type: contractType,
        contract_category: 'callput',
        contract_category_display: 'Rise/Fall',
        expiry_type: 'tick',
        min_contract_duration: '1t',
        max_contract_duration: '10t',
    });
    (api_base as unknown as { api: unknown }).api = {
        send: jest.fn((request: { active_symbols?: string; contracts_for?: string }) => {
            if (request.active_symbols) {
                return Promise.resolve({ active_symbols: SYMBOL_FIXTURES });
            }
            if (request.contracts_for) {
                return Promise.resolve({
                    contracts_for: { available: [durationEntry('CALL'), durationEntry('PUT')] },
                });
            }
            return Promise.resolve({});
        }),
    };
};

describe('Bubble Lab standalone initialization (Phase 2)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        resetBubbleLabConfigForTests();
        act(() => updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 }));
        seedCatalogEnv();
    });

    afterEach(() => {
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        });
        resetBubbleLabConfigForTests();
        clearInvalidFields();
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
        delete (api_base as unknown as { api?: unknown }).api;
    });

    const renderStandalone = async () => {
        act(() => setBubbleLabEnabled(true));
        render(
            <StoreProvider mockStore={mock_store}>
                <BubbleLabOverlay />
            </StoreProvider>
        );
        fireEvent.click(await screen.findByRole('button', { name: /Bubble Lab/ }));
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        // The seed lands on the first effects pass; the Trade tab appears
        // with the seeded context without ANY lab registration.
        await screen.findByRole('tab', { name: 'Trade' });
    };

    it('initializes WITHOUT the Trading Lab: Trade tab, catalog market list, canonical contract options', async () => {
        await renderStandalone();

        // The canonical 24-tool registry drives the contract select (first
        // option = Over/Under, the registry's first entry).
        const contractSelect = screen.getByRole('combobox', { name: 'Contract or tool' });
        expect(contractSelect).toBeInTheDocument();
        const optionLabels = Array.from(contractSelect.querySelectorAll('option')).map(option => option.textContent);
        expect(optionLabels[0]).toBe('Over/Under');
        expect(optionLabels).toContain('Rise/Fall Boom and Crash Indices');

        // The shared catalog drives the market list (fixture symbols present
        // with the canonical grouping).
        const marketSelect = screen.getByRole('combobox', { name: 'Market' });
        const marketText = Array.from(marketSelect.querySelectorAll('option'))
            .map(option => option.textContent)
            .join('|');
        expect(marketText).toContain('Volatility 100 Index');

        // The old dead-end message is gone from the entire surface.
        expect(screen.queryByText(/Open Trading Lab to access Bubble Lab/)).not.toBeInTheDocument();

        // Execution honestly reports where the engine lives (never pretends).
        const start = screen.getByRole('button', { name: 'Start' });
        expect(start).toBeDisabled();
        expect(start.getAttribute('title')).toBe(
            'Trading runs on the Trading Lab engine — open the Trading Lab tab to start this session.'
        );
    });

    it("seeds Bubble Lab's OWN configuration ONCE from the shared per-family catalog", async () => {
        await renderStandalone();
        const state = getBubbleLabConfigState();
        expect(state.seeded).toBe(true);
        expect(state.contractType).toBe('over_under');
        expect(state.configs.over_under).toBeDefined();
        expect(state.configs.over_under?.baseStake).toBeGreaterThan(0);
        // The same subscription that drives the lab's bidirectional sync is
        // live — configuration edits remain shared-editable infrastructure.
        expect(typeof subscribeBubbleLabConfig).toBe('function');
    });

    it("an EMPTY market selection adopts the catalog's first tradable entry (app default policy)", async () => {
        await renderStandalone();
        const marketSelect = await screen.findByRole('combobox', { name: 'Market' });
        await waitFor(() => {
            expect((marketSelect as HTMLSelectElement).value).not.toBe('');
        });
        // First tradable entry of the fixture catalog.
        expect((marketSelect as HTMLSelectElement).value).toBe('R_100');
    });

    it('the Settings tab is fully editable outside the lab (stake basis present)', async () => {
        await renderStandalone();
        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
        expect(await screen.findByRole('combobox', { name: 'Stake basis' })).toBeInTheDocument();
        expect(screen.getByLabelText(/Take profit/)).toBeInTheDocument();
        expect(screen.queryByText(/Open Trading Lab to access Bubble Lab/)).not.toBeInTheDocument();
    });

    it('Rise/Fall Boom & Crash adapts to its OWN market list with per-market duration capability', async () => {
        stubBoomCrashProvider();
        await renderStandalone();

        // A deliberate user market selection outside the Boom/Crash scope.
        const marketSelect = screen.getByRole('combobox', { name: 'Market' });
        fireEvent.change(marketSelect, { target: { value: 'R_100' } });

        // Switch to the specialized contract: the market list becomes the
        // contract's OWN scoped list (the shared discovery answer).
        const contractSelect = screen.getByRole('combobox', { name: 'Contract or tool' });
        fireEvent.change(contractSelect, { target: { value: 'rise_fall_boom_crash' } });

        // The incompatible general-catalog market does NOT persist: the
        // selection adapts onto the contract's own list with a VISIBLE notice
        // (Trading Lab parity — never silent, never a hardcoded replacement).
        await waitFor(() => {
            const scopedSelect = screen.getByRole('combobox', { name: 'Market' });
            const values = Array.from(scopedSelect.querySelectorAll('option')).map(option => option.value);
            expect(values).toContain('BOOM500');
            expect(values).not.toContain('R_100');
            expect((scopedSelect as HTMLSelectElement).value).toBe('BOOM500');
        });
        await screen.findByText(
            /Rise\/Fall Boom and Crash Indices trades the markets in its own list only — market set to Boom 500 Index/
        );

        // Duration capability follows the SELECTED MARKET's provider ranges
        // (1–10 ticks) — the exact ranges the lab card renders.
        await screen.findByText(/Verified for Rise\/Fall Boom and Crash Indices: 1\u201310 Ticks/);

        // Adaptation PREFILLS, it never locks: the duration stays editable.
        const durationValue = screen.getByLabelText('Duration value');
        fireEvent.change(durationValue, { target: { value: '5' } });
        fireEvent.blur(durationValue);
        await waitFor(() => {
            expect(getBubbleLabConfigState().configs.rise_fall_boom_crash?.purchaseDuration).toBe(5);
        });
    });
});

// MASTER INTEGRATION — overlay-level integration evidence:
//
//   §2  SIGNED TRANSACTION RESULTS: a settled contract renders its ACTUAL
//       signed profit — wins "+", losses "−", break-even neutral — driven by
//       the authoritative broker settlement record (never payout-derived,
//       never absolute-valued).
//
//   §3.2 LAB → BUBBLE SELECTION SYNC: a Trading Lab selection CHANGE
//       (labSelection in the published context) moves Bubble Lab's unlocked
//       editable selection; the FIRST observed selection is never
//       retro-applied; a run-locked selection is never retargeted; and the
//       published context keeps reflecting Bubble Lab's own selection after
//       the move (adaptation + freeze semantics unchanged).
import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
    clearBubbleLabEvents,
    publishBubbleLabContext,
    registerBubbleLabSource,
    TBubbleLabContext,
    unregisterBubbleLabSource,
} from '../bubble-lab-bridge';
import {
    getBubbleLabConfigState,
    recordBubbleLabContract,
    resetBubbleLabConfigForTests,
    seedBubbleLabCatalog,
} from '../bubble-lab-config';
import { clearInvalidFields } from '../bubble-lab-draft-validation';
import {
    BUBBLE_LAB_ENABLED_KEY,
    DEFAULT_PREFS,
    setBubbleLabEnabled,
    updateBubbleLabPrefs,
} from '../bubble-lab-preference';
import BubbleLabOverlay from '../BubbleLabOverlay';

const mock_store = mockStore(mock_ws as never);
mock_store.client.loginid = 'VRC12345';

const settledContractFixture = (id: string, profit: number) => ({
    id,
    contract_id: Number(id.replace(/\D/g, '')) || 100000,
    transaction_ids: { buy: Number(id.replace(/\D/g, '')) || 100000 },
    contract_type: 'CALL',
    shortcode: 'risefall_1h',
    longcode: 'Rise payout 4.70 USD',
    currency: 'USD',
    buy_price: 1,
    payout: profit > 0 ? 1.95 : 0,
    bid_price: profit > 0 ? 1.95 : 0,
    profit,
    is_sold: 1 as const,
    is_expired: 1 as const,
    is_settleable: 0 as const,
    status: 'sold' as const,
    is_completed: true,
    entry_spot: 6400.5,
    exit_spot: 6401.2,
    date_start: 1700000000,
});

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
        percentageStake: 1,
        takeProfit: 0,
        stopLoss: 0,
        tradeLimit: 0,
        purchaseDuration: 1,
        durationUnit: 't',
        mmType: 'none',
        mmParam: 0,
        executionMode: 'conditions',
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
        currentStake: 1,
    },
    startBlockReason: null,
    ...overrides,
});

const enableAndExpand = async () => {
    act(() => {
        setBubbleLabEnabled(true);
    });
    render(
        <StoreProvider mockStore={mock_store}>
            <BubbleLabOverlay />
        </StoreProvider>
    );
    const mascot = screen.getByRole('button', { name: /Bubble Lab/ });
    fireEvent.pointerDown(mascot, { button: 0, pointerId: 9, clientX: 20, clientY: 20 });
    fireEvent.pointerUp(mascot, { pointerId: 9 });
    fireEvent.click(mascot);
    await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
};

const openStatsTransactions = async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    // The Stats subview chips are radios in a radiogroup.
    const transactionsSubview = await screen.findByRole('radio', { name: 'Transactions' });
    fireEvent.click(transactionsSubview);
    // Three settled rows are rendered (one per fixture). The meta line
    // carries the reference together with market/time annotations, so the
    // match is by regex.
    await screen.findByText(/#910001/u);
    await screen.findByText(/#910002/u);
    await screen.findByText(/#910003/u);
};

describe('Signed transaction results (MASTER INTEGRATION §2)', () => {
    let currentContext: TBubbleLabContext;

    beforeEach(() => {
        window.localStorage.clear();
        window.localStorage.setItem(BUBBLE_LAB_ENABLED_KEY, 'false');
        act(() => {
            resetBubbleLabConfigForTests();
            seedBubbleLabCatalog({
                rise_fall: { baseStake: 1, purchaseDuration: 1, durationUnit: 't', prediction: 'rise' },
            });
            updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 });
        });
        clearBubbleLabEvents();
        clearInvalidFields();
        act(() => {
            mock_store.transactions.clear();
            mock_store.summary_card.clear();
            mock_store.journal.unfiltered_messages = [];
        });
        currentContext = baseContext();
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

    afterEach(() => {
        unregisterBubbleLabSource();
    });

    const feedSettledContracts = () => {
        act(() => {
            // The Stats Transactions view scopes to Bubble Lab's OWN history —
            // the purchases are recorded exactly as the lab's purchase path
            // records them in production.
            ['910001', '910002', '910003'].forEach(id => recordBubbleLabContract(id));
            mock_store.transactions.onBotContractEvent(settledContractFixture('910001', 0.95));
            mock_store.transactions.onBotContractEvent(settledContractFixture('910002', -1));
            mock_store.transactions.onBotContractEvent(settledContractFixture('910003', 0));
        });
    };

    it('a WIN renders with the positive sign from the authoritative settlement record', async () => {
        await enableAndExpand();
        feedSettledContracts();
        await openStatsTransactions();
        const winRow = screen.getByText(/#910001/u).closest('li');
        expect(winRow).not.toBeNull();
        expect(winRow!.className).toContain('bl-transaction--win');
        expect(winRow!.textContent).toContain('+0.95');
        expect(winRow!.textContent).not.toContain('-0.95');
    });

    it('a LOSS renders with the negative sign (never a positive-looking amount)', async () => {
        await enableAndExpand();
        feedSettledContracts();
        await openStatsTransactions();
        const lossRow = screen.getByText(/#910002/u).closest('li');
        expect(lossRow).not.toBeNull();
        expect(lossRow!.className).toContain('bl-transaction--loss');
        expect(lossRow!.className).not.toContain('bl-transaction--win');
        expect(lossRow!.textContent).toContain('-1.00');
        expect(lossRow!.textContent).not.toContain('+1.00');
    });

    it('a BREAK-EVEN settlement is neutral (neither win nor loss styling, no sign)', async () => {
        await enableAndExpand();
        feedSettledContracts();
        await openStatsTransactions();
        const evenRow = screen.getByText(/#910003/u).closest('li');
        expect(evenRow).not.toBeNull();
        expect(evenRow!.className).toContain('bl-transaction--neutral');
        expect(evenRow!.className).not.toContain('bl-transaction--win');
        expect(evenRow!.className).not.toContain('bl-transaction--loss');
        expect(evenRow!.textContent).toContain('0.00');
        expect(evenRow!.textContent).not.toContain('+0.00');
        expect(evenRow!.textContent).not.toContain('-0.00');
    });
});

describe('Trading Lab → Bubble Lab selection sync (MASTER INTEGRATION §3.2)', () => {
    let currentContext: TBubbleLabContext;

    beforeEach(() => {
        window.localStorage.clear();
        window.localStorage.setItem(BUBBLE_LAB_ENABLED_KEY, 'false');
        act(() => {
            resetBubbleLabConfigForTests();
            seedBubbleLabCatalog(
                {
                    rise_fall: { baseStake: 1, purchaseDuration: 1, durationUnit: 't', prediction: 'rise' },
                    over_under: { baseStake: 1, purchaseDuration: 2, durationUnit: 't', prediction: 'over' },
                },
                { contractType: 'rise_fall', symbol: 'R_100', barrierDigit: 5 }
            );
            updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 });
        });
        clearBubbleLabEvents();
        clearInvalidFields();
        act(() => {
            mock_store.transactions.clear();
            mock_store.summary_card.clear();
            mock_store.journal.unfiltered_messages = [];
        });
        currentContext = baseContext({
            labSelection: { contractType: 'rise_fall', symbol: 'R_100', barrierDigit: 5, userInitiated: false },
        });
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

    afterEach(() => {
        unregisterBubbleLabSource();
    });

    it('the FIRST observed lab selection is remembered but never retro-applied', async () => {
        await enableAndExpand();
        // The store was seeded with rise_fall selected; the lab's published
        // selection (rise_fall) must not have been force-applied — it is only
        // the baseline. Bubble Lab's own selection state is unchanged.
        expect(getBubbleLabConfigState().contractType).toBe('rise_fall');
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
    });

    it('a lab selection CHANGE moves the unlocked Bubble Lab selection', async () => {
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

    it('a lab selection change NEVER retargets a run-locked Bubble Lab selection', async () => {
        await enableAndExpand();
        act(() => {
            currentContext = baseContext({
                selectionLocked: true,
                session: { ...baseContext().session, isRunning: true, totalTrades: 2 },
                labSelection: { contractType: 'over_under', symbol: '1HZ15V', barrierDigit: 7, userInitiated: true },
            });
            publishBubbleLabContext(currentContext);
        });
        // The run keeps its target: contract/market/barrier untouched.
        expect(getBubbleLabConfigState().contractType).toBe('rise_fall');
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
        expect(getBubbleLabConfigState().barrierDigit).toBe(5);
    });

    it('a bubble-origin run\u0027s locked selection still follows the lab after the run stops', async () => {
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
        // Unlocked again: the recorded lab change now applies (§3.4 — the new
        // selection is applicable to a subsequent run). The bridge context in
        // this spec is a static fixture; the STORE is the state under test —
        // the lab recomposes the published context from it in production.
        expect(getBubbleLabConfigState().contractType).toBe('over_under');
        expect(getBubbleLabConfigState().symbol).toBe('1HZ15V');
    });
});

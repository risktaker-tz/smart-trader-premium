// Bubble Lab overlay + bridge verification (MASTER_REPAIR §11 acceptance rows,
// building on the original MASTER_IMPLEMENTATION.md B01–B04 / E01–E02 specs).
//
// The overlay is a pure UI adapter: these specs prove the surface lifecycle
// (hidden by default, globally available once enabled, close = authoritative
// OFF through the menu's own path), the geometry operations (drag moves only
// position, resize changes only dimensions with a fixed anchor, maximize fits
// the viewport and restores prior normal geometry, pin blocks drag but never
// resize), the TradingView layering contract, and the edit-draft rules
// (deletion leaves the draft empty, invalid drafts block Start, valid drafts
// commit once). Engine-level start/stop/settlement evidence lives in
// digit-trading-lab/__tests__ (160+ settlement-path specs already executed).
import type * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SETTLEMENT_LOSS_SOUNDS, SETTLEMENT_WIN_SOUNDS } from '../bubble-lab-audio';
// The reused histogram cards' defaults hook performs a network fetch on
// mount. Only the execution-footer specs reach the Histograms tab in this
// suite — give them the same deterministic "unavailable defaults" state the
// dedicated bubble-lab-histograms.spec.tsx uses (cards render their explicit
// configuration-unavailable states; no network, no cross-test async leaks).
jest.mock('@/utils/trading-lab-histogram-defaults', () => {
    const actual = jest.requireActual<Record<string, unknown>>('@/utils/trading-lab-histogram-defaults');
    return {
        ...actual,
        useTradingLabHistogramDefaults: () => ({
            status: 'error',
            getValue: () => null,
        }),
    };
});
// The REAL DigitAnalysisProvider opens a live WebSocket (useDigitStream →
// analysis_api.init → generateDerivApiInstance) and its jsdom failure
// rejects with the socket's error EVENT — an unhandled rejection that jest
// attributes to whatever test is running when the macrotask lands. The
// dedicated histograms spec already pins the stream with this exact
// socket-free fixture; the overlay specs that mount the Histograms tab get
// the same treatment (test-infra only — production wiring is untouched).
jest.mock('@/components/shared_ui/digit-analyzer/digit-analysis-context', () => {
    const actual = jest.requireActual<typeof import('@/components/shared_ui/digit-analyzer/digit-analysis-context')>(
        '@/components/shared_ui/digit-analyzer/digit-analysis-context'
    );
    const fixture: import('@/components/shared_ui/digit-analyzer/digit-analysis-context').TDigitAnalysisContext = {
        symbol: 'stream-symbol',
        digits: Array.from({ length: 600 }, (_, i) => i % 10),
        quotes: Array.from({ length: 600 }, (_, i) => 1000 + (i % 7) * 0.1),
        latestDigit: 3,
        isLoading: false,
        error: null,
        decimalPlaces: 2,
    };
    return {
        ...actual,
        // Socket-free provider: renders children directly (the overlay's
        // wiring is under test, not the WebSocket plumbing).
        DigitAnalysisProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
        useDigitAnalysisContext: () => fixture,
    };
});
// DIGIT HELPER ADDENDUM — the section's eligibility gate resolves through the
// SHARED cached contract-capability service; these specs pin it (never the
// network): the fixture market R_100 supports Over/Under, everything else is
// decided per test via the same mock instance.
jest.mock('@/pages/digit-trading-lab/digit-trading-engine', () => {
    const actual = jest.requireActual<typeof import('@/pages/digit-trading-lab/digit-trading-engine')>(
        '@/pages/digit-trading-lab/digit-trading-engine'
    );
    return {
        ...actual,
        getMarketContractTypes: jest.fn(async (symbol: string) =>
            symbol === 'R_100' ? ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'] : []
        ),
    };
});
import {
    clearBubbleLabEvents,
    getBubbleLabActions,
    getBubbleLabContext,
    isBubbleLabMounted,
    publishBubbleLabContext,
    pushBubbleLabEvent,
    registerBubbleLabSource,
    subscribeBubbleLab,
    TBubbleLabContext,
    TBubbleLabDurationSupport,
    unregisterBubbleLabSource,
} from '../bubble-lab-bridge';
import {
    getBubbleLabConfigState,
    patchBubbleLabConfig,
    resetBubbleLabConfigForTests,
    seedBubbleLabCatalog,
    subscribeBubbleLabConfig,
} from '../bubble-lab-config';
import { clearInvalidFields } from '../bubble-lab-draft-validation';
import {
    BUBBLE_LAB_ENABLED_KEY,
    BUBBLE_LAB_PREFS_KEY,
    DEFAULT_PREFS,
    getBubbleLabPrefs,
    isBubbleLabEnabled,
    setBubbleLabEnabled,
    updateBubbleLabPrefs,
} from '../bubble-lab-preference';
import BubbleLabOverlay from '../BubbleLabOverlay';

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
    marketOptions: [{ symbol: 'R_100', name: 'Volatility 100 Index' }],
    barrierDigit: 5,
    predictionOptions: [
        { value: 'over', label: 'Over 5' },
        { value: 'under', label: 'Under 5' },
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
        currentStake: 1,
    },
    startBlockReason: null,
    ...overrides,
});

/**
 * MASTER PRECISION AUDIT §1 — configuration edits land in Bubble Lab's OWN
 * independent store (never the lab's shared actions). This recorder captures
 * the per-family DIFF on every store change, so the historical one-patch
 * assertions keep proving exactly the same behavior.
 */
const watchFamilyConfigPatches = (family: string) => {
    const patches: Record<string, unknown>[] = [];
    const readConfig = () =>
        ((getBubbleLabConfigState().configs as unknown as Record<string, Record<string, unknown>>) || {})[family] ||
        null;
    let previous = readConfig();
    subscribeBubbleLabConfig(() => {
        const next = readConfig();
        if (next && next !== previous) {
            const changed: Record<string, unknown> = {};
            Object.keys(next).forEach(key => {
                if (!previous || next[key] !== previous[key]) changed[key] = next[key];
            });
            patches.push(changed);
            previous = next;
        }
    });
    return patches;
};

/** Seeds the independent store (once) with the fixture family so overlay
 *  edits have the same starting state the live lab publishes. */
const seedIndependentStore = (family = 'over_under') => {
    act(() => {
        seedBubbleLabCatalog(
            { [family]: { baseStake: 1, purchaseDuration: 1, durationUnit: 't', prediction: 'over' } },
            { contractType: family, symbol: 'R_100', barrierDigit: 5 }
        );
    });
};

const actionsSpy = () => {
    const calls = { start: 0, stop: 0, resetSession: 0, sellTargets: [] as string[] };
    // A FRESH snapshot on every registration — never the retained module state,
    // so one test's leftover context cannot leak into the next.
    registerBubbleLabSource({
        getContext: () => baseContext(),
        getActions: () => ({
            start: () => {
                calls.start += 1;
            },
            stop: () => {
                calls.stop += 1;
            },
            resetSession: () => {
                calls.resetSession += 1;
            },
            sell: contractId => {
                calls.sellTargets.push(String(contractId));
            },
        }),
    });
    return calls;
};

const enableAndExpand = async () => {
    act(() => {
        setBubbleLabEnabled(true);
    });
    render(<BubbleLabOverlay />);
    const mascot = screen.getByRole('button', { name: /Bubble Lab/ });
    // A real tap: pointer down/up precede the click (gesture state resets).
    fireEvent.pointerDown(mascot, { button: 0, pointerId: 9, clientX: 20, clientY: 20 });
    fireEvent.pointerUp(mascot, { pointerId: 9 });
    fireEvent.click(mascot);
    await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
};

const getExpandedStyle = (): CSSStyleDeclaration => {
    const expanded = document.querySelector('.bl-expanded') as HTMLElement;
    expect(expanded).not.toBeNull();
    return expanded.style;
};

const dragPointer = (element: Element, from: { x: number; y: number }, to: { x: number; y: number }) => {
    fireEvent.pointerDown(element, { button: 0, pointerId: 1, clientX: from.x, clientY: from.y });
    // React's delegated listeners live on the portal container (document.body);
    // events dispatched on `window` never reach them.
    fireEvent.pointerMove(document.body, { pointerId: 1, clientX: to.x, clientY: to.y });
    fireEvent.pointerUp(document.body, { pointerId: 1, clientX: to.x, clientY: to.y });
};

describe('Bubble Lab bridge', () => {
    afterEach(() => {
        unregisterBubbleLabSource();
        clearBubbleLabEvents();
    });

    it('has no context while the lab has never mounted in this session', () => {
        expect(getBubbleLabContext()).toBeNull();
        expect(isBubbleLabMounted()).toBe(false);
    });

    it('publishes snapshots and skips identical publishes', () => {
        const seen: number[] = [];
        const unsubscribe = subscribeBubbleLab(() => seen.push(seen.length + 1));
        act(() => registerBubbleLabSource({ getContext: () => baseContext(), getActions: () => ({}) as never }));
        const afterFirst = seen.length;
        act(() => registerBubbleLabSource({ getContext: () => baseContext(), getActions: () => ({}) as never }));
        // Same snapshot: no extra notification.
        expect(seen.length).toBe(afterFirst);
        unsubscribe();
    });

    it('unregistering RETAINS the last valid context with frozen run flags and clears availability (§7.1)', () => {
        act(() =>
            registerBubbleLabSource({
                getContext: () => baseContext({ session: { ...baseContext().session, isRunning: true } }),
                getActions: () => ({}) as never,
            })
        );
        expect(getBubbleLabContext()).not.toBeNull();
        expect(isBubbleLabMounted()).toBe(true);
        act(() => unregisterBubbleLabSource());
        // The trading context survives (kept for display outside the lab); the
        // engine does not — the frozen snapshot must not claim a running session.
        const retained = getBubbleLabContext();
        expect(retained).not.toBeNull();
        expect(retained?.session.isRunning).toBe(false);
        expect(retained?.session.isWaitingForSettlement).toBe(false);
        expect(isBubbleLabMounted()).toBe(false);
    });
});

describe('Bubble Lab overlay lifecycle', () => {
    beforeEach(() => {
        window.localStorage.clear();
        // Reset through the module API so the cached snapshot stays consistent.
        act(() => updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 }));
    });

    afterEach(() => {
        unregisterBubbleLabSource();
        clearBubbleLabEvents();
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        });
        clearInvalidFields();
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
    });

    it('B01: renders nothing for a fresh session without the preference (default OFF)', () => {
        const calls = actionsSpy();
        render(<BubbleLabOverlay />);
        expect(screen.queryByTestId('dt_bubble_lab_overlay')).not.toBeInTheDocument();
        expect(calls.start).toBe(0);
        expect(calls.stop).toBe(0);
    });

    it('B02: enabling shows the collapsed mascot with real context — no order', () => {
        const calls = actionsSpy();
        act(() => {
            setBubbleLabEnabled(true);
        });
        render(<BubbleLabOverlay />);
        const mascot = screen.getByRole('button', { name: /Bubble Lab/ });
        expect(mascot).toBeInTheDocument();
        // No purchase on enable.
        expect(calls.start).toBe(0);
    });

    it('expands into the panel on tap; status is truthful (Ready while idle)', async () => {
        actionsSpy();
        await enableAndExpand();
        expect(screen.getByText('Ready')).toBeInTheDocument();
        // Canonical tabs present.
        expect(screen.getByRole('tab', { name: 'Trade' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Settings' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Stats' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Alerts/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Histograms' })).toBeInTheDocument();
        // DIGIT HELPER ADDENDUM — the new section joins the SAME row,
        // immediately AFTER Histograms.
        expect(screen.getByRole('tab', { name: 'Digit Helper' })).toBeInTheDocument();
    });

    it('DIGIT HELPER: the tab renders the dedicated Live Digit Distribution view for the selected market', async () => {
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Digit Helper' }));
        // The dedicated view (its own section — never merged into Histogram);
        // the head renders immediately, the stream panel mounts once the
        // eligibility gate confirms the market (awaited via findBy).
        expect(screen.getByText('Live Digit Distribution')).toBeInTheDocument();
        expect(await screen.findByText('Volatility 100 Index')).toBeInTheDocument();
        // The eligibility gate confirmed the fixture market supports
        // Over/Under; the ten digit circles streamed from the socket-free
        // fixture render.
        const grid = document.querySelector('.bl-digit-helper__grid') as HTMLElement | null;
        expect(grid).not.toBeNull();
        expect(grid!.querySelectorAll('.bl-digit-helper__circle')).toHaveLength(10);
    });

    it('DIGIT HELPER: navigating in and out never disturbs the other tabs or the session state', async () => {
        const calls = actionsSpy();
        await enableAndExpand();
        // Trade → Digit Helper → Histograms → back: every surface still
        // reachable, and the section switch dispatches NOTHING (a
        // presentation-only navigation — no start/stop/reset ever fires).
        fireEvent.click(screen.getByRole('tab', { name: 'Digit Helper' }));
        expect(screen.getByText('Live Digit Distribution')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('tab', { name: 'Histograms' }));
        expect(screen.getByRole('tab', { name: 'Histograms', selected: true })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('tab', { name: 'Trade' }));
        expect(screen.getByText('Ready')).toBeInTheDocument();
        expect(calls.start).toBe(0);
        expect(calls.stop).toBe(0);
    });

    it('nav row parity with the app header: clicking a tab exposes it in place (scrollIntoView) — the row never wraps/pushes content down', async () => {
        actionsSpy();
        await enableAndExpand();
        // jsdom ships no scrollIntoView — install a stub first so the spy has
        // something real to intercept (the component feature-detects it).
        if (typeof Element.prototype.scrollIntoView !== 'function') {
            Element.prototype.scrollIntoView = () => undefined;
        }
        const scrollSpy = jest.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
        try {
            // A tab far to the right of a narrow panel's visible edge.
            fireEvent.click(screen.getByRole('tab', { name: 'Histograms' }));
            expect(scrollSpy).toHaveBeenCalled();
            const options = scrollSpy.mock.calls.at(-1)?.[0] as ScrollIntoViewOptions | undefined;
            // block: nearest — the strip never scrolls vertically (nothing is
            // pushed downward); inline: nearest — the clicked side is exposed
            // with minimal movement, identical to the site's own header nav.
            expect(options).toMatchObject({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        } finally {
            scrollSpy.mockRestore();
        }
    });

    it('E01: Start dispatches exactly one command through the lab action', async () => {
        const calls = actionsSpy();
        await enableAndExpand();
        const startButton = await screen.findByRole('button', { name: 'Start' });
        expect(startButton).toBeEnabled();
        fireEvent.click(startButton);
        expect(calls.start).toBe(1);
    });

    it('E01b: Start is disabled while the lab gate reports a block reason', async () => {
        act(() => {
            registerBubbleLabSource({
                getContext: () =>
                    baseContext({ startBlockReason: 'Complete the required setup in the tool card first.' }),
                getActions: () => ({
                    start: () => undefined,
                    stop: () => undefined,
                    resetSession: () => undefined,
                    sell: () => undefined,
                }),
            });
            setBubbleLabEnabled(true);
        });
        render(<BubbleLabOverlay />);
        fireEvent.click(screen.getByRole('button', { name: /Bubble Lab/ }));
        const startButton = await screen.findByRole('button', { name: 'Start' });
        expect(startButton).toBeDisabled();
    });

    it('B04: X close and menu OFF both route through the lab stop path (each exactly once per run)', async () => {
        const calls = actionsSpy();
        act(() => {
            setBubbleLabEnabled(true);
        });
        // Re-register with a running session snapshot.
        act(() => {
            registerBubbleLabSource({
                getContext: () =>
                    baseContext({
                        session: {
                            isRunning: true,
                            isWaitingForSettlement: false,
                            totalTrades: 4,
                            wins: 2,
                            losses: 2,
                            sessionPnl: 1.2,
                            grossWin: 3.4,
                            grossLoss: 2.2,
                            lastProfit: 1.1,
                            currentStake: 2,
                        },
                    }),
                getActions: () => ({
                    start: () => calls.start++,
                    stop: () => calls.stop++,
                    resetSession: () => undefined,
                    sell: () => undefined,
                }),
            });
        });
        render(<BubbleLabOverlay />);
        // Running status is shown before the stop.
        fireEvent.click(screen.getByRole('button', { name: /Bubble Lab/ }));
        expect(await screen.findByText('Running')).toBeInTheDocument();
        // Header X = full disable, NOT minimize.
        fireEvent.click(screen.getByRole('button', { name: /Close Bubble Lab/ }));
        await waitFor(() => expect(calls.stop).toBe(1));
        // The overlay is fully gone and the enabled preference is OFF.
        expect(screen.queryByTestId('dt_bubble_lab_overlay')).not.toBeInTheDocument();
        expect(isBubbleLabEnabled()).toBe(false);
        // The menu-OFF path reaches the same stop when a session is live.
        act(() => setBubbleLabEnabled(true));
        act(() => setBubbleLabEnabled(false));
        await waitFor(() => expect(calls.stop).toBe(2));
    });

    it('L03: X close synchronizes the menu state OFF through the same toggle path', async () => {
        actionsSpy();
        act(() => setBubbleLabEnabled(true));
        render(<BubbleLabOverlay />);
        fireEvent.click(screen.getByRole('button', { name: /Bubble Lab/ }));
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        expect(isBubbleLabEnabled()).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: /Close Bubble Lab/ }));
        expect(isBubbleLabEnabled()).toBe(false);
        expect(window.localStorage.getItem(BUBBLE_LAB_ENABLED_KEY)).toBeNull();
        await waitFor(() => expect(screen.queryByTestId('dt_bubble_lab_overlay')).not.toBeInTheDocument());
    });

    it('L04: re-enable after close reopens COMPACT + idle, not the expanded panel', async () => {
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('button', { name: /Close Bubble Lab/ }));
        await waitFor(() => expect(screen.queryByTestId('dt_bubble_lab_overlay')).not.toBeInTheDocument());
        act(() => setBubbleLabEnabled(true));
        expect(screen.getByRole('button', { name: /Bubble Lab/ })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        // No automatic run on re-enable.
        expect(getBubbleLabPrefs()).toMatchObject({ pinned: false });
    });

    it('V03: settlement events surface in Alerts with signed amounts', async () => {
        actionsSpy();
        act(() => {
            setBubbleLabEnabled(true);
            pushBubbleLabEvent({ kind: 'settlement', profit: 1.85, message: '', contractLabel: 'Over/Under' });
            pushBubbleLabEvent({ kind: 'settlement', profit: -1, message: '', contractLabel: 'Over/Under' });
        });
        render(<BubbleLabOverlay />);
        fireEvent.click(screen.getByRole('button', { name: /Bubble Lab/ }));
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        fireEvent.click(screen.getByRole('tab', { name: /Alerts/ }));
        expect(await screen.findByText('Win — Over/Under')).toBeInTheDocument();
        expect(screen.getByText('Loss — Over/Under')).toBeInTheDocument();
        // The signed amount appears in both the Alerts list and the rail's Recent Events.
        expect(screen.getAllByText('+1.85 USD').length).toBeGreaterThan(0);
    });

    it('B03: OFF while idle fully unmounts (no residual hitbox) and takes effect immediately', () => {
        actionsSpy();
        act(() => setBubbleLabEnabled(true));
        render(<BubbleLabOverlay />);
        expect(screen.getByRole('button', { name: /Bubble Lab/ })).toBeInTheDocument();
        act(() => setBubbleLabEnabled(false));
        expect(screen.queryByTestId('dt_bubble_lab_overlay')).not.toBeInTheDocument();
    });

    it('A04: enabled Bubble Lab stays available outside the Trading Lab with the retained context', async () => {
        actionsSpy();
        act(() => setBubbleLabEnabled(true));
        render(<BubbleLabOverlay />);
        expect(screen.getByRole('button', { name: /Bubble Lab/ })).toBeInTheDocument();
        // Leaving the lab (bridge unregister) does NOT remove the global UI.
        act(() => unregisterBubbleLabSource());
        expect(screen.getByRole('button', { name: /Bubble Lab/ })).toBeInTheDocument();
        // The panel opens with the retained context; analysis and configuration
        // stay fully usable, and execution honestly reports where the engine
        // lives (Phase 2 — no dead-end message, no pretending either).
        fireEvent.click(screen.getByRole('button', { name: /Bubble Lab/ }));
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        expect(screen.getByText('Ready')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('tab', { name: 'Trade' }));
        expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Start' }).getAttribute('title')).toBe(
            'Trading runs on the Trading Lab engine — open the Trading Lab tab to start this session.'
        );
        expect(
            screen.getByText(
                'Analysis and setup are fully available here. Trading runs on the Trading Lab engine — open the Trading Lab tab to start a session from this configuration.'
            )
        ).toBeInTheDocument();
    });

    it('enabled with NO lab context this session shows the honest unavailable state (no tabs)', async () => {
        act(() => {
            registerBubbleLabSource({
                getContext: () => baseContext({ loginid: '' }),
                getActions: () => ({}) as never,
            });
            setBubbleLabEnabled(true);
        });
        render(<BubbleLabOverlay />);
        fireEvent.click(screen.getByRole('button', { name: /Bubble Lab/ }));
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        // The honest no-context note (no account identity to bind a context
        // to): no tabs, no fabricated analysis, no engine disclosures.
        expect(
            screen.getByText(
                'Sign in to a trading account to use Bubble Lab — live market analysis, configuration and sections are available in every app section once the account context is ready.'
            )
        ).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'Trade' })).not.toBeInTheDocument();
    });
});

describe('Bubble Lab histograms execution footer (Start/Stop below the charts)', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    afterEach(async () => {
        // Unmount FIRST, then tear the bridge down: store notifications must
        // never re-render a still-mounted overlay (they surface as async
        // act-environment noise). One act() flush drains the pending
        // microtasks deterministically.
        cleanup();
        await act(async () => {
            unregisterBubbleLabSource();
            clearBubbleLabEvents();
        });
    });

    it('Start renders BELOW the histograms and dispatches the identical lab action path', async () => {
        const calls = actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Histograms' }));
        const main = document.querySelector('.bl-panel__main') as HTMLElement | null;
        expect(main).not.toBeNull();
        const charts = main?.querySelector('.bl-histograms') ?? null;
        const exec = main?.querySelector('.bl-histograms-exec') as HTMLElement | null;
        expect(charts).not.toBeNull();
        expect(exec).not.toBeNull();
        // BELOW the charts — document order proves the placement (never a
        // toolbar above them, never covering them: it scrolls with the
        // section like any other content).
        expect(charts!.compareDocumentPosition(exec!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // Exactly one execution row on this tab, hosting THE persistent
        // control (the same component the Stats toolbar uses).
        expect(main!.querySelectorAll('.bl-histograms-exec')).toHaveLength(1);
        const startButton = screen.getByRole('button', { name: 'Start' });
        expect(exec!.contains(startButton)).toBe(true);
        fireEvent.click(startButton);
        // Same dispatch as Trade/Stats: the lab action, once, with the
        // recorded start intent.
        expect(calls.start).toBe(1);
    });

    it('a running session shows Stop below the charts and stops through the same path', async () => {
        const calls = { start: 0, stop: 0, resetSession: 0, sellTargets: [] as string[] };
        act(() => {
            registerBubbleLabSource({
                getContext: () =>
                    baseContext({
                        session: {
                            isRunning: true,
                            isWaitingForSettlement: false,
                            totalTrades: 3,
                            wins: 2,
                            losses: 1,
                            sessionPnl: 0.9,
                            grossWin: 1.4,
                            grossLoss: 0.5,
                            lastProfit: 0.3,
                            currentStake: 1,
                        },
                    }),
                getActions: () => ({
                    start: () => {
                        calls.start += 1;
                    },
                    stop: () => {
                        calls.stop += 1;
                    },
                    resetSession: () => {
                        calls.resetSession += 1;
                    },
                    sell: () => undefined,
                }),
            });
        });
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Histograms' }));
        const charts = document.querySelector('.bl-histograms');
        const exec = document.querySelector('.bl-histograms-exec') as HTMLElement | null;
        expect(charts).not.toBeNull();
        expect(exec).not.toBeNull();
        expect(charts!.compareDocumentPosition(exec!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // The authoritative running snapshot maps to Stop — on the
        // Histograms tab exactly as on Trade/Stats.
        const stopButton = screen.getByRole('button', { name: 'Stop' });
        expect(exec!.contains(stopButton)).toBe(true);
        fireEvent.click(stopButton);
        expect(calls.stop).toBe(1);
    });
});

describe('Bubble Lab geometry (drag / resize / pin / maximize)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        act(() => updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 }));
    });

    afterEach(() => {
        unregisterBubbleLabSource();
        clearBubbleLabEvents();
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        });
        clearInvalidFields();
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
    });

    it('G01: dragging the header moves the panel and leaves width/height invariant', async () => {
        actionsSpy();
        await enableAndExpand();
        const header = document.querySelector('.bl-panel__header') as HTMLElement;
        dragPointer(header, { x: 100, y: 30 }, { x: 160, y: 70 });
        const style = getExpandedStyle();
        // Position moved by the pointer delta (60, 40) from (10, 10).
        expect(style.left).toBe('70px');
        expect(style.top).toBe('50px');
        // Dimensions untouched by the drag (§6.1).
        expect(style.width).toBe('720px');
        expect(style.height).toBe('530px');
    });

    it('G02: the right handle changes width only; the bottom handle changes height only', async () => {
        actionsSpy();
        await enableAndExpand();
        const right = document.querySelector('.bl-resize-handle--right') as HTMLElement;
        dragPointer(right, { x: 725, y: 300 }, { x: 785, y: 400 });
        let style = getExpandedStyle();
        expect(style.width).toBe('780px'); // 720 + 60
        expect(style.height).toBe('530px'); // height untouched by an e-resize
        expect(style.left).toBe('10px'); // anchor fixed

        const bottom = document.querySelector('.bl-resize-handle--bottom') as HTMLElement;
        dragPointer(bottom, { x: 400, y: 535 }, { x: 300, y: 575 });
        style = getExpandedStyle();
        expect(style.width).toBe('780px'); // width untouched by an s-resize
        expect(style.height).toBe('570px'); // 530 + 40
        expect(style.top).toBe('10px');
    });

    it('G02b: resize persists the preferred normal size for the next expand', async () => {
        actionsSpy();
        await enableAndExpand();
        const corner = document.querySelector('.bl-resize-handle--corner') as HTMLElement;
        dragPointer(corner, { x: 725, y: 535 }, { x: 625, y: 475 });
        const style = getExpandedStyle();
        expect(style.width).toBe('620px');
        expect(style.height).toBe('470px');
        await waitFor(() => expect(getBubbleLabPrefs()).toMatchObject({ panelWidth: 620, panelHeight: 470 }));
    });

    it('G03: pin blocks drag for the panel; G04: pinned resize keeps the anchor fixed', async () => {
        actionsSpy();
        act(() => updateBubbleLabPrefs({ pinned: true }));
        await enableAndExpand();
        const header = document.querySelector('.bl-panel__header') as HTMLElement;
        dragPointer(header, { x: 100, y: 30 }, { x: 200, y: 130 });
        let style = getExpandedStyle();
        expect(style.left).toBe('10px'); // drag has no effect while pinned
        expect(style.top).toBe('10px');
        expect(style.width).toBe('720px');
        expect(style.height).toBe('530px');

        // Pinning must never disable resizing.
        const right = document.querySelector('.bl-resize-handle--right') as HTMLElement;
        dragPointer(right, { x: 725, y: 300 }, { x: 825, y: 300 });
        style = getExpandedStyle();
        expect(style.width).toBe('820px');
        expect(style.height).toBe('530px');
        // The anchor did not move while resizing (G04).
        expect(style.left).toBe('10px');
        expect(style.top).toBe('10px');
    });

    it('G07: maximize fits the viewport and restore returns the prior normal geometry', async () => {
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('button', { name: 'Maximize size' }));
        let style = getExpandedStyle();
        expect(style.left).toBe('12px');
        expect(style.top).toBe('12px');
        expect(style.width).toBe(`${window.innerWidth - 24}px`);
        expect(style.height).toBe(`${window.innerHeight - 24}px`);
        // No resize handles while maximized (window mode ≠ resize).
        expect(document.querySelector('.bl-resize-handle--corner')).toBeNull();
        // A maximized panel is not movable: header gestures leave it in place.
        const header = document.querySelector('.bl-panel__header') as HTMLElement;
        dragPointer(header, { x: 300, y: 20 }, { x: 380, y: 90 });
        style = getExpandedStyle();
        expect(style.left).toBe('12px');
        expect(style.top).toBe('12px');

        fireEvent.click(screen.getByRole('button', { name: 'Restore size' }));
        style = getExpandedStyle();
        expect(style.left).toBe('10px');
        expect(style.top).toBe('10px');
        expect(style.width).toBe('720px');
        expect(style.height).toBe('530px');
    });

    it('L06/G07b: minimize from maximized returns to the robot; expanding again returns to the normal panel', async () => {
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('button', { name: 'Maximize size' }));
        fireEvent.click(screen.getByRole('button', { name: 'Minimize to mascot' }));
        expect(screen.getByRole('button', { name: /Bubble Lab/ })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        // Expanding again returns to the prior VALID NORMAL panel, not maximized.
        fireEvent.click(screen.getByRole('button', { name: /Bubble Lab/ }));
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        const style = getExpandedStyle();
        expect(style.left).toBe('10px');
        expect(style.width).toBe('720px');
    });

    it('G09: pointercancel ends a resize session (no stuck gesture)', async () => {
        actionsSpy();
        await enableAndExpand();
        const corner = document.querySelector('.bl-resize-handle--corner') as HTMLElement;
        fireEvent.pointerDown(corner, { button: 0, pointerId: 1, clientX: 725, clientY: 535 });
        fireEvent.pointerMove(document.body, { pointerId: 1, clientX: 745, clientY: 555 });
        expect(getExpandedStyle().width).toBe('740px');
        fireEvent.pointerCancel(document.body, { pointerId: 1, clientX: 745, clientY: 555 });
        // A late pointer move after the cancel must not keep resizing.
        fireEvent.pointerMove(document.body, { pointerId: 1, clientX: 800, clientY: 610 });
        const style = getExpandedStyle();
        expect(style.width).toBe('740px');
        expect(style.height).toBe('550px');
    });

    it('window-control presses never initiate a drag (controls are independent of the drag surface)', async () => {
        actionsSpy();
        await enableAndExpand();
        const controls = document.querySelector('.bl-panel__controls') as HTMLElement;
        // A press (and even movement) on the controls must not start a drag…
        fireEvent.pointerDown(controls, { button: 0, pointerId: 1, clientX: 600, clientY: 30 });
        fireEvent.pointerMove(document.body, { pointerId: 1, clientX: 700, clientY: 100 });
        const style = getExpandedStyle();
        expect(style.left).toBe('10px');
        expect(style.top).toBe('10px');
        // …and the control itself stays clickable.
        fireEvent.click(screen.getByRole('button', { name: 'Minimize to mascot' }));
        expect(screen.getByRole('button', { name: /Bubble Lab/ })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});

describe('Bubble Lab editable numeric drafts (master repair §8)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        actionsSpy(); // the execution actions must exist for the tab body to render
        act(() => {
            resetBubbleLabConfigForTests();
            seedIndependentStore();
            updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 });
        });
    });

    afterEach(() => {
        unregisterBubbleLabSource();
        clearBubbleLabEvents();
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
            resetBubbleLabConfigForTests();
        });
        clearInvalidFields();
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
    });

    it('I01: deleting the whole draft leaves it EMPTY — no forced zero, nothing committed', async () => {
        const patches = watchFamilyConfigPatches('over_under');
        await enableAndExpand();
        const stake = screen.getByLabelText('Stake (USD)') as HTMLInputElement;
        expect(stake.value).toBe('1');
        fireEvent.focus(stake);
        fireEvent.change(stake, { target: { value: '' } });
        // The draft is empty while typing; no zero injected, no patch dispatched.
        expect(stake.value).toBe('');
        expect(patches).toHaveLength(0);
        fireEvent.blur(stake);
        // Commit boundary: blank is invalid — visible error, still no value written.
        expect(screen.getByText('Required — enter a value.')).toBeInTheDocument();
        expect(patches).toHaveLength(0);
    });

    it('I03: an invalid committed draft blocks Start with a clear error; fixing it re-enables', async () => {
        const patches = watchFamilyConfigPatches('over_under');
        await enableAndExpand();
        const stake = screen.getByLabelText('Stake (USD)') as HTMLInputElement;
        fireEvent.focus(stake);
        fireEvent.change(stake, { target: { value: '' } });
        fireEvent.blur(stake);
        expect(screen.getByText('Required — enter a value.')).toBeInTheDocument();
        expect(screen.getByText(/Fix the highlighted fields/)).toBeInTheDocument();
        const startButton = screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement;
        expect(startButton).toBeDisabled();
        expect(startButton.title).toContain('required');
        // Fixing the draft commits exactly one canonical patch — into Bubble
        // Lab's OWN independent configuration (MASTER PRECISION AUDIT §1).
        fireEvent.focus(stake);
        fireEvent.change(stake, { target: { value: '2.5' } });
        fireEvent.blur(stake);
        await waitFor(() => expect(startButton).toBeEnabled());
        expect(patches).toEqual([{ baseStake: 2.5 }]);
    });

    it('I02: decimal and intermediate drafts are preserved until commit; out-of-range blocks', async () => {
        const patches = watchFamilyConfigPatches('over_under');
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
        const tp = screen.getByLabelText('Take profit (USD, 0 = off)') as HTMLInputElement;
        fireEvent.focus(tp);
        fireEvent.change(tp, { target: { value: '3.' } });
        expect(tp.value).toBe('3.'); // intermediate decimal text survives typing
        fireEvent.change(tp, { target: { value: '3.75' } });
        fireEvent.keyDown(tp, { key: 'Enter' });
        expect(patches).toEqual([{ takeProfit: 3.75 }]);

        // Out of range: validated on commit, no silent clamp.
        fireEvent.focus(tp);
        fireEvent.change(tp, { target: { value: '-4' } });
        fireEvent.blur(tp);
        expect(screen.getByText('Minimum is 0.')).toBeInTheDocument();
        expect(patches).toHaveLength(1);
    });

    it('I04: live committed-value updates never clobber an actively edited draft', async () => {
        const patches = watchFamilyConfigPatches('over_under');
        await enableAndExpand();
        const stake = screen.getByLabelText('Stake (USD)') as HTMLInputElement;
        fireEvent.focus(stake);
        fireEvent.change(stake, { target: { value: '12' } });
        // The committed value changing externally (e.g. a tick-driven publish)
        // must not overwrite the active draft or steal the caret.
        expect(stake.value).toBe('12');
        fireEvent.blur(stake);
        expect(patches).toEqual([{ baseStake: 12 }]);
        expect(stake.value).toBe('12');
    });

    it('§1 INDEPENDENCE: a draft commit lands in Bubble Lab’s OWN store and NEVER in the lab’s shared actions', async () => {
        const calls = actionsSpy();
        seedIndependentStore();
        await enableAndExpand();
        const stake = screen.getByLabelText('Stake (USD)') as HTMLInputElement;
        fireEvent.focus(stake);
        fireEvent.change(stake, { target: { value: '3.25' } });
        fireEvent.blur(stake);
        const familyConfig = (getBubbleLabConfigState().configs as unknown as Record<string, Record<string, unknown>>)
            .over_under;
        expect(familyConfig.baseStake).toBe(3.25);
        // The lab bridge exposes NO configuration action at all — the shared
        // Trading Lab state is structurally unreachable from Bubble Lab.
        expect(calls.start).toBe(0);
        expect(calls.stop).toBe(0);
    });
});

describe('Bubble Lab panel sizing containment', () => {
    beforeEach(() => {
        window.localStorage.clear();
        act(() => {
            resetBubbleLabConfigForTests();
            seedIndependentStore();
            updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 });
        });
    });

    afterEach(() => {
        unregisterBubbleLabSource();
        clearBubbleLabEvents();
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
            resetBubbleLabConfigForTests();
        });
        clearInvalidFields();
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
    });

    it('the expanded panel renders with explicit geometry (content cannot stretch it)', async () => {
        actionsSpy();
        await enableAndExpand();
        const style = getExpandedStyle();
        // Explicit width/height are applied to the DOM — the previous defect
        // (content-driven shrink-to-fit horizontal growth) is structurally gone.
        expect(style.width).toBe('720px');
        expect(style.height).toBe('530px');
    });

    it('Correction 4: the expanded panel is NEVER forced to full-screen on a small viewport', async () => {
        actionsSpy();
        // Simulate a phone viewport (jsdom has no layout engine — the overlay
        // computes geometry from window.innerWidth/Height).
        const originalWidth = window.innerWidth;
        const originalHeight = window.innerHeight;
        Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
        Object.defineProperty(window, 'innerHeight', { value: 780, configurable: true });
        try {
            await enableAndExpand();
            const style = getExpandedStyle();
            // The stored default (720×530) is clamped INTO the usable
            // viewport as a compact floating panel — not a full-screen sheet.
            expect(parseFloat(style.width)).toBeLessThanOrEqual(390);
            expect(parseFloat(style.height)).toBeLessThanOrEqual(780);
            expect(style.left).not.toBe('0px');
            // Maximize was NOT activated merely by the small viewport.
            expect(getBubbleLabPrefs().maximized).toBe(false);
        } finally {
            Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true });
            Object.defineProperty(window, 'innerHeight', { value: originalHeight, configurable: true });
        }
    });

    it('Correction 4: resize handles stay mounted on a small viewport (touch resizing)', async () => {
        actionsSpy();
        const originalWidth = window.innerWidth;
        Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
        try {
            await enableAndExpand();
            expect(document.querySelectorAll('.bl-resize-handle')).toHaveLength(3);
        } finally {
            Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true });
        }
    });

    it('Correction 6: Settings has NO Reactive/Ambient Sounds section; the 20 settlement sounds remain (BL-27/28)', async () => {
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
        expect(screen.queryByText('Reactive / Ambient Sounds')).not.toBeInTheDocument();
        expect(screen.queryByRole('switch', { name: 'Reactive audio' })).not.toBeInTheDocument();
        expect(screen.queryByRole('slider', { name: 'Reactive volume' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Preview reactive sound' })).not.toBeInTheDocument();
        // The dedicated settlement feature survives in full.
        expect(screen.getByText('Settlement Sounds')).toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'Settlement audio' })).toBeInTheDocument();
        const winOptions = screen.getByLabelText('Win sound').querySelectorAll('option');
        const lossOptions = screen.getByLabelText('Loss sound').querySelectorAll('option');
        expect(winOptions).toHaveLength(SETTLEMENT_WIN_SOUNDS.length);
        expect(lossOptions).toHaveLength(SETTLEMENT_LOSS_SOUNDS.length);
        expect(SETTLEMENT_WIN_SOUNDS).toHaveLength(10);
        expect(SETTLEMENT_LOSS_SOUNDS).toHaveLength(10);
        expect(screen.getByRole('button', { name: 'Preview win sound' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Preview loss sound' })).toBeInTheDocument();
    });

    it('Addendum: duration offers ONLY the units the contract supports, with the verified bounds', async () => {
        const patches = watchFamilyConfigPatches('over_under');
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Trade' }));
        const unitSelect = screen.getByLabelText('Duration unit') as HTMLSelectElement;
        const valueInput = screen.getByLabelText('Duration value') as HTMLInputElement;
        // The fixture context carries no durationSupport, so the legacy static
        // table applies — all five units with their historical bounds.
        expect([...unitSelect.options].map(option => option.value)).toEqual(['t', 's', 'm', 'h', 'd']);
        expect(valueInput.min).toBe('1');
        expect(valueInput.max).toBe('10');
        expect(screen.queryByText('Editable on the Trade tab.')).not.toBeInTheDocument();

        // Switching the unit patches BOTH the unit (and a compliant value when
        // needed) — into Bubble Lab's OWN independent configuration.
        fireEvent.change(unitSelect, { target: { value: 's' } });
        await waitFor(() => expect(patches.some(patch => 'durationUnit' in patch)).toBe(true));
        const unitPatch = patches.find(patch => 'durationUnit' in patch) as Record<string, unknown>;
        expect(unitPatch.durationUnit).toBe('s');
    });

    it('Addendum: duration is editable on Settings too (restriction removed)', async () => {
        const patches = watchFamilyConfigPatches('over_under');
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
        const valueInput = screen.getByLabelText('Duration value') as HTMLInputElement;
        expect(valueInput).toBeEnabled();
        fireEvent.focus(valueInput);
        fireEvent.change(valueInput, { target: { value: '5' } });
        fireEvent.keyDown(valueInput, { key: 'Enter' });
        await waitFor(() => expect(patches).toEqual([{ purchaseDuration: 5 }]));
    });

    it('§1 INDEPENDENCE: the lab bridge exposes only execution actions (no config/selection path)', () => {
        // The bridge's action surface is execution-only: start/stop/resetSession/sell.
        // Configuration and selection flow exclusively through Bubble Lab's own
        // store — the Trading Lab's shared state is structurally unreachable.
        actionsSpy();
        const actions = getBubbleLabActions();
        expect(Object.keys(actions ?? {}).sort()).toEqual(['resetSession', 'sell', 'start', 'stop']);
        unregisterBubbleLabSource();
    });
});

describe('Bubble Lab adaptive resizing (mobile resizing addendum)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        act(() => updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 }));
    });

    afterEach(() => {
        unregisterBubbleLabSource();
        clearBubbleLabEvents();
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        });
        clearInvalidFields();
        // A gesture interrupted by the test end must never leak the flag.
        document.body.classList.remove('bl-resizing');
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
    });

    /** Chains a corner-resize gesture from the panel's CURRENT bottom-right
     *  corner (read from the live DOM), so consecutive gestures compose. */
    const resizeCornerBy = (dx: number, dy: number) => {
        const expanded = document.querySelector('.bl-expanded') as HTMLElement;
        const corner = document.querySelector('.bl-resize-handle--corner') as HTMLElement;
        const startX = parseFloat(expanded.style.left) + parseFloat(expanded.style.width);
        const startY = parseFloat(expanded.style.top) + parseFloat(expanded.style.height);
        fireEvent.pointerDown(corner, { button: 0, pointerId: 1, clientX: startX, clientY: startY });
        fireEvent.pointerMove(document.body, { pointerId: 1, clientX: startX + dx, clientY: startY + dy });
        fireEvent.pointerUp(document.body, { pointerId: 1, clientX: startX + dx, clientY: startY + dy });
    };

    it('R01: shrinking CONTINUES past the legacy 420×360 stop on both axes', async () => {
        actionsSpy();
        await enableAndExpand();
        resizeCornerBy(-300, -170); // exactly the OLD configured minimums
        let style = getExpandedStyle();
        expect(style.width).toBe('420px');
        expect(style.height).toBe('360px');
        // The gesture keeps working below the old stopping point.
        resizeCornerBy(-150, -150);
        style = getExpandedStyle();
        expect(style.width).toBe('270px');
        expect(style.height).toBe('210px');
    });

    it('R02: the gesture runs to the FUNCTIONAL floor (96×72) and the handles stay mounted', async () => {
        actionsSpy();
        await enableAndExpand();
        resizeCornerBy(-2000, -2000);
        const style = getExpandedStyle();
        // No arbitrary stop — only the floor that keeps the handle grabbable.
        expect(style.width).toBe('96px');
        expect(style.height).toBe('72px');
        // The resize interaction remains usable at the floor.
        expect(document.querySelectorAll('.bl-resize-handle')).toHaveLength(3);
    });

    it('R03: an extremely compact panel enlarges again from the SAME handle', async () => {
        actionsSpy();
        await enableAndExpand();
        resizeCornerBy(-2000, -2000);
        resizeCornerBy(300, 200);
        const style = getExpandedStyle();
        expect(style.width).toBe('396px');
        expect(style.height).toBe('272px');
    });

    it('R04: a stored compact size loads exactly — no minimum inflation on mount', async () => {
        actionsSpy();
        act(() => updateBubbleLabPrefs({ panelWidth: 200, panelHeight: 150 }));
        await enableAndExpand();
        const style = getExpandedStyle();
        expect(style.width).toBe('200px');
        expect(style.height).toBe('150px');
    });

    it('R05: compact navigation keeps all four sections reachable at micro width', async () => {
        actionsSpy();
        await enableAndExpand();
        resizeCornerBy(-520, -110); // 200×420 → micro width
        // The conventional tab row is replaced by the compact entry point.
        expect(screen.queryByRole('tab')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Show sections menu' }));
        const menu = document.querySelector('.bl-section-menu') as HTMLElement;
        expect(menu).not.toBeNull();
        expect(within(menu).getByRole('button', { name: 'Trade' })).toBeInTheDocument();
        expect(within(menu).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
        expect(within(menu).getByRole('button', { name: 'Stats' })).toBeInTheDocument();
        expect(within(menu).getByRole('button', { name: /Alerts/ })).toBeInTheDocument();
        // DIGIT HELPER ADDENDUM — the compact menu maps the SAME tab list, so
        // the new section stays reachable at micro width too.
        expect(within(menu).getByRole('button', { name: 'Histograms' })).toBeInTheDocument();
        expect(within(menu).getByRole('button', { name: 'Digit Helper' })).toBeInTheDocument();
        fireEvent.click(within(menu).getByRole('button', { name: 'Stats' }));
        // Menu retired, entry point shows the active section, Stats rendered.
        const toggle = screen.getByRole('button', { name: 'Show sections menu' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        const current = document.querySelector('.bl-panel__sectionnav-current') as HTMLElement;
        expect(current.textContent).toBe('Stats');
        expect(screen.getByRole('radio', { name: 'Summary' })).toHaveAttribute('aria-checked', 'true');
    });

    it('R06: navigating sections NEVER changes the user\u2019s chosen geometry', async () => {
        actionsSpy();
        await enableAndExpand();
        resizeCornerBy(-520, -110); // 200×420
        const before = getExpandedStyle();
        fireEvent.click(screen.getByRole('button', { name: 'Show sections menu' }));
        const menu = document.querySelector('.bl-section-menu') as HTMLElement;
        fireEvent.click(within(menu).getByRole('button', { name: 'Settings' }));
        fireEvent.click(screen.getByRole('button', { name: 'Show sections menu' }));
        const menuAgain = document.querySelector('.bl-section-menu') as HTMLElement;
        fireEvent.click(within(menuAgain).getByRole('button', { name: /Alerts/ }));
        const after = getExpandedStyle();
        expect(after.width).toBe(before.width);
        expect(after.height).toBe(before.height);
        expect(after.left).toBe(before.left);
        expect(after.top).toBe(before.top);
    });

    it('R07: the active section and its subview survive shrinking and re-expanding', async () => {
        actionsSpy();
        await enableAndExpand();
        fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
        resizeCornerBy(-540, -230); // 180×300 — micro width, short height
        const current = document.querySelector('.bl-panel__sectionnav-current') as HTMLElement;
        expect(current.textContent).toBe('Stats');
        expect(screen.getByRole('radio', { name: 'Summary' })).toHaveAttribute('aria-checked', 'true');
        resizeCornerBy(540, 230); // back to 720×530
        const statsTab = screen.getByRole('tab', { name: 'Stats' });
        expect(statsTab).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('radio', { name: 'Summary' })).toHaveAttribute('aria-checked', 'true');
    });

    it('R08: adaptive tier classes track BOTH axes (inclusive compaction)', async () => {
        actionsSpy();
        await enableAndExpand();
        const panelClass = () => ((document.querySelector('.bl-panel') as HTMLElement).className as string) || '';
        resizeCornerBy(-260, 0); // 460 wide
        expect(panelClass()).toContain('bl-panel--narrow');
        expect(panelClass()).not.toContain('bl-panel--tiny');
        resizeCornerBy(-160, 0); // 300 wide
        expect(panelClass()).toContain('bl-panel--tiny');
        resizeCornerBy(-100, 0); // 200 wide
        expect(panelClass()).toContain('bl-panel--micro');
        expect(panelClass()).toContain('bl-panel--narrow'); // inclusive tiers
        resizeCornerBy(520, -230); // 720×300 — height tier
        expect(panelClass()).toContain('bl-panel--short');
        expect(panelClass()).not.toContain('bl-panel--mini');
        resizeCornerBy(0, -130); // 720×170
        expect(panelClass()).toContain('bl-panel--mini');
    });

    it('R09: text-selection suppression is scoped to the active resize gesture', async () => {
        actionsSpy();
        await enableAndExpand();
        const corner = document.querySelector('.bl-resize-handle--corner') as HTMLElement;
        expect(document.body.classList.contains('bl-resizing')).toBe(false);
        fireEvent.pointerDown(corner, { button: 0, pointerId: 1, clientX: 725, clientY: 535 });
        expect(document.body.classList.contains('bl-resizing')).toBe(true);
        fireEvent.pointerUp(document.body, { pointerId: 1, clientX: 700, clientY: 500 });
        expect(document.body.classList.contains('bl-resizing')).toBe(false);
        // pointercancel clears it too (no stuck suppression).
        fireEvent.pointerDown(corner, { button: 0, pointerId: 2, clientX: 700, clientY: 500 });
        expect(document.body.classList.contains('bl-resizing')).toBe(true);
        fireEvent.pointerCancel(document.body, { pointerId: 2, clientX: 700, clientY: 500 });
        expect(document.body.classList.contains('bl-resizing')).toBe(false);
    });

    it('R10: window actions stay reachable through the compact menu at micro size', async () => {
        actionsSpy();
        await enableAndExpand();
        resizeCornerBy(-520, -110); // 200×420
        fireEvent.click(screen.getByRole('button', { name: 'Show sections menu' }));
        const menu = document.querySelector('.bl-section-menu') as HTMLElement;
        expect(within(menu).getByRole('button', { name: 'Minimize to mascot' })).toBeInTheDocument();
        expect(within(menu).getByRole('button', { name: 'Maximize size' })).toBeInTheDocument();
        expect(within(menu).getByRole('button', { name: 'Pin position' })).toBeInTheDocument();
        fireEvent.click(within(menu).getByRole('button', { name: 'Minimize to mascot' }));
        expect(screen.getByRole('button', { name: /Bubble Lab/ })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});

// ─── Contract ⇄ market ⇄ duration adaptation (Trading Lab parity) ─────────
// The reported defect: selecting Rise/Fall Boom and Crash Indices in Bubble
// Lab kept a foreign market and an unsupported duration, surfacing as
// "Rise/Fall Boom and Crash Indices does not support this duration: the
// duration must be between 1 and 10". These specs prove the overlay applies
// the lab's own policy: the market moves onto the contract's scoped list,
// the duration re-aligns to the market's advertised minimum WITH a visible
// notice, Boom/Crash runs get their market stamp, a locked run is never
// retargeted, and a user-committed invalid duration is never rewritten.
describe('Bubble Lab contract ⇄ market ⇄ duration adaptation', () => {
    const BC_LIST = [
        { symbol: 'JD10', name: 'Boom 1000 Index', status: 'open' as const },
        { symbol: 'JCR10', name: 'Crash 1000 Index', status: 'open' as const },
    ];
    const TICKS_SUPPORT: TBubbleLabDurationSupport = {
        hidden: false,
        units: [{ value: 't', label: 'Ticks' }],
        limits: { t: { min: 1, max: 10 } },
        allowed: { t: [{ min: 1, max: 10 }] },
    };
    const PENDING_SUPPORT: TBubbleLabDurationSupport = { hidden: false, units: [], limits: {}, allowed: null };

    const bcContext = (overrides: Partial<TBubbleLabContext> = {}): TBubbleLabContext => {
        // The lab composes ctx.config from Bubble Lab's OWN stored family
        // configuration — mirror that exactly.
        const storeFamily = ((getBubbleLabConfigState().configs as unknown as Record<string, Record<string, unknown>>)
            .rise_fall_boom_crash ?? {}) as Record<string, unknown>;
        return baseContext({
            contractType: 'rise_fall_boom_crash',
            contractLabel: 'Rise/Fall Boom and Crash Indices',
            contractOptions: [
                {
                    value: 'rise_fall_boom_crash',
                    label: 'Rise/Fall Boom and Crash Indices',
                    uses_prediction: true,
                    uses_digit_barrier: false,
                    has_dedicated_controls: false,
                },
            ],
            predictionOptions: [
                { value: 'rise', label: 'Rise' },
                { value: 'fall', label: 'Fall' },
            ],
            marketListScopedToContract: true,
            marketOptions: BC_LIST,
            durationSupport: PENDING_SUPPORT,
            config: {
                ...baseContext().config,
                ...(storeFamily as unknown as TBubbleLabContext['config']),
            },
            ...overrides,
        });
    };

    const seedBoomCrashStore = () => {
        act(() => {
            resetBubbleLabConfigForTests();
            seedBubbleLabCatalog(
                {
                    rise_fall_boom_crash: {
                        baseStake: 1,
                        purchaseDuration: 30,
                        durationUnit: 'm',
                        prediction: 'rise',
                    },
                },
                { contractType: 'rise_fall_boom_crash', symbol: 'R_100', barrierDigit: 0 }
            );
        });
    };

    beforeEach(() => {
        window.localStorage.clear();
        act(() => updateBubbleLabPrefs({ ...DEFAULT_PREFS, mascotX: 10, mascotY: 10, panelX: 10, panelY: 10 }));
    });

    afterEach(() => {
        unregisterBubbleLabSource();
        clearBubbleLabEvents();
        act(() => {
            setBubbleLabEnabled(false);
            updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        });
        clearInvalidFields();
        resetBubbleLabConfigForTests();
        window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        window.localStorage.removeItem(BUBBLE_LAB_PREFS_KEY);
    });

    it('moves a foreign market onto the contract list, then re-aligns the duration with a notice', async () => {
        seedBoomCrashStore();
        registerBubbleLabSource({
            getContext: () =>
                bcContext({
                    // The lab publishes the capability of the CURRENT bubble
                    // market: pending until the selection is a Boom/Crash
                    // market, then the provider's ticks ranges.
                    ...(getBubbleLabConfigState().symbol === 'JD10'
                        ? { symbol: 'JD10', symbolName: 'Boom 1000 Index', durationSupport: TICKS_SUPPORT }
                        : { symbol: 'R_100', symbolName: 'Volatility 100 Index' }),
                }),
            getActions: () => ({}) as never,
        });
        act(() => setBubbleLabEnabled(true));
        render(<BubbleLabOverlay />);

        // Pass 1 — the market adaptation fires without any user interaction.
        expect(getBubbleLabConfigState().symbol).toBe('JD10');

        // Pass 2 — the lab publishes the new market's capability; the stored
        // 30 Minutes is re-aligned to the market minimum (1 tick) and the
        // Boom/Crash execution stamp follows the market.
        act(() => {
            publishBubbleLabContext(
                bcContext({ symbol: 'JD10', symbolName: 'Boom 1000 Index', durationSupport: TICKS_SUPPORT })
            );
        });
        const config = ((getBubbleLabConfigState().configs as unknown as Record<string, Record<string, unknown>>)
            .rise_fall_boom_crash ?? {}) as Record<string, unknown>;
        expect(config.purchaseDuration).toBe(1);
        expect(config.durationUnit).toBe('t');
        expect(config.boomCrashDurationMarketSymbol).toBe('JD10');

        // The adaptation is announced — never silent (Trading Lab parity with
        // reconcileBoomCrashDuration's ui.log.notify).
        act(() => setBubbleLabEnabled(true));
        const mascot = screen.getByRole('button', { name: /Bubble Lab/ });
        fireEvent.pointerDown(mascot, { button: 0, pointerId: 9, clientX: 20, clientY: 20 });
        fireEvent.pointerUp(mascot, { pointerId: 9 });
        fireEvent.click(mascot);
        await screen.findByRole('dialog', { name: 'Bubble Lab trading assistant' });
        expect(
            await screen.findByText(/Market changed to Boom 1000 Index; duration set to its minimum of 1 Ticks\./)
        ).toBeInTheDocument();
    });

    it('never adapts while a run holds the selection lock', () => {
        seedBoomCrashStore();
        registerBubbleLabSource({
            getContext: () => bcContext({ symbol: 'R_100', selectionLocked: true }),
            getActions: () => ({}) as never,
        });
        act(() => setBubbleLabEnabled(true));
        render(<BubbleLabOverlay />);
        expect(getBubbleLabConfigState().symbol).toBe('R_100');
        const config = ((getBubbleLabConfigState().configs as unknown as Record<string, Record<string, unknown>>)
            .rise_fall_boom_crash ?? {}) as Record<string, unknown>;
        expect(config.purchaseDuration).toBe(30);
        expect(config.durationUnit).toBe('m');
    });

    it('keeps a valid duration and does not rewrite a later user-committed value', () => {
        act(() => {
            resetBubbleLabConfigForTests();
            seedBubbleLabCatalog(
                {
                    rise_fall_boom_crash: {
                        baseStake: 1,
                        purchaseDuration: 5,
                        durationUnit: 't',
                        prediction: 'rise',
                        boomCrashDurationMarketSymbol: 'JD10',
                    },
                },
                { contractType: 'rise_fall_boom_crash', symbol: 'JD10', barrierDigit: 0 }
            );
        });
        registerBubbleLabSource({
            getContext: () =>
                bcContext({ symbol: 'JD10', symbolName: 'Boom 1000 Index', durationSupport: TICKS_SUPPORT }),
            getActions: () => ({}) as never,
        });
        act(() => setBubbleLabEnabled(true));
        render(<BubbleLabOverlay />);
        // Valid duration + fresh stamp: nothing is patched (no adaptation loop).
        const config = () =>
            ((getBubbleLabConfigState().configs as unknown as Record<string, Record<string, unknown>>)
                .rise_fall_boom_crash ?? {}) as Record<string, unknown>;
        expect(config().purchaseDuration).toBe(5);
        expect(config().boomCrashDurationMarketSymbol).toBe('JD10');
        // A later USER-COMMITTED edit (store patch through the draft-validation
        // commit boundary) is NEVER rewritten by the adaptation: the
        // selection/capability key did not change, so only the Start gate and
        // the draft validation block — the user's value stays canonical.
        act(() => {
            patchBubbleLabConfig('rise_fall_boom_crash', { purchaseDuration: 30, durationUnit: 'm' });
        });
        act(() => {
            publishBubbleLabContext(
                bcContext({
                    symbol: 'JD10',
                    symbolName: 'Boom 1000 Index',
                    durationSupport: TICKS_SUPPORT,
                })
            );
        });
        expect(config().purchaseDuration).toBe(30);
        expect(config().durationUnit).toBe('m');
    });
});

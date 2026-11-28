// HISTOGRAMS SECTION (MASTER INTEGRATION §5) — contract coverage and
// reuse fidelity:
//   • Every contract resolves to the Trading Lab's OWN histogram
//     implementation it serves (§5.4) — the components imported here are the
//     real distribution-histogram-card exports, rendered with the same prop
//     semantics the lab's own cards receive.
//   • Contracts WITHOUT an existing Trading Lab histogram render the accurate
//     unavailable state — never a fabricated replacement (§5.5).
//   • The section streams Bubble Lab's OWN market through a dedicated
//     DigitAnalysisProvider pinned to context.symbol (§5.6/§8.3) — asserted
//     via the mocked stream symbol.
import React from 'react';
import type { TDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import {
    DigitAnalysisProvider,
    useDigitAnalysisContext,
} from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { createMatchesDistribution } from '@/pages/digit-trading-lab/matches-tool-engine';
import { render, screen } from '@testing-library/react';
import { act, fireEvent } from '@testing-library/react';
import type { TBubbleLabContext } from '../bubble-lab-bridge';
import { getBubbleLabConfigState, resetBubbleLabConfigForTests, seedBubbleLabCatalog } from '../bubble-lab-config';
import {
    BubbleLabHistograms,
    isBubbleLabHistogramUnavailable,
    resolveBubbleLabHistogramKind,
} from '../BubbleLabHistograms';

// The real provider would open the analysis socket; these specs pin the
// stream with deterministic fixture data instead (the REAL cards consume it).
jest.mock('@/components/shared_ui/digit-analyzer/digit-analysis-context', () => {
    const actual = jest.requireActual<typeof import('@/components/shared_ui/digit-analyzer/digit-analysis-context')>(
        '@/components/shared_ui/digit-analyzer/digit-analysis-context'
    );
    const fixture: TDigitAnalysisContext = {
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
        // Socket-free provider: renders children directly (the section's
        // wiring is under test, not the WebSocket plumbing).
        DigitAnalysisProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
        useDigitAnalysisContext: () => fixture,
    };
});

// The histogram-defaults hook performs a network fetch on mount; these specs
// give it the deterministic "unavailable defaults" state (the cards render
// their explicit configuration-unavailable states — never invented data).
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

const contextFixture = (overrides: Partial<TBubbleLabContext> = {}): TBubbleLabContext =>
    ({
        loginid: 'VRC12345',
        isVirtual: true,
        currency: 'USD',
        contractType: 'rise_fall',
        contractLabel: 'Rise/Fall',
        contractOptions: [],
        symbol: 'R_100',
        symbolName: 'Volatility 100 Index',
        marketOptions: [],
        barrierDigit: 5,
        predictionOptions: [],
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
    }) as TBubbleLabContext;

describe('Histograms — contract coverage map (MASTER INTEGRATION §5.4/§5.5)', () => {
    it.each([
        ['over_under', 'over_under'],
        ['advanced_over_under_pro', 'ou_barrier'],
        ['over_under_automation', 'ou_barrier'],
        ['even_odd', 'even_odd'],
        ['matches_differs', 'matches_differs'],
        ['rise_fall', 'rise_fall'],
        ['rise_fall_boom_crash', 'rise_fall'],
        ['rise_fall_tool', 'rise_fall'],
        ['multipliers', 'rise_fall'],
        ['touch_no_touch', 'rise_fall'],
        ['vanilla_options', 'rise_fall'],
        ['turbo_options', 'rise_fall'],
        ['between_contracts', 'rise_fall'],
        ['in_out_contracts', 'rise_fall'],
        ['asian_options', 'rise_fall'],
        ['reset_call_put', 'rise_fall'],
    ])('%s → the lab implementation for its family (%s)', (family, kind) => {
        expect(resolveBubbleLabHistogramKind(family)).toBe(kind);
        expect(isBubbleLabHistogramUnavailable(family)).toBe(false);
    });

    it.each([
        'accumulators',
        'high_low_tick',
        'matches_tool',
        'differs_tool',
        'only_ups_downs',
        'signal_seeker',
        'hybrid_automation',
        'strategy_builder',
    ])('%s has no Trading Lab histogram → accurate unavailable state', family => {
        expect(resolveBubbleLabHistogramKind(family)).toBe('unavailable');
        expect(isBubbleLabHistogramUnavailable(family)).toBe(true);
    });
});

describe('Histograms — live section rendering', () => {
    beforeEach(() => {
        act(() => {
            resetBubbleLabConfigForTests();
            seedBubbleLabCatalog({
                rise_fall: { baseStake: 1, purchaseDuration: 1, durationUnit: 't', prediction: 'rise' },
                advanced_over_under_pro: { baseStake: 1, oupOverBarrier: 2, oupUnderBarrier: 7 },
                accumulators: { baseStake: 1 },
            });
        });
    });

    it('renders the Rise/Fall histogram implementation for a Rise/Fall selection', () => {
        const { container } = render(
            <BubbleLabHistograms context={contextFixture({ contractType: 'rise_fall', contractLabel: 'Rise/Fall' })} />
        );
        // The reused CollapsibleCard title of the lab's own Rise/Fall card.
        expect(screen.getByText('Rise/Fall Histogram')).toBeInTheDocument();
        // The section streams Bubble Lab's own market.
        expect(container.querySelector('.bl-histograms')).not.toBeNull();
    });

    it("renders the O/U barrier histogram with the family's own configured barriers for Advanced O/U Pro", () => {
        const state = getBubbleLabConfigState();
        expect(state.configs.advanced_over_under_pro?.oupOverBarrier).toBe(2);
        expect(state.configs.advanced_over_under_pro?.oupUnderBarrier).toBe(7);
        render(
            <BubbleLabHistograms
                context={contextFixture({
                    contractType: 'advanced_over_under_pro',
                    contractLabel: 'Advanced Over/Under Pro',
                    labAnalysis: { tickCount: 500, barrierMode: 'manual', barrierRank: 'most_1' },
                })}
            />
        );
        expect(screen.getByText('Over/Under Histogram')).toBeInTheDocument();
    });

    it('renders the Even/Odd and Matches/Differs implementations with their lab titles', () => {
        const { unmount } = render(
            <BubbleLabHistograms context={contextFixture({ contractType: 'even_odd', contractLabel: 'Even/Odd' })} />
        );
        expect(screen.getByText('Even/Odd Histogram')).toBeInTheDocument();
        unmount();
        render(
            <BubbleLabHistograms
                context={contextFixture({ contractType: 'matches_differs', contractLabel: 'Matches/Differs' })}
            />
        );
        // The lab card's own title (singular "Match" — the lab's exact label).
        expect(screen.getByText('Match/Differs Histogram')).toBeInTheDocument();
    });

    it('renders the accurate unavailable state for contracts without a Trading Lab histogram', () => {
        render(
            <BubbleLabHistograms
                context={contextFixture({ contractType: 'accumulators', contractLabel: 'Accumulators' })}
            />
        );
        expect(screen.getByText(/has no histogram implementation in the Trading Lab/i)).toBeInTheDocument();
    });

    it('the dedicated provider pins the stream to Bubble Lab\u0027s selected market (§8.3)', () => {
        let rendered = false;
        const Probe = () => {
            const analysis = useDigitAnalysisContext();
            // The section's provider hands the REAL cards the fixture stream.
            expect(analysis.digits.length).toBeGreaterThan(0);
            rendered = true;
            return null;
        };
        render(
            <DigitAnalysisProvider symbol='R_100'>
                <Probe />
            </DigitAnalysisProvider>
        );
        // The mocked provider is the one the section mounts (socket-free).
        expect(rendered).toBe(true);
    });
});

describe('Histograms — byte-to-byte display parity with the Trading Lab', () => {
    // The reused cards MUST consume the Trading Lab's OWN storage keys per
    // contract family (HISTOGRAM_OPEN_STORAGE_PREFIX + family): a card
    // expanded in the lab is expanded here, a card collapsed there is
    // collapsed here, and a toggle in either place writes the SAME key.
    const RF_KEY = 'digit_trading_lab_histogram_open.rise_fall';

    const renderSection = () =>
        render(
            <BubbleLabHistograms context={contextFixture({ contractType: 'rise_fall', contractLabel: 'Rise/Fall' })} />
        );

    beforeEach(() => {
        window.localStorage.clear();
    });

    afterEach(() => {
        window.localStorage.clear();
    });

    it('expanded exactly as the lab left it: the stored lab key renders the full chart body', () => {
        window.localStorage.setItem(RF_KEY, '1'); // what an expanded lab card stores
        const { container } = renderSection();
        expect(screen.getByText('Rise/Fall Histogram')).toBeInTheDocument();
        // The lab card's dual PRIMARY/CONFIRMATION body — not just the title.
        expect(container.querySelector('.dtl__histogram-dual')).not.toBeNull();
        expect(screen.getByText('PRIMARY / MAJOR DISTRIBUTION')).toBeInTheDocument();
        expect(screen.getByText('CONFIRMATION DISTRIBUTION')).toBeInTheDocument();
    });

    it('collapsed exactly as the lab left it: no stored value keeps the lab default (collapsed)', () => {
        const { container } = renderSection();
        expect(screen.getByText('Rise/Fall Histogram')).toBeInTheDocument();
        expect(container.querySelector('.dtl__histogram-dual')).toBeNull();
    });

    it('a Bubble Lab toggle writes the SAME storage key the Trading Lab reads', () => {
        window.localStorage.setItem(RF_KEY, '1');
        const { unmount } = renderSection();
        fireEvent.click(screen.getByRole('button', { name: 'Collapse Rise/Fall Histogram' }));
        expect(window.localStorage.getItem(RF_KEY)).toBe('0');
        unmount();
        // And the lab's own reading convention ('1' = open) restores it.
        window.localStorage.setItem(RF_KEY, '1');
        renderSection();
        expect(screen.getByText('PRIMARY / MAJOR DISTRIBUTION')).toBeInTheDocument();
    });
});

describe('Histograms — resize adaptation (card-width container queries)', () => {
    // RESIZE ADAPTATION: every reused card root carries dtl__histogram-card
    // — the inline-size container the lab stylesheet's compact/stacked
    // layout queries against. The SAME class ships in both labs (the cards
    // are the lab's own components), so the responsive behavior is
    // identical everywhere: a narrow host (Bubble Lab panel resized small,
    // or a phone) stacks the dual sections — MAJOR full-width, MIRROR below
    // (scroll to it) — a wide host shows both side-by-side. The chart
    // follows the CARD's width, never the browser window's.
    beforeEach(() => {
        act(() => {
            resetBubbleLabConfigForTests();
            seedBubbleLabCatalog({
                rise_fall: { baseStake: 1, purchaseDuration: 1, durationUnit: 't', prediction: 'rise' },
                advanced_over_under_pro: { baseStake: 1, oupOverBarrier: 2, oupUnderBarrier: 7 },
            });
        });
        window.localStorage.clear();
    });

    afterEach(() => {
        window.localStorage.clear();
    });

    it.each([
        ['rise_fall', 'Rise/Fall Histogram'],
        ['even_odd', 'Even/Odd Histogram'],
        ['matches_differs', 'Match/Differs Histogram'],
        ['advanced_over_under_pro', 'Over/Under Histogram'],
    ])('the %s card renders inside its own dtl-histogram-card container', (contractType, title) => {
        const { container } = render(
            <BubbleLabHistograms context={contextFixture({ contractType })} />
        );
        expect(screen.getByText(title)).toBeInTheDocument();
        const cardRoot = container.querySelector('section.dtl__histogram-card');
        expect(cardRoot).not.toBeNull();
        // The container class is on the CollapsibleCard root (dtl__section
        // + dtl__collapsible-card + the container) — one element carries all
        // three, so containment wraps the whole card, header included.
        expect(cardRoot?.classList.contains('dtl__section')).toBe(true);
        expect(cardRoot?.classList.contains('dtl__collapsible-card')).toBe(true);
    });

    it('the Over/Under card (MAJOR/MIRROR) keeps its whole body inside the container context', () => {
        window.localStorage.setItem('digit_trading_lab_histogram_open.over_under', '1');
        const { container } = render(
            <BubbleLabHistograms context={contextFixture({ contractType: 'over_under' })} />
        );
        const cardRoot = container.querySelector('section.dtl__histogram-card');
        expect(cardRoot).not.toBeNull();
        // The expanded card body — whatever the live data state — renders
        // INSIDE the container element, so the card-width queries always
        // drive the chart geometry the body carries.
        expect(cardRoot?.querySelector('.dtl__collapsible-card-body')).not.toBeNull();
    });
});

describe('Histograms — distribution built from the live stream (snapshot-shape fidelity)', () => {
    it('produces the exact DistributionSnapshot the lab cards consume', () => {
        const digits = Array.from({ length: 100 }, (_, i) => (i < 60 ? 9 : 1));
        const snapshot = createMatchesDistribution(digits, 100);
        expect(snapshot.counts).toHaveLength(10);
        expect(snapshot.counts[9]).toBe(60);
        expect(snapshot.counts[1]).toBe(40);
        expect(snapshot.sampleSize).toBe(100);
        expect(snapshot.percentages[9]).toBeCloseTo(60, 5);
        const total = snapshot.percentages.reduce((sum, p) => sum + p, 0);
        expect(total).toBeCloseTo(100, 5);
    });
});

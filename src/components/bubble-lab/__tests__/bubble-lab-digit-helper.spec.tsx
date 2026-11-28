// DIGIT HELPER SECTION (navigation addendum) — verification:
//   • The dedicated view renders EXACTLY ten digit circles (0–9) whose
//     percentages ARE the Advanced O/U Pro Live Digit Distribution math:
//     createMatchesDistribution over the analysis window (the same snapshot
//     the OUP workspace renders, same toFixed(1) convention).
//   • Circle colors are keyed to RANK — rank 1 (most appearing) green,
//     rank 2 blue, rank 10 (least appearing) red, every rank between its
//     own distinct class — and the ten rank classes are all different.
//   • The section owns its own analysis controls: a market selector (starts
//     on — and follows — Bubble Lab's selection until the user picks a
//     market HERE; picking analyzes that market without ever mutating the
//     lab's own selection) and a ticks window input (the Trading Lab's own
//     "Ticks to Analyse" convention: default 1000, clamped 1–20,000,
//     resynced on blur). Both render in EVERY section state.
//   • The stream provider is keyed to the section's ACTIVE market (a switch
//     tears the previous stream down; no stale data is shown while the new
//     market's eligibility is being confirmed).
//   • Market eligibility goes through the application's SHARED cached
//     contracts_for capability (getMarketContractTypes): DIGITOVER +
//     DIGITUNDER required; unsupported markets render the clear unavailable
//     state and NEVER mount a subscription; an unreachable catalogue is
//     reported honestly (unconfirmed) with a bounded automatic retry.
//   • The verbose wordings are gone: no "Digits 0–9 for …" subtitle, no
//     "Ranked 1–10 …" legend.
import React from 'react';
import type { TDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { createMatchesDistribution } from '@/pages/digit-trading-lab/matches-tool-engine';
import { fireEvent, render, screen } from '@testing-library/react';
import { act } from '@testing-library/react';
import type { TBubbleLabContext } from '../bubble-lab-bridge';
import { BubbleLabDigitHelper, isOverUnderSupportedMarket } from '../BubbleLabDigitHelper';

// The shared contract-capability service is mocked (never the network): each
// test pins the catalogue verdict per market.
jest.mock('@/pages/digit-trading-lab/digit-trading-engine', () => {
    const actual = jest.requireActual<typeof import('@/pages/digit-trading-lab/digit-trading-engine')>(
        '@/pages/digit-trading-lab/digit-trading-engine'
    );
    return {
        ...actual,
        getMarketContractTypes: jest.fn(async (symbol: string) => {
            if (symbol === 'R_100') return ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF'];
            if (symbol === 'R_75') return ['DIGITOVER', 'DIGITUNDER'];
            if (symbol === 'BOOM500') return ['CALL', 'PUT'];
            return [];
        }),
    };
});
const mockedGetMarketContractTypes = jest.requireMock('@/pages/digit-trading-lab/digit-trading-engine')[
    'getMarketContractTypes'
] as jest.Mock;

// The real provider would open the analysis socket; these specs pin the
// stream with deterministic fixture data (the section's wiring is under
// test, not the WebSocket plumbing) and RECORD every mount with its symbol
// so subscription ownership is asserted directly.
const mockProviderMounts: Array<string | undefined> = [];
let mockStreamFixture: TDigitAnalysisContext = {
    symbol: 'stream-symbol',
    digits: [],
    quotes: [],
    latestDigit: null,
    isLoading: false,
    error: null,
    decimalPlaces: 2,
};
jest.mock('@/components/shared_ui/digit-analyzer/digit-analysis-context', () => {
    const actual = jest.requireActual<typeof import('@/components/shared_ui/digit-analyzer/digit-analysis-context')>(
        '@/components/shared_ui/digit-analyzer/digit-analysis-context'
    );
    return {
        ...actual,
        DigitAnalysisProvider: ({ children, symbol }: React.PropsWithChildren<{ symbol?: string }>) => {
            mockProviderMounts.push(symbol);
            return <>{children}</>;
        },
        useDigitAnalysisContext: () => mockStreamFixture,
    };
});

const contextFixture = (overrides: Partial<TBubbleLabContext> = {}): TBubbleLabContext =>
    ({
        loginid: 'VRC12345',
        isVirtual: true,
        currency: 'USD',
        contractType: 'over_under',
        contractLabel: 'Over/Under',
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
    }) as TBubbleLabContext;

const flushEligibility = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks keeps implementations from earlier tests — the
    // unreachable-catalogue spec overrides the shared mock with
    // mockResolvedValue, so every suite starts from the canonical
    // per-symbol verdicts again.
    mockedGetMarketContractTypes.mockImplementation(async (symbol: string) => {
        if (symbol === 'R_100') return ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF'];
        if (symbol === 'R_75') return ['DIGITOVER', 'DIGITUNDER'];
        if (symbol === 'BOOM500') return ['CALL', 'PUT'];
        return [];
    });
    mockProviderMounts.length = 0;
    mockStreamFixture = {
        symbol: 'stream-symbol',
        digits: [],
        quotes: [],
        latestDigit: null,
        isLoading: false,
        error: null,
        decimalPlaces: 2,
    };
});

describe('Digit Helper — market eligibility (shared contract-capability service)', () => {
    it('requires exactly the Over/Under contract types (DIGITOVER + DIGITUNDER)', () => {
        expect(isOverUnderSupportedMarket(['DIGITOVER', 'DIGITUNDER'])).toBe(true);
        expect(isOverUnderSupportedMarket(['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN'])).toBe(true);
        expect(isOverUnderSupportedMarket(['DIGITOVER'])).toBe(false);
        expect(isOverUnderSupportedMarket(['DIGITUNDER'])).toBe(false);
        expect(isOverUnderSupportedMarket(['DIGITEVEN', 'DIGITODD'])).toBe(false);
        expect(isOverUnderSupportedMarket([])).toBe(false);
    });

    it('an unsupported market renders the clear unavailable state and never mounts a subscription — and the section\u0027s own controls stay reachable', async () => {
        render(<BubbleLabDigitHelper context={contextFixture({ symbol: 'BOOM500', symbolName: 'Boom 500 Index' })} />);
        await flushEligibility();
        expect(screen.getByText(/does not support Over\/Under contracts/i)).toBeInTheDocument();
        // No stream, no board, no fabricated values.
        expect(mockProviderMounts).toHaveLength(0);
        expect(screen.queryByText(/Sample/)).toBeNull();
        expect(screen.queryByText('Live Digit Distribution')).toBeInTheDocument(); // head only
        expect(screen.queryByText(/percent, rank/)).toBeNull();
        // The escape route is always on screen: the market selector and the
        // ticks window render in EVERY state.
        expect(screen.getByLabelText('Digit Helper market')).toBeInTheDocument();
        expect(screen.getByLabelText('Ticks to analyse')).toBeInTheDocument();
    });

    it('an unreachable catalogue reports "could not be confirmed" honestly — then the bounded retry recovers', async () => {
        jest.useFakeTimers();
        try {
            mockedGetMarketContractTypes.mockResolvedValueOnce([]); // catalogue unreachable
            mockedGetMarketContractTypes.mockResolvedValue(['DIGITOVER', 'DIGITUNDER']); // recovery
            render(<BubbleLabDigitHelper context={contextFixture()} />);
            await act(async () => {
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(screen.getByText(/could not be confirmed/i)).toBeInTheDocument();
            expect(mockProviderMounts).toHaveLength(0);
            // The retry cadence matches the engine's negative TTL.
            await act(async () => {
                jest.advanceTimersByTime(15_000);
                await Promise.resolve();
                await Promise.resolve();
            });
            expect(screen.getByText('Live Digit Distribution')).toBeInTheDocument();
            expect(mockProviderMounts[mockProviderMounts.length - 1]).toBe('R_100');
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('Digit Helper — the Advanced O/U Pro distribution, verbatim', () => {
    // 60× digit 9 then 40× digit 1 → counts[9]=60, counts[1]=40 over a
    // 100-tick window: percentages 60.0% / 40.0%, every other digit 0.0%;
    // ranks: 9→#1, 1→#2, then the zero-tie digits in ascending order.
    const skewedDigits = [...Array.from({ length: 60 }, () => 9), ...Array.from({ length: 40 }, () => 1)];

    // Cells are located by their digit (the layout is digit-ordered; ranks
    // float with the live distribution).
    const cellFor = (container: HTMLElement, digit: number) =>
        Array.from(container.querySelectorAll('.bl-digit-helper__cell')).find(
            cell => cell.querySelector('.bl-digit-helper__digit')?.textContent === String(digit)
        ) as Element;

    it('renders ten distinct circles whose percentages equal the OUP snapshot math', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: skewedDigits,
            quotes: skewedDigits.map(() => 1000),
            latestDigit: 9,
        };
        const { container } = render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();

        // Exactly ten circles.
        expect(container.querySelectorAll('.bl-digit-helper__circle')).toHaveLength(10);

        // The rendered percentages ARE the reference calculation.
        const snapshot = createMatchesDistribution(skewedDigits, 1000);
        expect(snapshot.sampleSize).toBe(100);
        expect(snapshot.percentages[9]).toBeCloseTo(60, 5);
        expect(snapshot.percentages[1]).toBeCloseTo(40, 5);
        expect(screen.getByText('60.0%')).toBeInTheDocument();
        expect(screen.getByText('40.0%')).toBeInTheDocument();
        expect(screen.getAllByText('0.0%')).toHaveLength(8);

        // The OUP rank map preserved: #1 on the most-appearing digit, ties
        // broken by digit ascending; only the top three chips are accented.
        expect(cellFor(container, 9).querySelector('.bl-digit-helper__rank')?.textContent).toBe('#1');
        expect(cellFor(container, 1).querySelector('.bl-digit-helper__rank')?.textContent).toBe('#2');
        expect(cellFor(container, 0).querySelector('.bl-digit-helper__rank')?.textContent).toBe('#3');
        expect(cellFor(container, 8).querySelector('.bl-digit-helper__rank')?.textContent).toBe('#10');
        expect(
            cellFor(container, 9).querySelector('.bl-digit-helper__rank')?.classList.contains('bl-digit-helper__rank--top')
        ).toBe(true);
        expect(
            cellFor(container, 8).querySelector('.bl-digit-helper__rank')?.classList.contains('bl-digit-helper__rank--top')
        ).toBe(false);
    });

    it('colors are keyed to RANK: rank 1 green, rank 2 blue, rank 10 red, every rank distinct', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: skewedDigits,
            quotes: skewedDigits.map(() => 1000),
            latestDigit: 9,
        };
        const { container } = render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();

        // The user's ordering: the MOST appearing digit (9) is rank 1
        // (green), the second most (1) is rank 2 (blue), the LEAST
        // appearing (8, the highest zero-tie digit) is rank 10 (red).
        const rank1 = container.querySelector('.bl-digit-helper__circle--rank-1');
        const rank2 = container.querySelector('.bl-digit-helper__circle--rank-2');
        const rank10 = container.querySelector('.bl-digit-helper__circle--rank-10');
        expect(rank1?.querySelector('.bl-digit-helper__digit')?.textContent).toBe('9');
        expect(rank2?.querySelector('.bl-digit-helper__digit')?.textContent).toBe('1');
        expect(rank10?.querySelector('.bl-digit-helper__digit')?.textContent).toBe('8');

        // Every circle carries its OWN rank class — exactly ranks 1–10,
        // each once: no two circles ever share a color.
        const rankClasses = Array.from(container.querySelectorAll('.bl-digit-helper__circle')).map(circle =>
            Array.from(circle.classList).find(className => className.startsWith('bl-digit-helper__circle--rank'))
        );
        expect(rankClasses).toHaveLength(10);
        expect(new Set(rankClasses).size).toBe(10);
        for (let rank = 1; rank <= 10; rank++) {
            expect(container.querySelectorAll(`.bl-digit-helper__circle--rank-${rank}`)).toHaveLength(1);
        }
    });

    it('the verbose wordings are gone — the view shows the market, the controls and the distribution only', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: skewedDigits,
            quotes: skewedDigits.map(() => 1000),
            latestDigit: 9,
        };
        render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        // The old subtitle and the old legend no longer exist anywhere.
        expect(screen.queryByText(/Digits 0–9 for/i)).toBeNull();
        expect(screen.queryByText(/follows the market selected in Bubble Lab/i)).toBeNull();
        expect(screen.queryByText(/last 1,000 ticks/i)).toBeNull();
        expect(screen.queryByText(/Ranked 1.10 by appearance/i)).toBeNull();
        expect(screen.queryByText(/coral pointer marks the latest digit/i)).toBeNull();
    });

    it('marks the latest digit with the coral pointer and ring — the reference --latest semantics', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: skewedDigits,
            quotes: skewedDigits.map(() => 1000),
            latestDigit: 9,
        };
        const { container } = render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        const digit9Circle = cellFor(container, 9).querySelector('.bl-digit-helper__circle') as Element;
        expect(digit9Circle.classList.contains('bl-digit-helper__circle--latest')).toBe(true);
        // The pointer floats in the digit-9 cell only.
        expect(container.querySelectorAll('.bl-digit-helper__pointer')).toHaveLength(1);
        expect(cellFor(container, 9).querySelector('.bl-digit-helper__pointer')).not.toBeNull();
        expect(cellFor(container, 9).getAttribute('aria-label')).toBe('Digit 9: 60.0 percent, rank 1, latest');
    });

    it('follows the lab analysis window (context.labAnalysis.tickCount) — never a different default', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: Array.from({ length: 600 }, (_, i) => i % 10),
            quotes: Array.from({ length: 600 }, (_, i) => 1000 + (i % 7) * 0.1),
            latestDigit: 3,
        };
        render(
            <BubbleLabDigitHelper
                context={contextFixture({ labAnalysis: { tickCount: 500, barrierMode: 'manual', barrierRank: 'most_1' } })}
            />
        );
        await flushEligibility();
        expect(screen.getByText('Sample 500 of 500 ticks')).toBeInTheDocument();
        // Uniform 500-tick window → every digit exactly 10.0%.
        expect(screen.getAllByText('10.0%')).toHaveLength(10);
    });

    it('defaults to the lab-established 1000-tick window when no lab analysis is published', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: Array.from({ length: 600 }, (_, i) => i % 10),
            quotes: Array.from({ length: 600 }, (_, i) => 1000 + (i % 7) * 0.1),
            latestDigit: 3,
        };
        render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        expect(screen.getByText('Sample 600 of 1,000 ticks')).toBeInTheDocument();
    });
});

describe('Digit Helper — stream states and market synchronization', () => {
    it('follows Bubble Lab\u0027s own selected market: the provider is pinned to context.symbol', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: Array.from({ length: 100 }, (_, i) => i % 10),
            quotes: Array.from({ length: 100 }, (_, i) => 1000 + (i % 7) * 0.1),
            latestDigit: 3,
        };
        render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        // The market-keyed provider streamed EXACTLY Bubble Lab's market.
        expect(mockProviderMounts[mockProviderMounts.length - 1]).toBe('R_100');
        expect(screen.getByText('Volatility 100 Index')).toBeInTheDocument();
    });

    it('a market switch invalidates the previous view first — no stale data while the new market is confirmed', async () => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: Array.from({ length: 100 }, (_, i) => i % 10),
            quotes: Array.from({ length: 100 }, (_, i) => 1000 + (i % 7) * 0.1),
            latestDigit: 3,
        };
        const { rerender } = render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        expect(screen.getByText('Sample 100 of 1,000 ticks')).toBeInTheDocument();

        rerender(<BubbleLabDigitHelper context={contextFixture({ symbol: 'R_75', symbolName: 'Volatility 75 Index' })} />);
        // Between markets: the honest checking state — the old market's
        // distribution is gone (never displayed for the wrong market).
        expect(screen.getByText(/Checking Over\/Under support for Volatility 75 Index/i)).toBeInTheDocument();
        expect(screen.queryByText(/Sample/)).toBeNull();
        await flushEligibility();
        expect(screen.getByText('Volatility 75 Index')).toBeInTheDocument();
        expect(screen.getByText('Sample 100 of 1,000 ticks')).toBeInTheDocument();
        // Both markets streamed through their OWN provider mounts.
        expect(mockProviderMounts).toContain('R_100');
        expect(mockProviderMounts).toContain('R_75');
    });

    it('loading, waiting and error stream states render their honest notes — never fabricated values', async () => {
        mockStreamFixture = { ...mockStreamFixture, isLoading: true, digits: [], quotes: [] };
        const { unmount } = render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        expect(screen.getByText(/Loading 1,000-tick digit history/i)).toBeInTheDocument();
        unmount();

        mockStreamFixture = { ...mockStreamFixture, isLoading: false, digits: [], quotes: [] };
        const { unmount: unmount2 } = render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        expect(screen.getByText(/Waiting for ticks/i)).toBeInTheDocument();
        unmount2();

        mockStreamFixture = { ...mockStreamFixture, isLoading: false, digits: [], quotes: [], error: 'Market is closed' };
        render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        expect(screen.getByText('Market is closed')).toBeInTheDocument();
    });
});

describe('Digit Helper — the section\u0027s own market selector (analyze any market without touching Bubble Lab)', () => {
    const uniformDigits = Array.from({ length: 100 }, (_, i) => i % 10);
    const catalog: TBubbleLabContext['marketOptions'] = [
        { symbol: 'R_100', name: 'Volatility 100 Index', groupLabel: 'Volatility Indices' },
        { symbol: 'R_75', name: 'Volatility 75 Index', groupLabel: 'Volatility Indices' },
        { symbol: 'BOOM500', name: 'Boom 500 Index', groupLabel: 'Boom/Crash' },
    ];

    beforeEach(() => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: uniformDigits,
            quotes: uniformDigits.map(() => 1000),
            latestDigit: 3,
        };
    });

    it('starts on Bubble Lab\u0027s own selected market and its catalog renders the same grouped list the Trade tab renders', async () => {
        render(<BubbleLabDigitHelper context={contextFixture({ marketOptions: catalog })} />);
        await flushEligibility();
        const marketSelect = screen.getByLabelText('Digit Helper market') as HTMLSelectElement;
        expect(marketSelect.value).toBe('R_100');
        // The grouped catalog (same presentation the Trade tab renders).
        expect(screen.getByRole('option', { name: 'Volatility 100 Index' })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Volatility 75 Index' })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: 'Boom 500 Index' })).toBeInTheDocument();
        const volGroup = marketSelect.querySelector('optgroup[label="Volatility Indices"]');
        expect(volGroup).not.toBeNull();
        expect(volGroup!.querySelectorAll('option')).toHaveLength(2);
    });

    it('picking a market HERE analyzes it — the provider re-mounts for the new market and Bubble Lab\u0027s selection is untouched', async () => {
        const { rerender } = render(<BubbleLabDigitHelper context={contextFixture({ marketOptions: catalog })} />);
        await flushEligibility();
        expect(mockProviderMounts[mockProviderMounts.length - 1]).toBe('R_100');

        const marketSelect = screen.getByLabelText('Digit Helper market') as HTMLSelectElement;
        fireEvent.change(marketSelect, { target: { value: 'R_75' } });
        await flushEligibility();
        // The section's OWN stream now serves the picked market.
        expect(mockProviderMounts[mockProviderMounts.length - 1]).toBe('R_75');
        expect((screen.getByLabelText('Digit Helper market') as HTMLSelectElement).value).toBe('R_75');
        expect(screen.getByText('Sample 100 of 1,000 ticks')).toBeInTheDocument();

        // Bubble Lab's own market then changes (the lab's business) — the
        // section STAYS on the user's explicit pick here.
        rerender(<BubbleLabDigitHelper context={contextFixture({ symbol: 'BOOM500', symbolName: 'Boom 500 Index', marketOptions: catalog })} />);
        await flushEligibility();
        expect((screen.getByLabelText('Digit Helper market') as HTMLSelectElement).value).toBe('R_75');
        expect(mockProviderMounts).not.toContain('BOOM500');
        expect(mockProviderMounts[mockProviderMounts.length - 1]).toBe('R_75');

        // And back: picking the lab's market again re-follows it — and the
        // eligibility gate re-runs for it (Boom 500 has no Over/Under).
        fireEvent.change(screen.getByLabelText('Digit Helper market'), { target: { value: 'BOOM500' } });
        await flushEligibility();
        expect(mockProviderMounts).not.toContain('BOOM500'); // gate blocks the subscription
        expect(screen.getByText(/Boom 500 Index does not support Over\/Under contracts/i)).toBeInTheDocument();
    });
});

describe('Digit Helper — the section\u0027s own ticks window (the Trading Lab\u0027s editing convention, verbatim)', () => {
    const uniformDigits = Array.from({ length: 100 }, (_, i) => i % 10);

    beforeEach(() => {
        mockStreamFixture = {
            ...mockStreamFixture,
            digits: uniformDigits,
            quotes: uniformDigits.map(() => 1000),
            latestDigit: 3,
        };
    });

    it('the window is editable here: typing 500 analyses the last 500 ticks without touching the lab\u0027s storage', async () => {
        const { rerender } = render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        const ticksInput = screen.getByLabelText('Ticks to analyse') as HTMLInputElement;
        expect(ticksInput.value).toBe('1000');

        fireEvent.change(ticksInput, { target: { value: '500' } });
        // The distribution recomputed over the new window.
        expect(screen.getByText('Sample 100 of 500 ticks')).toBeInTheDocument();
        expect((screen.getByLabelText('Ticks to analyse') as HTMLInputElement).value).toBe('500');

        // The lab's own window is not rewritten: a rerender publishing the
        // lab's unchanged 1000 would still NOT move the user's local pick.
        rerender(<BubbleLabDigitHelper context={contextFixture()} />);
        expect(screen.getByText('Sample 100 of 500 ticks')).toBeInTheDocument();
    });

    it('drafts are clamped to the lab\u0027s own 1–20,000 range and resynced on blur', async () => {
        render(<BubbleLabDigitHelper context={contextFixture()} />);
        await flushEligibility();
        const ticksInput = screen.getByLabelText('Ticks to analyse') as HTMLInputElement;

        fireEvent.change(ticksInput, { target: { value: '50000' } });
        expect(screen.getByText('Sample 100 of 20,000 ticks')).toBeInTheDocument();

        fireEvent.change(ticksInput, { target: { value: '0' } });
        // One tick analysed → a one-tick sample.
        expect(screen.getByText('Sample 1 of 1 ticks')).toBeInTheDocument();

        // Blur resyncs the draft from the authoritative value (the lab's
        // own convention).
        fireEvent.change(ticksInput, { target: { value: '7500' } });
        fireEvent.blur(ticksInput);
        expect((screen.getByLabelText('Ticks to analyse') as HTMLInputElement).value).toBe('7500');
    });

    it('follows the lab\u0027s window until edited: a lab-side change moves an untouched input', async () => {
        const { rerender } = render(
            <BubbleLabDigitHelper context={contextFixture({ labAnalysis: { tickCount: 300, barrierMode: 'manual', barrierRank: 'most_1' } })} />
        );
        await flushEligibility();
        expect(screen.getByText('Sample 100 of 300 ticks')).toBeInTheDocument();

        // The lab's own window changes (its business) — the section follows.
        rerender(
            <BubbleLabDigitHelper context={contextFixture({ labAnalysis: { tickCount: 750, barrierMode: 'manual', barrierRank: 'most_1' } })} />
        );
        expect(screen.getByText('Sample 100 of 750 ticks')).toBeInTheDocument();
        expect((screen.getByLabelText('Ticks to analyse') as HTMLInputElement).value).toBe('750');
    });
});

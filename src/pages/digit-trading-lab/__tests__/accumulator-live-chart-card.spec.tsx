// ═══════════════════════════════════════════════════════════════════
// Accumulators Chart card — the standalone app's chart, byte for byte.
//
// Verifies:
//   • the card is collapsed by default and unfolds into the standalone
//     app's own SmartCharts (@deriv-com/smartcharts-champion) with the
//     app's tick-chart defaults (chart type "line", granularity 0);
//   • the chart mounts only with the chartData payload (active_symbols
//     + trading_times) and the feed's quote surface;
//   • the app's own market browser (ChartTitle) is the chart's top
//     widget and routes picks through the lab's shared symbol store;
//   • the ACCU proposal stream drives the growing barrier pair with
//     the app's exact barrier configuration (BETWEEN shade, delayed
//     display, green inside / red crossed);
//   • the card area is exactly the chart — no market read-out, no
//     tick-counter strip;
//   • the proposal subscription is released on unmount/collapse.
// ═══════════════════════════════════════════════════════════════════

// The feed singleton is mocked — the feed's own wire-level behavior
// (the new developers.deriv.com public API, `underlying_symbol`, the
// delayed-barrier mapping) is covered by accumulator-chart-feed.spec.ts.
const mockSubscribeAccumulatorProposal = jest.fn();
const mockUnsubscribeQuotes = jest.fn();
const mockLoadChartData = jest.fn();

jest.mock('../accumulator-chart-feed', () => ({
    getAccumulatorChartFeed: () => ({
        getQuotes: jest.fn().mockResolvedValue({ history: { prices: [], times: [] } }),
        subscribeQuotes: jest.fn(() => jest.fn()),
        unsubscribeQuotes: mockUnsubscribeQuotes,
        subscribeAccumulatorProposal: mockSubscribeAccumulatorProposal,
        loadChartData: mockLoadChartData,
    }),
}));

jest.mock('@/hooks/useStore', () => {
    // A single stable mock instance — the component resolves the same
    // onSymbolChange the test asserts on.
    const onSymbolChange = jest.fn();
    return {
        useStore: () => ({
            ui: { is_dark_mode_on: true },
            chart_store: {
                symbol: 'R_100',
                onSymbolChange,
            },
        }),
    };
});

jest.mock('@deriv-com/ui', () => ({
    useDevice: () => ({ isDesktop: true, isMobile: false }),
}));

jest.mock('@deriv-com/smartcharts-champion', () => ({
    __esModule: true,
    ChartTitle: (props: { onChange?: (symbol: string) => void }) => (
        <button type='button' data-testid='mock-chart-title' onClick={() => props.onChange?.('R_10')}>
            Markets
        </button>
    ),
    SmartChart: (props: {
        symbol?: string;
        chartType?: string;
        granularity?: number;
        settings?: { theme?: string };
        barriers?: Array<Record<string, unknown>>;
        chartData?: unknown;
        topWidgets?: () => React.ReactNode;
        toolbarWidget?: () => React.ReactNode;
    }) => (
        <div
            data-testid='smart-chart'
            data-symbol={props.symbol}
            data-chart-type={props.chartType}
            data-granularity={String(props.granularity)}
            data-theme={props.settings?.theme}
            data-has-chart-data={props.chartData ? 'yes' : 'no'}
            data-barriers={JSON.stringify(props.barriers ?? [])}
        >
            <div data-testid='chart-top-widget-slot'>{props.topWidgets?.()}</div>
            {props.toolbarWidget?.()}
        </div>
    ),
    ToolbarWidget: ({ children }: { children?: React.ReactNode }) => (
        <div data-testid='mock-chart-toolbar'>{children}</div>
    ),
    ChartMode: () => <div data-testid='mock-chart-mode' />,
    StudyLegend: () => <div data-testid='mock-study-legend' />,
    Views: () => <div data-testid='mock-views' />,
    DrawTools: () => <div data-testid='mock-draw-tools' />,
    Share: () => <div data-testid='mock-share' />,
    setSmartChartsPublicPath: jest.fn(),
}));

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AccumulatorLiveChartCard from '../accumulator-live-chart-card';
import {
    isTradingViewFullViewOpen,
    setTradingViewFullViewOpen,
} from '@/components/trading-view-chart/full-view-bus';

const CHART_DATA = {
    tradingTimes: { R_100: { isOpen: true, openTime: '', closeTime: '' } },
    activeSymbols: [
        {
            symbol: 'R_100',
            display_name: 'Volatility 100 Index',
            exchange_is_open: 1,
            is_trading_suspended: 0,
            market: 'synthetic_index',
            market_display_name: 'Derived',
            pip: 0.01,
            subgroup: 'synthetics',
            subgroup_display_name: 'Synthetics',
            submarket: 'random_index',
            submarket_display_name: 'Continuous Indices',
            symbol_type: 'stockindex',
        },
    ],
};

const renderCard = () =>
    render(
        <AccumulatorLiveChartCard
            symbol='R_100'
            symbolDisplayName='Volatility 100 Index'
            stake={10}
            growthRate={0.03}
            takeProfit={null}
            currency='USD'
        />,
    );

beforeEach(() => {
    window.localStorage.clear();
    jest.clearAllMocks();
    mockLoadChartData.mockResolvedValue(CHART_DATA);
    // Default: the feed reports one proposal push immediately (a fresh
    // stream shows its first barrier pair right away), then keeps the
    // subscription open for later pushes.
    mockSubscribeAccumulatorProposal.mockImplementation((_params, callback) => {
        callback({
            id: 'prop-1',
            askPrice: 10,
            payout: 12.5,
            longcode: 'Earn 3.00% payout per tick',
            minStake: 0.35,
            maxPayout: 913.75,
            maxTicks: 85,
            barrierPercentage: '±0.05369%',
            highBarrier: '620.25',
            lowBarrier: '606.75',
            barrierSpotDistance: '6.75',
            hasCrossedBarrier: false,
        });
        return jest.fn();
    });
});

const expand = () => {
    renderCard();
    act(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Expand Accumulators Chart' }));
    });
};

describe('Accumulators Chart card — the standalone app\u2019s chart, byte for byte', () => {
    it('renders collapsed by default and mounts the tick chart with the app\u2019s defaults on expand', async () => {
        renderCard();
        expect(screen.queryByTestId('smart-chart')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Accumulators Chart' }));
        // The chart waits for the chartData payload (active_symbols +
        // trading_times) exactly like the standalone app's skeleton.
        await waitFor(() => expect(screen.getByTestId('smart-chart')).toBeInTheDocument());
        const chart = screen.getByTestId('smart-chart');
        expect(chart).toHaveAttribute('data-symbol', 'R_100');
        expect(chart).toHaveAttribute('data-chart-type', 'line');
        expect(chart).toHaveAttribute('data-granularity', '0');
        expect(chart).toHaveAttribute('data-theme', 'dark');
        expect(chart).toHaveAttribute('data-has-chart-data', 'yes');
        expect(screen.getByTestId('mock-chart-toolbar')).toBeInTheDocument();
        // The app's toolbar composition.
        expect(screen.getByTestId('mock-chart-mode')).toBeInTheDocument();
        expect(screen.getByTestId('mock-study-legend')).toBeInTheDocument();
        expect(screen.getByTestId('mock-views')).toBeInTheDocument();
        expect(screen.getByTestId('mock-draw-tools')).toBeInTheDocument();
        expect(screen.getByTestId('mock-share')).toBeInTheDocument();
    });

    it('mounts the app\u2019s market browser as the top widget and routes picks through the shared symbol store', async () => {
        const { useStore } = jest.requireMock('@/hooks/useStore') as {
            useStore: () => { chart_store: { onSymbolChange: jest.Mock } };
        };
        expand();
        await waitFor(() => expect(screen.getByTestId('smart-chart')).toBeInTheDocument());
        const picker = screen.getByTestId('mock-chart-title');
        expect(picker).toBeInTheDocument();
        fireEvent.click(picker);
        // The zip's ChartTitle pick goes through the lab's shared symbol
        // store — the same switch the app's own chart page performs.
        await waitFor(() => expect(useStore().chart_store.onSymbolChange).toHaveBeenCalledWith('R_10'));
    });

    it('subscribes the ACCU proposal stream with the exact accumulator parameters and renders the growing barrier pair in the safe green state', async () => {
        expand();
        await waitFor(() => expect(screen.getByTestId('smart-chart')).toBeInTheDocument());
        await waitFor(() => expect(mockSubscribeAccumulatorProposal).toHaveBeenCalled());
        expect(mockSubscribeAccumulatorProposal).toHaveBeenCalledWith(
            {
                symbol: 'R_100',
                amount: 10,
                growthRate: 0.03,
                currency: 'USD',
                takeProfit: null,
            },
            expect.any(Function),
        );
        await waitFor(() => expect(screen.getByTestId('smart-chart').getAttribute('data-barriers')).not.toBe('[]'));
        const barriers = JSON.parse(screen.getByTestId('smart-chart').getAttribute('data-barriers') ?? '[]') as Array<Record<string, unknown>>;
        expect(barriers).toHaveLength(1);
        expect(barriers[0]).toMatchObject({
            shade: 'BETWEEN',
            high: '620.25',
            low: '606.75',
            relative: false,
            draggable: false,
            hideBarrierLine: false,
            hideOffscreenBarrier: true,
            hideOffscreenLine: true,
            hidePriceLabel: false,
            color: '#008832',
            shadeColor: '#008832',
        });
    });

    it('turns the barrier pair red the moment the mapped proposal reports a crossed spot — still showing the previous tick\u2019s pair', async () => {
        let pushProposal: ((proposal: Record<string, unknown>) => void) | null = null;
        mockSubscribeAccumulatorProposal.mockImplementation((_params, callback) => {
            pushProposal = callback;
            callback({
                highBarrier: '620.25',
                lowBarrier: '606.75',
                hasCrossedBarrier: false,
            });
            return jest.fn();
        });
        expand();
        await waitFor(() => expect(screen.getByTestId('smart-chart').getAttribute('data-barriers')).not.toBe('[]'));
        expect(JSON.parse(screen.getByTestId('smart-chart').getAttribute('data-barriers') ?? '[]')[0].color).toBe('#008832');

        act(() => {
            pushProposal?.({
                // The mapped info carries the PREVIOUS tick's pair (delayed
                // display) and the cross verdict of the current spot.
                highBarrier: '620.25',
                lowBarrier: '606.75',
                hasCrossedBarrier: true,
            });
        });
        await waitFor(() => {
            const barriers = JSON.parse(screen.getByTestId('smart-chart').getAttribute('data-barriers') ?? '[]') as Array<Record<string, unknown>>;
            expect(barriers[0].color).toBe('#cc2e3d');
        });
        // The displayed pair is still the previous tick's barriers.
        const barriers = JSON.parse(screen.getByTestId('smart-chart').getAttribute('data-barriers') ?? '[]') as Array<Record<string, unknown>>;
        expect(barriers[0].high).toBe('620.25');
        expect(barriers[0].low).toBe('606.75');
    });

    it('renders exactly the chart — no market read-out and no tick-counter strip', async () => {
        expand();
        await waitFor(() => expect(screen.getByTestId('smart-chart')).toBeInTheDocument());
        expect(screen.queryByText('Selected Market')).not.toBeInTheDocument();
        expect(screen.queryByText('Growth Rate')).not.toBeInTheDocument();
        expect(screen.queryByText('Ticks')).not.toBeInTheDocument();
        expect(screen.queryByText('Payout')).not.toBeInTheDocument();
    });

    it('releases the proposal subscription on unmount', async () => {
        const { unmount } = renderCard();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Accumulators Chart' }));
        await waitFor(() => expect(mockSubscribeAccumulatorProposal).toHaveBeenCalled());
        const unsubscribe = mockSubscribeAccumulatorProposal.mock.results[0].value as jest.Mock;
        unmount();
        expect(unsubscribe).toHaveBeenCalled();
    });

    it('follows a growth-rate change — the barriers re-stream at the newly selected percentage', async () => {
        // The chart's growing barriers vividly follow the user-selected
        // growth percentage (3% by default, always changeable in
        // Accumulator Settings): a change re-subscribes the ACCU proposal
        // stream with the new rate and releases the old subscription.
        const { rerender } = renderCard();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Accumulators Chart' }));
        await waitFor(() => expect(mockSubscribeAccumulatorProposal).toHaveBeenCalledTimes(1));
        const firstUnsubscribe = mockSubscribeAccumulatorProposal.mock.results[0].value as jest.Mock;

        rerender(
            <AccumulatorLiveChartCard
                symbol='R_100'
                symbolDisplayName='Volatility 100 Index'
                stake={10}
                growthRate={0.05}
                takeProfit={null}
                currency='USD'
            />,
        );
        await waitFor(() => expect(mockSubscribeAccumulatorProposal).toHaveBeenCalledTimes(2));
        expect(firstUnsubscribe).toHaveBeenCalled();
        expect(mockSubscribeAccumulatorProposal).toHaveBeenLastCalledWith(
            expect.objectContaining({ symbol: 'R_100', amount: 10, growthRate: 0.05, currency: 'USD' }),
            expect.any(Function),
        );
    });

    it('does not subscribe the proposal stream for an invalid stake or growth rate', async () => {
        render(
            <AccumulatorLiveChartCard
                symbol='R_100'
                symbolDisplayName='Volatility 100 Index'
                stake={0}
                growthRate={0.03}
                takeProfit={null}
                currency='USD'
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Expand Accumulators Chart' }));
        await waitFor(() => expect(screen.getByTestId('smart-chart')).toBeInTheDocument());
        expect(mockSubscribeAccumulatorProposal).not.toHaveBeenCalled();
    });

    it('offers the shared Open Trading View action on the card header', () => {
        renderCard();
        expect(isTradingViewFullViewOpen()).toBe(false);
        // The same action every other Live Chart card carries — it opens
        // the lab's one shared full-view Trading View (the app's own
        // charts.deriv.com embed); the escape route lives in the app
        // header while it is open.
        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Open Trading View' }));
        });
        expect(isTradingViewFullViewOpen()).toBe(true);
        setTradingViewFullViewOpen(false);
        expect(isTradingViewFullViewOpen()).toBe(false);
    });
});

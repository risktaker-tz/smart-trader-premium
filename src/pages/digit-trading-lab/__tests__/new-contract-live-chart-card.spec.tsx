// ═══════════════════════════════════════════════════════════════════
// New Contract Live Chart card + Under Development badge tests.
//
// Verifies:
//   • the Live Chart card is COLLAPSED by default (per family) and
//     unfolds on demand into the official Deriv SmartCharts instance;
//   • the chart is bound to the lab's selected market (symbol), with
//     digit stats hard-disabled and the app theme applied;
//   • the card exposes the selected market/contract identity rows;
//   • the in-chart market selector (topWidgets/ChartTitle) is disabled —
//     the market can only be changed from the lab's Market Selection;
//   • tick subscriptions are released on unmount (server forget);
//   • the Under Development badge renders for new-family name surfaces;
//   • the barrier card subtitle carries the family name + badge.
// ═══════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));
jest.mock('@/external/bot-skeleton/services/api/chart-api', () => ({
    __esModule: true,
    default: { api: null as { send: jest.Mock; onMessage: jest.Mock } | null },
}));
jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ ui: { is_dark_mode_on: true } }),
}));
jest.mock('@deriv-com/ui', () => ({
    useDevice: () => ({ isDesktop: true, isMobile: false }),
}));
jest.mock('@/pages/chart/toolbar-widgets', () => ({
    __esModule: true,
    default: function MockChartToolbar() {
        return <div data-testid='mock-chart-toolbar' />;
    },
}));
jest.mock('@/components/shared_ui/icon/icon', () => ({
    __esModule: true,
    default: () => <span data-testid='mock-icon' />,
}));
jest.mock('@deriv-com/derivatives-charts', () => ({
    __esModule: true,
    // Minimal stand-in that mirrors the real chart's contract: it starts
    // a subscribed tick stream on mount and renders its configuration
    // into data attributes for assertions.
    SmartChart: (props: {
        symbol?: string;
        chartType?: string;
        granularity?: number;
        showLastDigitStats?: boolean;
        settings?: { theme?: string; countdown?: boolean };
        toolbarWidget?: () => React.ReactNode;
        topWidgets?: () => React.ReactNode;
        requestSubscribe?: (req: Record<string, unknown>, callback: (data: unknown) => void) => Promise<void>;
    }) => {
        const { useEffect } = jest.requireActual('react');
        const { requestSubscribe, symbol } = props;
        useEffect(() => {
            void requestSubscribe?.({ ticks_history: symbol, style: 'ticks', subscribe: 1 }, () => undefined);
        }, [requestSubscribe, symbol]);
        return (
            <div
                data-testid='smart-chart'
                data-symbol={props.symbol}
                data-chart-type={props.chartType}
                data-granularity={String(props.granularity)}
                data-digit-stats={String(props.showLastDigitStats)}
                data-theme={props.settings?.theme}
                data-countdown={String(props.settings?.countdown)}
            >
                <div data-testid='chart-top-widget-slot'>{props.topWidgets?.()}</div>
                {props.toolbarWidget?.()}
            </div>
        );
    },
}));

import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { fireEvent, render, screen } from '@testing-library/react';
import { ContractTypeConfig } from '../digit-trading-engine';
import { LiveBarrierUpdatesCard } from '../new-contract-cards';
import NewContractLiveChartCard from '../new-contract-live-chart-card';
import UnderDevelopmentBadge from '../under-development-badge';
import {
    isTradingViewFullViewOpen,
    setTradingViewFullViewOpen,
} from '@/components/trading-view-chart/full-view-bus';

jest.mock('../digit-trading-engine', () => {
    const actual = jest.requireActual('../digit-trading-engine');
    return { ...actual, getMarketContractTypes: jest.fn().mockResolvedValue([]) };
});

const makeConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
    ...((jest.requireActual('../digit-trading-engine') as typeof import('../digit-trading-engine')).DEFAULT_CONFIG),
    ...overrides,
});

const sendMock = jest.fn();

beforeEach(() => {
    window.localStorage.clear();
    jest.clearAllMocks();
    sendMock.mockResolvedValue({ subscription: { id: 'sub-1' }, history: { prices: [] } });
    (chart_api as unknown as { api: unknown }).api = {
        send: sendMock,
        onMessage: () => ({ subscribe: () => ({ unsubscribe: jest.fn() }) }),
    };
});

const renderChartCard = (family: Parameters<typeof NewContractLiveChartCard>[0]['family'] = 'multipliers') =>
    render(
        <NewContractLiveChartCard
            family={family}
            contractLabel='Multipliers'
            sideLabel='Multiplier Up'
            symbol='R_100'
            symbolDisplayName='Random 100 Index'
        />,
    );

describe('New Contract Live Chart card — collapsed by default', () => {
    it('renders collapsed by default and never mounts the chart', () => {
        renderChartCard();
        expect(screen.getByRole('button', { name: 'Expand Live Chart' })).toBeInTheDocument();
        expect(screen.queryByTestId('smart-chart')).not.toBeInTheDocument();
    });

    it('remembers the collapsed/expanded state per family across remounts', () => {
        const first = renderChartCard('multipliers');
        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        expect(screen.getByTestId('smart-chart')).toBeInTheDocument();
        first.unmount();

        // Same family — stays open as the user left it.
        renderChartCard('multipliers');
        expect(screen.getByRole('button', { name: 'Collapse Live Chart' })).toBeInTheDocument();
        expect(screen.getByTestId('smart-chart')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Collapse Live Chart' }));
        expect(screen.queryByTestId('smart-chart')).not.toBeInTheDocument();
    });
});

describe('New Contract Live Chart card — official Deriv chart binding', () => {
    it('mounts the official SmartChart on the selected market with digit stats disabled', () => {
        renderChartCard();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        const chart = screen.getByTestId('smart-chart');
        expect(chart).toHaveAttribute('data-symbol', 'R_100');
        expect(chart).toHaveAttribute('data-digit-stats', 'false');
        expect(chart).toHaveAttribute('data-theme', 'dark'); // from the app theme store
        expect(chart).toHaveAttribute('data-countdown', 'true');
        expect(screen.getByTestId('mock-chart-toolbar')).toBeInTheDocument();
    });

    it('renders no in-chart market selector — the market changes only from the lab above', () => {
        renderChartCard();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        const slot = screen.getByTestId('chart-top-widget-slot');
        // topWidgets renders null: SmartCharts' default ChartTitle (Markets
        // button / symbol selector) must never appear inside the card.
        expect(slot).toBeEmptyDOMElement();
    });

    it('shows the selected market and selected contract identity rows', () => {
        renderChartCard();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        expect(screen.getByText('Selected Market')).toBeInTheDocument();
        expect(screen.getByText('Random 100 Index (R_100)')).toBeInTheDocument();
        expect(screen.getByText('Selected Contract')).toBeInTheDocument();
        expect(screen.getByText('Multipliers · Multiplier Up')).toBeInTheDocument();
    });

    it('subscribes through the chart API and releases the tick stream on unmount', async () => {
        const { unmount } = renderChartCard();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        await Promise.resolve();
        // ticks_history subscribe request went through the shared chart API
        const subscribeCall = sendMock.mock.calls.find(([req]) => (req as { subscribe?: number })?.subscribe === 1);
        expect(subscribeCall).toBeTruthy();

        unmount();
        expect(sendMock).toHaveBeenCalledWith({ forget: 'sub-1' });
    });

    it('renders a connecting state instead of a dead chart when the API is not ready', () => {
        (chart_api as unknown as { api: unknown }).api = null;
        renderChartCard();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        expect(screen.queryByTestId('smart-chart')).not.toBeInTheDocument();
        expect(screen.getByText('Connecting to the official Deriv chart…')).toBeInTheDocument();
    });
});

describe('Live Chart card — pre-existing families reuse it without the badge', () => {
    it('renders the Rise/Fall Trend/Chart card collapsed by default, badge-free and without a side label', () => {
        render(
            <NewContractLiveChartCard
                family='rise_fall'
                contractLabel='Rise/Fall'
                symbol='R_100'
                symbolDisplayName='Random 100 Index'
                showDevBadge={false}
            />,
        );

        // Collapsed by default with its own persistence key (per family).
        expect(screen.getByRole('button', { name: 'Expand Live Chart' })).toBeInTheDocument();
        expect(screen.queryByTestId('smart-chart')).not.toBeInTheDocument();
        expect(screen.queryByText('Under Development')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        expect(screen.getByTestId('smart-chart')).toHaveAttribute('data-symbol', 'R_100');
        expect(screen.getByText('Random 100 Index (R_100)')).toBeInTheDocument();
        // The family name appears in the subtitle AND the Selected Contract
        // row (no side label → just the family name there).
        expect(screen.getAllByText('Rise/Fall')).toHaveLength(2);
    });

    it('keeps the pre-existing families out of the new families persistence state', () => {
        render(
            <NewContractLiveChartCard
                family='high_low_tick'
                contractLabel='High/Low Tick'
                symbol='R_10'
                symbolDisplayName='Random 10 Index'
                showDevBadge={false}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Expand Live Chart' }));
        fireEvent.click(screen.getByRole('button', { name: 'Collapse Live Chart' }));
        expect(window.localStorage.getItem('digit_trading_lab_live_chart_open.high_low_tick')).toBe('0');
        expect(window.localStorage.getItem('digit_trading_lab_live_chart_open.multipliers')).toBeNull();
    });
});

describe('Under Development badge — new contract families only', () => {
    it('renders the badge with the expected class and text', () => {
        render(<UnderDevelopmentBadge />);
        const badge = screen.getByText('Under Development');
        expect(badge).toHaveClass('dtl__dev-badge');
    });

    it('appears at the end of the family name in the Live Chart card subtitle', () => {
        renderChartCard();
        const badge = screen.getByText('Under Development');
        expect(badge).toBeInTheDocument();
        // The family name text node precedes the badge inside the subtitle
        expect(screen.getByText('Multipliers')).toBeInTheDocument();
    });

    it('appears at the end of the family name in the Live Barrier Updates card subtitle', () => {
        render(
            <LiveBarrierUpdatesCard
                contractType='multipliers'
                config={makeConfig()}
                updateConfig={jest.fn()}
                spot={613.5}
                decimalPlaces={2}
                symbol='R_100'
                symbolDisplayName='Random 100 Index'
                currency='USD'
                availableDerivTypes={null}
                selectedSide='multup'
            />,
        );
        expect(screen.getByText('Under Development')).toBeInTheDocument();
        expect(screen.getByText('Multipliers')).toBeInTheDocument();
        // The barrier card itself stays collapsed by default as before
        expect(screen.queryByText('Selected Market')).not.toBeInTheDocument();
    });
});

describe('Live Chart card — Open Trading View', () => {
    afterEach(() => {
        setTradingViewFullViewOpen(false);
    });

    it('always offers the action on the card header and opens the shared full view', () => {
        renderChartCard();
        expect(isTradingViewFullViewOpen()).toBe(false);
        // The action is a header action: available even while collapsed.
        fireEvent.click(screen.getByRole('button', { name: 'Open Trading View' }));
        expect(isTradingViewFullViewOpen()).toBe(true);
        // The overlay itself (the app's own Trading View) is rendered once
        // by the lab page — covered in trading-view-full-view.spec.tsx.
        setTradingViewFullViewOpen(false);
        expect(isTradingViewFullViewOpen()).toBe(false);
    });
});

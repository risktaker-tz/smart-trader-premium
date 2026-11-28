// ═══════════════════════════════════════════════════════════════════
// Accumulator Settings card — zip-faithful control set tests.
//
// The standalone Accumulators app's trade controls are allocated
// across the lab: growth rate + optional take profit + the contract
// info summary live in THIS card, the stake lives in Trade Settings
// (the first card), and the chart lives in the Accumulators Chart
// card. Verifies:
//   • the growth rate dropdown offers the market's growth_rate_range
//     and writes the selected per-tick fraction;
//   • the take-profit input is the optional free field (placeholder
//     "-", currency suffix) — a positive value enables it, clearing
//     it disables the limit order;
//   • the ACCU proposal preview stream sends the verified shape
//     (growth_rate, no duration, optional limit_order.take_profit)
//     and maps contract_details into the Max. payout / Barrier /
//     Max. duration summary rows after the pulsing skeleton;
//   • the subscription is fully released (server forget) on unmount;
//   • NO money management of any kind renders in the card.
// ═══════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({
    api_base: { api: null as { send: jest.Mock; onMessage: jest.Mock } | null },
}));
jest.mock('@/components/shared_ui/icon/icon', () => ({
    __esModule: true,
    default: () => <span data-testid='mock-icon' />,
}));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ContractTypeConfig } from '../digit-trading-engine';
import { AccumulatorSettingsCard } from '../new-contract-cards';

jest.mock('../digit-trading-engine', () => {
    const actual = jest.requireActual('../digit-trading-engine');
    return { ...actual, getMarketContractTypes: jest.fn().mockResolvedValue([]) };
});

const makeConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
    ...((jest.requireActual('../digit-trading-engine') as typeof import('../digit-trading-engine')).DEFAULT_CONFIG),
    ...overrides,
});

const sendMock = jest.fn();
const unsubscribeMock = jest.fn();

const GROWTH_OPTIONS = [0.01, 0.02, 0.03, 0.04, 0.05].map(rate => ({
    value: rate,
    label: `${Number((rate * 100).toFixed(2))}%`,
}));

type RenderOptions = {
    config?: ContractTypeConfig;
    updateConfig?: jest.Mock;
    sessionIsRunning?: boolean;
};

const renderCard = ({
    config = makeConfig(),
    updateConfig = jest.fn(),
    sessionIsRunning = false,
}: RenderOptions = {}) =>
    render(
        <AccumulatorSettingsCard
            contractType='accumulators'
            config={config}
            updateConfig={updateConfig}
            symbol='R_100'
            currency='USD'
            selectedSide='accumulator'
            sessionIsRunning={sessionIsRunning}
            growthRateOptions={GROWTH_OPTIONS}
        />,
    );

beforeEach(() => {
    window.localStorage.clear();
    jest.clearAllMocks();
    (api_base as unknown as { api: unknown }).api = {
        send: sendMock,
        onMessage: () => ({ subscribe: () => ({ unsubscribe: unsubscribeMock }) }),
    };
});

describe('Accumulator Settings card — zip-faithful controls', () => {
    it('renders the growth rate dropdown with the market options and no money management anywhere', () => {
        renderCard();
        expect(screen.getByText('Growth rate')).toBeInTheDocument();
        expect(screen.getByText('Take profit')).toBeInTheDocument();
        // The zip's control set only: no money management text, no
        // growth chips, no take-profit toggle, no "how it settles" row.
        expect(screen.queryByText(/Money Management/i)).not.toBeInTheDocument();
        expect(screen.queryByText('How Accumulators settle')).not.toBeInTheDocument();
        expect(screen.queryByText('Automatic take-profit (limit order)')).not.toBeInTheDocument();
    });

    it('writes the selected growth rate fraction', () => {
        const updateConfig = jest.fn();
        renderCard({ updateConfig });
        // The default growth is 3% — open the dropdown (the trigger shows
        // the selected label) and pick 1%.
        fireEvent.click(screen.getByText('3%'));
        fireEvent.click(screen.getByText('1%'));
        expect(updateConfig).toHaveBeenCalledWith('accumulators', { accumulatorGrowthRate: 0.01 });
    });

    it('renders the optional take-profit input with the placeholder and currency suffix', () => {
        renderCard({ config: makeConfig({ accumulatorTakeProfitEnabled: false }) });
        const input = screen.getByPlaceholderText('-');
        expect(input).toHaveAttribute('type', 'number');
        expect(input).toHaveAttribute('min', '0');
        expect(input).toHaveAttribute('step', '0.01');
        expect(screen.getByText('USD')).toBeInTheDocument();
        expect(input).toHaveValue(null); // empty — no limit
    });

    it('enables the take profit on a positive value and disables it when cleared', () => {
        const updateConfig = jest.fn();
        renderCard({ config: makeConfig({ accumulatorTakeProfitEnabled: false }), updateConfig });
        const input = screen.getByPlaceholderText('-');
        fireEvent.change(input, { target: { value: '2.5' } });
        expect(updateConfig).toHaveBeenLastCalledWith('accumulators', {
            accumulatorTakeProfitEnabled: true,
            accumulatorTakeProfit: 2.5,
        });
        fireEvent.change(input, { target: { value: '' } });
        expect(updateConfig).toHaveBeenLastCalledWith('accumulators', { accumulatorTakeProfitEnabled: false });
    });

    it('shows an already-enabled take profit as the input value', () => {
        renderCard({ config: makeConfig({ accumulatorTakeProfitEnabled: true, accumulatorTakeProfit: 7.5 }) });
        expect(screen.getByPlaceholderText('-')).toHaveValue(7.5);
    });

    it('blocks the exponent and sign keys in the take-profit input', () => {
        renderCard();
        const input = screen.getByPlaceholderText('-');
        const dispatchKey = (key: string) => {
            const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
            input.dispatchEvent(event);
            return event.defaultPrevented;
        };
        // e / E / + / - are prevented exactly like the standalone app's
        // stake and take-profit inputs; normal keys are not.
        expect(dispatchKey('e')).toBe(true);
        expect(dispatchKey('E')).toBe(true);
        expect(dispatchKey('+')).toBe(true);
        expect(dispatchKey('-')).toBe(true);
        expect(dispatchKey('5')).toBe(false);
    });
});

describe('Accumulator Settings card — proposal preview stream', () => {
    it('sends the verified ACCU proposal shape without a duration and maps the summary rows', async () => {
        sendMock.mockResolvedValue({
            proposal: {
                id: 'prop-1',
                contract_details: {
                    maximum_payout: 12.5,
                    maximum_ticks: 250,
                    tick_size_barrier_percentage: '0.04048',
                },
            },
            subscription: { id: 'prop-1' },
        });
        renderCard({ config: makeConfig({ baseStake: 10, accumulatorGrowthRate: 0.03, accumulatorTakeProfitEnabled: false }) });

        await waitFor(() => expect(screen.getByText('Max. payout')).toBeInTheDocument());
        const request = sendMock.mock.calls.find(([req]) => (req as { proposal?: number })?.proposal === 1)?.[0] as Record<string, unknown>;
        expect(request).toMatchObject({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'ACCU',
            currency: 'USD',
            symbol: 'R_100',
            growth_rate: 0.03,
            subscribe: 1,
        });
        expect(request.limit_order).toBeUndefined();
        expect(screen.getByText('12.50 USD')).toBeInTheDocument();
        expect(screen.getByText('Barrier')).toBeInTheDocument();
        expect(screen.getByText('±0.04048')).toBeInTheDocument();
        expect(screen.getByText('Max. duration')).toBeInTheDocument();
        expect(screen.getByText('250 ticks')).toBeInTheDocument();
    });

    it('rides the take profit as limit_order when enabled and omits the rows the response lacks', async () => {
        sendMock.mockResolvedValue({
            proposal: {
                id: 'prop-2',
                contract_details: { maximum_payout: 30 },
            },
            subscription: { id: 'prop-2' },
        });
        renderCard({
            config: makeConfig({
                baseStake: 5,
                accumulatorGrowthRate: 0.01,
                accumulatorTakeProfitEnabled: true,
                accumulatorTakeProfit: 4,
            }),
        });

        await waitFor(() => expect(screen.getByText('Max. payout')).toBeInTheDocument());
        const request = sendMock.mock.calls.find(([req]) => (req as { proposal?: number })?.proposal === 1)?.[0] as Record<string, unknown>;
        expect(request.limit_order).toEqual({ take_profit: 4 });
        // No barrier / duration fields in the response → those rows stay hidden.
        expect(screen.queryByText('Barrier')).not.toBeInTheDocument();
        expect(screen.queryByText('Max. duration')).not.toBeInTheDocument();
    });

    it('shows the pulsing skeleton while the proposal stream warms up', async () => {
        sendMock.mockReturnValue(new Promise(() => { /* never resolves */ }));
        renderCard();
        expect(screen.queryByText('Max. payout')).not.toBeInTheDocument();
        expect(document.querySelector('.dtl__accu-proposal--skeleton')).toBeInTheDocument();
    });

    it('fully releases the proposal subscription on unmount (listener + server forget)', async () => {
        sendMock.mockResolvedValue({
            proposal: { id: 'prop-3', contract_details: { maximum_payout: 8 } },
            subscription: { id: 'prop-3' },
        });
        const { unmount } = renderCard();
        await waitFor(() => expect(screen.getByText('Max. payout')).toBeInTheDocument());
        unmount();
        expect(unsubscribeMock).toHaveBeenCalled();
        expect(sendMock).toHaveBeenCalledWith({ forget: 'prop-3' });
    });
});

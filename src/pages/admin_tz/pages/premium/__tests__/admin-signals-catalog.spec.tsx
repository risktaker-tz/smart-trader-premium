import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumAdminAction } from '@/utils/premium/api';
import AdminSignalsPage from '../AdminSignalsPage';

jest.mock('@/utils/premium/api', () => ({
    premiumAdminAction: jest.fn(),
}));

const request = jest.mocked(premiumAdminAction);

beforeEach(() => {
    request.mockImplementation(async (action, args) => {
        if (action === 'signal_list') return { ok: true, data: { signals: [], next_page: null } };
        if (action === 'signal_market_catalog' && !args?.symbol) {
            return { ok: true, data: { markets: [{ symbol: 'frxEURUSD', label: 'EUR/USD' }] } };
        }
        if (action === 'signal_market_catalog' && args?.symbol === 'frxEURUSD') {
            return { ok: true, data: { families: [{ contract_type: 'CALL', duration_ranges: [{ duration_unit: 'm', min: 5, max: 60 }] }] } };
        }
        throw new Error(`Unexpected admin action ${action}`);
    });
});

it('loads once when opened and offers real contract directions and durations in order', async () => {
    render(<AdminSignalsPage />);
    await screen.findByText('No signals yet — create the first one.');
    expect(request.mock.calls.filter(([action]) => action === 'signal_list')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Create signal' }));
    const market = screen.getByRole('combobox', { name: 'Market' });
    await within(market).findByRole('option', { name: 'EUR/USD' });
    fireEvent.change(market, { target: { value: 'frxEURUSD' } });
    const contract = screen.getByRole('combobox', { name: 'Contract type' });
    await within(contract).findByRole('option', { name: 'Rise/Fall' });
    fireEvent.change(contract, { target: { value: 'rise_fall' } });
    const direction = screen.getByRole('combobox', { name: 'Direction' });
    expect(within(direction).getByRole('option', { name: 'Rise' })).toBeInTheDocument();
    expect(within(direction).queryByRole('option', { name: 'Fall' })).toBeNull();
    fireEvent.change(direction, { target: { value: 'call' } });
    const duration = screen.getByRole('combobox', { name: 'Purchase duration' });
    expect(within(duration).getByRole('option', { name: /^10 min$/ })).toBeInTheDocument();
    await waitFor(() => expect(request.mock.calls.filter(([action]) => action === 'signal_list')).toHaveLength(1));

    const suggestion = screen.getByRole('combobox', { name: /Suggested money management/ });
    expect(within(suggestion).getAllByRole('option')).toHaveLength(6);
});

it('offers a short-term window without a manual expiry and exposes the candle timeframe for Long-Term', async () => {
    render(<AdminSignalsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create signal' }));
    const mode = screen.getByRole('combobox', { name: 'Participation mode' });
    const access = screen.getByRole('combobox', { name: /Access window/ });
    expect(within(access).getByRole('option', { name: '10 min' })).toBeInTheDocument();
    expect(within(access).getByRole('option', { name: '45 min' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Signal expiration time')).not.toBeInTheDocument();
    fireEvent.change(mode, { target: { value: 'long_term' } });
    expect(screen.getByRole('combobox', { name: 'Candle timeframe' })).toBeInTheDocument();
    expect(screen.getByLabelText('Signal expiration time')).toBeInTheDocument();
    await within(screen.getByRole('combobox', { name: 'Market' })).findByRole('option', { name: 'EUR/USD' });
});

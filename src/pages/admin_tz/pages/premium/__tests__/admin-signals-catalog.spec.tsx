import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumAdminAction } from '@/utils/premium/api';
import AdminSignalsPage from '../AdminSignalsPage';
import { nextOpenSignalBoundary } from '@/utils/premium/signal-opening';

jest.mock('@/utils/premium/signal-opening', () => ({ nextOpenSignalBoundary: jest.fn() }));

jest.mock('@/utils/premium/api', () => ({
    premiumAdminAction: jest.fn(),
}));

const request = jest.mocked(premiumAdminAction);

beforeEach(() => {
    jest.mocked(nextOpenSignalBoundary).mockResolvedValue(Date.now() + 30 * 60_000);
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

it('shows a scheduled time and expiry without a separate access limit', async () => {
    render(<AdminSignalsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create signal' }));
    expect(screen.getByLabelText(/Scheduled time/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Signal expiry/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Access window/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Candle timeframe/)).not.toBeInTheDocument();
    await within(screen.getByRole('combobox', { name: 'Market' })).findByRole('option', { name: 'EUR/USD' });
});

it('loads selectable contracts and publishes the chosen terms when the Worker catalog is throttled', async () => {
    const read = jest.fn();
    class PublicSocket {
        onopen?: () => void;
        onmessage?: (event: { data: string }) => void;
        constructor() {
            Promise.resolve().then(() => this.onopen?.());
        }
        send(payload: string) {
            const message = JSON.parse(payload);
            read(message);
            this.onmessage?.({
                data: JSON.stringify({
                    req_id: message.req_id,
                    contracts_for: { available: [
                        { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
                        { contract_type: 'CALL', min_contract_duration: '15s', max_contract_duration: '1d' },
                        { contract_type: 'PUT', min_contract_duration: '15s', max_contract_duration: '1d' },
                    ] },
                }),
            });
        }
        close() {}
    }
    const originalSocket = globalThis.WebSocket;
    globalThis.WebSocket = PublicSocket as unknown as typeof WebSocket;
    request.mockImplementation(async (action, args) => {
        if (action === 'signal_list') return { ok: true, data: { signals: [], next_page: null } };
        if (action === 'signal_market_catalog' && !args?.symbol) {
            return { ok: true, data: { markets: [{ symbol: '1HZ100V', label: 'Volatility 100 (1s) Index' }] } };
        }
        if (action === 'signal_market_catalog' && args?.symbol === '1HZ100V') {
            return { ok: false, error: 'Deriv is temporarily limiting catalog requests.', data: { public_catalog_fallback: true } };
        }
        if (action === 'signal_create') return { ok: true, data: {} };
        throw new Error(`Unexpected admin action ${action}`);
    });

    try {
        render(<AdminSignalsPage />);
        fireEvent.click(screen.getByRole('button', { name: 'Create signal' }));
        const market = screen.getByRole('combobox', { name: 'Market' });
        await within(market).findByRole('option', { name: 'Volatility 100 (1s) Index' });
        fireEvent.change(market, { target: { value: '1HZ100V' } });
        const contract = screen.getByRole('combobox', { name: 'Contract type' });
        await within(contract).findByRole('option', { name: 'Rise/Fall' });
        fireEvent.change(contract, { target: { value: 'rise_fall' } });
        const direction = screen.getByRole('combobox', { name: 'Direction' });
        expect(within(direction).getByRole('option', { name: 'Fall' })).toBeInTheDocument();
        fireEvent.change(direction, { target: { value: 'call' } });
        fireEvent.change(screen.getByRole('combobox', { name: 'Purchase duration' }), { target: { value: '5m' } });
        fireEvent.change(screen.getByLabelText(/Scheduled time/), { target: { value: '2026-12-04T12:00' } });
        fireEvent.change(screen.getByLabelText(/Signal expiry/), { target: { value: '2026-12-05T12:00' } });
        fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
        await screen.findByText('Signal published.');
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith({ contracts_for: '1HZ100V', req_id: 1 });
        expect(request).toHaveBeenCalledWith('signal_create', expect.objectContaining({
            publish_now: true, title: '', symbol: '1HZ100V', contract_category: 'rise_fall', direction: 'call',
            duration_value: 5, duration_unit: 'm',
            scheduled_at: new Date('2026-12-04T12:00').toISOString(),
            signal_expires_at: new Date('2026-12-05T12:00').toISOString(),
        }));
    } finally {
        globalThis.WebSocket = originalSocket;
    }
});

it('prefills from the chosen duration and preserves a manual schedule on a duration change', async () => {
    render(<AdminSignalsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create signal' }));
    const market = screen.getByRole('combobox', { name: 'Market' });
    await within(market).findByRole('option', { name: 'EUR/USD' });
    fireEvent.change(market, { target: { value: 'frxEURUSD' } });
    const family = screen.getByRole('combobox', { name: 'Contract type' });
    await within(family).findByRole('option', { name: 'Rise/Fall' });
    fireEvent.change(family, { target: { value: 'rise_fall' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Direction' }), { target: { value: 'call' } });
    const duration = screen.getByRole('combobox', { name: 'Purchase duration' });
    fireEvent.change(duration, { target: { value: '15m' } });
    const schedule = screen.getByLabelText(/Scheduled time/) as HTMLInputElement;
    await waitFor(() => expect(schedule.value).not.toBe(''));
    expect(nextOpenSignalBoundary).toHaveBeenCalledWith('frxEURUSD', 900, expect.any(Number));
    fireEvent.change(schedule, { target: { value: '2027-01-04T08:00' } });
    fireEvent.change(duration, { target: { value: '30m' } });
    await waitFor(() => expect(nextOpenSignalBoundary).toHaveBeenCalledWith('frxEURUSD', 1800, expect.any(Number)));
    expect(schedule.value).toBe('2027-01-04T08:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Use next candle opening' }));
    await waitFor(() => expect(schedule.value).not.toBe('2027-01-04T08:00'));
});

it('ends presets at one day and uses the custom purchase duration for the next opening', async () => {
    request.mockImplementation(async (action, args) => {
        if (action === 'signal_list') return { ok: true, data: { signals: [], next_page: null } };
        if (action === 'signal_market_catalog' && !args?.symbol) {
            return { ok: true, data: { markets: [{ symbol: 'R_100', label: 'Volatility 100 Index', market: 'synthetic_index' }] } };
        }
        if (action === 'signal_market_catalog' && args?.symbol === 'R_100') {
            return { ok: true, data: { families: [{ contract_type: 'CALL', duration_ranges: [
                { duration_unit: 'h', min: 1, max: 48 },
                { duration_unit: 'd', min: 1, max: 5 },
            ] }] } };
        }
        throw new Error(`Unexpected admin action ${action}`);
    });
    render(<AdminSignalsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create signal' }));
    const market = screen.getByRole('combobox', { name: 'Market' });
    await within(market).findByRole('option', { name: 'Volatility 100 Index' });
    fireEvent.change(market, { target: { value: 'R_100' } });
    const contract = screen.getByRole('combobox', { name: 'Contract type' });
    await within(contract).findByRole('option', { name: 'Rise/Fall' });
    fireEvent.change(contract, { target: { value: 'rise_fall' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Direction' }), { target: { value: 'call' } });

    const duration = screen.getByRole('combobox', { name: 'Purchase duration' });
    const options = within(duration).getAllByRole('option');
    expect(options.slice(-2).map(option => option.textContent)).toEqual(['1 day', 'Custom days']);
    expect(within(duration).queryByRole('option', { name: /^(5 d|48 h)$/ })).toBeNull();
    fireEvent.change(duration, { target: { value: 'custom-days' } });
    const custom = screen.getByRole('spinbutton', { name: /Number of days/ });
    fireEvent.change(custom, { target: { value: '6' } });
    expect(screen.getByText('Enter a whole number of days supported by this contract.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use next candle opening' })).toBeDisabled();

    fireEvent.change(custom, { target: { value: '3' } });
    await waitFor(() => expect(nextOpenSignalBoundary).toHaveBeenCalledWith('R_100', 259200, expect.any(Number)));
    const schedule = screen.getByLabelText(/Scheduled time/) as HTMLInputElement;
    await waitFor(() => expect(schedule.value).not.toBe(''));
    const suggested = schedule.value;
    const expiry = screen.getByLabelText(/Signal expiry/) as HTMLInputElement;
    const openings = screen.getByRole('list', { name: 'Suggested entry openings' });
    const entryTimes = within(openings).getAllByRole('listitem').map(item =>
        Date.parse(item.querySelector('time')!.dateTime));
    expect(entryTimes).toHaveLength(3);
    expect(entryTimes[1] - entryTimes[0]).toBe(3 * 86400000);
    expect(entryTimes[2] - entryTimes[1]).toBe(3 * 86400000);
    expect(new Date(expiry.value).getTime() - entryTimes[2]).toBe(3 * 86400000);
    const maxPurchases = screen.getByRole('spinbutton', { name: /Suggested maximum purchases/ });
    expect(maxPurchases).toHaveValue(3);
    fireEvent.change(maxPurchases, { target: { value: '5' } });
    expect(maxPurchases).toHaveValue(5);
    fireEvent.change(expiry, { target: { value: '2028-01-15T08:00' } });
    fireEvent.change(schedule, { target: { value: '2027-01-04T08:00' } });
    expect(custom).toHaveValue(3);
    expect(schedule).toHaveValue('2027-01-04T08:00');
    fireEvent.click(screen.getByRole('button', { name: 'Use next candle opening' }));
    expect(schedule).toHaveValue(suggested);
    expect(custom).toHaveValue(3);
    expect(expiry).toHaveValue('2028-01-15T08:00');
    fireEvent.click(screen.getByRole('button', { name: 'Use suggested expiry' }));
    expect(new Date(expiry.value).getTime() - entryTimes[2]).toBe(3 * 86400000);
});

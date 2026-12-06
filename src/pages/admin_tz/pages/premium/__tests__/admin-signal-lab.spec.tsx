import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { premiumAdminAction } from '@/utils/premium/api';
import AdminSignalLabPage from '../AdminSignalLabPage';

jest.mock('@/utils/premium/api', () => ({ premiumAdminAction: jest.fn() }));

const call = premiumAdminAction as jest.Mock;
const future = { entry_at: '2090-12-04T10:30:00Z', closes_at: '2090-12-04T12:00:00Z' };

beforeEach(() => {
    call.mockReset();
    call.mockImplementation(async action => {
        if (action === 'catalog') return { ok: true, data: { markets: [
            { symbol: 'frxEURUSD', label: 'EUR/USD' }, { symbol: 'frxGBPUSD', label: 'GBP/USD' },
        ], draft_defaults: { baseStake: 1, tradeLimit: 4 } } };
        if (action === 'list') return { ok: true, data: { signals: [], server_time: '2090-12-04T09:00:00Z', has_more: false } };
        if (action === 'suggest_schedule') return { ok: true, data: future };
        if (action === 'publish') return { ok: true, data: { signal: { id: 'one' } } };
        return { ok: false, data: null, error: 'Unexpected action' };
    });
});

test('chooses a duration explicitly and publishes only the selected preview', async () => {
    render(<AdminSignalLabPage />);
    const picker = await screen.findByRole('button', { name: 'Choose market' });
    expect(picker.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(picker);
    const search = screen.getByRole('searchbox', { name: 'Search markets' });
    const duration = screen.getByRole('spinbutton', { name: 'Purchase duration' }) as HTMLInputElement;
    expect(duration.value).toBe('');
    fireEvent.change(search, { target: { value: 'no match' } });
    expect(screen.getByText('No markets match your search.')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'EUR' } });
    fireEvent.click(screen.getByRole('button', { name: /EUR\/USD/ }));
    const chosen = screen.getByRole('button', { name: 'EUR/USD' });
    expect(chosen.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(chosen);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search markets' }), { target: { value: 'gbp' } });
    fireEvent.click(screen.getByRole('button', { name: /GBP\/USD/ }));
    expect(screen.getByRole('button', { name: 'GBP/USD' }).getAttribute('aria-expanded')).toBe('false');
    fireEvent.change(duration, { target: { value: '30' } });
    await waitFor(() => expect(call).toHaveBeenCalledWith('suggest_schedule', { duration_value: 30, duration_unit: 'm' }, 'signal-lab'));
    const first = await screen.findByRole('button', { name: 'Publish this signal' });
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(first);
    fireEvent.click(first);
    await screen.findByText('Published one signal for frxGBPUSD.');
    const writes = call.mock.calls.filter(([action]) => action === 'publish');
    expect(writes).toHaveLength(1);
    expect(writes[0][1]).toMatchObject({
        market_symbol: 'frxGBPUSD', direction: 'CALL', duration_value: 30, duration_unit: 'm',
        suggested_settings: { baseStake: 1, tradeLimit: 4 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'New Signal' }));
    expect(screen.getByRole('button', { name: 'Choose market' }).getAttribute('aria-expanded')).toBe('false');
    expect(duration.value).toBe('');
});

test('keeps timing, stake, recovery and reset controls reachable', async () => {
    render(<AdminSignalLabPage />);
    await screen.findByRole('button', { name: 'Choose market' });
    expect(screen.getByRole('heading', { name: 'Market & contract' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Duration & schedule' })).toBeTruthy();
    expect(screen.getByLabelText(/First synchronized entry/)).toBeTruthy();
    expect(screen.getByLabelText(/Enrollment closes/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Trade settings' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Trade limit' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Stake & limits' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Stake reset' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Stake mode'), { target: { value: 'percentage' } });
    expect(screen.getByRole('spinbutton', { name: 'Balance percentage' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Money management'), { target: { value: 'cwr' } });
    expect(screen.getByRole('combobox', { name: 'Recovery method' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reset trigger'), { target: { value: 'profit_gte' } });
    fireEvent.change(screen.getByLabelText('Threshold basis'), { target: { value: 'custom' } });
    expect(screen.getByRole('spinbutton', { name: 'Reset threshold' })).toBeTruthy();
});

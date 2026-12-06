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
    const markets = await screen.findByRole('listbox', { name: 'Markets' }) as HTMLSelectElement;
    const duration = screen.getByRole('spinbutton', { name: 'Purchase duration' }) as HTMLInputElement;
    expect(duration.value).toBe('');
    Array.from(markets.options).forEach(option => { option.selected = true; });
    fireEvent.change(markets);
    fireEvent.change(duration, { target: { value: '30' } });
    await waitFor(() => expect(call).toHaveBeenCalledWith('suggest_schedule', { duration_value: 30, duration_unit: 'm' }, 'signal-lab'));
    const [first, second] = await screen.findAllByRole('button', { name: 'Publish this signal' });
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(first);
    fireEvent.click(first);
    await screen.findByText('Published one signal for frxEURUSD.');
    const writes = call.mock.calls.filter(([action]) => action === 'publish');
    expect(writes).toHaveLength(1);
    expect(writes[0][1]).toMatchObject({
        market_symbol: 'frxEURUSD', direction: 'CALL', duration_value: 30, duration_unit: 'm',
        suggested_settings: { baseStake: 1, tradeLimit: 4 },
    });
    expect((second as HTMLButtonElement).disabled).toBe(false);
});

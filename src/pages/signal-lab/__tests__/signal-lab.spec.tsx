import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { premiumRequest } from '@/utils/premium/api';
import SignalLab from '..';

jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));
jest.mock('@/utils/premium/brand', () => ({ SMART_TRADERS_MARK_SRC: '/mark.png', SMART_TRADERS_DARK_MARK_SRC: '/mark-dark.png' }));
jest.mock('@/utils/supabase/client', () => ({ supabase: { channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: jest.fn() } }), { virtual: true });
jest.mock('../signal-lab.scss', () => ({}));

const request = premiumRequest as jest.Mock;
const signal = {
    id: 'demo-signal', revision: 1, market_symbol: 'R_50', contract_family: 'rise_fall', direction: 'CALL',
    duration_value: 15, duration_unit: 'm', entry_at: '2080-01-01T00:00:00Z', closes_at: '2099-01-01T01:00:00Z',
    suggested_settings: { stakeMode: 'fixed', baseStake: 1, takeProfit: 1, stopLoss: 10, tradeLimit: 4 },
};
const connection = { id: 'demo-account', loginid: 'VRT12345', is_virtual: true, currency: 'USD', status: 'active' };
beforeEach(() => { request.mockReset(); sessionStorage.clear(); });

test('never starts a trade while opening a card; lets user flip the direction and retries exactly once', async () => {
    let starts = 0;
    request.mockImplementation(async (path, options) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (options?.method === 'POST') {
            starts += 1;
            return starts === 1 ? { ok: false, status: 503, error: 'Not confirmed yet' } : { ok: true, data: { id: 'layer' } };
        }
        return { ok: true, data: { groups: [], layers: [], has_more: false } };
    });

    render(<SignalLab />);
    fireEvent.click(await screen.findByRole('button', { name: /R_50 · Rise/ }));
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    fireEvent.change(screen.getByLabelText('Your direction'), { target: { value: 'PUT' } });
    fireEvent.change(screen.getByLabelText('Linked Deriv account'), { target: { value: 'demo-account' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start signal' }));
    await screen.findByText('Not confirmed yet');
    fireEvent.click(screen.getByRole('button', { name: 'Retry unconfirmed start' }));
    await screen.findByText('Run started. It will wait for its eligible entry.');
    await waitFor(() => expect(starts).toBe(2));
    const writes = request.mock.calls.filter(([, opts]) => opts?.method === 'POST');
    expect(writes[0][1].body).toMatchObject({ direction: 'PUT', mode: 'synchronized', add_layer: false });
    expect(writes[1][1].body).toEqual(writes[0][1].body);
});

test('offers recovery from Live Trades after reloading an expired signal without a stored Start', async () => {
    let armed = false;
    request.mockImplementation(async (path, options) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (options?.method === 'POST') { armed = true; return { ok: true, data: { id: 'saved-layer' } }; }
        return { ok: true, data: { groups: [], has_more: false, layers: [{
            session_id: 'saved-layer', group_id: 'group', arm_confirmed: armed,
            session: { symbol: 'R_50', contract_type: 'CALL', status: 'ready', is_virtual: true, trade_count: 0,
                scheduled_entry: '2099-01-01T02:00:00Z' }, open_contract: null,
        }] } };
    });
    render(<SignalLab />);
    await screen.findByText('No active signals right now');
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry saved entry' }));
    await screen.findByText('Confirmed the saved layer. Its original entry rules still apply.');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry saved entry' })).toBeNull());
    expect(request.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([, opts]) => opts.body)).toEqual([
        { action: 'arm_saved', id: 'saved-layer' },
    ]);
});

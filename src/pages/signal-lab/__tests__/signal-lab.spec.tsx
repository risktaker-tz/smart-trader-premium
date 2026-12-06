import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
const carousel = () => screen.getByRole('region', { name: /Explore Premium workspaces/ });
const pointer = (type: string, element: HTMLElement, clientX: number, clientY: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY });
    Object.defineProperties(event, { pointerId: { value: 7 }, isPrimary: { value: true } });
    fireEvent(element, event);
};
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

test('rotates one workspace at a time only in the empty state and opens the chosen workspace', async () => {
    request.mockImplementation(async path => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [] } };
        return { ok: true, data: { groups: [], layers: [], has_more: false } };
    });
    const open = jest.fn();
    render(<SignalLab active onOpenWorkspace={open} />);
    expect((await screen.findByText('Smart Traders Premium')).closest('.signal-lab__logo-scene--entering')).toBeTruthy();
    for (const [title, workspace] of [['Bot Builder', 'bot-builder'], ['Trading Lab', 'trading-lab'], ['Signal Lab', null],
        ['TradingView', 'tradingview'], ['Guides', 'guides']] as const) {
        fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
        const card = screen.getByRole('button', { name: `Open ${title}` });
        if (title === 'Bot Builder') {
            expect(screen.getByText('Smart Traders Premium').closest('.signal-lab__logo-scene--leaving')?.getAttribute('aria-hidden')).toBe('true');
        }
        expect(screen.getAllByRole('button', { name: /^Open / })).toHaveLength(1);
        fireEvent.click(card);
        if (workspace) expect(open).toHaveBeenLastCalledWith(workspace);
        else expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Signal Lab' }));
    }
    expect(open).toHaveBeenCalledTimes(4);
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
    expect(screen.getByText('Smart Traders Premium').closest('.signal-lab__logo-scene--entering')).toBeTruthy();
});

test('reduced motion preserves manual navigation but never auto-rotates', async () => {
    const previous = window.matchMedia;
    window.matchMedia = jest.fn().mockReturnValue({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() });
    jest.useFakeTimers();
    const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    try {
        request.mockImplementation(async path => {
            if (path === '/signal-lab') return { ok: true, data: { signals: [], has_more: false } };
            if (path === '/connections') return { ok: true, data: { connections: [] } };
            return { ok: true, data: { groups: [], layers: [], has_more: false } };
        });
        render(<SignalLab active />);
        expect(await screen.findByText('Smart Traders Premium')).toBeTruthy();
        act(() => jest.advanceTimersByTime(11_000));
        expect(screen.getByText('Smart Traders Premium')).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Pause|Next workspace|Previous workspace/ })).toBeNull();
        fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
        expect(screen.getByRole('button', { name: 'Open Bot Builder' })).toBeTruthy();
    } finally {
        jest.useRealTimers();
        window.matchMedia = previous;
        if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
        else Reflect.deleteProperty(document, 'visibilityState');
    }
});

test('horizontal swipe advances or reverses without opening a card, while vertical motion and taps remain distinct', async () => {
    request.mockImplementation(async path => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [] } };
        return { ok: true, data: { groups: [], layers: [], has_more: false } };
    });
    const open = jest.fn();
    render(<SignalLab onOpenWorkspace={open} />);
    await screen.findByText('Smart Traders Premium');
    const region = carousel();
    expect(screen.queryByRole('button', { name: /Pause|Next workspace|Previous workspace/ })).toBeNull();
    expect(screen.queryByLabelText(/Slide 1 of 6/)).toBeNull();
    pointer('pointerdown', region, 200, 170);
    pointer('pointerup', region, 170, 280);
    expect(screen.getByText('Smart Traders Premium')).toBeTruthy();
    pointer('pointerdown', region, 200, 170);
    pointer('pointerup', region, 80, 175);
    const bot = screen.getByRole('button', { name: 'Open Bot Builder' });
    fireEvent.click(bot, { detail: 1 });
    expect(open).not.toHaveBeenCalled();
    pointer('pointerdown', bot, 100, 170);
    pointer('pointerup', bot, 108, 170);
    fireEvent.click(bot, { detail: 1 });
    expect(open).toHaveBeenCalledWith('bot-builder');
    pointer('pointerdown', region, 80, 170);
    pointer('pointerup', region, 200, 175);
    expect(screen.getByText('Smart Traders Premium').closest('.signal-lab__logo-scene--entering')).toBeTruthy();
});

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumRequest } from '@/utils/premium/api';
import SignalLab from '..';

jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));
jest.mock('@/utils/supabase/client', () => ({ supabase: { channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel: jest.fn() } }), { virtual: true });
jest.mock('../signal-lab.scss', () => ({}));
let mockMaterialsVisible = true;
jest.mock('@/components/premium/premium-context', () => ({ usePremiumAccess: () => ({ me: { profile: { id: 'member-test' } } }) }));
jest.mock('@/components/premium/materials/useMaterialsVisibility', () => ({ useMaterialsVisibility: () => mockMaterialsVisible }));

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
beforeEach(() => { request.mockReset(); sessionStorage.clear(); mockMaterialsVisible = true; });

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

    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    fireEvent.click(await screen.findByRole('button', { name: /R_50 · Rise/ }));
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Fall' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start signal' }));
    await screen.findByText('Not confirmed yet');
    fireEvent.click(screen.getByRole('button', { name: 'Retry unconfirmed start' }));
    await screen.findByText('Run started. It will wait for its eligible entry.');
    await waitFor(() => expect(starts).toBe(2));
    const writes = request.mock.calls.filter(([, opts]) => opts?.method === 'POST');
    expect(writes[0][1].body).toMatchObject({ direction: 'PUT', mode: 'synchronized', add_layer: false, duration_value: 15, duration_unit: 'm', connection_id: connection.id, account_loginid: connection.loginid });
    expect(writes[1][1].body).toEqual(writes[0][1].body);
});

test('returns Start after a definite pre-enrollment failure, then hands a confirmed run to Live Trades', async () => {
    let starts = 0;
    const other = { session_id: 'other', group_id: 'other-group', arm_confirmed: true, open_contract: null,
        session: { symbol: 'R_100', contract_type: 'PUT', status: 'ready', scheduled_entry: '2099-01-01T02:00:00Z' } };
    const fresh = { ...other, session_id: 'fresh', group_id: 'new-group',
        session: { ...other.session, symbol: 'R_50', contract_type: 'CALL' } };
    const group = { id: 'new-group', signal_id: signal.id, connection_id: connection.id, trade_limit: 4 };
    request.mockImplementation(async (path, opts) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (opts?.method === 'POST') {
            starts++;
            return starts === 1
                ? { ok: false, status: 503, data: { code: 'duration_verification_unavailable' }, error: 'No new run was scheduled.' }
                : { ok: true, data: { id: fresh.session_id, armed: true } };
        }
        const groups = starts > 1 ? [group] : [];
        const layers = starts > 1 ? [fresh] : [];
        return { ok: true, data: { groups, has_more: false, layers: opts?.query?.signal_id ? layers : [...layers, other] } };
    });
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    const live = screen.getByRole('region', { name: 'Live Trades' });
    await within(live).findByText(/R_100/);
    fireEvent.click(await screen.findByRole('button', { name: /R_50 · Rise/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start signal' }));
    await screen.findByText('No new run was scheduled.');
    expect(screen.queryByRole('button', { name: 'Retry unconfirmed start' })).toBeNull();
    expect(sessionStorage.getItem('premium-signal-lab-start:' + signal.id)).toBeNull();
    fireEvent.change(screen.getByLabelText('Purchase duration'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start signal' }));
    await within(live).findByText(/R_50/);
    expect(within(live).getByText(/R_100/)).toBeTruthy();
    const next = await screen.findByRole('button', { name: 'Add layer' });
    expect((next as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(within(live).getByRole('heading'));
    const bodies = request.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([, opts]) => opts.body);
    expect(bodies.map(body => body.duration_value)).toEqual([15, 20]);
    expect(bodies[0].request_id).not.toBe(bodies[1].request_id);
});

test('offers recovery from Live Trades after reloading an expired signal without a stored Start', async () => {
    let armed = false;
    request.mockImplementation(async (path, options) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (options?.method === 'POST') { armed = true; return { ok: true, data: { id: 'saved-layer' } }; }
        return { ok: true, data: { groups: [], has_more: false, layers: [{
            session_id: 'saved-layer', group_id: 'group', arm_confirmed: armed,
            session: { loginid: connection.loginid, symbol: 'R_50', contract_type: 'CALL', status: 'ready', is_virtual: true, trade_count: 0,
                scheduled_entry: '2099-01-01T02:00:00Z' }, open_contract: null,
        }] } };
    });
    const view = render(<SignalLab headerAccountLoginId='CR909' />);
    await screen.findByText('No active signals right now');
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    const retry = await screen.findByRole('button', { name: 'Retry saved entry' }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Stop layer' }) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { view.rerender(<SignalLab headerAccountLoginId={connection.loginid} />); });
    expect(retry.disabled).toBe(false);
    fireEvent.click(retry);
    await screen.findByText('Confirmed the saved layer. Its original entry rules still apply.');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry saved entry' })).toBeNull());
    expect(request.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([, opts]) => opts.body)).toEqual([
        { action: 'arm_saved', id: 'saved-layer', connection_id: connection.id, account_loginid: connection.loginid },
    ]);
});

test('rotates one workspace at a time and opens the chosen workspace', async () => {
    request.mockImplementation(async path => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [] } };
        return { ok: true, data: { groups: [], layers: [], has_more: false } };
    });
    const open = jest.fn();
    render(<SignalLab active onOpenWorkspace={open} />);
    expect((await screen.findByText('Smart Traders Premium')).closest('.signal-lab__logo-scene--entering')).toBeTruthy();
    for (const [title, workspace] of [['Bot Builder', 'bot-builder'], ['Trading Lab', 'trading-lab'], ['Signal Lab', null],
        ['TradingView', 'tradingview'], ['Guides', 'guides'], ['Extra Learning Materials', 'materials'],
        ['Trading Journal', 'trading-journal']] as const) {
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
    expect(open).toHaveBeenCalledTimes(6);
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


test('keeps the Gallery Turn first with published signals and keeps Live Trades last as settings open', async () => {
    request.mockImplementation(async path => ({
        ok: true,
        data: path === '/signal-lab' ? { signals: [signal], has_more: false } :
            path === '/connections' ? { connections: [connection] } : { groups: [], layers: [], has_more: false },
    }));
    render(<SignalLab />);
    const gallery = carousel();
    const published = screen.getByRole('region', { name: 'Published signals' });
    const live = screen.getByRole('region', { name: 'Live Trades' });
    const signalCard = await screen.findByRole('button', { name: /R_50 · Rise/ });
    const precedes = (first: HTMLElement, second: HTMLElement) =>
        Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(precedes(gallery, published)).toBe(true);
    expect(precedes(published, live)).toBe(true);
    expect(screen.queryByText('No active signals right now')).toBeNull();
    fireEvent.keyDown(gallery, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: 'Open Bot Builder' })).toBeTruthy();
    await act(async () => { fireEvent.click(signalCard); });
    const setup = screen.getByRole('region', { name: 'Signal setup' });
    expect(precedes(published, setup)).toBe(true);
    expect(precedes(setup, live)).toBe(true);
    expect(screen.getByRole('button', { name: 'Open Bot Builder' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Configure R_50' }));
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
});

test('Force Sync is independent, keeps the selected signal duration, and never starts by toggling', async () => {
    const hourlySignal = { ...signal, id: 'hourly-signal', revision: 5, market_symbol: 'R_100', duration_value: 1, duration_unit: 'h' };
    request.mockImplementation(async (path, opts) => ({
        ok: true,
        data: path === '/signal-lab' ? { signals: [signal, hourlySignal], has_more: false } :
            path === '/connections' ? { connections: [connection] } :
                opts?.method === 'POST' ? { id: 'started-layer' } : { groups: [], layers: [], has_more: false },
    }));
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    fireEvent.click(await screen.findByRole('button', { name: /R_100 · Rise/ }));
    const forceCard = screen.getByRole('group', { name: 'Force Sync' });
    const toggle = screen.getByRole('switch', { name: 'Force Sync' }) as HTMLInputElement;
    expect(forceCard.contains(toggle)).toBe(true);
    const details = forceCard.querySelector('details')!;
    expect(details.open).toBe(false);
    fireEvent.click(screen.getByLabelText('About Force Sync'));
    expect(details.open).toBe(true);
    expect(forceCard.textContent).toContain('Selected duration: 1 hour.');
    expect(toggle.checked).toBe(false);
    expect((screen.getByRole('radio', { name: 'Rise' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('radio', { name: 'Fall' }));
    expect(toggle.checked).toBe(true);
    expect(forceCard.textContent).toContain('Selected duration: 1 hour.');
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Start signal' }));
    await screen.findByText('Run started. It will wait for its eligible entry.');
    const writes = request.mock.calls.filter(([, opts]) => opts?.method === 'POST');
    expect(writes).toHaveLength(1);
    expect(writes[0][1].body).toMatchObject({ signal_id: 'hourly-signal', revision: 5, mode: 'force_sync', direction: 'PUT', duration_value: 1, duration_unit: 'h', account_loginid: connection.loginid });
    expect(writes[0][1].body.settings).not.toHaveProperty('duration');
    expect(writes[0][1].body.settings).not.toHaveProperty('unit');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /R_50 · Rise/ })); });
    expect((screen.getByRole('switch', { name: 'Force Sync' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('group', { name: 'Force Sync' }).textContent).toContain('Selected duration: 15 minutes.');
});

test('Stop targets only the chosen live layer and does not stop its neighbour', async () => {
    const layers = ['first', 'second'].map((id, i) => ({
        session_id: id, group_id: 'group', arm_confirmed: true,
        session: { symbol: ['R_50', 'R_100'][i], contract_type: 'CALL', status: 'ready',
            is_virtual: true, trade_count: 0, scheduled_entry: '2099-01-01T02:00:00Z' }, open_contract: null,
    }));
    request.mockImplementation(async (path, opts) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (opts?.method === 'POST') { layers[1].session.status = 'stopped'; return { ok: true, data: {} }; }
        return { ok: true, data: { groups: [], has_more: false, layers: [...layers] } };
    });
    render(<SignalLab />);
    const stop = await screen.findAllByRole('button', { name: 'Stop layer' });
    const liveTrades = screen.getByRole('region', { name: 'Live Trades' });
    expect(liveTrades.textContent).toContain('Waiting for entry');
    expect(liveTrades.textContent).not.toMatch(/\b(?:Demo|Real)\b/);
    fireEvent.click(stop[1]);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Stop layer' })).toHaveLength(1));
    expect(liveTrades.textContent).not.toContain('R_100');
    expect(liveTrades.textContent).toContain('R_50');
    expect(request.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([, opts]) => opts.body)).toEqual([
        { action: 'stop', id: 'second' },
    ]);
});

test('opening and reopening a posted signal aligns its setup inside the Signal Lab pane, not the shell', async () => {
    request.mockImplementation(async path => ({
        ok: true,
        data: path === '/signal-lab' ? { signals: [signal], has_more: false } :
            path === '/connections' ? { connections: [connection] } :
                { groups: [], layers: [], has_more: false },
    }));
    const rect = (top: number) => ({ top }) as DOMRect;
    const rectSpy = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('signal-lab')) return rect(40);
        if (this.textContent === 'Configure R_50') return rect(460);
        return rect(0);
    });
    const focusSpy = jest.spyOn(HTMLElement.prototype, 'focus');

    try {
        render(<SignalLab />);
        const pane = screen.getByRole('region', { name: 'Signal Lab' });
        const posted = await screen.findByRole('button', { name: /R_50 · Rise/ });
        await act(async () => { fireEvent.click(posted); });
        expect(pane.tabIndex).toBe(0);
        expect(pane.scrollTop).toBe(408);
        expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: true });
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Configure R_50' }));
        pane.scrollTop = 0;
        fireEvent.click(posted);
        expect(pane.scrollTop).toBe(408);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back to signals' })); });
        expect(pane.scrollTop).toBe(0);
        expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Signal Lab' }));
        expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    } finally {
        rectSpy.mockRestore();
        focusSpy.mockRestore();
    }
});


test('uses only the exact header account and sends a valid, edited full purchase duration', async () => {
    const real = { ...connection, id: 'real-connection', loginid: 'CR909', is_virtual: false };
    request.mockImplementation(async (path, opts) => ({
        ok: true,
        data: path === '/signal-lab' ? { signals: [signal], has_more: false } :
            path === '/connections' ? { connections: [connection, real] } :
                opts?.method === 'POST' ? { id: 'started-layer' } : { groups: [], layers: [], has_more: false },
    }));

    const view = render(<SignalLab />);
    const posted = await screen.findByRole('button', { name: /R_50 · Rise/ });
    await act(async () => { fireEvent.click(posted); });
    const start = screen.getByRole('button', { name: 'Start signal' }) as HTMLButtonElement;
    const duration = screen.getByLabelText('Purchase duration') as HTMLInputElement;
    const unit = screen.getByLabelText('Purchase duration unit') as HTMLSelectElement;
    expect(duration.value).toBe('15');
    expect(unit.value).toBe('m');
    expect(screen.queryByLabelText('Linked Deriv account')).toBeNull();
    expect(start.disabled).toBe(true);
    await act(async () => { view.rerender(<SignalLab headerAccountLoginId='CR90' />); });
    expect(screen.getByText(/not linked to Premium/)).toBeTruthy();
    expect(start.disabled).toBe(true);
    await act(async () => { view.rerender(<SignalLab headerAccountLoginId={real.loginid} />); });
    expect(start.disabled).toBe(false);
    expect(screen.queryByText(/Header account:/)).toBeNull();
    expect(screen.queryByText(/Real · CR909/)).toBeNull();
    fireEvent.change(duration, { target: { value: '4' } });
    expect(start.disabled).toBe(true);
    expect(screen.getByText('Purchase duration must be at least 5 minutes.')).toBeTruthy();
    fireEvent.change(unit, { target: { value: 's' } });
    fireEvent.change(duration, { target: { value: '299' } });
    expect(start.disabled).toBe(true);
    fireEvent.change(duration, { target: { value: '300.5' } });
    expect(start.disabled).toBe(true);
    expect(request.mock.calls.some(([, opts]) => opts?.method === 'POST')).toBe(false);
    fireEvent.change(duration, { target: { value: '300' } });
    expect(start.disabled).toBe(false);
    fireEvent.click(start);
    await screen.findByText('Run started. It will wait for its eligible entry.');
    expect(request.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([, opts]) => opts.body)).toEqual([
        expect.objectContaining({ connection_id: real.id, account_loginid: real.loginid, duration_value: 300, duration_unit: 's', mode: 'synchronized' }),
    ]);
});

test('requests new timing only when the member enables Force Sync on Add layer', async () => {
    const group = { id: 'existing-group', signal_id: signal.id, connection_id: connection.id, trade_limit: 4 };
    request.mockImplementation(async (path, opts) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (opts?.method === 'POST') return { ok: true, data: { id: 'new-layer', armed: true } };
        return { ok: true, data: { groups: [group], layers: [], has_more: false } };
    });
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    fireEvent.click(await screen.findByRole('button', { name: /R_50 · Rise/ }));
    const add = await screen.findByRole('button', { name: 'Add layer' });
    fireEvent.click(add);
    await screen.findByText('Layer started. It will wait for its eligible entry.');
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('switch', { name: 'Force Sync' }));
    fireEvent.click(add);
    await screen.findByText('Force Sync layer confirmed. Check Live Trades for entry status.');
    const writes = request.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([, opts]) => opts.body);
    expect(writes[0]).toMatchObject({ add_layer: true, mode: 'synchronized' });
    expect(writes[0]).not.toHaveProperty('force_sync_layer_timing');
    expect(writes[1]).toMatchObject({ add_layer: true, mode: 'force_sync', force_sync_layer_timing: true, duration_value: 15, duration_unit: 'm' });
});

test('each added layer sends its own editable limits, even after the original group stops', async () => {
    const base = { id: 'base', signal_id: signal.id, connection_id: connection.id, trade_limit: 3,
        take_profit: 4, stop_loss: 5, stop_reason: 'trade_limit', independent_limits: false };
    const other = { ...base, id: 'other', connection_id: 'unrelated-new-group', independent_limits: true };
    request.mockImplementation(async (path, opts) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (opts?.method === 'POST') return { ok: true, data: { id: 'new-layer', armed: true } };
        return { ok: true, data: { groups: [other, base], layers: [], has_more: false } };
    });
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    fireEvent.click(await screen.findByRole('button', { name: /R_50 · Rise/ }));
    const first = await screen.findByRole('button', { name: 'Add layer' });
    expect((first as HTMLButtonElement).disabled).toBe(false);
    for (const [label, value] of [['Take profit', '20'], ['Stop loss', '8'], ['Trade limit', '6']]) {
        const field = screen.getByLabelText(label) as HTMLInputElement;
        expect(field.disabled).toBe(false);
        fireEvent.change(field, { target: { value } });
    }
    fireEvent.click(first);
    await screen.findByText('Layer started. It will wait for its eligible entry.');
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('Trade limit'), { target: { value: '2' } });
    fireEvent.click(first);
    await waitFor(() => expect(request.mock.calls.filter(([, o]) => o?.method === 'POST')).toHaveLength(2));
    const requests = request.mock.calls.filter(([, o]) => o?.method === 'POST').map(([, o]) => o.body);
    expect(requests[0]).toMatchObject({ add_layer: true, independent_layer_limits: true, settings: { takeProfit: 20, stopLoss: 8, tradeLimit: 6 } });
    expect(requests[1]).toMatchObject({ settings: { takeProfit: 20, stopLoss: 8, tradeLimit: 2 } });
    expect(requests[0].request_id).not.toBe(requests[1].request_id);
});

test('a refreshed account cannot retarget an unconfirmed Start or its existing run', async () => {
    const real = { ...connection, id: 'real-connection', loginid: 'CR909', is_virtual: false };
    let writes = 0;
    request.mockImplementation(async (path, opts) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection, real] } };
        if (opts?.method === 'POST') {
            writes += 1;
            return writes === 1 ? { ok: false, status: 503, error: 'Unconfirmed' } : { ok: true, data: { id: 'started-layer' } };
        }
        return { ok: true, data: {
            groups: [{ id: 'group', signal_id: signal.id, connection_id: connection.id }],
            layers: [], has_more: false,
        } };
    });
    const view = render(<SignalLab headerAccountLoginId={connection.loginid} />);
    const posted = await screen.findByRole('button', { name: /R_50 · Rise/ });
    await act(async () => { fireEvent.click(posted); });
    fireEvent.click(screen.getByRole('button', { name: 'Add layer' }));
    await screen.findByText('Unconfirmed');
    await act(async () => { view.rerender(<SignalLab headerAccountLoginId={real.loginid} />); });
    expect((screen.getByRole('button', { name: 'Retry unconfirmed start' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Add layer' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/has a run on another account/)).toBeTruthy();
    expect(writes).toBe(1);
    await act(async () => { view.rerender(<SignalLab headerAccountLoginId={connection.loginid} />); });
    fireEvent.click(screen.getByRole('button', { name: 'Retry unconfirmed start' }));
    await screen.findByText('Layer started. It will wait for its eligible entry.');
    const bodies = request.mock.calls.filter(([, opts]) => opts?.method === 'POST').map(([, opts]) => opts.body);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toEqual(bodies[1]);
});

test('Live Trades hides terminal runs but keeps an open position until settlement, without exposing account IDs', async () => {
    const layer = (id: string, symbol: string, status: string, isOpen = false) => ({
        session_id: id, group_id: 'group', arm_confirmed: id !== 'retry',
        session: { loginid: 'CR123456', symbol, contract_type: 'CALL', status, is_virtual: false, trade_count: 1 },
        open_contract: isOpen ? { expiry_time: '2099-01-01T00:00:00Z', stake: 1 } : null,
    });
    let layers = [
        layer('done', 'SETTLED_MARKET', 'completed'),
        layer('stopped', 'STOPPED_MARKET', 'stopped'),
        layer('open', 'OPEN_MARKET', 'stopped', true),
        layer('retry', 'RETRY_MARKET', 'ready'),
    ];
    request.mockImplementation(async path => ({
        ok: true, data: path === '/signal-lab'
            ? { signals: [], has_more: false }
            : { groups: [], layers, has_more: false },
    }));
    render(<SignalLab />);
    expect(await screen.findByText('OPEN_MARKET · Rise')).toBeTruthy();
    expect(screen.getByText('RETRY_MARKET · Rise')).toBeTruthy();
    const live = screen.getByRole('region', { name: 'Live Trades' });
    expect(live.textContent).not.toMatch(/SETTLED_MARKET|STOPPED_MARKET|CR123456|\bDemo\b|\bReal\b/);
    expect(live.textContent).toContain('Switch to the original account in the header to retry.');
    expect(screen.getAllByRole('button', { name: 'Stop layer' })).toHaveLength(1);
    layers = [layer('done', 'SETTLED_MARKET', 'completed'), layer('open', 'OPEN_MARKET', 'stopped')];
    await act(async () => { fireEvent(document, new Event('visibilitychange')); });
    await screen.findByText('No active Signal Lab runs.');
    expect(screen.queryByText('OPEN_MARKET · Rise')).toBeNull();
});

test('preserves the existing carousel when extra materials are unavailable', async () => {
    mockMaterialsVisible = false;
    request.mockResolvedValue({ ok: true, data: { signals: [], groups: [], layers: [], connections: [], has_more: false } });
    render(<SignalLab active />);
    await screen.findByText('Smart Traders Premium');
    for (let step = 0; step < 5; step++) fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: 'Open Guides' })).toBeTruthy();
    fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
    expect(screen.queryByRole('button', { name: 'Open Extra Learning Materials' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Trading Journal' })).toBeTruthy();
    fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
    expect(screen.getByText('Smart Traders Premium').closest('.signal-lab__logo-scene--entering')).toBeTruthy();
});

class ControlledArtwork {
    static started: ControlledArtwork[] = [];
    decoding = '';
    naturalWidth = 0;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    source = '';
    resolveDecode: () => void = () => undefined;
    rejectDecode: (error: Error) => void = () => undefined;
    decode = jest.fn(() => new Promise<void>((resolve, reject) => {
        this.resolveDecode = resolve;
        this.rejectDecode = reject;
    }));
    set src(source: string) {
        this.source = source;
        ControlledArtwork.started.push(this);
    }
    loaded() {
        this.naturalWidth = 256;
        this.onload?.();
    }
    fail() {
        this.onerror?.();
    }
}

const setUpColdArtwork = () => {
    const originalImage = window.Image;
    ControlledArtwork.started = [];
    window.Image = ControlledArtwork as unknown as typeof Image;
    request.mockResolvedValue({ ok: true, data: { signals: [], groups: [], layers: [], connections: [], has_more: false } });
    return () => { window.Image = originalImage; };
};
const currentArt = (title: string) => screen.getByRole('button', { name: `Open ${title}` }).querySelector<HTMLElement>('[data-artwork]')!;
const getPreload = (file: string) => ControlledArtwork.started.find(image => image.source.endsWith(file))!;

test('shows distinct cold-cache artwork fallbacks immediately and keeps the card order when artwork is blocked', async () => {
    const restore = setUpColdArtwork();
    const open = jest.fn();
    try {
        render(<SignalLab active onOpenWorkspace={open} />);
        expect(await screen.findByText('Smart Traders Premium')).toBeTruthy();
        expect(carousel().querySelector('.signal-lab__showcase > img[data-brand-preview]')).toBeTruthy();
        expect(carousel().querySelector('.signal-lab__showcase > svg')).toBeNull();
        expect(ControlledArtwork.started).toHaveLength(8);
        expect(getPreload('carousel-materials.webp')).toBeTruthy();
        expect(ControlledArtwork.started.map(image => image.source)).toEqual([
            '/premium/custom-logos/gilded-porcelain-full-transparent.png',
            '/premium/static/premium-home-icons/bot-builder.webp',
            '/premium/static/premium-home-icons/trading-lab.webp',
            '/premium/static/premium-home-icons/signal-lab.webp',
            '/premium/static/premium-home-icons/tradingview.webp',
            '/premium/static/premium-home-icons/guides.webp',
            '/premium/static/signal-lab/carousel-materials.webp',
            '/premium/static/premium-home-icons/trading-journal.svg',
        ]);

        getPreload('carousel-materials.webp').fail();
        const titles = ['Bot Builder', 'Trading Lab', 'Signal Lab', 'TradingView', 'Guides', 'Extra Learning Materials', 'Trading Journal'];
        const icons = new Set();
        for (const title of titles) {
            fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
            const artwork = currentArt(title);
            expect(artwork).toHaveAttribute('data-artwork', 'fallback');
            expect(artwork.querySelector('img')).toBeNull();
            const fallback = artwork.querySelector('svg');
            expect(fallback).toBeTruthy();
            icons.add(fallback?.getAttribute('class'));
        }
        expect(icons.size).toBe(titles.length);
        expect(ControlledArtwork.started).toHaveLength(8);
        fireEvent.click(screen.getByRole('button', { name: 'Open Trading Journal' }));
        expect(open).toHaveBeenCalledWith('trading-journal');
        fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
        expect(screen.getByText('Smart Traders Premium')).toBeTruthy();
    } finally {
        restore();
    }
});

test('attaches each standalone image after decode and keeps fallbacks on preload and paint failures', async () => {
    const restore = setUpColdArtwork();
    try {
        render(<SignalLab active />);
        await screen.findByText('Smart Traders Premium');

        fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
        expect(currentArt('Bot Builder')).toHaveAttribute('data-artwork', 'fallback');
        const bot = getPreload('bot-builder.webp');
        await act(async () => { bot.loaded(); });
        expect(bot.decode).toHaveBeenCalledTimes(1);
        expect(currentArt('Bot Builder').querySelector('img')).toBeNull();
        await act(async () => { bot.resolveDecode(); });
        const rendered = currentArt('Bot Builder');
        expect(rendered).toHaveAttribute('data-artwork', 'ready');
        expect(rendered.style.backgroundImage).toBe('');
        expect(rendered.querySelector('img')).toHaveAttribute('src', '/premium/static/premium-home-icons/bot-builder.webp');
        expect(rendered.querySelector('svg')).toBeNull();
        fireEvent.error(rendered.querySelector('img')!);
        expect(rendered).toHaveAttribute('data-artwork', 'fallback');
        expect(rendered.querySelector('svg')).toBeTruthy();

        fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
        const trading = getPreload('trading-lab.webp');
        await act(async () => { trading.loaded(); });
        await act(async () => { trading.rejectDecode(new Error('Cannot decode')); });
        expect(currentArt('Trading Lab')).toHaveAttribute('data-artwork', 'fallback');
        expect(currentArt('Trading Lab').querySelector('img')).toBeNull();

        for (const [title, source] of [
            ['Signal Lab', '/premium/static/premium-home-icons/signal-lab.webp'],
            ['TradingView', '/premium/static/premium-home-icons/tradingview.webp'],
            ['Guides', '/premium/static/premium-home-icons/guides.webp'],
            ['Extra Learning Materials', '/premium/static/signal-lab/carousel-materials.webp'],
            ['Trading Journal', '/premium/static/premium-home-icons/trading-journal.svg'],
        ]) {
            fireEvent.keyDown(carousel(), { key: 'ArrowRight' });
            const asset = getPreload(source);
            expect(currentArt(title)).toHaveAttribute('data-artwork', 'fallback');
            await act(async () => { asset.loaded(); });
            await act(async () => { asset.resolveDecode(); });
            expect(currentArt(title).querySelector('img')).toHaveAttribute('src', source);
            expect(currentArt(title).style.backgroundImage).toBe('');
            expect(asset.decode).toHaveBeenCalledTimes(1);
        }
        expect(bot.decode).toHaveBeenCalledTimes(1);
        expect(ControlledArtwork.started).toHaveLength(8);
    } finally {
        restore();
    }
});

test('does not start artwork requests on hidden tabs, hidden documents, or for inaccessible materials', async () => {
    const restore = setUpColdArtwork();
    const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    mockMaterialsVisible = false;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
        const view = render(<SignalLab active={false} />);
        await screen.findByText('Smart Traders Premium');
        expect(ControlledArtwork.started).toHaveLength(0);
        view.rerender(<SignalLab active />);
        expect(ControlledArtwork.started).toHaveLength(0);
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        await act(async () => { fireEvent(document, new Event('visibilitychange')); });
        expect(ControlledArtwork.started).toHaveLength(7);
        expect(getPreload('carousel-materials.webp')).toBeUndefined();

        mockMaterialsVisible = true;
        view.rerender(<SignalLab active />);
        expect(ControlledArtwork.started).toHaveLength(8);
        expect(getPreload('carousel-materials.webp')).toBeTruthy();
        await act(async () => { fireEvent(document, new Event('visibilitychange')); });
        expect(ControlledArtwork.started).toHaveLength(8);
    } finally {
        if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
        else Reflect.deleteProperty(document, 'visibilityState');
        restore();
    }
});

test('opens with the embedded Premium logo even on a cold cache, then swaps to the full artwork without an icon flash', async () => {
    const restore = setUpColdArtwork();
    try {
        render(<SignalLab active />);
        await screen.findByText('Smart Traders Premium');
        const logoScene = carousel().querySelector('.signal-lab__showcase')!;
        const preview = () => logoScene.querySelector<HTMLImageElement>(':scope > img[data-brand-preview]');
        expect(preview()?.src).toMatch(/^data:image\/png;base64,/);
        expect(logoScene.querySelector(':scope > svg')).toBeNull();
        const logo = getPreload('gilded-porcelain-full-transparent.png');
        await act(async () => { logo.loaded(); });
        expect(preview()?.src).toMatch(/^data:image\/png;base64,/);
        await act(async () => { logo.resolveDecode(); });
        const mark = logoScene.querySelector<HTMLImageElement>(':scope > img[data-brand-artwork]')!;
        expect(mark).toHaveAttribute('src', '/premium/custom-logos/gilded-porcelain-full-transparent.png');
        expect(mark.getAttribute('data-brand-artwork')).toBe('pending');
        Object.defineProperty(mark, 'naturalWidth', { value: 390 });
        fireEvent.load(mark);
        expect(mark.getAttribute('data-brand-artwork')).toBe('ready');
        expect(preview()).toBeNull();
        expect(logoScene.querySelector(':scope > svg')).toBeNull();
        fireEvent.error(mark);
        expect(preview()?.src).toMatch(/^data:image\/png;base64,/);
        expect(logoScene.querySelector(':scope > svg')).toBeNull();
    } finally {
        restore();
    }
});

test('groups member trade settings like Trading Lab without changing the submitted reset settings', async () => {
    const memberSignal = { ...signal, suggested_settings: {
        ...signal.suggested_settings, mmType: 'martingale', mmParam: 2, activationTrigger: 'loss', activationCount: 2,
        resetStakeEnabled: true, resetStakeTrigger: 'win', resetStakeCount: 1, resetStakeProfitMode: 'base_stake',
    } };
    request.mockImplementation(async (path, options) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [memberSignal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (options?.method === 'POST') return { ok: true, data: { id: 'local-fake-layer' } };
        return { ok: true, data: { groups: [], layers: [], has_more: false } };
    });
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    fireEvent.click(await screen.findByRole('button', { name: /R_50 · Rise/ }));
    const stake = within(screen.getByRole('region', { name: 'Stake & limits' }));
    const mm = within(screen.getByRole('region', { name: 'Money management' }));
    const reset = within(screen.getByRole('region', { name: 'Stake reset' }));
    expect(stake.getByRole('spinbutton', { name: 'Trade limit' })).toBeVisible();
    expect(stake.getByRole('spinbutton', { name: 'Basic stake' })).toHaveValue(1);
    fireEvent.change(stake.getByRole('combobox', { name: 'Stake mode' }), { target: { value: 'percentage' } });
    fireEvent.change(stake.getByRole('spinbutton', { name: 'Balance percentage' }), { target: { value: '4' } });
    expect(mm.getByRole('spinbutton', { name: 'Multiplier' })).toHaveValue(2);
    expect(mm.getByRole('combobox', { name: 'Apply on' })).toHaveValue('loss');
    expect(mm.getByRole('spinbutton', { name: 'Apply after' })).toHaveValue(2);
    const strategy = mm.getByRole('combobox', { name: 'Money management' });
    fireEvent.change(strategy, { target: { value: 'stake_list' } });
    expect(mm.getByRole('textbox', { name: 'Stake list' })).toBeVisible();
    expect(mm.queryByRole('spinbutton', { name: 'Multiplier' })).toBeNull();
    fireEvent.change(strategy, { target: { value: 'add' } });
    expect(mm.getByRole('spinbutton', { name: 'Fixed amount' })).toHaveValue(2);
    const trigger = reset.getByRole('combobox', { name: 'Reset trigger' });
    expect(trigger).toHaveValue('win');
    expect(reset.queryByRole('checkbox')).toBeNull();
    expect(reset.getByRole('spinbutton', { name: 'Reset to base stake after' })).toHaveValue(1);
    fireEvent.change(trigger, { target: { value: 'profit_gte' } });
    expect(reset.getByRole('combobox', { name: 'Threshold basis' })).toBeVisible();
    fireEvent.change(trigger, { target: { value: 'off' } });
    expect(reset.queryByRole('combobox', { name: 'Threshold basis' })).toBeNull();
    expect(request.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    const start = screen.getByRole('button', { name: 'Start signal' });
    await waitFor(() => expect(start).not.toBeDisabled());
    fireEvent.click(start);
    await waitFor(() => expect(request).toHaveBeenCalledWith('/signal-lab-runs', expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({
            action: 'start',
            settings: expect.objectContaining({
                stakeMode: 'percentage', percentageStake: 4, mmType: 'add', mmParam: 2,
                activationTrigger: 'loss', activationCount: 2, resetStakeEnabled: false,
                resetStakeTrigger: 'profit_gte', resetStakeCount: 1,
            }),
        }),
    })));
});

test('shows a failed Force Sync attempt and pages scheduled and open layers without filtering by signal', async () => {
    const id = '00000000-0000-4000-8000-000000000042';
    const cursor = { created_at: '2026-12-08T19:29:54.162957+00:00', session_id: id };
    const scheduled = { session_id: 'scheduled', group_id: 'a', arm_confirmed: true, open_contract: null,
        session: { status: 'ready', force_sync: true, last_error: 'signal_force_waiting_boundary', symbol: 'R_50', contract_type: 'CALL', scheduled_entry: '2099-01-01T02:00:00Z' } };
    const open = { ...scheduled, session_id: 'open', group_id: 'b', open_contract: { expiry_time: '2099-01-01T03:00:00Z' },
        session: { ...scheduled.session, symbol: 'R_75', status: 'running', force_sync: true } };
    const failed = { ...scheduled, session_id: 'failed', group_id: 'c',
        session: { ...scheduled.session, symbol: 'R_100', status: 'stopped', force_sync: true, stop_reason: 'rise_fall_quote_rejected' } };
    request.mockImplementation(async (path, opts) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        return { ok: true, data: opts?.query?.before_id ? { groups: [], layers: [open], recent: [], has_more: false }
            : { groups: [], layers: [scheduled], recent: [failed], has_more: true, next_cursor: cursor } };
    });
    render(<SignalLab />);
    const live = screen.getByRole('region', { name: 'Live Trades' });
    const feed = screen.getByRole('region', { name: 'Published signals' });
    expect(feed.contains(live)).toBe(false);
    await within(live).findByText('Waiting for entry');
    expect(within(live).getByText('Waiting for the next eligible entry boundary')).toBeTruthy();
    expect(within(live).queryByText('Force Sync')).toBeNull();
    const recent = within(live).getByRole('region', { name: 'Recent outcomes' });
    expect(within(recent).getByText('Deriv rejected the quote')).toBeTruthy();
    expect(within(recent).queryByRole('button', { name: 'Stop layer' })).toBeNull();
    fireEvent.click(within(live).getByRole('button', { name: 'More layers' }));
    await within(live).findByText('Open');
    expect(within(live).getByText('Force Sync')).toBeVisible();
    expect(within(live).getByText('Page 2')).toBeTruthy();
    expect(request.mock.calls.some(([p, o]) => p==='/signal-lab-runs' && o.query.before_time===cursor.created_at && o.query.before_id===id)).toBe(true);
    fireEvent.click(within(live).getByRole('button', { name: 'Previous layers' }));
    await within(live).findByText('Waiting for entry');
});

test('shows the selected timeframe and actual open stake, with a local clock up to broker expiry', async () => {
    jest.useFakeTimers({ now: new Date('2099-01-01T02:59:58Z') });
    try {
        const expiry = '2099-01-01T03:00:00Z';
        const base = { status: 'running', force_sync: true, symbol: 'R_75', contract_type: 'PUT', duration_seconds: 900, currency: 'USD' };
        const open = { session_id: '00000000-0000-4000-8000-0000a1b2c3d4', group_id: 'a', arm_confirmed: true,
            open_contract: { expiry_time: expiry, stake: 2.75 }, session: base };
        const scheduled = { ...open, session_id: 'waiting-layer', open_contract: null,
            session: { ...base, duration_seconds: 300, status: 'ready', scheduled_entry: '2099-01-01T03:05:00Z' } };
        request.mockImplementation(async (path) => path === '/signal-lab'
            ? { ok: true, data: { signals: [], has_more: false } }
            : { ok: true, data: { groups: [], layers: [open, scheduled], recent: [], has_more: false } });
        render(<SignalLab />);
        const live = within(screen.getByRole('region', { name: 'Live Trades' }));
        expect(await live.findByText('a1b2c3d4')).toBeVisible();
        expect(live.getByText('15 minutes')).toBeVisible();
        expect(live.getByText('5 minutes')).toBeVisible();
        expect(live.getByText(/2\.75/)).toBeVisible();
        expect(live.getByText('Scheduled entry')).toBeVisible();
        expect(live.getByText('Contract expiry').nextElementSibling?.querySelector('time')?.dateTime).toBe(expiry);
        expect(live.getByRole('timer')).toHaveTextContent('00:02 remaining');
        const requestsBefore = request.mock.calls.length;
        act(() => jest.advanceTimersByTime(1000));
        expect(live.getByRole('timer')).toHaveTextContent('00:01 remaining');
        act(() => jest.advanceTimersByTime(1000));
        expect(live.queryByRole('timer')).toBeNull();
        expect(live.getByText('Awaiting settlement')).toBeVisible();
        expect(live.queryByText('Force Sync')).toBeNull();
        expect(request.mock.calls).toHaveLength(requestsBefore);
    } finally { jest.useRealTimers(); }
});

test('uses one responsive top refresh for feed, connections, live trades and the selected signal', async () => {
    let pending = false;
    const resolvers: (() => void)[] = [];
    request.mockImplementation(async path => {
        if (pending) await new Promise<void>(resolve => { resolvers.push(resolve); });
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        return { ok: true, data: { groups: [], layers: [], recent: [], has_more: false } };
    });
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    fireEvent.click(await screen.findByRole('button', { name: /R_50 · Rise/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start signal' })).toBeEnabled());
    expect(within(screen.getByRole('region', { name: 'Live Trades' })).queryByRole('button', { name: /refresh/i })).toBeNull();
    const button = screen.getByRole('button', { name: 'Refresh' });
    expect(button.previousElementSibling).toBe(screen.getByRole('button', { name: 'Go to Live Trades' }));
    request.mockClear();
    pending = true;
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Refreshing…' })).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button);
    expect(request.mock.calls.map(([path, options]) => [path, options?.query])).toEqual([
        ['/signal-lab', { page: '0' }],
        ['/signal-lab-runs', { view: 'live' }],
        ['/connections', undefined],
        ['/signal-lab-runs', { page: '0', signal_id: signal.id }],
    ]);
    pending = false;
    await act(async () => { resolvers.forEach(resolve => resolve()); });
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
});

test('removes only the selected ended outcome after server confirmation and keeps an unsuccessful removal visible', async () => {
    const past = {
        session_id: 'ended', open_contract: null,
        session: { status: 'stopped', symbol: 'R_50', contract_type: 'CALL', force_sync: true, stop_reason: 'rise_fall_quote_rejected' },
    };
    const other = { ...past, session_id: 'other', session: { ...past.session, symbol: 'R_75' } };
    const liveLayer = { ...other, session_id: 'active', open_contract: { expiry_time: '2099-01-01T03:00:00Z' },
        session: { ...other.session, symbol: 'R_100', status: 'running', stop_reason: null } };
    let fail = true;
    let resolveRemove: () => void = () => {};
    request.mockImplementation(async (path, options) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (options?.method === 'POST') {
            if (fail) return { ok: false, error: 'Removal not confirmed.' };
            return new Promise(resolve => { resolveRemove = () => resolve({ ok: true, data: { dismissed: true } }); });
        }
        return { ok: true, data: { groups: [], layers: [liveLayer], recent: [past, other], has_more: false } };
    });
    render(<SignalLab />);
    const recent = within(await screen.findByRole('region', { name: 'Recent outcomes' }));
    fireEvent.click(recent.getByRole('button', { name: /Remove outcome: R_50/ }));
    await screen.findByText('Removal not confirmed.');
    const remove = recent.getByRole('button', { name: /Remove outcome: R_50/ });
    expect(remove).toBeEnabled();
    fail = false;
    fireEvent.click(remove);
    expect(remove).toBeDisabled();
    expect(remove).toHaveTextContent('Removing…');
    await act(async () => { resolveRemove(); });
    expect(recent.queryByText('R_50 · Rise')).toBeNull();
    expect(recent.getByText('R_75 · Rise')).toBeVisible();
    expect(within(screen.getByRole('region', { name: 'Live Trades' })).getByText('R_100 · Rise')).toBeVisible();
    expect(request).toHaveBeenLastCalledWith('/signal-lab-runs', { method: 'POST', body: { action: 'dismiss_outcome', id: 'ended' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled());
    expect(recent.queryByText('R_50 · Rise')).toBeNull();
});

const resalePositionId = 'a0000000-0000-0000-0000-000000000005';
const resaleOfferId = 'b0000000-0000-0000-0000-000000000005';
const resaleLayerId = 'c0000000-0000-0000-0000-000000000005';
const resaleLayer = {
    session_id: resaleLayerId, group_id: 'resale', arm_confirmed: true,
    open_contract: { id: resalePositionId, expiry_time: '2099-01-01T03:00:00Z', stake: 7.5 },
    session: { status: 'running', symbol: 'R_50', contract_type: 'CALL', loginid: connection.loginid, is_virtual: true, currency: 'USD' },
};
const resaleMock = (actions: (body: any) => object | Promise<object>, layers = [resaleLayer]) => {
    request.mockImplementation(async (path, options) => {
        if (path === '/signal-lab') return { ok: true, data: { signals: [signal], has_more: false } };
        if (path === '/connections') return { ok: true, data: { connections: [connection] } };
        if (options?.method === 'POST') return actions(options.body);
        return { ok: true, data: { groups: [], layers, recent: [], has_more: false } };
    });
};
const resaleRequests = () => request.mock.calls.filter(([, options]) => options?.method === 'POST').map(([, options]) => options.body);

test('requires review and explicit confirmation, and sends the actual resale offer gross, not profit/loss', async () => {
    resaleMock(body => body.action === 'resale_quote' ? { ok: true, data: { quote: { sell_price: 5 }, offer_id: resaleOfferId } }
        : { ok: true, data: { sold: true } });
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    const offer = await screen.findByRole('button', { name: /Resale offer: -USD\s2\.50/ });
    expect(offer).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Confirm sale' })).toBeNull();
    fireEvent.click(offer);
    expect(screen.getByText(/Deriv resale price: USD\s5\.00/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(resaleRequests()).toEqual([{ action: 'resale_quote', id: resaleLayerId, contract_id: resalePositionId,
        account_loginid: connection.loginid }]);
    fireEvent.click(screen.getByRole('button', { name: /Resale offer: -USD\s2\.50/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm sale' }));
    expect(await screen.findByText(/Sale confirmed/)).toBeVisible();
    expect(resaleRequests()[1]).toEqual({ action: 'resale_sell', id: resaleLayerId, contract_id: resalePositionId,
        account_loginid: connection.loginid, offer_id: resaleOfferId, price: 5 });
});

test('withdraws the quote and confirmation when the selected account changes or the contract is not open', async () => {
    resaleMock(() => ({ ok: true, data: { quote: { sell_price: 7.75 }, offer_id: resaleOfferId } }), [
        resaleLayer,
        { ...resaleLayer, session_id: 'expired', open_contract: { ...resaleLayer.open_contract, expiry_time: '2000-01-01T00:00:00Z' } },
    ]);
    const view = render(<SignalLab headerAccountLoginId={connection.loginid} />);
    const offer = await screen.findByRole('button', { name: /Resale offer: \+USD\s0\.25/ });
    expect(screen.getAllByRole('button', { name: /Resale offer:/ })).toHaveLength(1);
    fireEvent.click(offer);
    view.rerender(<SignalLab headerAccountLoginId='another-account' />);
    expect(screen.queryByRole('button', { name: 'Confirm sale' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Resale offer/i })).toBeNull();
    expect(resaleRequests()).toHaveLength(1);
});

test('uses one unavailable label for absent, failed and zero quotes; never retries an ambiguous sale', async () => {
    let lookup = 0;
    resaleMock(body => {
        if (body.action === 'resale_sell') return { ok: false, status: 502, data: { code: 'sale_outcome_unknown' } };
        return [
            { ok: false, status: 503 },
            { ok: true, data: { quote: null } },
            { ok: true, data: { quote: { sell_price: 0 }, offer_id: resaleOfferId } },
            { ok: true, data: { quote: { sell_price: 6 }, offer_id: resaleOfferId } },
        ][lookup++];
    });
    render(<SignalLab headerAccountLoginId={connection.loginid} />);
    for (let attempt = 0; attempt < 3; attempt++) {
        expect(await screen.findByRole('button', { name: 'Resale offer not available' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Confirm sale' })).toBeNull();
        expect(resaleRequests()).toHaveLength(attempt + 1);
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    }
    fireEvent.click(await screen.findByRole('button', { name: /Resale offer: -USD\s1\.50/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm sale' }));
    await screen.findByText(/Sale could not be confirmed/);
    expect(screen.queryByRole('button', { name: /Resale offer/i })).toBeNull();
    expect(resaleRequests().filter(body => body.action === 'resale_sell')).toHaveLength(1);
});

test('automatically checks a visible open contract once and does not fan out to an offscreen contract', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver');
    const observers: { emit: () => void }[] = [];
    class OneShotObserver {
        private target?: Element;
        constructor(private readonly callback: IntersectionObserverCallback) {}
        observe = (target: Element) => {
            this.target = target;
            observers.push(this);
        };
        disconnect = jest.fn();
        emit = () => this.callback([{ target: this.target, isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver);
    }
    Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, value: OneShotObserver });
    try {
        resaleMock(() => ({ ok: true, data: { quote: { sell_price: 5 }, offer_id: resaleOfferId } }), [
            resaleLayer,
            { ...resaleLayer, session_id: 'second', open_contract: { ...resaleLayer.open_contract, id: 'second-position' } },
        ]);
        render(<SignalLab headerAccountLoginId={connection.loginid} />);
        await waitFor(() => expect(screen.getAllByRole('button', { name: 'Loading resale offer…' })).toHaveLength(2));
        expect(resaleRequests()).toHaveLength(0);
        expect(observers).toHaveLength(2);
        act(() => observers[0].emit());
        await screen.findByRole('button', { name: /Resale offer: -USD\s2\.50/ });
        act(() => observers[0].emit());
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 475)); });
        expect(resaleRequests()).toEqual([{ action: 'resale_quote', id: resaleLayerId, contract_id: resalePositionId,
            account_loginid: connection.loginid }]);
    } finally {
        if (descriptor) Object.defineProperty(globalThis, 'IntersectionObserver', descriptor);
        else Reflect.deleteProperty(globalThis, 'IntersectionObserver');
    }
});

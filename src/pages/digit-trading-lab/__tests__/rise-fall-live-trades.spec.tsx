import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumRequest } from '@/utils/premium/api';
import {
    pendingRiseFallStart,
    RiseFallLiveTrades,
    RiseFallStartFeedback,
    RiseFallWatch,
    type RiseFallStart,
    useRiseFallLiveTrades,
} from '../rise-fall-live-trades';

jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));
jest.mock('@/components/shared_ui/icon/icon', () => () => null);

const request = jest.mocked(premiumRequest);
const first = {
    id: 'session-11111111', loginid: 'private-login-id', symbol: 'R_100', contract_type: 'CALL',
    currency: 'USD', status: 'waiting_contract', stop_reason: null, trade_count: 0, unresolved: false,
    open_contract: { id: 'position-1', broker_contract_id: '91', stake: 10, expiry_time: null },
};
const second = {
    ...first, id: 'session-22222222', open_contract: null, symbol: 'R_50', contract_type: 'PUT',
    status: 'scheduled',
};

function Harness({ watch = true }: { watch?: boolean }) {
    const live = useRiseFallLiveTrades(true);
    return (
        <>
            <button onClick={() => void live.submit({
                action: 'start', request_id: 'request-1', loginid: first.loginid,
                symbol: second.symbol, contract_type: 'PUT',
            } as RiseFallStart)}>Submit fixture</button>
            <button onClick={() => void live.submit({
                action: 'start', request_id: 'request-2', loginid: first.loginid,
                symbol: first.symbol, contract_type: 'CALL',
            } as RiseFallStart)}>Submit another layer</button>
            <RiseFallStartFeedback {...live} onOpenWatch={() => undefined} />
            {watch && <RiseFallWatch {...live} />}
            <RiseFallLiveTrades {...live} />
        </>
    );
}

beforeEach(() => {
    sessionStorage.clear();
    request.mockReset();
});

it('separates a sent Start, server acceptance, and a confirmed Deriv purchase across layers', async () => {
    let rows: unknown[] = [first, { ...first, id: 'session-33333333', open_contract: {
        ...first.open_contract, id: 'position-3', broker_contract_id: '93',
    } }];
    const drawer = () => within(screen.getByRole('region', { name: 'Rise/Fall active layers' }));
    let acknowledge: (value: Awaited<ReturnType<typeof premiumRequest>>) => void = () => undefined;
    request.mockImplementation((_path, options) => {
        if (options?.method === 'POST') return new Promise(resolve => { acknowledge = resolve; });
        return Promise.resolve({ ok: true, status: 200, data: { enabled: true, sessions: rows } });
    });
    const page = render(<Harness />);
    expect(await drawer().findByText(/Contract #91/)).toBeInTheDocument();
    expect(drawer().getByText(/Contract #93/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit fixture' }));
    expect(screen.getByRole('status')).toHaveTextContent('Sending Start');
    expect(sessionStorage.getItem(pendingRiseFallStart)).toContain('request-1');

    rows = [...rows, second];
    await act(async () => acknowledge({ ok: true, status: 202, data: { id: second.id, server_owned: true } }));
    expect(screen.getByRole('status')).toHaveTextContent('Active layers: 3 · Deriv-confirmed open trades: 2');
    expect(screen.getByRole('status')).toHaveTextContent('Scheduled · awaiting entry');
    expect(sessionStorage.getItem(pendingRiseFallStart)).toBeNull();

    rows = [...rows.slice(0, 2), { ...second, status: 'waiting_contract', open_contract: {
        id: 'position-2', broker_contract_id: '92', stake: 10, expiry_time: null,
    } }];
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Deriv-confirmed open trades: 3'));
    expect(screen.getByRole('status')).toHaveTextContent('Contract #92');
    expect(drawer().getByText(/Stake.*Contract #92/)).toBeInTheDocument();

    page.rerender(<Harness watch={false} />);
    expect(screen.queryByRole('region', { name: 'Rise/Fall active layers' })).not.toBeInTheDocument();
    expect(screen.getByText(/Stake.*Contract #92/)).toBeInTheDocument();
    expect(screen.queryByText(first.loginid)).not.toBeInTheDocument();
});

it.each([[7.5, /-USD\s*2\.50/], [12.5, /\+USD\s*2\.50/]])(
    'shows the signed profit or loss beside the exact Deriv offer %s',
    async (price, profitLoss) => {
        request.mockImplementation(async (_path, options) => options?.body?.action === 'quote'
            ? { ok: true, status: 200, data: { quote: { sell_price: price } } }
            : { ok: true, status: 200, data: { enabled: true, sessions: [first] } });
        render(<Harness watch={false} />);
        fireEvent.click(await screen.findByRole('button', { name: 'Check resale' }));
        expect(await screen.findByText(new RegExp(`Deriv resale offer: ${price} USD`))).toBeInTheDocument();
        expect(screen.getByText(/Profit\/loss at this offer/)).toHaveTextContent(profitLoss);
        expect(screen.getByRole('button', { name: `Sell for ${price} USD` })).toBeInTheDocument();
    }
);

it('keeps the original request after an ambiguous Start and an unsuccessful verification', async () => {
    request.mockImplementation(async (_path, options) => options?.method === 'POST'
        ? { ok: false, status: 503, data: null }
        : { ok: true, status: 200, data: { enabled: true, sessions: [] } });
    render(<Harness watch={false} />);
    await screen.findByRole('button', { name: 'Refresh' });

    fireEvent.click(screen.getByRole('button', { name: 'Submit fixture' }));
    const verify = await screen.findByRole('button', { name: 'Verify pending Start' });
    expect(screen.getByRole('status')).toHaveTextContent('Start unconfirmed');
    const original = sessionStorage.getItem(pendingRiseFallStart);

    request.mockImplementation(async (_path, options) => options?.method === 'POST'
        ? { ok: false, status: 401, data: null, error: 'Sign in to verify.' }
        : { ok: true, status: 200, data: { enabled: true, sessions: [] } });
    fireEvent.click(verify);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Sign in to verify.'));
    expect(sessionStorage.getItem(pendingRiseFallStart)).toBe(original);
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST').map(([, options]) => options?.body))
        .toEqual([JSON.parse(original!), JSON.parse(original!)]);
});

it('submits a new layer while the original Start is still in flight', async () => {
    const resolveStart = new Map<string, (result: Awaited<ReturnType<typeof premiumRequest>>) => void>();
    request.mockImplementation((_path, options) => options?.method === 'POST'
        ? new Promise(resolve => { resolveStart.set((options.body as RiseFallStart).request_id, resolve); })
        : Promise.resolve({ ok: true, status: 200, data: { enabled: true, sessions: [] } }));
    render(<Harness watch={false} />);
    await screen.findByRole('button', { name: 'Refresh' });

    fireEvent.click(screen.getByRole('button', { name: 'Submit fixture' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit another layer' }));
    expect([...resolveStart.keys()]).toEqual(['request-1', 'request-2']);

    await act(async () => resolveStart.get('request-2')?.({
        ok: true, status: 202, data: { id: second.id, server_owned: true },
    }));
    expect(sessionStorage.getItem(pendingRiseFallStart)).toContain('request-1');
    expect(sessionStorage.getItem(pendingRiseFallStart)).not.toContain('request-2');
    await act(async () => resolveStart.get('request-1')?.({ ok: false, status: 503, data: null }));
    expect(await screen.findByRole('button', { name: 'Verify pending Start' })).toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem(pendingRiseFallStart)!).request_id).toBe('request-1');
});

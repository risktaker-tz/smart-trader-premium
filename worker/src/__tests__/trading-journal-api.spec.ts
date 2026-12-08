/** @jest-environment node */
import { getUserFromRequest, serviceClient } from '../../../api/_premium_handlers/_prem.js';
import { handleTradingJournal } from '../trading-journal-api';

jest.mock('../../../api/_premium_handlers/_prem.js', () => ({
    getUserFromRequest: jest.fn(), serviceClient: jest.fn(), consumeRateLimit: () => ({ allowed: true }),
}));
const auth = getUserFromRequest as unknown as jest.Mock;
const service = serviceClient as unknown as jest.Mock;
const endpoint = 'https://dsmarttraders.com/premium/api/premium/trading-journal';
const query = (data: unknown[]) => {
    const b = { select: jest.fn(), eq: jest.fn(), not: jest.fn(), order: jest.fn(), limit: jest.fn(), in: jest.fn(),
        upsert: jest.fn(), or: jest.fn(), is: jest.fn(), like: jest.fn(), range: jest.fn(), delete: jest.fn(),
        then: (resolve: (r: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data, error: null }).then(resolve) };
    for (const action of ['select', 'eq', 'not', 'order', 'limit', 'in', 'or', 'upsert', 'is', 'like', 'range', 'delete'] as const) b[action].mockReturnValue(b);
    return b;
};
beforeEach(() => { auth.mockReset(); service.mockReset(); });

test('fences unauthenticated and cross-origin journal access and validates the cursor', async () => {
    expect((await handleTradingJournal(new Request(endpoint))).status).toBe(401);
    expect((await handleTradingJournal(new Request(endpoint, { headers: { Origin: 'https://external.invalid' } }))).status).toBe(403);
    auth.mockResolvedValue({ id: 'member-id' });
    expect((await handleTradingJournal(new Request(endpoint + '?before=bad&before_id=bad'))).status).toBe(400);
    expect(service).not.toHaveBeenCalled();
});

test('server reads are member scoped and browser sync cannot write another Deriv account', async () => {
    auth.mockResolvedValue({ id: 'member-id' });
    const history = query([]);
    const positions = query([]);
    const identities = query([{ account_id: 'VRTC12345' }]);
    const accounts = query([{ loginid: 'VRTC12345', is_virtual: true }]);
    service.mockReturnValue({
        rpc: jest.fn().mockResolvedValue({ data: true }),
        from: (table: string) => ({
            journal_entries: history, broker_contracts: positions, deriv_connections: accounts,
            premium_deriv_identity_accounts: identities,
        })[table],
    });
    expect((await handleTradingJournal(new Request(endpoint + '?user_id=foreign'))).status).toBe(200);
    expect(history.eq).toHaveBeenCalledWith('user_id', 'member-id');
    expect(positions.eq).toHaveBeenCalledWith('bot_sessions.user_id', 'member-id');
    const input = {
        account: 'VRTC12345', mode: 'demo', contractId: '1234', contractType: 'DIGITOVER', stake: 2, profit: 1,
        purchasedAt: '2026-01-01T10:00:00.000Z', settledAt: '2026-01-01T10:01:00.000Z', entry: '123.45', exit: '124.56',
    };
    const response = await handleTradingJournal(new Request(endpoint, { method: 'POST', body: JSON.stringify({
        trades: [input, { ...input, account: 'CR88888' }, { ...input, contractId: '5678', mode: 'real' }],
    }) }));
    expect(await response.json()).toEqual({ accepted: ['VRTC12345:1234'] });
    expect(identities.eq).toHaveBeenCalledWith('user_id', 'member-id');
    expect(history.upsert).toHaveBeenCalledWith([expect.objectContaining({
        user_id: 'member-id', loginid: 'VRTC12345', mode: 'supervised', broker_contract_id: '1234', profit: 1,
    })], { onConflict: 'id' });
});

test('bulk hides and restores private visibility preferences without editing trade records', async () => {
    auth.mockResolvedValue({ id: 'member-id' });
    const history = query([]);
    service.mockReturnValue({ rpc: jest.fn().mockResolvedValue({ data: true }), from: () => history });
    const trades = [{ account: 'VRTC12345', contractId: '1234' }, { account: 'VRTC12345', contractId: '1235' }];
    const post = (action: string) => handleTradingJournal(new Request(endpoint, {
        method: 'POST', body: JSON.stringify({ action, trades }),
    }));
    expect(await (await post('hide')).json()).toEqual({ accepted: ['VRTC12345:1234', 'VRTC12345:1235'] });
    const rows = history.upsert.mock.calls[0][0];
    expect(rows).toHaveLength(2);
    expect(rows.every((r: { broker_contract_id: unknown; user_id: string }) =>
        r.broker_contract_id === null && r.user_id === 'member-id')).toBe(true);
    expect((await post('restore')).status).toBe(200);
    expect(history.eq).toHaveBeenCalledWith('user_id', 'member-id');
    expect(history.is).toHaveBeenCalledWith('broker_contract_id', null);
    expect(history.like).toHaveBeenCalledWith('notes', 'premium-journal-hidden-v1:%');
});

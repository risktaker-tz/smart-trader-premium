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
    const b = { select: jest.fn(), eq: jest.fn(), gte: jest.fn(), lt: jest.fn(), not: jest.fn(), order: jest.fn(), limit: jest.fn(), in: jest.fn(),
        upsert: jest.fn(), or: jest.fn(), is: jest.fn(), like: jest.fn(), range: jest.fn(), delete: jest.fn(),
        then: (resolve: (r: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data, error: null }).then(resolve) };
    for (const action of ['select', 'eq', 'gte', 'lt', 'not', 'order', 'limit', 'in', 'or', 'upsert', 'is', 'like', 'range', 'delete'] as const) b[action].mockReturnValue(b);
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

const day = { from: '2026-03-08T05:00:00.000Z', until: '2026-03-09T04:00:00.000Z' };
const dayRequest = (range: Record<string, string>, cursor?: Record<string, string>) =>
    new Request(endpoint + '?' + new URLSearchParams({ ...range, ...cursor }));
const deleteDay = (rule: unknown) => new Request(endpoint, {
    method: 'POST', body: JSON.stringify({ action: 'delete_day', rule }),
});

test('day reads match both event times with half-open bounds and retain history cursor and verified open positions', async () => {
    auth.mockResolvedValue({ id: 'member-id' });
    const history = query([]);
    const accounts = query([]);
    const positions = query([]);
    const from = jest.fn((table: string) => ({ journal_entries: history, deriv_connections: accounts, broker_contracts: positions })[table]);
    service.mockReturnValue({ rpc: jest.fn().mockResolvedValue({ data: true }), from });
    const filter = `and(purchased_at.gte.${day.from},purchased_at.lt.${day.until}),and(settled_at.gte.${day.from},settled_at.lt.${day.until})`;
    expect(await (await handleTradingJournal(dayRequest(day))).json()).toEqual({ trades: [], next: null });
    expect(history.or).toHaveBeenCalledWith(filter);
    expect(history.eq).toHaveBeenCalledWith('user_id', 'member-id');
    expect(positions.eq).toHaveBeenCalledWith('user_id', 'member-id');
    expect(positions.eq).toHaveBeenCalledWith('bot_sessions.user_id', 'member-id');
    expect(positions.gte).toHaveBeenCalledWith('purchase_time', day.from);
    expect(positions.lt).toHaveBeenCalledWith('purchase_time', day.until);
    expect(positions.range).toHaveBeenCalledWith(0, 199);
    from.mockClear();
    const before = '2026-03-09T02:00:00.000Z', before_id = 'd679a4ca-0805-5a79-aaaa-118688d6a55c';
    expect((await handleTradingJournal(dayRequest(day, { before, before_id }))).status).toBe(200);
    expect(history.or).toHaveBeenLastCalledWith(`and(or(${filter}),or(created_at.lt.${before},and(created_at.eq.${before},id.lt.${before_id})))`);
    expect(from).not.toHaveBeenCalledWith('broker_contracts');
});

test('date filters and tombstone rules reject invalid or overly broad intervals and fields after membership check', async () => {
    auth.mockResolvedValue({ id: 'member-id' });
    const rpc = jest.fn().mockResolvedValue({ data: true });
    const from = jest.fn();
    service.mockReturnValue({ rpc, from });
    for (const range of [
        { from: day.from }, { ...day, from: '2026-02-30T05:00:00.000Z', until: '2026-03-03T05:00:00.000Z' },
        { ...day, until: '2026-03-10T04:00:00.000Z' }, { ...day, until: day.from },
        { ...day, until: '2026-03-09T04:00:00.000001Z' },
    ]) expect((await handleTradingJournal(dayRequest(range))).status).toBe(400);
    for (const rule of [
        { ...day, account: '', family: '', mode: 'all' }, { ...day, account: '', family: 'x'.repeat(101), mode: 'real' },
        { ...day, account: '', family: 'Untrusted\nFamily', mode: 'real' }, { ...day, family: 'Rise/Fall', mode: 'demo' },
    ]) expect((await handleTradingJournal(deleteDay(rule))).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: false });
    expect((await handleTradingJournal(deleteDay({}))).status).toBe(403);
    expect(from).not.toHaveBeenCalled();
});

test('day deletion writes deterministic owner-scoped metadata and is separate from hide and restore', async () => {
    auth.mockResolvedValue({ id: 'member-id' });
    const writes = query([]);
    const hide = query([{ notes: 'premium-journal-hidden-v1:VRTC12345:1234' }]);
    const history = query([]);
    const accounts = query([]);
    const positions = query([]);
    const from = jest.fn().mockReturnValue(writes);
    service.mockReturnValue({ rpc: jest.fn().mockResolvedValue({ data: true }), from });
    const rule = { from: '2026-11-01T04:00:00.000Z', until: '2026-11-02T05:00:00.000Z',
        account: 'VRTC12345', family: 'Opciones: Alza/Bajá', mode: 'demo' };
    expect(await (await handleTradingJournal(deleteDay({ ...rule, account: 'vrtc12345' }))).json()).toEqual({ deletedDay: rule });
    const marker = writes.upsert.mock.calls[0][0][0];
    expect(marker).toEqual(expect.objectContaining({
        user_id: 'member-id', broker_contract_id: null,
        notes: 'premium-journal-deleted-day-v1:' + JSON.stringify({ from: rule.from, until: rule.until, mode: rule.mode, account: rule.account, family: rule.family }),
    }));
    expect(writes.upsert).toHaveBeenCalledWith([marker], { onConflict: 'id', ignoreDuplicates: true });
    expect((await handleTradingJournal(deleteDay(rule))).status).toBe(200);
    expect(writes.upsert.mock.calls[1][0][0].id).toBe(marker.id);
    auth.mockResolvedValueOnce({ id: 'other-member' });
    expect((await handleTradingJournal(deleteDay(rule))).status).toBe(200);
    expect(writes.upsert.mock.calls[2][0][0]).toEqual(expect.objectContaining({ user_id: 'other-member' }));
    expect(writes.upsert.mock.calls[2][0][0].id).not.toBe(marker.id);
    expect(from.mock.calls.every(([table]) => table === 'journal_entries')).toBe(true);
    const deleted = query([{ notes: marker.notes }, { notes: 'premium-journal-deleted-day-v1:{"invalid":true}' }]);
    from.mockReset().mockReturnValueOnce(history).mockReturnValueOnce(accounts).mockReturnValueOnce(positions)
        .mockReturnValueOnce(hide).mockReturnValueOnce(deleted);
    expect(await (await handleTradingJournal(new Request(endpoint))).json()).toEqual({
        trades: [], hidden: ['VRTC12345:1234'], deletedDays: [rule], next: null,
    });
    expect(deleted.eq).toHaveBeenCalledWith('user_id', 'member-id');
    expect(deleted.is).toHaveBeenCalledWith('broker_contract_id', null);
    expect(deleted.like).toHaveBeenCalledWith('notes', 'premium-journal-deleted-day-v1:%');
    from.mockReturnValue(writes);
    expect((await handleTradingJournal(new Request(endpoint, { method: 'POST', body: JSON.stringify({
        action: 'restore', trades: [{ account: rule.account, contractId: '1234' }],
    }) }))).status).toBe(200);
    expect(writes.like).toHaveBeenCalledWith('notes', 'premium-journal-hidden-v1:%');
    expect(writes.in.mock.calls[0][1]).not.toContain(marker.id);
});

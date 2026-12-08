jest.mock('../_premium_handlers/_prem', () => ({
    consumeRateLimit: jest.fn(() => ({ allowed: true })),
    getBearerToken: jest.fn(() => 'authenticated-admin-token'),
    getUserFromRequest: jest.fn(),
    isAdminSession: jest.fn(),
    prepareCors: jest.fn(() => ({ handled: false })),
    readJsonBody: jest.fn(async req => req.body),
    sendJson: jest.fn((res, status, body) => Object.assign(res, { status, body })),
    serviceClient: jest.fn(),
}), { virtual: true });
jest.mock('../_premium_handlers/_signal_lab_market_catalog', () => ({
    getSignalLabMarkets: jest.fn(), getSignalLabContracts: jest.fn(),
}));

const auth = require('../_premium_handlers/_prem');
const { getSignalLabMarkets, getSignalLabContracts } = require('../_premium_handlers/_signal_lab_market_catalog');
const { DRAFT_DEFAULTS } = require('../_premium_handlers/_signal_lab_settings');
const handler = require('../_premium_handlers/signal-lab');
const { suggestSignalLabSchedule } = require('../_premium_handlers/_signal_lab_schedule');
const run = async (method, body) => {
    const res = {};
    await handler({ method, body, url: '/premium/api/premium/signal-lab' }, res);
    return res;
};
const makeQuery = (data = []) => {
    const q = {};
    for (const method of ['select', 'eq', 'gt', 'lte', 'is', 'not', 'order', 'update']) q[method] = jest.fn(() => q);
    q.range = jest.fn(async () => ({ data }));
    q.maybeSingle = jest.fn(async () => ({ data }));
    return q;
};

beforeEach(() => {
    jest.clearAllMocks();
    auth.getUserFromRequest.mockResolvedValue(null);
    auth.isAdminSession.mockResolvedValue(false);
});

test('anonymous feed and admin routes never touch data or the broker catalog', async () => {
    const client = { rpc: jest.fn(), from: jest.fn() };
    auth.serviceClient.mockReturnValue(client);
    expect((await run('GET')).status).toBe(401);
    expect((await run('POST', { action: 'catalog' })).status).toBe(401);
    expect(client.rpc).not.toHaveBeenCalled();
    expect(client.from).not.toHaveBeenCalled();
    expect(getSignalLabMarkets).not.toHaveBeenCalled();
    expect(getSignalLabContracts).not.toHaveBeenCalled();
});

test('feed filters against closing time and excludes administrative columns', async () => {
    const query = makeQuery([{ id: 'safe-record' }]);
    const client = { rpc: jest.fn(async () => ({ data: true })), from: jest.fn(() => query) };
    auth.getUserFromRequest.mockResolvedValue({ id: 'member' });
    auth.serviceClient.mockReturnValue(client);
    const response = await run('GET');
    expect(response.status).toBe(200);
    expect(response.body.signals).toEqual([{ id: 'safe-record' }]);
    expect(client.rpc).toHaveBeenCalledWith('fn_has_active_subscription', { p_user_id: 'member' });
    expect(query.gt).toHaveBeenCalledWith('closes_at', expect.any(String));
    expect(query.select.mock.calls[0][0]).not.toMatch(/created_by|updated_by/);
});

test('publishes only supported market durations in either direction under the verified admin identity', async () => {
    const query = makeQuery({ username: 'verified-owner' });
    const client = { from: jest.fn(table => { if (table === 'app_settings') throw new Error('Signal Lab has its own minimum'); return query; }),
        rpc: jest.fn(async () => ({ data: { id: 'signal', created_by: 'private' } })) };
    auth.serviceClient.mockReturnValue(client);
    auth.isAdminSession.mockResolvedValue(true);
    getSignalLabContracts.mockResolvedValue({
        families: ['CALL', 'PUT'].map(contract_type => ({ contract_type, duration_ranges: [{ duration_unit: 'm', min: 5, max: contract_type === 'PUT' ? 20 : 60 }] })),
    });
    getSignalLabMarkets.mockResolvedValue({ markets: [{ symbol: 'frxEURUSD', label: 'EUR/USD' }] });
    const args = {
        request_id: '01234567-89ab-4cde-8012-3456789abcde', market_symbol: 'frxEURUSD', contract_family: 'rise_fall',
        direction: 'CALL', duration_value: 15, duration_unit: 'm', suggested_settings: DRAFT_DEFAULTS,
        ...suggestSignalLabSchedule({ duration: 15, unit: 'm', nowMs: Date.now() }), admin_id: 'supplied-by-client',
    };
    expect(await run('POST', { action: 'publish', args })).toEqual({ status: 201, body: { signal: { id: 'signal' } } });
    expect(query.is).toHaveBeenCalledWith('revoked_at', null);
    expect(getSignalLabContracts).toHaveBeenCalledWith('frxEURUSD', { allowRecentVerifiedFallback: true });
    expect(client.rpc).toHaveBeenCalledWith('fn_publish_premium_signal_lab', expect.objectContaining({
        p_admin_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        p_request_id: args.request_id,
        p_payload: expect.objectContaining({ market_symbol: 'frxEURUSD', duration_seconds: 900, direction: 'CALL' }),
    }));
    const unsupported = { ...args, duration_value: 30, ...suggestSignalLabSchedule({ duration: 30, unit: 'm', nowMs: Date.now() }) };
    expect((await run('POST', { action: 'publish', args: unsupported })).status).toBe(400);
    const fiveMinutes = { ...args, duration_value: 5, ...suggestSignalLabSchedule({ duration: 5, unit: 'm', nowMs: Date.now() }) };
    expect((await run('POST', { action: 'publish', args: fiveMinutes })).status).toBe(201);
    expect(client.rpc).toHaveBeenLastCalledWith('fn_publish_premium_signal_lab', expect.objectContaining({
        p_payload: expect.objectContaining({ duration_seconds: 300, duration_value: 5 }),
    }));
    const belowMinimum = await run('POST', { action: 'publish', args: { ...args, duration_value: 4 } });
    expect(belowMinimum.status).toBe(400);
    expect(belowMinimum.body.error).toMatch(/at least 5 minutes/);
    expect(client.rpc).toHaveBeenCalledTimes(2);
    getSignalLabContracts.mockRejectedValueOnce(Object.assign(new Error('provider cooldown'), { statusCode: 429, retryAfterSeconds: 45 }));
    const limited = await run('POST', { action: 'publish', args });
    expect(limited.body).toMatchObject({ error: /No signal was published.*retry in 45 seconds/, retry_after_seconds: 45 });
    expect(limited.status).toBe(429);
    expect(client.rpc).toHaveBeenCalledTimes(2);
});

test('temporary catalog unavailability still opens an editable admin draft', async () => {
    auth.isAdminSession.mockResolvedValue(true);
    auth.serviceClient.mockReturnValue({ from: () => makeQuery({ username: 'verified-owner' }) });
    getSignalLabMarkets.mockResolvedValue({ markets: [], market_list_refreshing: true, retry_after_seconds: 30 });
    const response = await run('POST', { action: 'catalog' });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ markets: [], market_list_refreshing: true, draft_defaults: DRAFT_DEFAULTS });
});

test('lists published, expired and archived cards in separate pages', async () => {
    auth.isAdminSession.mockResolvedValue(true);
    const active = makeQuery([{ id: 'published' }]);
    const expired = makeQuery([{ id: 'historic' }]);
    const archived = makeQuery([{ id: 'preserved' }]);
    const from = jest.fn().mockReturnValueOnce(makeQuery({ username: 'verified-owner' })).mockReturnValueOnce(active).mockReturnValueOnce(expired).mockReturnValueOnce(archived);
    auth.serviceClient.mockReturnValue({ from });
    const result = await run('POST', { action: 'list_sections', args: { published_page: 1, expired_page: 2, archived_page: 3 } });
    expect(result.body).toMatchObject({ published: { signals: [{ id: 'published' }] }, expired: { signals: [{ id: 'historic' }] }, archived: { signals: [{ id: 'preserved' }] } });
    expect(active.gt).toHaveBeenCalledWith('closes_at', expect.any(String));
    expect(expired.lte).toHaveBeenCalledWith('closes_at', expect.any(String));
    expect(active.is).toHaveBeenCalledWith('archived_at', null);
    expect(expired.is).toHaveBeenCalledWith('archived_at', null);
    expect(active.range).toHaveBeenCalledWith(30, 60);
    expect(expired.range).toHaveBeenCalledWith(60, 90);
    expect(archived.not).toHaveBeenCalledWith('archived_at', 'is', null);
    expect(archived.range).toHaveBeenCalledWith(90, 120);
});

test('archive is admin-only, only writes an archive timestamp for expired rows, and permits replay', async () => {
    const id = '01234567-89ab-4cde-8012-3456789abcde';
    const args = { action: 'archive', args: { id } };
    const update = makeQuery({ id });
    const owner = makeQuery({ username: 'verified-owner' });
    const from = jest.fn(table => table === 'admin_sessions' ? owner : update);
    auth.serviceClient.mockReturnValue({ from });
    expect((await run('POST', args)).status).toBe(401);
    expect(from).not.toHaveBeenCalled();
    auth.isAdminSession.mockResolvedValue(true);
    expect(await run('POST', args)).toMatchObject({ status: 200, body: { archived: true } });
    expect(update.update).toHaveBeenCalledWith({ archived_at: expect.any(String) });
    expect(update.lte).toHaveBeenCalledWith('closes_at', expect.any(String));
    update.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { archived_at: null } });
    expect((await run('POST', args)).status).toBe(409);
    update.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { archived_at: '2026-12-06T00:00:00Z' } });
    expect(await run('POST', args)).toMatchObject({ status: 200, body: { archived: true } });
});

test('delete requires admin approval plus explicit confirmation and respects the database expiry check', async () => {
    const id = '01234567-89ab-4cde-8012-3456789abcde';
    const request = { action: 'delete_expired', args: { id, confirmed: true } };
    const rpc = jest.fn().mockResolvedValue({ data: 'deleted' });
    auth.serviceClient.mockReturnValue({ from: () => makeQuery({ username: 'verified-owner' }), rpc });
    expect((await run('POST', request)).status).toBe(401);
    auth.isAdminSession.mockResolvedValue(true);
    expect((await run('POST', { ...request, args: { id } })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: 'not_expired' }).mockResolvedValueOnce({ data: 'not_found' });
    expect((await run('POST', request)).status).toBe(409);
    expect((await run('POST', request)).status).toBe(404);
    expect(await run('POST', request)).toEqual({ status: 200, body: { deleted: true } });
    expect(rpc).toHaveBeenCalledWith('fn_delete_expired_premium_signal_lab', { p_signal_id: id });
});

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
jest.mock('../_premium_handlers/_signal_catalog', () => ({ getSignalCatalog: jest.fn() }), { virtual: true });

const auth = require('../_premium_handlers/_prem');
const { getSignalCatalog } = require('../_premium_handlers/_signal_catalog');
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
    for (const method of ['select', 'eq', 'gt', 'is', 'order']) q[method] = jest.fn(() => q);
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
    expect(getSignalCatalog).not.toHaveBeenCalled();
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
    const client = { from: jest.fn(table => table === 'app_settings' ? makeQuery({ value: '900' }) : query),
        rpc: jest.fn(async () => ({ data: { id: 'signal', created_by: 'private' } })) };
    auth.serviceClient.mockReturnValue(client);
    auth.isAdminSession.mockResolvedValue(true);
    getSignalCatalog.mockImplementation(async symbol => symbol ? {
        families: ['CALL', 'PUT'].map(contract_type => ({ contract_type, duration_ranges: [{ duration_unit: 'm', min: 5, max: contract_type === 'PUT' ? 20 : 60 }] })),
    } : { markets: [{ symbol: 'frxEURUSD', label: 'EUR/USD' }] });
    const args = {
        request_id: '01234567-89ab-4cde-8012-3456789abcde', market_symbol: 'frxEURUSD', contract_family: 'rise_fall',
        direction: 'CALL', duration_value: 15, duration_unit: 'm', suggested_settings: DRAFT_DEFAULTS,
        ...suggestSignalLabSchedule({ duration: 15, unit: 'm', nowMs: Date.now() }), admin_id: 'supplied-by-client',
    };
    expect(await run('POST', { action: 'publish', args })).toEqual({ status: 201, body: { signal: { id: 'signal' } } });
    expect(query.is).toHaveBeenCalledWith('revoked_at', null);
    expect(client.rpc).toHaveBeenCalledWith('fn_publish_premium_signal_lab', expect.objectContaining({
        p_admin_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        p_request_id: args.request_id,
        p_payload: expect.objectContaining({ market_symbol: 'frxEURUSD', duration_seconds: 900, direction: 'CALL' }),
    }));
    const unsupported = { ...args, duration_value: 30, ...suggestSignalLabSchedule({ duration: 30, unit: 'm', nowMs: Date.now() }) };
    expect((await run('POST', { action: 'publish', args: unsupported })).status).toBe(400);
    const tooShort = { ...args, duration_value: 5, ...suggestSignalLabSchedule({ duration: 5, unit: 'm', nowMs: Date.now() }) };
    const belowMinimum = await run('POST', { action: 'publish', args: tooShort });
    expect(belowMinimum.status).toBe(400);
    expect(belowMinimum.body.error).toMatch(/autonomous minimum/);
    expect(client.rpc).toHaveBeenCalledTimes(1);
});

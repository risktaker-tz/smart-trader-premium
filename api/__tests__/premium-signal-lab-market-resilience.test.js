jest.mock('../_premium_handlers/_deriv', () => ({ openDerivSocket: jest.fn(), sendDeriv: jest.fn() }), { virtual: true });
jest.mock('../../src/utils/premium/signal-catalog-data', () => ({
    readSignalMarkets: response => ({ markets: response.active_symbols.map(row => ({ symbol: row.underlying_symbol ?? row.symbol })) }),
    readSignalContractFamilies: response => ({ families: response.contracts_for.available }),
    SYMBOL_PATTERN: /^[A-Za-z0-9_]{2,40}$/,
}), { virtual: true });

const timeout = () => Object.assign(new Error('provider throttle'), { brokerRateLimited: true, retryAtMs: Date.now() + 60_000 });
const existingResponse = globalThis.Response;
const existingCache = globalThis.caches;
let records;
let broker;
let catalog;
beforeEach(() => {
    jest.resetModules();
    records = new Map();
    globalThis.Response = { json: value => ({ json: async () => value }) };
    globalThis.caches = { default: { match: async key => records.get(key), put: async (key, value) => records.set(key, value) } };
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T00:00:00Z'));
    broker = require('../_premium_handlers/_deriv');
    broker.openDerivSocket.mockResolvedValue({ close: jest.fn() });
    catalog = require('../_premium_handlers/_signal_lab_market_catalog');
});
afterEach(() => {
    jest.restoreAllMocks();
    globalThis.Response = existingResponse;
    globalThis.caches = existingCache;
});

test('a cold picker opens from the verified snapshot while a shared background refresh is throttled', async () => {
    broker.openDerivSocket.mockRejectedValue(timeout());
    const background = jest.fn();
    const [first, second] = await Promise.all([catalog.getSignalLabMarkets({ background }), catalog.getSignalLabMarkets({ background })]);
    expect(first.markets.length).toBeGreaterThan(50);
    expect(second).toEqual(first);
    await Promise.all(background.mock.calls.map(([work]) => work));
    expect(broker.openDerivSocket).toHaveBeenCalledTimes(1);
    await expect(catalog.getSignalLabMarkets({ background })).resolves.toEqual(first);
    await Promise.all(background.mock.calls.map(([work]) => work));
    expect(broker.openDerivSocket).toHaveBeenCalledTimes(1);
});

test('an edge-cached successful response survives a cold isolate; stale contracts cannot authorize publishing', async () => {
    broker.sendDeriv.mockImplementation(async (_socket, req) => req.active_symbols
        ? { active_symbols: [{ underlying_symbol: 'R_100' }] }
        : { contracts_for: { available: [{ contract_type: 'CALL' }, { contract_type: 'PUT' }] } });
    await expect(catalog.getSignalLabMarkets()).resolves.toEqual({ markets: [{ symbol: 'R_100' }] });
    await expect(catalog.getSignalLabContracts('R_100')).resolves.toMatchObject({ families: expect.any(Array) });
    jest.resetModules();
    const cold = require('../_premium_handlers/_signal_lab_market_catalog');
    const coldBroker = require('../_premium_handlers/_deriv');
    coldBroker.openDerivSocket.mockRejectedValue(timeout());
    await expect(cold.getSignalLabMarkets()).resolves.toEqual({ markets: [{ symbol: 'R_100' }] });
    await expect(cold.getSignalLabContracts('R_100')).resolves.toMatchObject({ families: expect.any(Array) });
    expect(coldBroker.openDerivSocket).not.toHaveBeenCalled();
    Date.now.mockReturnValue(Date.parse('2026-12-07T00:06:00Z'));
    await expect(cold.getSignalLabContracts('R_100')).rejects.toMatchObject({ statusCode: 429, retryAfterSeconds: expect.any(Number) });
    expect(coldBroker.openDerivSocket).toHaveBeenCalledTimes(1);
});

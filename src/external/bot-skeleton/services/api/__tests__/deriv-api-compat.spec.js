import DerivV1CompatibilityClient from '../deriv-api-compat';
import { createCopyPurchaseRouter } from '@/services/copy-purchase-router';
jest.mock('@/services/copy-purchase-router', () => ({ createCopyPurchaseRouter: jest.fn(() => null) }));

const createClient = () => {
    const client = Object.create(DerivV1CompatibilityClient.prototype);
    client.sendRaw = jest.fn();
    client.buyFromParametersLegacy = jest.fn();
    return client;
};

const request = {
    buy: '1',
    price: 1,
    parameters: {
        amount: 1,
        basis: 'stake',
        contract_type: 'CALL',
        currency: 'USD',
        duration: 1,
        duration_unit: 't',
        underlying_symbol: 'R_10',
    },
};

describe('Deriv parameter purchase routing', () => {
    it('sends a quoted Trading Lab buy directly even while the shared copy router never resolves', async () => {
        const client = createClient();
        client.accountId = 'VRTC123456';
        client.token = 'fixture-token';
        client.socket = { readyState: 1 };
        client.tradeAuthorization = { accountId: client.accountId, token: client.token, socket: client.socket };
        client.copyPurchaseRouter = jest.fn(() => new Promise(() => undefined));
        client.sendRaw.mockResolvedValue({ buy: { contract_id: 123 } });
        expect((await client.sendLabPurchase({ buy: 'quoted-id', price: 0.35 })).buy.contract_id).toBe(123);
        expect(client.sendRaw).toHaveBeenCalledTimes(1);
        expect(client.copyPurchaseRouter).not.toHaveBeenCalled();
    });
    it('rejects a Lab buy if the socket belongs to the previous account', async () => {
        const client = createClient();
        client.accountId = 'DOT123456';
        client.token = 'fixture-token';
        client.socket = { readyState: 1 };
        client.tradeAuthorization = { accountId: 'VRTC123456', token: client.token, socket: client.socket };

        const result = await client.sendLabPurchase({ buy: 'quoted-id', price: 0.35 });
        expect(result.error.code).toBe('DerivReconnectRequired');
        expect(client.sendRaw).not.toHaveBeenCalled();
    });

    it('rebinds shared routing and discards old proposals when the active account changes on a reused client', async () => {
        const client = createClient();
        const oldRouter = jest.fn();
        const newRouter = jest.fn(async () => null);
        client.copyPurchaseRouter = oldRouter;
        client.copyPurchaseRouterIdentity = { token: 'old-auth', accountId: 'OLDACCOUNT' };
        client.token = 'new-auth'; client.accountId = 'NEWACCOUNT';
        client.copyProposalParameters = new Map([['old-proposal', request.parameters]]);
        client.copyProposalSubscriptions = new Map([['old-stream', request.parameters]]);
        createCopyPurchaseRouter.mockReturnValueOnce(newRouter);
        client.buyFromParameters = jest.fn(async () => ({ buy: { contract_id: 123 } }));
        await client.send(request);
        expect(createCopyPurchaseRouter).toHaveBeenCalledWith('new-auth', 'NEWACCOUNT');
        expect(oldRouter).not.toHaveBeenCalled();
        expect(newRouter).toHaveBeenCalledWith(request.parameters);
        expect(client.copyProposalParameters.size).toBe(0);
        expect(client.copyProposalSubscriptions.size).toBe(0);
    });

    it('routes sharing-enabled parameter buys once without a WebSocket fallback', async () => {
        const client = createClient();
        client.messageListeners = new Set();
        client.connectionListeners = { message: new Set() };
        const onMessage = jest.fn();
        client.messageListeners.add(onMessage);
        client.copyPurchaseRouter = jest.fn(async () => ({ copy_shared: true, buy: { contract_id: 123, transaction_id: 456 } }));
        const response = await client.send(request);
        expect(response.buy.contract_id).toBe(123);
        expect(client.copyPurchaseRouter).toHaveBeenCalledTimes(1);
        expect(client.sendRaw).not.toHaveBeenCalled();
        expect(onMessage).toHaveBeenCalledTimes(1);
        expect(onMessage.mock.calls[0][0].data).toMatchObject({ buy: { contract_id: 123 }, echo_req: request });
    });

    it('retains the exact ordinary buy path when sharing is off', async () => {
        const client = createClient();
        client.copyPurchaseRouter = jest.fn(async () => null);
        client.buyFromParameters = jest.fn(async () => ({ buy: { contract_id: 123 } }));
        await client.send(request);
        expect(client.buyFromParameters).toHaveBeenCalledWith(request);
        expect(client.sendRaw).not.toHaveBeenCalled();
    });

    it('does not retry shared uncertainty through an independent WebSocket buy', async () => {
        const client = createClient();
        client.copyPurchaseRouter = jest.fn(async () => { throw new Error('uncertain'); });
        await expect(client.send(request)).rejects.toMatchObject({ error: { code: 'SharedPurchaseUncertain', message: 'uncertain' } });
        expect(client.sendRaw).not.toHaveBeenCalled();
    });

    it('preserves an accepted shared receipt even if a UI listener throws', async () => {
        const client = createClient();
        client.copyPurchaseRouter = jest.fn(async () => ({ buy: { contract_id: 123 } }));
        client.emitMessage = jest.fn(() => { throw new Error('UI listener failed'); });
        expect((await client.send(request)).buy.contract_id).toBe(123);
        expect(client.sendRaw).not.toHaveBeenCalled();
    });

    it('captures proposal and streaming replacement parameters for proposal-ID buys', async () => {
        const client = createClient();
        client.copyPurchaseRouter = jest.fn(async () => ({ buy: { contract_id: 123 } }));
        const proposal = { proposal: 1, subscribe: 1, req_id: 99, ...request.parameters };
        client.sendRaw.mockResolvedValue({ proposal: { id: 'first' }, subscription: { id: 'stream' } });
        await client.send(proposal);
        client.rememberCopyProposal({ proposal: { id: 'next' }, subscription: { id: 'stream' } });
        await client.send({ buy: 'next', price: 1 });
        expect(client.copyPurchaseRouter).toHaveBeenCalledWith(request.parameters);
        expect(client.sendRaw).toHaveBeenCalledTimes(1);
    });

    it('bounds proposal history without adding subscriptions or workers', () => {
        const client = createClient();
        for (let i = 0; i < 600; i++) client.rememberCopyProposal({ proposal: { id: String(i) }, subscription: { id: String(i) } }, { proposal: 1, ...request.parameters });
        expect(client.copyProposalParameters.size).toBe(512);
        expect(client.copyProposalSubscriptions.size).toBe(64);
        expect(client.sendRaw).not.toHaveBeenCalled();
    });

    it('drops empty transport frames before notifying message subscribers', () => {
        const client = createClient();
        client.messageListeners = new Set();
        client.connectionListeners = { message: new Set() };
        const listener = jest.fn();
        client.messageListeners.add(listener);

        client.emitMessage(undefined);
        client.emitMessage(null);

        expect(listener).not.toHaveBeenCalled();
    });

    it('buys directly with one WebSocket request', async () => {
        const client = createClient();
        client.sendRaw.mockResolvedValue({
            buy: {
                buy_price: 1,
                contract_id: 'contract-1',
                transaction_id: 'transaction-1',
            },
        });

        const response = await client.buyFromParameters(request);

        expect(client.sendRaw).toHaveBeenCalledTimes(1);
        expect(client.sendRaw).toHaveBeenCalledWith(request);
        expect(response.buy.transaction_id).toBe('transaction-1');
        expect(response.echo_req).toBe(request);
    });

    it('does not retry an authorization or rate-limit failure through another purchase path', async () => {
        const client = createClient();
        client.sendRaw.mockResolvedValue({
            error: { code: 'RateLimit', message: 'Rate limit reached.' },
        });

        await expect(client.buyFromParameters(request)).rejects.toEqual(
            expect.objectContaining({ error: expect.objectContaining({ code: 'RateLimit' }) })
        );

        expect(client.sendRaw).toHaveBeenCalledTimes(1);
        expect(client.buyFromParametersLegacy).not.toHaveBeenCalled();
    });

    it('does not retry an ambiguous response that could hide a completed purchase', async () => {
        const client = createClient();
        client.sendRaw.mockResolvedValue({});

        await expect(client.buyFromParameters(request)).rejects.toEqual(
            expect.objectContaining({ error: expect.objectContaining({ code: 'WrongResponse' }) })
        );

        expect(client.sendRaw).toHaveBeenCalledTimes(1);
        expect(client.buyFromParametersLegacy).not.toHaveBeenCalled();
    });

    it('retains the proposal flow only when direct buying is explicitly unsupported', async () => {
        const client = createClient();
        client.sendRaw
            .mockResolvedValueOnce({
                error: { code: 'NotSupported', message: 'Direct buy parameters are not supported.' },
            })
            .mockResolvedValueOnce({ proposal: { ask_price: 1, id: 'proposal-1' } })
            .mockResolvedValueOnce({
                buy: {
                    buy_price: 1,
                    contract_id: 'contract-1',
                    transaction_id: 'transaction-1',
                },
            });

        const response = await client.buyFromParameters(request);

        expect(client.sendRaw).toHaveBeenCalledTimes(3);
        expect(client.sendRaw.mock.calls[1][0]).toEqual(
            expect.objectContaining({ proposal: 1, underlying_symbol: 'R_10' })
        );
        expect(client.sendRaw.mock.calls[2][0]).toEqual({ buy: 'proposal-1', price: 1 });
        expect(response.buy.transaction_id).toBe('transaction-1');
    });
});

describe('trading_times shape restoration (chart load fix)', () => {
    // The V1 endpoint omits `events` on symbols with no special events.
    // The chart library maps over `events` unconditionally, so the exact
    // production response shape must come out of send() parser-ready.
    const V1_SHAPE_RESPONSE = () => ({
        echo_req: { trading_times: '2026-10-13' },
        msg_type: 'trading_times',
        req_id: 2,
        trading_times: {
            markets: [
                {
                    name: 'Synthetic Indices',
                    submarkets: [
                        {
                            name: 'Continuous Indices',
                            symbols: [
                                {
                                    name: 'Volatility 10 (1s) Index',
                                    underlying_symbol: '1HZ10V',
                                    times: { open: ['00:00:00'], close: ['23:59:59'], settlement: '23:59:59' },
                                    trading_days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
                                    // events intentionally omitted — the V1 gap
                                },
                                {
                                    name: 'Event Symbol',
                                    symbol: 'EVT',
                                    events: [{ dates: '2026-10-13', descrip: 'Closes early (at 13:00)' }],
                                    times: { open: ['00:00:00'], close: ['23:59:59'] },
                                    trading_days: ['Mon'],
                                },
                                {
                                    name: 'Malformed Event Symbol',
                                    symbol: 'BAD',
                                    events: [null, { descrip: 'no dates' }, { dates: '2026-10-13' }],
                                    times: { open: ['00:00:00'], close: ['23:59:59'] },
                                    trading_days: ['Mon'],
                                },
                            ],
                        },
                    ],
                },
            ],
        },
    });

    it('fills parser-critical arrays on the raw socket message path', () => {
        const client = createClient();
        client.messageListeners = new Set();
        client.connectionListeners = { message: new Set() };
        const listener = jest.fn();
        client.messageListeners.add(listener);

        client.emitMessage(V1_SHAPE_RESPONSE());

        const symbol = listener.mock.calls[0][0].data.trading_times.markets[0].submarkets[0].symbols[0];
        expect(Array.isArray(symbol.events)).toBe(true);
    });

    it('keeps every market open-flag safe when submarkets or symbols are absent', () => {
        const client = createClient();
        client.messageListeners = new Set();
        client.connectionListeners = { message: new Set() };
        const listener = jest.fn();
        client.messageListeners.add(listener);

        client.emitMessage({
            trading_times: { markets: [{ name: 'Empty' }, { name: 'With Holes', submarkets: [null] }] },
        });

        const trading_times = listener.mock.calls[0][0].data.trading_times;
        expect(trading_times.markets[0].submarkets).toEqual([]);
        expect(trading_times.markets[1].submarkets[0]).toBeNull();
    });
});

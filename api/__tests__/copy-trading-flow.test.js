/* eslint-disable @typescript-eslint/no-require-imports */
const mockCreateClient = jest.fn();
const mockAuthorizeDerivToken = jest.fn();
const mockListDerivAccountsForToken = jest.fn();
const mockShouldReconcile = jest.fn();
const mockReconcileJournal = jest.fn();
const mockSpotState = { missing: false };
let mockBody = {};

jest.mock('@supabase/supabase-js', () => ({ createClient: (...args) => mockCreateClient(...args) }));
jest.mock('../_copy_journal', () => ({
    shouldReconcile: (...args) => mockShouldReconcile(...args),
    reconcileJournal: (...args) => mockReconcileJournal(...args),
    // Mirror of the real optional-column helpers (same detection semantics).
    isMissingSpotColumnError: error =>
        Boolean(
            error
                && ['42703', 'PGRST204'].includes(String(error.code || ''))
                && (String(error.message || '').includes('entry_spot')
                    || String(error.message || '').includes('exit_spot'))
        ),
    markSpotColumnsMissing: () => {
        mockSpotState.missing = true;
    },
    spotColumnsUsable: () => !mockSpotState.missing,
}));
jest.mock('../_security', () => ({
    authorizeDerivToken: (...args) => mockAuthorizeDerivToken(...args),
    consumeRateLimit: () => ({ allowed: true, remaining: 100, retryAfterSeconds: 1 }),
    getBearerToken: () => 'signed-in-account-token',
    listDerivAccountsForToken: (...args) => mockListDerivAccountsForToken(...args),
    normalizeDerivLoginid: value => String(value || '').trim().toUpperCase(),
    prepareCors: () => ({ handled: false, allowed: true }),
    readJsonBody: async () => mockBody,
    sendJson: (response, statusCode, payload) => {
        response.statusCode = statusCode;
        response.payload = payload;
        return payload;
    },
}));

const createSupabase = results => {
    const calls = [];
    const queue = [...results];
    const from = jest.fn(table => {
        const state = { table, operation: 'select', filters: [] };
        let consumed;
        const consume = () => {
            if (!consumed) {
                calls.push(state);
                consumed = Promise.resolve(queue.shift() || { data: null, error: null });
            }
            return consumed;
        };
        const builder = {
            select: columns => {
                state.columns = columns;
                return builder;
            },
            insert: payload => {
                state.operation = 'insert';
                state.payload = payload;
                return builder;
            },
            upsert: (payload, options) => {
                state.operation = 'upsert';
                state.payload = payload;
                state.options = options;
                return builder;
            },
            update: payload => {
                state.operation = 'update';
                state.payload = payload;
                return builder;
            },
            delete: () => {
                state.operation = 'delete';
                return builder;
            },
            eq: (column, value) => {
                state.filters.push(['eq', column, value]);
                return builder;
            },
            neq: (column, value) => {
                state.filters.push(['neq', column, value]);
                return builder;
            },
            gt: (column, value) => {
                state.filters.push(['gt', column, value]);
                return builder;
            },
            gte: (column, value) => {
                state.filters.push(['gte', column, value]);
                return builder;
            },
            in: (column, value) => {
                state.filters.push(['in', column, value]);
                return builder;
            },
            order: () => builder,
            limit: () => builder,
            range: (from, to) => {
                state.filters.push(['range', from, to]);
                return builder;
            },
            single: consume,
            maybeSingle: consume,
            then: (resolve, reject) => consume().then(resolve, reject),
        };
        return builder;
    });
    // supabase.rpc is a CLIENT-level method (not a query builder method).
    const rpc = jest.fn((name, args) => {
        calls.push({ table: 'rpc', operation: 'rpc', rpc: { name, args } });
        return Promise.resolve(queue.shift() || { data: null, error: null });
    });
    return { client: { from, rpc }, calls, remaining: () => queue.length };
};

describe('copy trading endpoint flow', () => {
    let handler;
    const originalFetch = global.fetch;

    beforeAll(() => {
        process.env.SUPABASE_URL = 'https://example.supabase.co';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
        process.env.COPY_TRADING_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
        handler = require('../copy-trading');
    });

    beforeEach(() => {
        jest.clearAllMocks();
        mockSpotState.missing = false;
        global.fetch = jest.fn();
        handler.__test.__resetExecuteAuthCacheForTest();
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRTRADER1', account_type: 'real', currency: 'USD' });
        mockShouldReconcile.mockReturnValue(false);
        mockReconcileJournal.mockResolvedValue({ settled: 0, pending: 0 });
    });

    afterAll(() => {
        global.fetch = originalFetch;
    });

    const invoke = async (body, results) => {
        mockBody = { loginid: 'CRTRADER1', ...body };
        const supabase = createSupabase(results);
        mockCreateClient.mockReturnValue(supabase.client);
        const response = { setHeader: jest.fn(), end: jest.fn() };
        await handler({ method: 'POST', headers: {} }, response);
        expect(supabase.remaining()).toBe(0);
        return { response, calls: supabase.calls };
    };

    it('returns only safe credential metadata in a trader overview', async () => {
        const credential = {
            id: 'credential-1',
            copier_loginid: 'CRFOLLOW1',
            copier_account_type: 'real',
            copier_currency: 'USD',
            encrypted_token: 'hidden',
            token_iv: 'hidden',
            token_tag: 'hidden',
            is_enabled: true,
        };
        const { response } = await invoke(
            { action: 'overview' },
            [
                { data: { id: 'profile-1', public_code: 'TRADER01', display_name: 'Trader', is_enabled: true } },
                { data: [] },
                { data: [] },
                { data: [credential] },
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.copier_credentials[0]).not.toHaveProperty('encrypted_token');
        // Private execution credentials never belong in public overviews.
        expect(response.payload).not.toHaveProperty('execution_token');
    });

    it('never returns revoked relationships in the active copier list', async () => {
        const { response } = await invoke(
            { action: 'overview' },
            [
                { data: null },
                {
                    data: [
                        { id: 'sub-1', status: 'approved', copy_trading_profiles: { display_name: 'T', public_code: 'TRADER01', is_enabled: true } },
                        { id: 'sub-2', status: 'revoked', copy_trading_profiles: { display_name: 'T', public_code: 'TRADER01', is_enabled: true } },
                    ],
                },
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.copying).toHaveLength(1);
        expect(response.payload.copying[0].id).toBe('sub-1');
        expect(response.payload.copying[0].trader_sharing_enabled).toBe(true);
    });

    it('rejects a legacy resume of a shared request even when confirmation was uncertain', async () => {
        global.fetch = jest.fn();
        const { response } = await invoke({ action: 'execute', resume_execution_id: 'execution-shared' }, [
            { data: { id: 'profile-1', is_enabled: true } },
            { data: { id: 'execution-shared', status: 'processing', result_summary: { shared_request: true } } },
        ]);
        expect(response.statusCode).toBe(409);
        expect(response.payload.fallback_allowed).toBe(false);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('never fans out an independent purchase from a shared-protocol client', async () => {
        global.fetch = jest.fn();
        const { response } = await invoke({ action: 'execute', purchase_protocol: 'shared-batch-v1' }, [
            { data: { id: 'profile-1', is_enabled: true } },
        ]);
        expect(response.payload.reason).toBe('shared_purchase_required');
        expect(fetch).not.toHaveBeenCalled();
    });
    it('blocks old cached clients from independent fan-out once shared execution is registered', async () => {
        global.fetch = jest.fn();
        const { response } = await invoke({ action: 'execute' }, [
            { data: { id: 'profile-1', is_enabled: true, copy_trading_trader_credentials: { is_enabled: true } } },
        ]);
        expect(response.payload.reason).toBe('shared_purchase_required');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('authorizes and decrypts both accounts into one real bulk request, returning only the trader receipt', async () => {
        const trader = handler.__test.encryptToken('trader-pat-private');
        const copier = handler.__test.encryptToken('copier-pat-private');
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: { transactions: [
            { account_id: 'CRTRADER1', contract_id: 111, transaction_id: 222, buy_price: 1 },
            { account_id: 'CRFOLLOW1', contract_id: 333, transaction_id: 444, buy_price: 1 },
        ] } }) }));
        const { response, calls } = await invoke({ action: 'shared_purchase', source_transaction_id: 'shared:integration',
            contract_parameters: { amount: 1, basis: 'stake', contract_type: 'DIGITEVEN', currency: 'USD', duration: 1, duration_unit: 't', symbol: 'R_100' },
        }, [
            { data: { id: 'profile-1', is_enabled: true } },
            { data: { ...trader, loginid: 'CRTRADER1', account_type: 'real', currency: 'USD' } },
            { data: [{ id: 'sub-1', credential_id: 'credential-1', copier_loginid: 'CRFOLLOW1', copier_account_type: 'real', copier_currency: 'USD' }] },
            { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...copier }] },
            { data: { id: 'execution-1' } },
            { data: null },
            { data: null },
        ]);
        expect(response.statusCode).toBe(200);
        expect(response.payload).toMatchObject({ copy_shared: true, buy: { contract_id: 111 }, copied: 1, requested: 1 });
        expect(fetch).toHaveBeenCalledTimes(1);
        const [url, options] = fetch.mock.calls[0];
        expect(url).toContain('/contracts/bulk-purchase/real');
        expect(options.headers).not.toHaveProperty('Authorization');
        expect(JSON.parse(options.body)).toEqual({
            contract_parameters: { amount: 1, basis: 'stake', contract_type: 'DIGITEVEN', currency: 'USD', duration: 1, duration_unit: 't', underlying_symbol: 'R_100' },
            accounts: [{ account_id: 'CRTRADER1', token: 'trader-pat-private' }, { account_id: 'CRFOLLOW1', token: 'copier-pat-private' }],
        });
        expect(JSON.stringify(calls)).not.toMatch(/trader-pat-private|copier-pat-private/);
        expect(JSON.stringify(response.payload)).not.toMatch(/trader-pat-private|copier-pat-private/);
    });

    it('registers every eligible account returned by one copier token', async () => {
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'VRTCFOLLOW', account_type: 'demo', currency: 'USD', is_virtual: 1 },
            { loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD', is_virtual: 0 },
        ]);
        const stored = [
            { id: 'credential-1', copier_loginid: 'CRFOLLOW1', copier_account_type: 'real', copier_currency: 'USD' },
            { id: 'credential-2', copier_loginid: 'VRTCFOLLOW', copier_account_type: 'demo', copier_currency: 'USD' },
        ];
        const { response, calls } = await invoke(
            { action: 'register_copier_token', copier_token: 'trade-enabled-copier-token' },
            [{ data: { id: 'profile-1' } }, { data: stored }, { data: null }, { data: null }]
        );

        const upsert = calls.find(call => call.table === 'copy_trading_copier_credentials');
        expect(upsert.payload).toHaveLength(2);
        expect(upsert.payload.every(row => row.encrypted_token !== 'trade-enabled-copier-token')).toBe(true);
        expect(response.payload.credentials).toHaveLength(2);
        expect(response.payload.credentials[0]).not.toHaveProperty('encrypted_token');
    });

    it('drops accounts the copier token cannot trade and keeps the tradable ones', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD' });
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'VRTCCOPIER', account_type: 'demo', currency: 'USD', is_virtual: 1 },
            { loginid: 'CRFOLLOW2', account_type: 'real', currency: 'USD', is_virtual: 0 },
        ]);
        // Deriv rejects the OTP tradability probe for the demo account
        // (the token does not own it) and accepts the real account.
        global.fetch = jest.fn(async url =>
            String(url).includes('VRTCCOPIER') ? { ok: false, status: 403 } : { ok: true, status: 200 }
        );
        const stored = [
            { id: 'credential-1', copier_loginid: 'CRFOLLOW2', copier_account_type: 'real', copier_currency: 'USD' },
        ];
        const { calls, response } = await invoke(
            { action: 'join_by_trader_code', loginid: 'CRFOLLOW1', trader_code: 'abc12345', copier_token: 'copier-trade-token' },
            [
                { data: { id: 'profile-1', trader_loginid: 'CRTRADER1', display_name: 'Trader', public_code: 'ABC12345', is_enabled: true } },
                { data: stored },
                { data: { id: 'subscription-1' } },
            ]
        );

        expect(response.statusCode).toBe(200);
        const credentialUpsert = calls.find(call => call.table === 'copy_trading_copier_credentials');
        expect(credentialUpsert.payload).toHaveLength(1);
        expect(credentialUpsert.payload[0].copier_loginid).toBe('CRFOLLOW2');
        const subscriptionUpsert = calls.find(call => call.table === 'copy_trading_subscriptions');
        expect(subscriptionUpsert.payload.copier_loginid).toBe('CRFOLLOW2');
    });

    it('rejects joining when the token cannot trade any of the accounts', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD' });
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'VRTCCOPIER', account_type: 'demo', currency: 'USD', is_virtual: 1 },
        ]);
        global.fetch = jest.fn(async () => ({ ok: false, status: 401 }));
        const { response } = await invoke(
            { action: 'join_by_trader_code', loginid: 'CRFOLLOW1', trader_code: 'abc12345', copier_token: 'copier-trade-token' },
            [
                { data: { id: 'profile-1', trader_loginid: 'CRTRADER1', display_name: 'Trader', public_code: 'ABC12345', is_enabled: true } },
            ]
        );

        expect(response.statusCode).toBe(400);
        expect(response.payload.error).toMatch(/cannot place trades/i);
    });

    it('keeps registration working when the tradability probe is transiently unavailable', async () => {
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD', is_virtual: 0 },
        ]);
        // Network failure while probing — a momentary blip must never block
        // registration; the account is kept and bulk-purchase stays the
        // authoritative gate.
        global.fetch = jest.fn(async () => {
            throw new Error('network blip');
        });
        const stored = [
            { id: 'credential-1', copier_loginid: 'CRFOLLOW1', copier_account_type: 'real', copier_currency: 'USD' },
        ];
        const { response } = await invoke(
            { action: 'register_copier_token', copier_token: 'trade-enabled-copier-token' },
            [{ data: { id: 'profile-1' } }, { data: stored }, { data: { id: 'subscription-1' } }]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.credentials).toHaveLength(1);
    });

    it('lists recent replication activity with safe metadata only', async () => {
        const { calls, response } = await invoke({ action: 'list_executions' }, [
            { data: { id: 'profile-1' } },
            {
                data: [
                    {
                        id: 'execution-1',
                        status: 'completed',
                        source_transaction_id: '501',
                        contract_parameters: { contract_type: 'CALL', underlying_symbol: 'R_100', amount: 1, currency: 'USD' },
                        result_summary: { requested: 1, copied: 1, failed: 0 },
                        created_at: '2026-01-01T00:00:00Z',
                        completed_at: '2026-01-01T00:00:01Z',
                    },
                ],
            },
        ]);

        expect(response.statusCode).toBe(200);
        const executionsSelect = calls.find(
            call => call.table === 'copy_trading_executions' && call.operation === 'select'
        );
        expect(executionsSelect.filters).toEqual([['eq', 'trader_profile_id', 'profile-1']]);
        expect(response.payload.executions).toEqual([
            expect.objectContaining({
                id: 'execution-1',
                status: 'completed',
                source_transaction_id: '501',
                contract_summary: { contract_type: 'CALL', symbol: 'R_100', amount: 1, currency: 'USD' },
                result_summary: { requested: 1, copied: 1, failed: 0 },
            }),
        ]);
        expect(JSON.stringify(response.payload)).not.toContain('encrypted_token');
    });

    it('activates copying immediately when a copier token is registered', async () => {
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD', is_virtual: 0 },
        ]);
        const stored = [
            { id: 'credential-1', copier_loginid: 'CRFOLLOW1', copier_account_type: 'real', copier_currency: 'USD' },
        ];
        const { response, calls } = await invoke(
            { action: 'register_copier_token', copier_token: 'trade-enabled-copier-token' },
            [{ data: { id: 'profile-1' } }, { data: stored }, { data: { id: 'subscription-1' } }]
        );

        expect(response.statusCode).toBe(200);
        const subscriptionUpsert = calls.find(call => call.table === 'copy_trading_subscriptions');
        expect(subscriptionUpsert.operation).toBe('upsert');
        expect(subscriptionUpsert.payload).toEqual(
            expect.objectContaining({
                trader_profile_id: 'profile-1',
                credential_id: 'credential-1',
                copier_loginid: 'CRFOLLOW1',
                status: 'approved',
                is_enabled: true,
            })
        );
        expect(subscriptionUpsert.options).toEqual(
            expect.objectContaining({ onConflict: 'trader_profile_id,copier_loginid' })
        );
    });

    it('creates the trader profile automatically when the first copier token is registered', async () => {
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD', is_virtual: 0 },
        ]);
        const stored = [
            { id: 'credential-1', copier_loginid: 'CRFOLLOW1', copier_account_type: 'real', copier_currency: 'USD' },
        ];
        const { response, calls } = await invoke(
            { action: 'register_copier_token', copier_token: 'trade-enabled-copier-token' },
            [
                { data: null },
                { data: { id: 'profile-new' } },
                { data: stored },
                { data: { id: 'subscription-1' } },
            ]
        );

        expect(response.statusCode).toBe(200);
        const profileUpsert = calls.find(
            call => call.table === 'copy_trading_profiles' && call.operation === 'upsert'
        );
        expect(profileUpsert.payload.trader_loginid).toBe('CRTRADER1');
        expect(profileUpsert.payload.is_enabled).toBe(true);
        expect(profileUpsert.payload.public_code).toMatch(/^[A-Z0-9]+$/);
    });

    it('lets the trader pause and resume a registered copier account', async () => {
        const paused = {
            id: 'credential-1',
            copier_loginid: 'CRFOLLOW1',
            copier_account_type: 'real',
            copier_currency: 'USD',
            is_enabled: false,
        };
        const { response, calls } = await invoke(
            { action: 'set_copier_credential_enabled', credential_id: 'credential-1', enabled: false },
            [{ data: { id: 'profile-1' } }, { data: paused }, { data: null }]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.credential).toEqual(expect.objectContaining({ is_enabled: false }));
        const credentialUpdate = calls.find(call => call.table === 'copy_trading_copier_credentials');
        expect(credentialUpdate.payload).toEqual(expect.objectContaining({ is_enabled: false }));
        const subscriptionUpdate = calls.find(call => call.table === 'copy_trading_subscriptions');
        expect(subscriptionUpdate.payload).toEqual(expect.objectContaining({ is_enabled: false }));
    });

    it('rejects copy-request actions now that copying is token-activated', async () => {
        const { response } = await invoke(
            { action: 'request_copy', trader_code: 'TRADER01' },
            []
        );

        expect(response.statusCode).toBe(400);
        expect(response.payload.error).toMatch(/unsupported copy trading action/i);
    });

    it('authorizes a copier who joins with a valid trader code and their own trade token', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD' });
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'VRTCCOPIER', account_type: 'demo', currency: 'USD', is_virtual: 1 },
        ]);
        const stored = [
            { id: 'credential-1', copier_loginid: 'VRTCCOPIER', copier_account_type: 'demo', copier_currency: 'USD' },
        ];
        const { calls, response } = await invoke(
            { action: 'join_by_trader_code', loginid: 'CRFOLLOW1', trader_code: 'abc12345', copier_token: 'copier-trade-token' },
            [
                { data: { id: 'profile-1', trader_loginid: 'CRTRADER1', display_name: 'Trader', public_code: 'ABC12345', is_enabled: true } },
                { data: stored },
                { data: { id: 'subscription-1' } },
            ]
        );

        expect(response.statusCode).toBe(200);
        const credentialUpsert = calls.find(call => call.table === 'copy_trading_copier_credentials');
        expect(credentialUpsert.operation).toBe('upsert');
        expect(credentialUpsert.payload.every(row => row.encrypted_token !== 'copier-trade-token')).toBe(true);
        const subscriptionUpsert = calls.find(call => call.table === 'copy_trading_subscriptions');
        expect(subscriptionUpsert.payload).toEqual(
            expect.objectContaining({
                trader_profile_id: 'profile-1',
                credential_id: 'credential-1',
                copier_loginid: 'VRTCCOPIER',
                status: 'approved',
                is_enabled: true,
            })
        );
        expect(response.payload.trader).toEqual(
            expect.objectContaining({ public_code: 'ABC12345', is_enabled: true })
        );
        expect(JSON.stringify(response.payload)).not.toContain('copier-trade-token');
    });

    it('rejects joining with an unknown trader code', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD' });
        const { response } = await invoke(
            { action: 'join_by_trader_code', loginid: 'CRFOLLOW1', trader_code: 'ZZZZ9999', copier_token: 'copier-trade-token' },
            [{ data: null }]
        );

        expect(response.statusCode).toBe(404);
        expect(response.payload.error).toMatch(/no trader was found/i);
    });

    it('lets the trader switch to a custom code and reports taken codes', async () => {
        const { calls, response } = await invoke(
            { action: 'update_trader_code', code: 'MYCODE99' },
            [
                { data: { id: 'profile-1', public_code: 'OLDCODE1' } },
                { data: null },
                { data: { id: 'profile-1', public_code: 'MYCODE99', display_name: 'Trader', is_enabled: true } },
            ]
        );

        expect(response.statusCode).toBe(200);
        const update = calls.find(call => call.table === 'copy_trading_profiles' && call.operation === 'update');
        expect(update.payload.public_code).toBe('MYCODE99');
        expect(response.payload.profile.public_code).toBe('MYCODE99');
    });

    it('rejects switching to a trader code another profile already owns', async () => {
        const { response } = await invoke(
            { action: 'update_trader_code', code: 'TAKEN123' },
            [
                { data: { id: 'profile-1', public_code: 'OLDCODE1' } },
                { data: { id: 'profile-other' } },
            ]
        );

        expect(response.statusCode).toBe(409);
        expect(response.payload.error).toMatch(/already taken/i);
    });

    it('returns copy-account balances without exposing token material', async () => {
        const encrypted = handler.__test.encryptToken('copier-trade-token');
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'CRFOLLOW1', account_type: 'real', currency: 'usd', is_virtual: 0, balance: 1234.56 },
        ]);
        const { response } = await invoke(
            { action: 'get_copier_account_balances' },
            [
                { data: { id: 'profile-1' } },
                { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', copier_currency: 'USD', ...encrypted }] },
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.balances).toEqual([
            { credential_id: 'credential-1', copier_loginid: 'CRFOLLOW1', status: 'ok', balance: 1234.56, currency: 'USD' },
        ]);
        expect(JSON.stringify(response.payload)).not.toContain('copier-trade-token');
    });

    it('reports a graceful permission state when a copier token cannot be authorized', async () => {
        const encrypted = handler.__test.encryptToken('revoked-copier-token');
        mockListDerivAccountsForToken.mockRejectedValue(
            Object.assign(new Error('Deriv authorization failed'), { statusCode: 403 })
        );
        const { response } = await invoke(
            { action: 'get_copier_account_balances' },
            [
                { data: { id: 'profile-1' } },
                { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', copier_currency: 'USD', ...encrypted }] },
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.balances).toEqual([
            { credential_id: 'credential-1', copier_loginid: 'CRFOLLOW1', status: 'permission_unavailable' },
        ]);
    });

    it('removes a copier relationship and its stored credential completely', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD' });
        const { calls, response } = await invoke(
            { action: 'revoke_subscription', loginid: 'CRFOLLOW1', subscription_id: 'subscription-1' },
            [
                { data: { id: 'subscription-1', trader_profile_id: 'profile-1', credential_id: 'credential-1', copier_loginid: 'CRFOLLOW1' } },
                { data: null },
                { data: null },
            ]
        );

        expect(calls.map(call => [call.table, call.operation])).toEqual([
            ['copy_trading_subscriptions', 'select'],
            ['copy_trading_copier_credentials', 'delete'],
            ['copy_trading_subscriptions', 'delete'],
        ]);
        // The relationship delete is scoped to THIS trader + copier pair so
        // nothing revoked is left behind and other relationships stay intact.
        const relationshipDelete = calls.find(
            call => call.table === 'copy_trading_subscriptions' && call.operation === 'delete'
        );
        expect(relationshipDelete.filters).toEqual(
            expect.arrayContaining([
                ['eq', 'trader_profile_id', 'profile-1'],
                ['eq', 'copier_loginid', 'CRFOLLOW1'],
            ])
        );
        expect(response.payload).toEqual({ revoked: true });
    });

    it.each([false, true])('fans an independent trader purchase only to matching copiers (registered shared mode: %s)', async independentTrader => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ data: { transactions: [{ account_id: 'CRFOLLOW1', contract_id: 123 }] } }),
        });
        const { response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-1',
                ...(independentTrader ? { purchase_protocol: 'independent-trader-v1' } : {}),
                contract_parameters: {
                    amount: 1,
                    basis: 'stake',
                    contract_type: 'CALL',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: 'R_100',
                },
            },
            [
                { data: { id: 'profile-1', is_enabled: true, ...(independentTrader ? { copy_trading_trader_credentials: { is_enabled: true } } : {}) } },
                { data: { id: 'execution-1' } },
                { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...encrypted }] },
                {
                    data: [
                        {
                            id: 'subscription-1',
                            credential_id: 'credential-1',
                            copier_loginid: 'CRFOLLOW1',
                            copier_account_type: 'real',
                            copier_currency: 'USD',
                        },
                    ],
                },
                { data: null },
            ]
        );

        const sentBody = JSON.parse(global.fetch.mock.calls[0][1].body);
        expect(sentBody.accounts).toEqual([{ token: 'trade-enabled-copier-token', account_id: 'CRFOLLOW1' }]);
        // The v1 options REST API requires `underlying_symbol` — the legacy
        // `symbol` field must be normalised before the bulk purchase.
        expect(sentBody.contract_parameters.underlying_symbol).toBe('R_100');
        expect(sentBody.contract_parameters.symbol).toBeUndefined();
        expect(response.payload).toEqual(expect.objectContaining({ requested: 1, copied: 1, failed: 0 }));
    });

    it('loads the trader profile in parallel with Deriv authorization and records honest stage timings', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: { transactions: [{ account_id: 'CRFOLLOW1', contract_id: 321, transaction_id: 5, buy_price: 1 }] },
            }),
        });
        // Hold Deriv authorization open: the trader profile read must already
        // be consumed while authorization is still in flight — the parallel
        // load that removes one sequential database round trip from the
        // trader-entry → copier-entry window.
        let releaseAuthorize = () => {};
        mockAuthorizeDerivToken.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    releaseAuthorize = resolve;
                })
        );
        mockBody = {
            loginid: 'CRTRADER1',
            action: 'execute',
            source_transaction_id: 'tx-timing',
            contract_parameters: {
                amount: 1,
                basis: 'stake',
                contract_type: 'CALL',
                currency: 'USD',
                duration: 1,
                duration_unit: 't',
                symbol: 'R_100',
            },
        };
        const supabase = createSupabase([
            { data: { id: 'profile-1', is_enabled: true } },
            { data: { id: 'execution-1' } },
            { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...encrypted }] },
            {
                data: [
                    {
                        id: 'subscription-1',
                        credential_id: 'credential-1',
                        copier_loginid: 'CRFOLLOW1',
                        copier_account_type: 'real',
                        copier_currency: 'USD',
                    },
                ],
            },
            { data: null },
        ]);
        mockCreateClient.mockReturnValue(supabase.client);
        const response = { setHeader: jest.fn(), end: jest.fn() };
        const pending = handler({ method: 'POST', headers: {} }, response);
        await new Promise(resolve => setTimeout(resolve, 0));
        // Consumed BEFORE authorization resolved — the parallel prefetch.
        expect(supabase.calls[0].table).toBe('copy_trading_profiles');
        releaseAuthorize({ loginid: 'CRTRADER1', account_type: 'real', currency: 'USD' });
        await pending;
        expect(supabase.remaining()).toBe(0);

        expect(response.payload).toEqual(
            expect.objectContaining({
                requested: 1,
                copied: 1,
                failed: 0,
                timings: expect.objectContaining({
                    auth_profile_ms: expect.any(Number),
                    insert_audience_ms: expect.any(Number),
                    first_bulk_ms: expect.any(Number),
                    fanout_ms: expect.any(Number),
                }),
            })
        );
        const executionUpdate = supabase.calls
            .filter(call => call.table === 'copy_trading_executions' && call.operation === 'update')
            .at(-1);
        expect(executionUpdate.payload.result_summary.timings).toEqual(
            expect.objectContaining({ first_bulk_ms: expect.any(Number) })
        );
    });

    it('reuses a seconds-old authorization for a burst of trades and re-authorizes outside the window', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: { transactions: [{ account_id: 'CRFOLLOW1', contract_id: 555, transaction_id: 9, buy_price: 1 }] },
            }),
        });
        const executeBody = sourceId => ({
            action: 'execute',
            source_transaction_id: sourceId,
            contract_parameters: {
                amount: 1,
                basis: 'stake',
                contract_type: 'CALL',
                currency: 'USD',
                duration: 1,
                duration_unit: 't',
                symbol: 'R_100',
            },
        });
        const queueFor = () => [
            { data: { id: 'profile-1', is_enabled: true } },
            { data: { id: `execution-${Math.random()}` } },
            { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...encrypted }] },
            {
                data: [
                    {
                        id: 'subscription-1',
                        credential_id: 'credential-1',
                        copier_loginid: 'CRFOLLOW1',
                        copier_account_type: 'real',
                        copier_currency: 'USD',
                    },
                ],
            },
            // Pre-first-page abort observation (one primary-key read).
            { data: { result_summary: {} } },
            { data: null },
        ];

        // First trade of the burst performs the full Deriv authorization...
        await invoke(executeBody('tx-burst-1'), queueFor());
        expect(mockAuthorizeDerivToken).toHaveBeenCalledTimes(1);

        // ...the next trade seconds later reuses it — one fewer Deriv round
        // trip in front of the first bulk purchase, with the SAME bearer
        // token still required and no other behavior changed.
        const second = await invoke(executeBody('tx-burst-2'), queueFor());
        expect(mockAuthorizeDerivToken).toHaveBeenCalledTimes(1);
        expect(second.response.payload).toEqual(
            expect.objectContaining({ requested: 1, copied: 1, failed: 0 })
        );

        // The cache is execute-only: every other action still authorizes.
        await invoke({ action: 'overview' }, [
            { data: { id: 'profile-1', is_enabled: true } },
            { data: [] },
            { data: [] },
            { data: [] },
        ]);
        expect(mockAuthorizeDerivToken).toHaveBeenCalledTimes(2);
    });

    it('mirrors open-ended multiplier contracts without a duration', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ data: { transactions: [{ account_id: 'CRFOLLOW1', contract_id: 456 }] } }),
        });
        const { response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-mult',
                contract_parameters: {
                    amount: 10,
                    basis: 'stake',
                    contract_type: 'MULTUP',
                    currency: 'USD',
                    multiplier: 100,
                    symbol: 'R_100',
                },
            },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                { data: { id: 'execution-1' } },
                { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...encrypted }] },
                {
                    data: [
                        {
                            id: 'subscription-1',
                            credential_id: 'credential-1',
                            copier_loginid: 'CRFOLLOW1',
                            copier_account_type: 'real',
                            copier_currency: 'USD',
                        },
                    ],
                },
                { data: null },
            ]
        );

        const sentBody = JSON.parse(global.fetch.mock.calls[0][1].body);
        expect(sentBody.contract_parameters).toEqual(
            expect.objectContaining({ contract_type: 'MULTUP', multiplier: 100, underlying_symbol: 'R_100' })
        );
        expect(sentBody.contract_parameters.duration).toBeUndefined();
        expect(response.payload).toEqual(expect.objectContaining({ copied: 1 }));
    });

    it('updates an existing trader profile without replacing its public code', async () => {
        const updated = { id: 'profile-1', public_code: 'TRADER01', display_name: 'Updated', is_enabled: true };
        const { calls, response } = await invoke(
            { action: 'create_profile', display_name: ' Updated ' },
            [{ data: { id: 'profile-1' } }, { data: updated }]
        );

        const update = calls.find(call => call.operation === 'update');
        expect(update.payload).toEqual(expect.objectContaining({ display_name: 'Updated', is_enabled: true }));
        expect(response.payload.profile.public_code).toBe('TRADER01');
    });

    it('removes copier access together with every mirrored relationship', async () => {
        const { calls, response } = await invoke(
            { action: 'remove_copier_token', credential_id: 'credential-1' },
            [
                { data: { id: 'profile-1' } },
                { data: { id: 'credential-1', copier_loginid: 'CRFOLLOW1' } },
                { data: null },
                { data: null },
            ]
        );

        expect(calls.map(call => [call.table, call.operation])).toEqual([
            ['copy_trading_profiles', 'select'],
            ['copy_trading_copier_credentials', 'select'],
            ['copy_trading_subscriptions', 'delete'],
            ['copy_trading_copier_credentials', 'delete'],
        ]);
        const relationshipDelete = calls.find(
            call => call.table === 'copy_trading_subscriptions' && call.operation === 'delete'
        );
        expect(relationshipDelete.filters).toEqual(
            expect.arrayContaining([
                ['eq', 'trader_profile_id', 'profile-1'],
                ['eq', 'copier_loginid', 'CRFOLLOW1'],
            ])
        );
        expect(response.payload).toEqual({ removed: true });
    });

    it('lets the copier pause an owned relationship', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD' });
        const paused = {
            id: 'subscription-1',
            trader_profile_id: 'profile-1',
            copier_loginid: 'CRFOLLOW1',
            copier_account_type: 'real',
            copier_currency: 'USD',
            status: 'approved',
            is_enabled: false,
        };
        const { response } = await invoke(
            { action: 'set_subscription_enabled', loginid: 'CRFOLLOW1', subscription_id: 'subscription-1', enabled: false },
            [{ data: { id: 'subscription-1' } }, { data: paused }]
        );

        expect(response.payload.subscription.is_enabled).toBe(false);
    });

    it('skips execution when sharing is disabled', async () => {
        const { response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-disabled',
                contract_parameters: {
                    amount: 1,
                    contract_type: 'CALL',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: 'R_100',
                },
            },
            [{ data: null }]
        );

        expect(response.payload).toEqual({ copied: 0, skipped: true, reason: 'sharing_disabled' });
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('deduplicates a repeated source transaction before fan-out', async () => {
        const { response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-duplicate',
                contract_parameters: {
                    amount: 1,
                    contract_type: 'CALL',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: 'R_100',
                },
            },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                { data: null, error: { code: '23505' } },
                { data: [] },
                { data: [] },
            ]
        );

        expect(response.payload).toEqual({ copied: 0, skipped: true, reason: 'duplicate' });
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('preserves processed counts when the fan-out dies mid-way and resumes without re-purchasing', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        const contractParameters = {
            amount: 1,
            basis: 'stake',
            contract_type: 'CALL',
            currency: 'USD',
            duration: 1,
            duration_unit: 't',
            symbol: 'R_100',
        };

        // 1) First attempt: page one is purchased and journaled, then the next
        //    page lookup dies — the execution must keep its processed counts
        //    so the copier on page one is never purchased twice.
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: { transactions: [{ account_id: 'CRFOLLOW1', contract_id: 1, transaction_id: 1, buy_price: 1 }] },
            }),
        });
        const first = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-transient',
                contract_parameters: contractParameters,
            },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                { data: { id: 'execution-1' } },
                { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...encrypted }] },
                {
                    data: [
                        {
                            id: 'subscription-1',
                            credential_id: 'credential-1',
                            copier_loginid: 'CRFOLLOW1',
                            copier_account_type: 'real',
                            copier_currency: 'USD',
                        },
                    ],
                },
                // Pre-first-page abort observation (one primary-key read).
                { data: null },
                // Journal insert for page one.
                { data: null },
                // Next-page abort observation (one primary-key read).
                { data: null },
                { data: null, error: { message: 'database connection lost' } },
            ]
        );

        // Page one really was served before the failure — this is the
        // copier the resume below must NOT purchase again.
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse(global.fetch.mock.calls[0][1].body).accounts).toEqual([
            { token: 'trade-enabled-copier-token', account_id: 'CRFOLLOW1' },
        ]);
        expect(first.response.statusCode).toBe(500);
        expect(first.response.payload).toEqual(
            expect.objectContaining({
                error: 'Copy trading request failed.',
                execution_id: 'execution-1',
            })
        );
        expect(first.response.payload.summary).toEqual(expect.objectContaining({ processed: 1 }));
        const failureUpdate = first.calls.filter(call => call.table === 'copy_trading_executions' && call.operation === 'update').at(-1);
        expect(failureUpdate.payload).toEqual(
            expect.objectContaining({ status: 'failed', result_summary: expect.objectContaining({ processed: 1 }) })
        );

        // 2) Resume: continues past the already-processed copier and purchases
        //    only the remaining one — the served copier is never bought twice.
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: { transactions: [{ account_id: 'CRFOLLOW2', contract_id: 777, transaction_id: 9, buy_price: 1 }] },
            }),
        });
        const second = await invoke(
            { action: 'execute', resume_execution_id: 'execution-1' },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                {
                    data: {
                        id: 'execution-1',
                        trader_profile_id: 'profile-1',
                        master_loginid: 'CRTRADER1',
                        source_transaction_id: 'tx-transient',
                        status: 'failed',
                        result_summary: {
                            requested: 0,
                            copied: 0,
                            failed: 0,
                            batches: 0,
                            processed: 1,
                            last_copier_loginid: 'CRFOLLOW1',
                        },
                        contract_parameters: contractParameters,
                    },
                },
                { data: [{ id: 'credential-2', copier_loginid: 'CRFOLLOW2', ...encrypted }] },
                // Pre-first-page abort observation (one primary-key read).
                { data: { result_summary: {} } },
                {
                    data: [
                        {
                            id: 'subscription-2',
                            credential_id: 'credential-2',
                            copier_loginid: 'CRFOLLOW2',
                            copier_account_type: 'real',
                            copier_currency: 'USD',
                        },
                    ],
                },
                { data: null },
                { data: null },
            ]
        );

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse(global.fetch.mock.calls[0][1].body).accounts).toEqual([
            { token: 'trade-enabled-copier-token', account_id: 'CRFOLLOW2' },
        ]);
        expect(second.response.payload).toEqual(
            expect.objectContaining({ requested: 1, copied: 1, failed: 0, remaining: 0, execution_id: 'execution-1' })
        );
    });

    it('re-issues a rate-limited bulk request exactly once — the only re-issue that cannot double-purchase', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        const page = [
            {
                id: 'subscription-1',
                credential_id: 'credential-1',
                copier_loginid: 'CRFOLLOW1',
                copier_account_type: 'real',
                copier_currency: 'USD',
            },
        ];
        let bulkCalls = 0;
        global.fetch = jest.fn().mockImplementation(async (_url, options) => {
            bulkCalls += 1;
            if (bulkCalls === 1)
                return {
                    ok: false,
                    status: 429,
                    headers: { get: () => '0.001' },
                    json: async () => ({ errors: [{ code: 'RateLimit', message: 'Too many requests' }] }),
                };
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    data: {
                        transactions: [
                            {
                                account_id: JSON.parse(options.body).accounts[0].account_id,
                                contract_id: 42,
                                transaction_id: 7,
                                buy_price: 1,
                            },
                        ],
                    },
                }),
            };
        });
        const { response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-rate-limited',
                contract_parameters: {
                    amount: 1,
                    basis: 'stake',
                    contract_type: 'CALL',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: 'R_100',
                },
            },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                { data: { id: 'execution-1' } },
                { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...encrypted }] },
                { data: page },
                { data: null },
                { data: null },
            ]
        );

        // A 429 is rejected BEFORE executing anything, so the single bounded
        // re-issue of the IDENTICAL page cannot double-purchase — and no other
        // retry path exists.
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(JSON.parse(global.fetch.mock.calls[0][1].body).accounts).toEqual(
            JSON.parse(global.fetch.mock.calls[1][1].body).accounts
        );
        expect(response.payload).toEqual(expect.objectContaining({ requested: 1, copied: 1, failed: 0, batches: 1 }));
    });

    it('never resumes a pre-keyset execution that has no recorded position key', async () => {
        const { response } = await invoke(
            { action: 'execute', resume_execution_id: 'execution-legacy' },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                {
                    data: {
                        id: 'execution-legacy',
                        trader_profile_id: 'profile-1',
                        master_loginid: 'CRTRADER1',
                        source_transaction_id: 'tx-legacy',
                        status: 'partial',
                        result_summary: { requested: 40, copied: 40, failed: 0, batches: 1, processed: 40 },
                        contract_parameters: {
                            amount: 1,
                            basis: 'stake',
                            contract_type: 'CALL',
                            currency: 'USD',
                            duration: 1,
                            duration_unit: 't',
                            symbol: 'R_100',
                        },
                    },
                },
                { data: null },
            ]
        );

        // Without a keyset position there is no way to continue that cannot
        // re-purchase served copiers — the execution is closed as failed
        // instead of ever risking a duplicated trade.
        expect(global.fetch).not.toHaveBeenCalled();
        expect(response.statusCode).toBe(502);
        expect(response.payload).toEqual(
            expect.objectContaining({ reason: 'legacy_execution_not_resumable', remaining: 0 })
        );
    });

    it('degrades journal aggregates to an honest unavailable state while migration 027 is not applied', async () => {
        const { response } = await invoke({ action: 'journal_summary', days: 30 }, [
            { data: { id: 'profile-1', journal_synced_at: null } },
            {
                data: null,
                error: { code: 'PGRST202', message: 'function copy_trading_journal_summary does not exist' },
            },
        ]);

        expect(response.statusCode).toBe(200);
        expect(response.payload).toEqual({
            summary: { overall: [], by_account: [], by_contract_type: [] },
            synced_at: null,
            settled: 0,
            pending: 0,
            days: 30,
            unavailable: true,
        });
    });

    it('records a skipped execution when there are no eligible approved copiers', async () => {
        const { calls, response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-empty',
                contract_parameters: {
                    amount: 1,
                    contract_type: 'CALL',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: 'R_100',
                },
            },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                { data: { id: 'execution-1' } },
                { data: [] },
                { data: [] },
            ]
        );

        expect(calls.at(-1).payload.result_summary).toEqual({ reason: 'no_eligible_copiers' });
        expect(response.payload.reason).toBe('no_eligible_copiers');
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('fans a large audience out through multiple bulk-purchase pages and journals every account', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        const pageOne = Array.from({ length: 100 }, (_, index) => ({
            id: `subscription-${index}`,
            credential_id: `credential-${index}`,
            copier_loginid: `CRFOLLOW${String(index).padStart(2, '0')}`,
            copier_account_type: 'real',
            copier_currency: 'USD',
        }));
        const pageTwo = [
            {
                id: 'subscription-100',
                credential_id: 'credential-100',
                copier_loginid: 'CRFOLLOW100',
                copier_account_type: 'real',
                copier_currency: 'USD',
            },
        ];
        const credentialsPage = rows =>
            rows.map(row => ({ id: row.credential_id, copier_loginid: row.copier_loginid, ...encrypted }));
        global.fetch = jest.fn().mockImplementation(async (_url, options) => {
            const body = JSON.parse(options.body);
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    data: {
                        transactions: body.accounts.map(account => ({
                            account_id: account.account_id,
                            contract_id: 900000 + account.account_id.length,
                            transaction_id: 111,
                            buy_price: 1,
                        })),
                    },
                }),
            };
        });
        const { calls, response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-page',
                contract_parameters: {
                    amount: 1,
                    basis: 'stake',
                    contract_type: 'CALL',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: 'R_100',
                },
            },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                { data: { id: 'execution-1' } },
                { data: credentialsPage([...pageOne, ...pageTwo]) },
                { data: pageOne },
                // Pre-first-page abort observation (one primary-key read).
                { data: { result_summary: {} } },
                // Journal insert for page one.
                { data: null },
                // Next-page abort observation (one primary-key read).
                { data: { result_summary: {} } },
                { data: pageTwo },
                // Journal insert for page two.
                { data: null },
                // Next-page abort observation (one primary-key read).
                { data: { result_summary: {} } },
                // Terminator: no further page.
                { data: null },
            ]
        );

        // The external bulk-purchase limit is 100 accounts per request — the
        // application pages through it instead of capping the audience.
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(JSON.parse(global.fetch.mock.calls[0][1].body).accounts).toHaveLength(100);
        expect(JSON.parse(global.fetch.mock.calls[1][1].body).accounts).toHaveLength(1);
        expect(response.payload).toEqual(
            expect.objectContaining({ requested: 101, copied: 101, failed: 0, remaining: 0 })
        );

        // Paging is keyset-based: each subsequent page query is positioned
        // strictly after the last copier of the previous page, so copiers
        // joining or leaving mid-fan-out can never shift the window and
        // re-purchase or skip accounts.
        const subscriptionQueries = calls.filter(
            call => call.table === 'copy_trading_subscriptions' && call.operation === 'select'
        );
        expect(subscriptionQueries).toHaveLength(3); // page 1, page 2, terminator
        expect(subscriptionQueries[0].filters).not.toContainEqual(['gt', 'copier_loginid', 'CRFOLLOW99']);
        expect(subscriptionQueries[1].filters).toContainEqual(['gt', 'copier_loginid', 'CRFOLLOW99']);
        expect(subscriptionQueries[2].filters).toContainEqual(['gt', 'copier_loginid', 'CRFOLLOW100']);

        const journalInserts = calls.filter(
            call => call.table === 'copy_trading_journal' && call.operation === 'insert'
        );
        expect(journalInserts).toHaveLength(2);
        const [firstInsert, secondInsert] = journalInserts;
        expect(firstInsert.payload).toHaveLength(100);
        expect(secondInsert.payload).toHaveLength(1);
        const copiedRow = firstInsert.payload[0];
        expect(copiedRow).toEqual(
            expect.objectContaining({
                execution_id: 'execution-1',
                trader_profile_id: 'profile-1',
                source_transaction_id: 'tx-page',
                contract_type: 'CALL',
                symbol: 'R_100',
                stake: 1,
                currency: 'USD',
                status: 'copied',
                outcome: 'open',
                contract_id: expect.any(String),
                transaction_id: expect.any(String),
            })
        );
        // Journal rows are safe metadata — token material never enters them.
        expect(copiedRow).not.toHaveProperty('encrypted_token');
        expect(JSON.stringify(firstInsert.payload)).not.toContain('trade-enabled-copier-token');
    });

    it('journals per-account failures next to successes inside one page', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        const page = [
            {
                id: 'subscription-1',
                credential_id: 'credential-1',
                copier_loginid: 'CRFOLLOW1',
                copier_account_type: 'real',
                copier_currency: 'USD',
            },
            {
                id: 'subscription-2',
                credential_id: 'credential-2',
                copier_loginid: 'CRFOLLOW2',
                copier_account_type: 'real',
                copier_currency: 'USD',
            },
        ];
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: {
                    transactions: [
                        { account_id: 'CRFOLLOW1', contract_id: 123, transaction_id: 777, buy_price: 1 },
                        { account_id: 'CRFOLLOW2', error: { code: 'InsufficientBalance', message: 'Not enough funds' } },
                    ],
                },
            }),
        });
        const { calls, response } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'tx-partial',
                contract_parameters: {
                    amount: 1,
                    basis: 'stake',
                    contract_type: 'CALL',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: 'R_100',
                },
            },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                { data: { id: 'execution-1' } },
                {
                    data: page.map(row => ({ id: row.credential_id, copier_loginid: row.copier_loginid, ...encrypted })),
                },
                { data: page },
            ]
        );

        expect(response.payload).toEqual(
            expect.objectContaining({ requested: 2, copied: 1, failed: 1 })
        );
        const journalInsert = calls.find(
            call => call.table === 'copy_trading_journal' && call.operation === 'insert'
        );
        const copiedRow = journalInsert.payload.find(row => row.copier_loginid === 'CRFOLLOW1');
        const failedRow = journalInsert.payload.find(row => row.copier_loginid === 'CRFOLLOW2');
        expect(copiedRow).toEqual(expect.objectContaining({ status: 'copied', outcome: 'open', contract_id: '123' }));
        expect(failedRow).toEqual(
            expect.objectContaining({ status: 'failed', error_code: 'InsufficientBalance' })
        );
    });

    it('resumes an interrupted fan-out past the already-processed copiers', async () => {
        const encrypted = handler.__test.encryptToken('trade-enabled-copier-token');
        const remainingPage = [
            {
                id: 'subscription-101',
                credential_id: 'credential-101',
                copier_loginid: 'CRFOLLOW100',
                copier_account_type: 'real',
                copier_currency: 'USD',
            },
        ];
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: { transactions: [{ account_id: 'CRFOLLOW100', contract_id: 555, transaction_id: 8, buy_price: 1 }] },
            }),
        });
        const { response } = await invoke(
            { action: 'execute', resume_execution_id: 'execution-1' },
            [
                { data: { id: 'profile-1', is_enabled: true } },
                {
                    data: {
                        id: 'execution-1',
                        trader_profile_id: 'profile-1',
                        master_loginid: 'CRTRADER1',
                        source_transaction_id: 'tx-page',
                        status: 'partial',
                        result_summary: {
                            requested: 100,
                            copied: 100,
                            failed: 0,
                            batches: 1,
                            processed: 100,
                            last_copier_loginid: 'CRFOLLOW99',
                        },
                        contract_parameters: {
                            amount: 1,
                            basis: 'stake',
                            contract_type: 'CALL',
                            currency: 'USD',
                            duration: 1,
                            duration_unit: 't',
                            symbol: 'R_100',
                        },
                    },
                },
                {
                    data: [
                        { id: 'credential-101', copier_loginid: 'CRFOLLOW100', ...encrypted },
                    ],
                },
                // Pre-first-page abort observation (one primary-key read)...
                { data: { result_summary: {} } },
                // ...and the next-page observation (the resumed execution
                // already dispatched a page, so the live re-check runs).
                { data: { result_summary: {} } },
                { data: remainingPage },
            ]
        );

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse(global.fetch.mock.calls[0][1].body).accounts).toEqual([
            { token: 'trade-enabled-copier-token', account_id: 'CRFOLLOW100' },
        ]);
        expect(response.payload).toEqual(
            expect.objectContaining({ requested: 101, copied: 101, failed: 0, remaining: 0, execution_id: 'execution-1' })
        );
    });

    it('aggregates journal performance through the summary RPC after a reconciliation pass', async () => {
        mockShouldReconcile.mockReturnValue(true);
        mockReconcileJournal.mockResolvedValue({ settled: 3, pending: 2 });
        const { calls, response } = await invoke(
            { action: 'journal_summary', days: 30 },
            [
                { data: { id: 'profile-1', journal_synced_at: null } },
                {
                    data: {
                        overall: [{ currency: 'USD', account_type: 'real', copied: 5, failed: 1, won: 4, lost: 1, profit: 12.5 }],
                        by_account: [
                            {
                                copier_loginid: 'CRFOLLOW1',
                                account_type: 'real',
                                currency: 'USD',
                                copied: 5,
                                failed: 1,
                                won: 4,
                                lost: 1,
                                profit: 12.5,
                            },
                        ],
                        by_contract_type: [
                            {
                                copier_loginid: 'CRFOLLOW1',
                                contract_type: 'CALL',
                                currency: 'USD',
                                account_type: 'real',
                                copied: 5,
                                failed: 1,
                                won: 4,
                                lost: 1,
                                profit: 12.5,
                            },
                        ],
                    },
                },
            ]
        );

        expect(mockReconcileJournal).toHaveBeenCalledWith(expect.anything(), expect.any(Function), 'profile-1');
        const rpcCall = calls.find(call => call.operation === 'rpc');
        expect(rpcCall.rpc).toEqual({
            name: 'copy_trading_journal_summary',
            args: { p_trader_profile_id: 'profile-1', p_days: 30 },
        });
        expect(response.payload).toEqual(
            expect.objectContaining({ settled: 3, pending: 2, synced_at: expect.any(String) })
        );
        expect(response.payload.summary.overall[0].profit).toBe(12.5);
    });

    it('returns journal entries as safe metadata with scope filters applied', async () => {
        const { calls, response } = await invoke(
            {
                action: 'journal_entries',
                limit: 10,
                offset: 20,
                copier_loginid: 'crfollow1',
                account_type: 'demo',
            },
            [
                { data: { id: 'profile-1' } },
                {
                    data: [
                        {
                            id: 'journal-1',
                            copier_loginid: 'CRFOLLOW1',
                            copier_account_type: 'demo',
                            status: 'copied',
                            outcome: 'won',
                            profit: 1.85,
                        },
                    ],
                },
            ]
        );

        const selectCall = calls.find(
            call => call.table === 'copy_trading_journal' && call.operation === 'select'
        );
        expect(selectCall.columns).not.toContain('encrypted_token');
        expect(selectCall.columns).toContain('entry_spot');
        expect(selectCall.filters).toEqual(
            expect.arrayContaining([
                ['eq', 'copier_loginid', 'CRFOLLOW1'],
                ['eq', 'copier_account_type', 'demo'],
                ['range', 20, 29],
            ])
        );
        expect(response.payload.entries[0]).toEqual(
            expect.objectContaining({ id: 'journal-1', status: 'copied', outcome: 'won' })
        );
    });

    it('degrades journal reads to the spotless shape when the spot columns are missing', async () => {
        const missingSpotError = {
            code: '42703',
            message: 'column copy_trading_journal.entry_spot does not exist',
        };
        const { calls, response } = await invoke({ action: 'journal_entries', limit: 10 }, [
            { data: { id: 'profile-1' } },
            { data: null, error: missingSpotError }, // first read: spots missing
            {
                data: [{ id: 'journal-1', status: 'copied', outcome: 'open' }],
            }, // retry without the spot columns
        ]);

        expect(response.payload).toEqual({
            entries: [
                expect.objectContaining({
                    id: 'journal-1',
                    entry_spot: null,
                    exit_spot: null,
                }),
            ],
        });
        const selectCalls = calls.filter(
            call => call.table === 'copy_trading_journal' && call.operation === 'select'
        );
        expect(selectCalls).toHaveLength(2);
        expect(selectCalls[0].columns).toContain('entry_spot');
        expect(selectCalls[1].columns).not.toContain('entry_spot');

        // The state is cached for the process: the NEXT read goes straight to
        // the spotless columns — no wasted first attempt.
        const { calls: secondCalls } = await invoke({ action: 'journal_entries', limit: 10 }, [
            { data: { id: 'profile-1' } },
            { data: [{ id: 'journal-2', status: 'copied', outcome: 'won' }], error: null },
        ]);
        const secondSelects = secondCalls.filter(
            call => call.table === 'copy_trading_journal' && call.operation === 'select'
        );
        expect(secondSelects).toHaveLength(1);
        expect(secondSelects[0].columns).not.toContain('entry_spot');
    });

    it('exports the journal through one bounded read without exposing credentials', async () => {
        const { calls, response } = await invoke({ action: 'export_journal' }, [
            { data: { id: 'profile-1' } },
            { data: [{ id: 'journal-1', contract_type: 'CALL', status: 'copied' }] },
        ]);

        const selectCall = calls.find(
            call => call.table === 'copy_trading_journal' && call.operation === 'select'
        );
        expect(selectCall.columns).not.toContain('encrypted_token');
        expect(selectCall.filters).toEqual(expect.arrayContaining([['gte', 'created_at', expect.any(String)]]));
        expect(response.payload.entries).toHaveLength(1);
        expect(response.payload.exported_at).toEqual(expect.any(String));
    });

    it('deletes journal history for one copy account without touching relationships', async () => {
        const { calls, response } = await invoke(
            { action: 'delete_journal', scope: 'copy_account', copier_loginid: 'crfollow1' },
            [{ data: { id: 'profile-1' } }, { data: null }]
        );

        expect(calls.map(call => [call.table, call.operation])).toEqual([
            ['copy_trading_profiles', 'select'],
            ['copy_trading_journal', 'delete'],
        ]);
        const deleteCall = calls.find(call => call.operation === 'delete');
        expect(deleteCall.filters).toEqual(
            expect.arrayContaining([
                ['eq', 'trader_profile_id', 'profile-1'],
                ['eq', 'copier_loginid', 'CRFOLLOW1'],
            ])
        );
        expect(response.payload).toEqual({ deleted: true });
    });

    it('deletes all journal activity but never authorizations or credentials', async () => {
        const { calls, response } = await invoke({ action: 'delete_journal', scope: 'all' }, [
            { data: { id: 'profile-1' } },
            { data: null },
            { data: null },
        ]);

        expect(calls.map(call => [call.table, call.operation])).toEqual([
            ['copy_trading_profiles', 'select'],
            ['copy_trading_journal', 'delete'],
            ['copy_trading_executions', 'delete'],
        ]);
        expect(response.payload).toEqual({ deleted: true });
    });

    it('renames a copied trader without touching code, token, or authorization', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD' });
        const { calls, response } = await invoke(
            { action: 'set_copier_trader_name', loginid: 'CRFOLLOW1', subscription_id: 'subscription-1', trader_name: ' My Label ' },
            [
                { data: { id: 'subscription-1', trader_profile_id: 'profile-1' } },
                {
                    data: [
                        {
                            id: 'subscription-1',
                            copier_trader_name: 'My Label',
                            copy_trading_profiles: { display_name: 'Public', public_code: 'TRADER01', is_enabled: true },
                        },
                    ],
                },
            ]
        );

        const updateCall = calls.find(call => call.operation === 'update');
        expect(Object.keys(updateCall.payload).sort()).toEqual(['copier_trader_name', 'updated_at']);
        expect(updateCall.payload.copier_trader_name).toBe('My Label');
        expect(updateCall.filters).toEqual(
            expect.arrayContaining([
                ['eq', 'trader_profile_id', 'profile-1'],
                ['eq', 'copier_loginid', 'CRFOLLOW1'],
            ])
        );
        expect(response.payload.subscriptions[0].trader_name).toBe('My Label');
    });

    it('stores the optional copier trader name when joining by code', async () => {
        mockListDerivAccountsForToken.mockResolvedValue([
            { loginid: 'CRFOLLOW1', account_type: 'real', currency: 'USD', is_virtual: 0 },
        ]);
        global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
        const { calls } = await invoke(
            {
                action: 'join_by_trader_code',
                trader_code: 'TRADER01',
                copier_token: 'trade-enabled-copier-token',
                trader_name: 'Signal Star',
            },
            [
                {
                    data: {
                        id: 'profile-9',
                        trader_loginid: 'CRTRADER9',
                        display_name: 'Trader',
                        public_code: 'TRADER01',
                        is_enabled: true,
                    },
                },
                { data: [{ id: 'credential-9', copier_loginid: 'CRFOLLOW1' }] },
            ]
        );

        const upsert = calls.find(call => call.operation === 'upsert' && call.table === 'copy_trading_subscriptions');
        expect(upsert.payload).toEqual(
            expect.objectContaining({ copier_trader_name: 'Signal Star', status: 'approved' })
        );
    });
});

describe('copy trading parallel mirror dispatch + abort', () => {
    let handler;
    const originalFetch = global.fetch;

    beforeAll(() => {
        process.env.SUPABASE_URL = 'https://example.supabase.co';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
        process.env.COPY_TRADING_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
        handler = require('../copy-trading');
    });

    beforeEach(() => {
        jest.clearAllMocks();
        handler.__test.__resetExecuteAuthCacheForTest();
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRTRADER1', account_type: 'real', currency: 'USD' });
        mockShouldReconcile.mockReturnValue(false);
        mockReconcileJournal.mockResolvedValue({ settled: 0, pending: 0 });
    });

    afterAll(() => {
        global.fetch = originalFetch;
    });

    const invoke = async (body, results) => {
        mockBody = { loginid: 'CRTRADER1', ...body };
        const supabase = createSupabase(results);
        mockCreateClient.mockReturnValue(supabase.client);
        const response = { setHeader: jest.fn(), end: jest.fn() };
        await handler({ method: 'POST', headers: {} }, response);
        expect(supabase.remaining()).toBe(0);
        return { response, calls: supabase.calls };
    };

    const encrypted = () => handler.__test.encryptToken('trade-enabled-copier-token');

    const audienceQueue = (extraExecutions = []) => [
        { data: { id: 'profile-1', is_enabled: true } },
        { data: { id: 'execution-1' } },
        { data: [{ id: 'credential-1', copier_loginid: 'CRFOLLOW1', ...encrypted() }] },
        {
            data: [
                {
                    id: 'subscription-1',
                    credential_id: 'credential-1',
                    copier_loginid: 'CRFOLLOW1',
                    copier_account_type: 'real',
                    copier_currency: 'USD',
                },
            ],
        },
        // Pre-first-page abort observation (one primary-key read), then the
        // journal insert for page one.
        { data: extraExecutions[0] || { data: { result_summary: {} } } },
        { data: null },
    ];

    it('mirrors an accepted trade through the official bulk purchase without any trader leg', async () => {
        const bulkResponse = {
            ok: true,
            status: 200,
            json: async () => ({
                data: { transactions: [{ account_id: 'CRFOLLOW1', contract_id: 9001, transaction_id: 77001, buy_price: 1 }] },
            }),
        };
        global.fetch = jest.fn().mockResolvedValue(bulkResponse);
        const { response, calls } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'parallel-execution-1',
                contract_parameters: {
                    amount: 1,
                    basis: 'stake',
                    contract_type: 'DIGITOVER',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: '1HZ10V',
                    barrier: 4,
                },
            },
            audienceQueue()
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.copied).toBe(1);
        // Exactly ONE bulk request, and it NEVER contains a trader leg — the
        // trader's own purchase happens through their own WebSocket buy.
        const bulkCall = global.fetch.mock.calls[0];
        const bulkBody = JSON.parse(bulkCall[1].body);
        expect(bulkBody.accounts).toEqual([{ account_id: 'CRFOLLOW1', token: 'trade-enabled-copier-token' }]);
        const executionCalls = calls.filter(call => call.table === 'copy_trading_executions');
        // insert + pre-first-page abort observation + next-page abort
        // observation + final update.
        expect(executionCalls).toHaveLength(4);
        expect(executionCalls.filter(call => call.operation === 'select')).toHaveLength(2);
        expect(executionCalls.find(call => call.operation === 'insert')).toBeTruthy();
        expect(executionCalls.find(call => call.operation === 'update').payload.status).toBe('completed');
    });

    it('skips the whole fan-out when an abort landed before the first bulk page', async () => {
        global.fetch = jest.fn();
        const { response, calls } = await invoke(
            {
                action: 'execute',
                source_transaction_id: 'parallel-execution-2',
                contract_parameters: {
                    amount: 1,
                    basis: 'stake',
                    contract_type: 'DIGITOVER',
                    currency: 'USD',
                    duration: 1,
                    duration_unit: 't',
                    symbol: '1HZ10V',
                    barrier: 4,
                },
            },
            audienceQueue([{ result_summary: { abort_requested: true } }])
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload).toEqual(
            expect.objectContaining({ copied: 0, skipped: true, reason: 'trader_purchase_not_confirmed' })
        );
        // Nothing was purchased: the bulk endpoint is never called.
        expect(global.fetch).not.toHaveBeenCalled();
        expect(calls.find(call => call.operation === 'update' && call.table === 'copy_trading_executions')).toBeTruthy();
    });

    it('reports already_dispatched when the abort arrives after pages executed', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRTRADER1', account_type: 'real', currency: 'USD' });
        const { response, calls } = await invoke(
            { action: 'abort_copy_execution', source_transaction_id: 'parallel-execution-3' },
            [
                { data: { id: 'profile-1' } },
                {
                    data: {
                        id: 'execution-1',
                        status: 'completed',
                        result_summary: { batches: 1, copied: 2 },
                    },
                },
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload).toEqual({ aborted: false, reason: 'already_dispatched' });
        const update = calls.find(call => call.operation === 'update' && call.table === 'copy_trading_executions');
        expect(update.payload.result_summary.abort_requested).toBe(true);
        expect(update.payload.result_summary.abort_outcome).toBe('after_dispatch');
    });

    it('marks a still-processing execution aborted before dispatch', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRTRADER1', account_type: 'real', currency: 'USD' });
        const { response, calls } = await invoke(
            { action: 'abort_copy_execution', source_transaction_id: 'parallel-execution-4' },
            [
                { data: { id: 'profile-1' } },
                { data: { id: 'execution-1', status: 'processing', result_summary: {} } },
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload).toEqual({ aborted: true, reason: 'before_dispatch' });
        const update = calls.find(call => call.operation === 'update' && call.table === 'copy_trading_executions');
        expect(update.payload.status).toBe('skipped');
        expect(update.payload.result_summary.reason).toBe('trader_purchase_not_confirmed');
    });

    it('answers unknown_execution for an abort before the dispatch landed', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRTRADER1', account_type: 'real', currency: 'USD' });
        const { response } = await invoke(
            { action: 'abort_copy_execution', source_transaction_id: 'parallel-execution-5' },
            [{ data: { id: 'profile-1' } }, { data: null }]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload).toEqual({ aborted: false, reason: 'unknown_execution' });
    });

    it('scopes the copier journal aggregate to the signed-in copier only', async () => {
        // Identity comes from the SIGNED-IN token, not the request body.
        // Queue: settlement discovery pass (no open profiles -> no-op), then
        // the aggregate read itself.
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRCOPIER1', account_type: 'real', currency: 'USD' });
        const { response, calls } = await invoke(
            { action: 'copier_journal_summary', loginid: 'CRCOPIER1', days: 30 },
            [
                { data: [], error: null },
                {
                    data: [
                        {
                            contract_type: 'DIGITOVER',
                            trader_profile_id: 'profile-9',
                            currency: 'USD',
                            status: 'copied',
                            outcome: 'won',
                            profit: 1.5,
                        },
                        {
                            contract_type: 'DIGITOVER',
                            trader_profile_id: 'profile-9',
                            currency: 'USD',
                            status: 'copied',
                            outcome: 'lost',
                            profit: -1,
                        },
                        {
                            contract_type: 'DIGITUNDER',
                            trader_profile_id: 'profile-8',
                            currency: 'USD',
                            status: 'failed',
                            outcome: 'open',
                            profit: null,
                        },
                    ],
                },
            ]
        );

        expect(response.statusCode).toBe(200);
        const journalCall = calls.find(call => call.table === 'copy_trading_journal');
        expect(journalCall.filters).toEqual(
            expect.arrayContaining([['eq', 'copier_loginid', 'CRCOPIER1']])
        );
        expect(response.payload.summary.overall).toEqual([
            { currency: 'USD', copied: 2, failed: 1, won: 1, lost: 1, profit: 0.5 },
        ]);
        expect(response.payload.summary.by_trader).toEqual([
            expect.objectContaining({ trader_profile_id: 'profile-9', copied: 2, won: 1, lost: 1 }),
            expect.objectContaining({ trader_profile_id: 'profile-8', copied: 0, failed: 1 }),
        ]);
        expect(response.payload.aggregate_complete).toBe(true);
    });

    it('degrades the copier journal to unavailable before the journal schema exists', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRCOPIER1', account_type: 'real', currency: 'USD' });
        const { response } = await invoke(
            { action: 'copier_journal_summary', loginid: 'CRCOPIER1' },
            [
                { data: null, error: { code: '42P01' } }, // settlement discovery
                { data: null, error: { code: '42P01' } }, // aggregate read
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload.unavailable).toBe(true);
        expect(response.payload.summary.overall).toEqual([]);
    });

    it('runs the trader-role settlement sync through the cooldown-gated reconcile', async () => {
        mockShouldReconcile.mockReturnValue(true);
        mockReconcileJournal.mockResolvedValue({ settled: 2, pending: 0, backfilled: 1 });
        const { response, calls } = await invoke({ action: 'journal_sync', role: 'trader' }, [
            { data: { id: 'profile-1', journal_synced_at: null } },
        ]);

        expect(response.statusCode).toBe(200);
        expect(response.payload).toEqual({
            settled: 2,
            pending: 0,
            backfilled: 1,
            synced_at: expect.any(String),
        });
        expect(mockReconcileJournal).toHaveBeenCalledWith(
            expect.anything(),
            expect.any(Function),
            'profile-1'
        );
        expect(calls.find(call => call.table === 'copy_trading_profiles' && call.operation === 'select')).toBeDefined();
    });

    it('skips the trader settlement sync inside the cooldown window', async () => {
        mockShouldReconcile.mockReturnValue(false);
        const { response } = await invoke({ action: 'journal_sync', role: 'trader' }, [
            { data: { id: 'profile-1', journal_synced_at: new Date().toISOString() } },
        ]);

        expect(response.statusCode).toBe(200);
        expect(response.payload.skipped).toBe('cooldown');
        expect(mockReconcileJournal).not.toHaveBeenCalled();
    });

    it('scopes the copier-role settlement sync to the signed-in copier rows', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRCOPIER1', account_type: 'real', currency: 'USD' });
        mockShouldReconcile.mockReturnValue(true);
        mockReconcileJournal.mockResolvedValue({ settled: 1, pending: 2, backfilled: 0 });
        const { response, calls } = await invoke(
            { action: 'journal_sync', loginid: 'CRCOPIER1', role: 'copier' },
            [
                { data: [{ trader_profile_id: 'profile-1' }] }, // profile discovery
                { data: { id: 'profile-1', journal_synced_at: null } }, // profile load
                { count: 2 }, // pending count for this loginid
            ]
        );

        expect(response.statusCode).toBe(200);
        expect(response.payload).toEqual({
            settled: 1,
            pending: 2,
            backfilled: 0,
            synced_at: expect.any(String),
        });
        const discovery = calls.find(call => call.table === 'copy_trading_journal' && call.operation === 'select');
        expect(discovery.filters).toEqual(
            expect.arrayContaining([['eq', 'copier_loginid', 'CRCOPIER1']])
        );
        expect(mockReconcileJournal).toHaveBeenCalledWith(
            expect.anything(),
            expect.any(Function),
            'profile-1',
            expect.objectContaining({ copierLoginid: 'CRCOPIER1' })
        );
    });

    it('deletes copier journal records in selected, trader, and all scopes', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRCOPIER1', account_type: 'real', currency: 'USD' });

        // selected — specific records only, always scoped to the signed-in loginid
        const selected = await invoke(
            { action: 'copier_delete_journal', loginid: 'CRCOPIER1', scope: 'selected', ids: ['row-1', 'row-2'] },
            [{ data: null, error: null }]
        );
        expect(selected.response.statusCode).toBe(200);
        expect(selected.response.payload).toEqual({ deleted: true, count: 2 });
        const selectedDelete = selected.calls.find(call => call.operation === 'delete');
        expect(selectedDelete.filters).toEqual(
            expect.arrayContaining([
                ['in', 'id', ['row-1', 'row-2']],
                ['eq', 'copier_loginid', 'CRCOPIER1'],
            ])
        );

        // trader — one copied trader's records for this copier
        const trader = await invoke(
            {
                action: 'copier_delete_journal',
                loginid: 'CRCOPIER1',
                scope: 'trader',
                trader_profile_id: 'profile-9',
            },
            [{ data: null, error: null }]
        );
        expect(trader.response.statusCode).toBe(200);
        expect(trader.response.payload).toEqual({ deleted: true });
        const traderDelete = trader.calls.find(call => call.operation === 'delete');
        expect(traderDelete.filters).toEqual(
            expect.arrayContaining([
                ['eq', 'copier_loginid', 'CRCOPIER1'],
                ['eq', 'trader_profile_id', 'profile-9'],
            ])
        );

        // all — everything collected on this copier account
        const all = await invoke(
            { action: 'copier_delete_journal', loginid: 'CRCOPIER1', scope: 'all' },
            [{ data: null, error: null }]
        );
        expect(all.response.statusCode).toBe(200);
        expect(all.response.payload).toEqual({ deleted: true });
        const allDelete = all.calls.find(call => call.operation === 'delete');
        expect(allDelete.filters).toEqual(expect.arrayContaining([['eq', 'copier_loginid', 'CRCOPIER1']]));
    });

    it('rejects a copier delete request without a valid scope', async () => {
        mockAuthorizeDerivToken.mockResolvedValue({ loginid: 'CRCOPIER1', account_type: 'real', currency: 'USD' });
        const { response } = await invoke(
            { action: 'copier_delete_journal', loginid: 'CRCOPIER1', scope: 'everything' },
            []
        );

        expect(response.statusCode).toBe(400);
    });
});

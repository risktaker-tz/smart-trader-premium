/* eslint-disable @typescript-eslint/no-require-imports */
const { Readable } = require('stream');

// Environment must be set before the handler is required — the module reads
// its deployment configuration at load time, exactly like the copy-trading
// and deriv-token functions do.
process.env.DERIPAY_API_URL = 'https://deripay.test';
// Security audit SEC-001: tests must never reference the real partner key —
// the implementation no longer carries a fallback, so tests set their own.
process.env.DERIPAY_API_KEY = 'deripay_sk_test_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';

// Mutable so individual tests can simulate "no stored connection yet".
let mockConnectionRow = {
    id: 'row-1',
    external_customer_id: 'st_CR123',
    deripay_connection_id: 'derc_secret_connection_reference',
    deriv_client_id: '33Iv4avyjrjcCHpv0zWZi',
    deriv_primary_login_id: 'CR123',
    authorization_status: 'active',
    default_phone_number: '254712345678',
    reauthorized_at: null,
    created_at: '2026-10-08T00:00:00Z',
    updated_at: '2026-10-08T00:00:00Z',
};

// Mutable so individual tests can simulate the admin master switch state.
let mockMobileServicesFlag = 'true';

jest.mock('@supabase/supabase-js', () => ({
    createClient: jest.fn(() => ({
        rpc: async () => ({ data: true, error: null }),
        from: table => ({
            select: () => ({
                eq: () => ({
                    maybeSingle: async () =>
                        table === 'app_settings'
                            ? { data: { value: mockMobileServicesFlag }, error: null }
                            : { data: mockConnectionRow, error: null },
                }),
            }),
        }),
        upsert: async () => ({ error: null }),
        update: () => ({
            eq: async () => ({ error: null }),
        }),
        delete: () => ({
            eq: async () => ({ error: null }),
        }),
    })),
}));

const handler = require('../deripay');

const DERIV_ACCOUNTS_URL = 'api.derivws.com';
const DERIPAY_URL = 'deripay.test';

let lastDeripayCall = null;

const createDerivFetchMock = () =>
    jest.fn(async (url, init) => {
        const target = String(url);
        if (target.includes(DERIV_ACCOUNTS_URL)) {
            return {
                ok: true,
                json: async () => ({
                    data: [{ account_id: 'CR123', account_type: 'real', currency: 'USD', is_virtual: 0 }],
                }),
            };
        }
        if (target.includes(DERIPAY_URL)) {
            lastDeripayCall = { url: target, init };
            return {
                ok: true,
                status: 200,
                headers: { get: () => null },
                text: async () =>
                    JSON.stringify({
                        success: true,
                        data: {
                            id: 'a'.repeat(24),
                            type: 'DEPOSIT',
                            status: 'DEPOSIT_INITIATED',
                            statusMessage: 'Deposit initiated',
                            connectionId: 'derc_secret_connection_reference',
                            amounts: { inputKes: 700, currency: 'KES' },
                            auditTrail: { sensitive: 'diagnostic' },
                            createdAt: '2026-10-08T09:00:00Z',
                        },
                    }),
            };
        }
        throw new Error(`unexpected fetch target: ${target}`);
    });

const createRequest = ({ body = '{}', headers = {}, method = 'GET', query = {} } = {}) => {
    const request = Readable.from([body]);
    request.method = method;
    request.headers = {
        host: 'dsmarttraders.com',
        ...headers,
    };
    request.query = query;
    request.socket = { remoteAddress: '127.0.0.1' };
    return request;
};

const createResponse = () => ({
    body: '',
    statusCode: undefined,
    headers: {},
    setHeader(name, value) {
        this.headers[name] = value;
    },
    end(value = '') {
        this.body += value;
    },
});

const parseBody = response => JSON.parse(response.body);

beforeEach(() => {
    lastDeripayCall = null;
    mockMobileServicesFlag = 'true';
    mockConnectionRow = {
        id: 'row-1',
        external_customer_id: 'st_CR123',
        deripay_connection_id: 'derc_secret_connection_reference',
        deriv_client_id: '33Iv4avyjrjcCHpv0zWZi',
        deriv_primary_login_id: 'CR123',
        authorization_status: 'active',
        default_phone_number: '254712345678',
        reauthorized_at: null,
        created_at: '2026-10-08T00:00:00Z',
        updated_at: '2026-10-08T00:00:00Z',
    };
});

describe('Mobile Payments Deripay proxy security', () => {
    it('rejects an unrelated browser origin outright', async () => {
        const response = createResponse();

        await handler(
            createRequest({
                headers: { origin: 'https://attacker.vercel.app' },
                query: { action: 'corridors' },
            }),
            response
        );

        expect(response.statusCode).toBe(403);
        expect(parseBody(response).error.code).toBe('MPAY_UNSUPPORTED_ORIGIN');
    });

    it('requires a Mobile Services action', async () => {
        const response = createResponse();

        await handler(createRequest({ headers: { authorization: 'Bearer ' + 'x'.repeat(40) } }), response);

        expect(response.statusCode).toBe(400);
        expect(parseBody(response).error.code).toBe('MPAY_INVALID_ACTION');
    });

    it('rejects an unauthenticated customer-scoped request', async () => {
        const fetchMock = createDerivFetchMock();
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(createRequest({ query: { action: 'status' } }), response);

        expect(response.statusCode).toBe(401);
        expect(parseBody(response).error.code).toBe('MPAY_UNAUTHENTICATED');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a bearer token Deriv does not recognise', async () => {
        global.fetch = jest.fn(async () => ({
            ok: false,
            status: 401,
            json: async () => ({ errors: [{ code: 'InvalidToken', message: 'bad token' }] }),
        }));
        const response = createResponse();

        await handler(
            createRequest({
                headers: { authorization: `Bearer ${'x'.repeat(40)}` },
                query: { action: 'status' },
            }),
            response
        );

        expect(response.statusCode).toBe(401);
        expect(parseBody(response).error.code).toBe('MPAY_DERIV_AUTH_FAILED');
    });
});

describe('Mobile Payments status and connection', () => {
    it('reports an unconnected account without exposing any connection id', async () => {
        mockConnectionRow = null;
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                headers: { authorization: `Bearer ${'x'.repeat(40)}` },
                query: { action: 'status' },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        const body = parseBody(response);
        expect(body.data.connected).toBe(false);
        expect(body.data.configured).toBe(true);
        expect(JSON.stringify(body)).not.toContain('derc_');
    });

    it('returns a sanitized connection summary with the durable authorization signal', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                headers: { authorization: `Bearer ${'x'.repeat(40)}` },
                query: { action: 'status' },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        const body = parseBody(response);
        expect(body.data.connected).toBe(true);
        expect(body.data.authorization_status).toBe('active');
        expect(body.data.deriv_primary_login_id).toBe('CR123');
        expect(JSON.stringify(body)).not.toContain('derc_secret_connection_reference');
    });
});

describe('Mobile Payments deposits', () => {
    it('requires an idempotency key before any money moves', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({ phone_number: '0712345678', amount_kes: 700 }),
                query: { action: 'deposit' },
            }),
            response
        );

        expect(response.statusCode).toBe(400);
        expect(parseBody(response).error.code).toBe('DEPOSIT_INVALID_REQUEST');
        expect(lastDeripayCall).toBeNull();
    });

    it('rejects decimal local amounts instead of rounding them', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    idempotency_key: 'dep_CR123_test-0001',
                    phone_number: '0712345678',
                    amount_kes: '700.5',
                }),
                query: { action: 'deposit' },
            }),
            response
        );

        expect(response.statusCode).toBe(400);
        expect(parseBody(response).error.code).toBe('DEPOSIT_INVALID_DEPOSIT_AMOUNT');
    });

    it('forwards the Kenya deposit with the idempotency header and strips sensitive fields', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    idempotency_key: 'dep_CR123_test-0001',
                    phone_number: '0712345678',
                    amount_kes: '700',
                }),
                query: { action: 'deposit' },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        expect(lastDeripayCall.url).toBe('https://deripay.test/api/mpesa/deposit');
        expect(lastDeripayCall.init.headers['X-API-Key']).toEqual(expect.stringMatching(/^deripay_sk_/));
        expect(lastDeripayCall.init.headers['Idempotency-Key']).toBe('dep_CR123_test-0001');
        expect(lastDeripayCall.init.headers.Authorization).toBeUndefined();
        expect(lastDeripayCall.init.body).toContain('"connection_id":"derc_secret_connection_reference"');
        expect(lastDeripayCall.init.body).toContain('"amount_kes":700');

        const body = parseBody(response);
        expect(body.data.id).toBe('a'.repeat(24));
        expect(JSON.stringify(body)).not.toContain('derc_secret_connection_reference');
        expect(JSON.stringify(body)).not.toContain('auditTrail');
        expect(body.data.amounts.inputKes).toBe(700);
    });

    it('keeps non-Kenyan deposits on the amount + country + operator shape', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    idempotency_key: 'dep_CR123_test-0002',
                    phone_number: '0772123456',
                    country: 'UG',
                    amount: '500000',
                    operator: 'mtn',
                }),
                query: { action: 'deposit' },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        expect(lastDeripayCall.init.body).toContain('"country":"UG"');
        expect(lastDeripayCall.init.body).toContain('"amount":500000');
        expect(lastDeripayCall.init.body).toContain('"operator":"mtn"');
        expect(lastDeripayCall.init.body).not.toContain('amount_kes');
    });

    it('refuses a deposit when the connection has not been established', async () => {
        mockConnectionRow = null;
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    idempotency_key: 'dep_CR123_test-0003',
                    phone_number: '0712345678',
                    amount_kes: '700',
                }),
                query: { action: 'deposit' },
            }),
            response
        );

        expect(response.statusCode).toBe(404);
        expect(parseBody(response).error.code).toBe('MPAY_NOT_CONNECTED');
    });
});

describe('Mobile Payments withdrawals', () => {
    it('forwards the six-digit verification code as a JSON string', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    transaction_id: 'b'.repeat(24),
                    verification_code: '012345',
                }),
                query: { action: 'withdraw' },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        expect(lastDeripayCall.url).toBe('https://deripay.test/api/mpesa/withdraw');
        expect(lastDeripayCall.init.body).toContain('"verification_code":"012345"');
        expect(lastDeripayCall.init.body).toContain('"connection_id":"derc_secret_connection_reference"');
    });

    it('rejects codes that are not exactly six digits', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    transaction_id: 'b'.repeat(24),
                    verification_code: '12345',
                }),
                query: { action: 'withdraw' },
            }),
            response
        );

        expect(response.statusCode).toBe(400);
        expect(parseBody(response).error.code).toBe('WITHDRAWAL_INVALID_OTP');
    });

    it('validates the USD amount shape for withdrawal verification', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                method: 'POST',
                headers: { authorization: `Bearer ${'x'.repeat(40)}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    idempotency_key: 'wd_CR123_test-0001',
                    phone_number: '0712345678',
                    amount_usd: '5.999',
                }),
                query: { action: 'withdraw-verify' },
            }),
            response
        );

        expect(response.statusCode).toBe(400);
        expect(parseBody(response).error.code).toBe('WITHDRAWAL_INVALID_WITHDRAWAL_AMOUNT');
    });
});

describe('Mobile Payments market reads', () => {
    it('proxies corridors with the API key and no bearer', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                headers: { authorization: `Bearer ${'x'.repeat(40)}` },
                query: { action: 'corridors' },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        expect(lastDeripayCall.url).toBe('https://deripay.test/api/corridors');
        expect(lastDeripayCall.init.headers['X-API-Key']).toBeTruthy();
        expect(lastDeripayCall.init.headers.Authorization).toBeUndefined();
    });

    it('rejects malformed country codes on rates', async () => {
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                headers: { authorization: `Bearer ${'x'.repeat(40)}` },
                query: { action: 'rates', country: 'KENYA!' },
            }),
            response
        );

        expect(response.statusCode).toBe(400);
        expect(lastDeripayCall).toBeNull();
    });

    it('surfaces upstream error codes untouched', async () => {
        global.fetch = jest.fn(async (url, init) => {
            // eslint-disable-next-line no-console
            console.log(
                'DBG FETCH URL',
                String(url),
                'KEY',
                Boolean(init && init.headers && init.headers['X-API-Key'])
            );
            if (String(url).includes(DERIV_ACCOUNTS_URL)) {
                return {
                    ok: true,
                    json: async () => ({
                        data: [{ account_id: 'CR123', account_type: 'real', currency: 'USD', is_virtual: 0 }],
                    }),
                };
            }
            return {
                ok: false,
                status: 401,
                headers: { get: () => null },
                text: async () =>
                    JSON.stringify({
                        success: false,
                        error: { code: 'DERIV_RECONNECT_REQUIRED', message: 'Reconnect Deriv.' },
                    }),
            };
        });
        const response = createResponse();

        await handler(
            createRequest({
                headers: { authorization: `Bearer ${'x'.repeat(40)}` },
                query: { action: 'balance' },
            }),
            response
        );

        expect(response.statusCode).toBe(401);
        expect(parseBody(response).error.code).toBe('DERIV_RECONNECT_REQUIRED');
    });

    const CORRIDOR_PAYLOAD = {
        success: true,
        data: {
            corridors: [
                {
                    country: 'KE',
                    name: 'Kenya',
                    currency: 'KES',
                    minDeposit: 100,
                    maxDeposit: 300000,
                    dialingCode: '254',
                    nationalNumberLength: 9,
                    operators: [{ code: 'mpesa', name: 'M-Pesa' }],
                },
                {
                    country: 'TZ',
                    name: 'Tanzania',
                    currency: 'TZS',
                    dialingCode: '255',
                    nationalNumberLength: 9,
                    requiresOperator: true,
                },
            ],
        },
    };

    const deripayResponse = (status, payload) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        text: async () => JSON.stringify(payload),
    });

    /** Deriv token check always succeeds; the Deripay side is scriptable.
     * When the script runs dry the last scripted response repeats, so retry
     * storms stay deterministic. */
    const createCatalogueFetchMock = deripayResults => {
        const queue = [...deripayResults];
        let last;
        return jest.fn(async (url, init) => {
            const target = String(url);
            if (target.includes(DERIV_ACCOUNTS_URL)) {
                return {
                    ok: true,
                    json: async () => ({
                        data: [{ account_id: 'CR123', account_type: 'real', currency: 'USD', is_virtual: 0 }],
                    }),
                };
            }
            if (target.includes(DERIPAY_URL)) {
                lastDeripayCall = { url: target, init };
                let result;
                if (queue.length) {
                    const next = queue.shift();
                    result = typeof next === 'function' ? next() : next;
                } else {
                    result = last;
                }
                last = result;
                if (result instanceof Error) throw result;
                return result;
            }
            throw new Error(`unexpected fetch target: ${target}`);
        });
    };

    const deripayCallCount = fetchMock =>
        fetchMock.mock.calls.filter(([url]) => String(url).includes(DERIPAY_URL)).length;

    it('refuses corridors and rates without a Deriv session — the read is authenticated', async () => {
        const fetchMock = createCatalogueFetchMock([deripayResponse(200, CORRIDOR_PAYLOAD)]);
        global.fetch = fetchMock;

        const corridorsResponse = createResponse();
        await handler(createRequest({ query: { action: 'corridors' } }), corridorsResponse);

        expect(corridorsResponse.statusCode).toBe(401);
        expect(parseBody(corridorsResponse).error.code).toBe('MPAY_UNAUTHENTICATED');

        const ratesResponse = createResponse();
        await handler(createRequest({ query: { action: 'rates' } }), ratesResponse);

        expect(ratesResponse.statusCode).toBe(401);
        expect(parseBody(ratesResponse).error.code).toBe('MPAY_UNAUTHENTICATED');
        // The provider was never contacted without a verified customer.
        expect(deripayCallCount(fetchMock)).toBe(0);
    });

    it('retries a transient provider outage inside the same corridors request before failing', async () => {
        const providerDown = () => deripayResponse(502, { success: false, error: { code: 'PROVIDER_DOWN' } });
        const fetchMock = createCatalogueFetchMock([providerDown(), providerDown(), providerDown()]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(502);
        // One customer request → three upstream attempts (initial + 2 retries).
        expect(deripayCallCount(fetchMock)).toBe(3);
    });

    it('keeps every market accessible from the last good catalogue while the provider is down', async () => {
        const fetchMock = createCatalogueFetchMock([
            deripayResponse(200, CORRIDOR_PAYLOAD),
            deripayResponse(502, { success: false, error: { code: 'PROVIDER_DOWN' } }),
        ]);
        global.fetch = fetchMock;

        const goodResponse = createResponse();
        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            goodResponse
        );

        expect(goodResponse.statusCode).toBe(200);
        expect(parseBody(goodResponse).data).toHaveLength(2);

        // Provider goes down: the cached catalogue answers instead of an error.
        const cachedResponse = createResponse();
        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            cachedResponse
        );

        expect(cachedResponse.statusCode).toBe(200);
        expect(parseBody(cachedResponse).data).toEqual(parseBody(goodResponse).data);
        // The upstream was genuinely re-attempted before falling back.
        expect(deripayCallCount(fetchMock)).toBeGreaterThan(1);
    });

    it('normalizes whatever wrapper the provider used into a plain corridor list', async () => {
        const fetchMock = createCatalogueFetchMock([
            deripayResponse(200, {
                success: true,
                data: {
                    markets: [
                        {
                            country: 'tz',
                            name: 'Tanzania',
                            currency: 'TZS',
                            dialingCode: '255',
                            nationalNumberLength: 9,
                        },
                        { not_a_market: true },
                    ],
                },
            }),
        ]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        const data = parseBody(response).data;
        expect(Array.isArray(data)).toBe(true);
        // The junk entry is dropped, the provider's own market passes through,
        // and the legacy default market fills its gap so the picker never
        // hides a supportable country the catalogue forgot to list.
        expect(data).toHaveLength(2);
        expect(data[0].country).toBe('KE');
        expect(data[0].currency).toBe('KES');
        expect(data[1].country).toBe('TZ');
        expect(data[1].currency).toBe('TZS');
    });

    it('serves the catalogue that already lists the legacy default market exactly as the provider sent it', async () => {
        const fetchMock = createCatalogueFetchMock([deripayResponse(200, CORRIDOR_PAYLOAD)]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        const data = parseBody(response).data;
        // No duplicate legacy corridor, no reordering, provider fields win.
        expect(data).toHaveLength(2);
        const kenya = data.find(item => item.country === 'KE');
        expect(kenya).toMatchObject({ country: 'KE', name: 'Kenya', currency: 'KES', operators: [{ code: 'mpesa' }] });
    });

    it('lists markets the provider adds later automatically — no code change needed', async () => {
        const fetchMock = createCatalogueFetchMock([
            deripayResponse(200, {
                success: true,
                data: {
                    corridors: [
                        {
                            country: 'TZ',
                            name: 'Tanzania',
                            currency: 'TZS',
                            dialingCode: '255',
                            nationalNumberLength: 9,
                        },
                        // The provider switches Uganda on one day — whatever
                        // arrives passes straight through to the picker.
                        {
                            country: 'UG',
                            name: 'Uganda',
                            currency: 'UGX',
                            dialingCode: '256',
                            nationalNumberLength: 9,
                            requiresOperator: true,
                            operators: [{ code: 'mtn', name: 'MTN' }],
                        },
                    ],
                },
            }),
        ]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        const data = parseBody(response).data;
        // Legacy default corridor + every provider market, in provider order,
        // with the provider's own fields untouched.
        expect(data.map(item => item.country)).toEqual(['KE', 'TZ', 'UG']);
        const uganda = data.find(item => item.country === 'UG');
        expect(uganda).toMatchObject({
            name: 'Uganda',
            currency: 'UGX',
            dialingCode: '256',
            requiresOperator: true,
            operators: [{ code: 'mtn' }],
        });
    });

    it('derives every dialing code when the provider catalogue omits the field entirely', async () => {
        // The provider's updated catalogue shape: full market entries with no
        // dialing information at all. The served corridors must still carry
        // the ITU dialing code for each validated country so the picker shows
        // "+254 / +255 / +256" instead of a bare plus.
        const fetchMock = createCatalogueFetchMock([
            deripayResponse(200, {
                success: true,
                data: {
                    corridors: [
                        { country: 'KE', name: 'Kenya', currency: 'KES' },
                        { country: 'TZ', name: 'Tanzania', currency: 'TZS' },
                        { country: 'UG', name: 'Uganda', currency: 'UGX' },
                    ],
                },
            }),
        ]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        const data = parseBody(response).data;
        expect(data).toHaveLength(3);
        expect(data.find(item => item.country === 'KE').dialingCode).toBe('254');
        expect(data.find(item => item.country === 'TZ').dialingCode).toBe('255');
        expect(data.find(item => item.country === 'UG').dialingCode).toBe('256');
        // Every other provider field still passes through untouched.
        expect(data.find(item => item.country === 'KE').currency).toBe('KES');
        expect(data.find(item => item.country === 'UG').name).toBe('Uganda');
    });

    it('honours a renamed dialing field and never mistakes an ISO code for a phone prefix', async () => {
        const fetchMock = createCatalogueFetchMock([
            deripayResponse(200, {
                success: true,
                data: {
                    corridors: [
                        // The provider renames the field and includes a plus.
                        { country: 'TZ', name: 'Tanzania', currency: 'TZS', dial_code: '+255' },
                        // A prefix-named field carrying a two-letter ISO code
                        // is the country, not a phone prefix — the dialing
                        // code still resolves from the corridor's country.
                        { country: 'KE', name: 'Kenya', currency: 'KES', country_code: 'KE' },
                    ],
                },
            }),
        ]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        const data = parseBody(response).data;
        expect(data.find(item => item.country === 'TZ').dialingCode).toBe('255');
        expect(data.find(item => item.country === 'KE').dialingCode).toBe('254');
    });

    it('normalizes a plus-prefixed provider dialing value so the picker never renders a double plus', async () => {
        const fetchMock = createCatalogueFetchMock([
            deripayResponse(200, {
                success: true,
                data: {
                    corridors: [{ country: 'UG', name: 'Uganda', currency: 'UGX', dialingCode: '+256' }],
                },
            }),
        ]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        const data = parseBody(response).data;
        // The catalogue lists no Kenya, so the legacy corridor fills that gap
        // at the front; the provider's Uganda entry carries the prefix value.
        const uganda = data.find(item => item.country === 'UG');
        expect(uganda.dialingCode).toBe('256');
    });

    it('resolves the dialing code for any market the provider may enable next — no code change needed', async () => {
        const fetchMock = createCatalogueFetchMock([
            deripayResponse(200, {
                success: true,
                data: {
                    corridors: [
                        { country: 'RW', name: 'Rwanda', currency: 'RWF' },
                        { country: 'NG', name: 'Nigeria', currency: 'NGN' },
                    ],
                },
            }),
        ]);
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(
            createRequest({ headers: { authorization: `Bearer ${'x'.repeat(40)}` }, query: { action: 'corridors' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        const data = parseBody(response).data;
        expect(data.find(item => item.country === 'RW').dialingCode).toBe('250');
        expect(data.find(item => item.country === 'NG').dialingCode).toBe('234');
    });
});

describe('Mobile Services master switch (admin maintenance control)', () => {
    const CUSTOMER_HEADERS = { authorization: `Bearer ${'x'.repeat(40)}` };

    it('refuses every customer action with a generic message while switched off', async () => {
        mockMobileServicesFlag = 'false';
        const fetchMock = createDerivFetchMock();
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(createRequest({ headers: CUSTOMER_HEADERS, query: { action: 'corridors' } }), response);

        expect(response.statusCode).toBe(503);
        const body = parseBody(response);
        expect(body.error.code).toBe('MPAY_SERVICE_UNAVAILABLE');
        expect(body.error.message).toBe('Mobile Services are temporarily unavailable. Please try again later.');
        // Confidentiality: no maintenance/deployment detail reaches a caller.
        expect(body.error.message).not.toContain('DERIPAY');
        expect(body.error.message).not.toContain('config');
        expect(body.error.message).not.toContain('maintenance');
        // The customer never reaches the provider while switched off.
        expect(fetchMock).not.toHaveBeenCalled();
        expect(lastDeripayCall).toBeNull();
    });

    it('gates unauthenticated requests before authentication while switched off', async () => {
        mockMobileServicesFlag = 'false';
        const fetchMock = createDerivFetchMock();
        global.fetch = fetchMock;
        const response = createResponse();

        await handler(createRequest({ query: { action: 'status' } }), response);

        expect(response.statusCode).toBe(503);
        expect(parseBody(response).error.code).toBe('MPAY_SERVICE_UNAVAILABLE');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('treats a missing flag row as enabled so the store cannot lock users out', async () => {
        mockMobileServicesFlag = null;
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(createRequest({ headers: CUSTOMER_HEADERS, query: { action: 'corridors' } }), response);

        expect(response.statusCode).toBe(200);
        expect(parseBody(response).success).toBe(true);
    });

    it('ignores flag values other than the exact false marker', async () => {
        mockMobileServicesFlag = 'FALSE';
        global.fetch = createDerivFetchMock();
        const response = createResponse();

        await handler(createRequest({ headers: CUSTOMER_HEADERS, query: { action: 'corridors' } }), response);

        expect(response.statusCode).toBe(200);
        expect(parseBody(response).success).toBe(true);
    });

    it('keeps the admin statistics dashboard readable while switched off', async () => {
        mockMobileServicesFlag = 'false';
        global.fetch = jest.fn(async url => {
            if (String(url).includes(DERIPAY_URL)) {
                lastDeripayCall = { url: String(url) };
                return {
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    text: async () => JSON.stringify({ success: true, data: { total: 7 } }),
                };
            }
            throw new Error(`unexpected fetch target: ${url}`);
        });
        const response = createResponse();

        await handler(
            createRequest({
                headers: { authorization: 'Bearer ' + 'a'.repeat(40) },
                query: { action: 'statistics' },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        expect(parseBody(response).data.total).toBe(7);
        expect(lastDeripayCall.url).toBe('https://deripay.test/api/deriv/statistics');
    });
});

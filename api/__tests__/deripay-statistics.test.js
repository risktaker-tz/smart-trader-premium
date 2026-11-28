/* eslint-disable @typescript-eslint/no-require-imports */
const { Readable } = require('stream');

// Environment must be set before the handler is required — the module reads
// its deployment configuration at load time.
process.env.DERIPAY_API_URL = 'https://deripay.test';
// Security audit SEC-001: tests must never reference the real partner key —
// the implementation no longer carries a fallback, so tests set their own.
process.env.DERIPAY_API_KEY = 'deripay_sk_test_key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';

// Mutable so individual tests can simulate admin session states.
let mockAdminSessionValid = false;

jest.mock('@supabase/supabase-js', () => ({
    createClient: jest.fn(() => ({
        rpc: async (name, args) => {
            expect(name).toBe('is_admin_session_valid');
            expect(typeof args.p_session_token).toBe('string');
            return { data: mockAdminSessionValid, error: null };
        },
        from: () => ({
            select: () => ({
                eq: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                }),
            }),
        }),
    })),
}));

const handler = require('../deripay');
const DERIPAY_URL = 'deripay.test';

let lastDeripayCall = null;
let upstreamStatisticsResponse = null;

const createDeripayFetchMock = () =>
    jest.fn(async (url, init) => {
        const target = String(url);
        if (target.includes(DERIPAY_URL)) {
            lastDeripayCall = { url: target, init };
            return upstreamStatisticsResponse;
        }
        throw new Error(`unexpected fetch target: ${target}`);
    });

const createRequest = ({ headers = {}, method = 'GET', query = {} } = {}) => {
    const request = Readable.from(['']);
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

const ADMIN_HEADERS = { authorization: 'Bearer ' + 'a'.repeat(40) };

beforeEach(() => {
    lastDeripayCall = null;
    mockAdminSessionValid = true;
    upstreamStatisticsResponse = {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () =>
            JSON.stringify({
                success: true,
                data: {
                    as_of: '2026-10-11T00:00:00Z',
                    from: '2026-09-12',
                    to: '2026-10-11',
                    timezone: 'Africa/Nairobi',
                    total: 42,
                    successful: 40,
                    pending: 1,
                    failed: 1,
                    deposits: 30,
                    withdrawals: 12,
                    volumes: [{ currency: 'KES', successful: '120000.00', pending: '500.00', failed: '0.00' }],
                    buckets: [],
                    recent: [],
                    summary: { total: 42, successful: 40, active_users: 9, success_rate: 95.2 },
                    comparison: {
                        earnings: {
                            currency: 'USD',
                            basis: 'settled',
                            gross_earnings: '120.50',
                            partner_earnings: '57.84',
                            deripay_earnings: '62.66',
                            partner_share_bps: 4800,
                            deripay_share_bps: 5200,
                            included_transactions: 40,
                            excluded_transactions: 2,
                        },
                        changes: [],
                    },
                    breakdowns: { types: [], currencies: [] },
                },
            }),
    };
});

describe('Mobile Payments admin statistics (partner commission dashboard)', () => {
    it('requires an admin session', async () => {
        global.fetch = createDeripayFetchMock();
        const response = createResponse();

        await handler(createRequest({ query: { action: 'statistics' } }), response);

        expect(response.statusCode).toBe(401);
        expect(parseBody(response).error.code).toBe('MPAY_ADMIN_REQUIRED');
        expect(lastDeripayCall).toBeNull();
    });

    it('rejects an invalid or expired admin session', async () => {
        global.fetch = createDeripayFetchMock();
        mockAdminSessionValid = false;
        const response = createResponse();

        await handler(createRequest({ headers: ADMIN_HEADERS, query: { action: 'statistics' } }), response);

        expect(response.statusCode).toBe(401);
        expect(parseBody(response).error.code).toBe('MPAY_ADMIN_REQUIRED');
        expect(lastDeripayCall).toBeNull();
    });

    it('forwards validated filters upstream and unwraps the report for an admin session', async () => {
        global.fetch = createDeripayFetchMock();
        const response = createResponse();

        await handler(
            createRequest({
                headers: ADMIN_HEADERS,
                query: {
                    action: 'statistics',
                    from: '2026-09-12',
                    to: '2026-10-11',
                    timezone: 'Africa/Nairobi',
                    granularity: 'day',
                    currency: 'KES',
                },
            }),
            response
        );

        expect(response.statusCode).toBe(200);
        expect(lastDeripayCall.url).toBe(
            'https://deripay.test/api/deriv/statistics?from=2026-09-12&to=2026-10-11&timezone=Africa%2FNairobi&granularity=day&currency=KES'
        );
        expect(lastDeripayCall.init.headers['X-API-Key']).toBe(process.env.DERIPAY_API_KEY);
        expect(lastDeripayCall.init.headers.Accept).toBe('application/json');
        const body = parseBody(response);
        expect(body.success).toBe(true);
        expect(body.data.total).toBe(42);
        expect(body.data.comparison.earnings.partner_share_bps).toBe(4800);
        // The report never carries the connection id to any client.
        expect(JSON.stringify(body)).not.toContain('deripay_connection_id');
    });

    it('rejects junk statistics filters before contacting the provider', async () => {
        global.fetch = createDeripayFetchMock();
        const response = createResponse();

        await handler(
            createRequest({ headers: ADMIN_HEADERS, query: { action: 'statistics', granularity: 'fortnight' } }),
            response
        );

        expect(response.statusCode).toBe(400);
        expect(parseBody(response).error.code).toBe('MPAY_INVALID_STATISTICS_FILTER');
        expect(lastDeripayCall).toBeNull();
    });

    it('surfaces upstream scope errors untouched', async () => {
        global.fetch = createDeripayFetchMock();
        upstreamStatisticsResponse = {
            ok: false,
            status: 403,
            headers: { get: () => null },
            text: async () =>
                JSON.stringify({
                    success: false,
                    error: { code: 'AUTH_INSUFFICIENT_SCOPE', message: 'The key lacks transactions:read.' },
                }),
        };
        const response = createResponse();

        await handler(createRequest({ headers: ADMIN_HEADERS, query: { action: 'statistics' } }), response);

        expect(response.statusCode).toBe(403);
        const body = parseBody(response);
        expect(body.error.code).toBe('AUTH_INSUFFICIENT_SCOPE');
        expect(body.error.message).toBe('The key lacks transactions:read.');
    });

    it('streams the CSV export with a download disposition', async () => {
        global.fetch = createDeripayFetchMock();
        upstreamStatisticsResponse = {
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: async () => 'metric,total\nsuccessful,40\n',
        };
        const response = createResponse();

        await handler(
            createRequest({ headers: ADMIN_HEADERS, query: { action: 'statistics-export', from: '2026-09-12' } }),
            response
        );

        expect(response.statusCode).toBe(200);
        expect(response.headers['Content-Type']).toContain('text/csv');
        expect(response.headers['Content-Disposition']).toContain('attachment');
        expect(lastDeripayCall.url).toBe('https://deripay.test/api/deriv/statistics?from=2026-09-12');
        expect(response.body).toContain('successful,40');
    });
});

describe('Mobile Payments confidentiality of the unconfigured state', () => {
    it('never exposes deployment configuration wording to any caller', async () => {
        jest.resetModules();
        delete process.env.DERIPAY_API_URL;
        jest.mock('@supabase/supabase-js', () => ({
            createClient: jest.fn(() => ({
                rpc: async () => ({ data: true, error: null }),
                from: () => ({
                    select: () => ({
                        eq: () => ({
                            maybeSingle: async () => ({ data: null, error: null }),
                        }),
                    }),
                }),
            })),
        }));
        const unconfiguredHandler = require('../deripay');
        const fetchMock = createDeripayFetchMock();
        global.fetch = fetchMock;
        const response = createResponse();

        await unconfiguredHandler(createRequest({ headers: ADMIN_HEADERS, query: { action: 'statistics' } }), response);

        expect(response.statusCode).toBe(503);
        const body = parseBody(response);
        expect(body.error.code).toBe('MPAY_NOT_CONFIGURED');
        expect(body.error.message).toBe('Mobile Services is temporarily unavailable. Please try again later.');
        expect(body.error.message).not.toContain('DERIPAY');
        expect(body.error.message).not.toContain('deployment');
        expect(body.error.message).not.toContain('variable');
        expect(fetchMock).not.toHaveBeenCalled();

        process.env.DERIPAY_API_URL = 'https://deripay.test';
    });
});

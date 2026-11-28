/**
 * SEC-01 regression: the premium API must never crash on a request without
 * headers ("Cannot read properties of undefined (reading 'x-vercel-forwarded-for')").
 *
 * Root cause (fixed): premium handlers called consumeRateLimit(scope, max, window)
 * while the shared helper's signature is consumeRateLimit(request, scope, max, window)
 * — so the scope string landed in the `request` slot and `.headers` blew up.
 * These tests pin the correct behavior at helper level AND through the full
 * /api/premium/config handler with Supabase stubbed out.
 */

jest.mock('../_premium_handlers/_prem', () => {
    const security = jest.requireActual('../_security');
    return {
        ...security,
        getUserFromRequest: jest.fn(async () => null),
        serviceClient: jest.fn(() => ({ __stub: 'supabase' })),
        getAppSettings: jest.fn(async () => ({
            app_id: 'test-app-id',
            app_name: 'Smart Traders Premium',
            premium_min_autonomous_seconds: '900',
        })),
        getEntitlement: jest.fn(async () => ({
            globalNewBuysEnabled: false,
            autonomousEnabled: true,
            minAutonomousSeconds: 900,
            maxRecoveryRounds: 8,
            maxTradesPerSession: 500,
        })),
        getEncryptionKey: jest.fn(() => null),
    };
});

const security = require('../_security');
const configHandler = require('../_premium_handlers/config');
const meHandler = require('../_premium_handlers/me');

const makeRes = () => {
    const res = {
        statusCode: 200,
        headers: {},
        body: '',
        setHeader(key, value) {
            this.headers[key.toLowerCase()] = value;
        },
        end(chunk) {
            if (chunk) this.body += chunk;
        },
    };
    return res;
};

const makeReq = ({ method = 'GET', headers = {}, url = '/api/premium/config', query = {} } = {}) => ({
    method,
    headers,
    url,
    query,
});

describe('SEC-01 — request helpers tolerate headerless/malformed requests', () => {
    test('rate limiter tolerates undefined/empty request objects (defensive helper)', () => {
        expect(security.consumeRateLimit(undefined, 's', 5, 1000).allowed).toBe(true);
        expect(security.consumeRateLimit({}, 's', 5, 1000).allowed).toBe(true);
        expect(
            security.consumeRateLimit({ headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' } }, 's', 5, 1000).allowed
        ).toBe(true);
    });

    test('consumeRateLimit uses request-first signature and isolates per client IP', () => {
        const a = security.consumeRateLimit(makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }), 's', 2, 1000);
        const b = security.consumeRateLimit(makeReq({ headers: { 'x-forwarded-for': '8.8.8.8' } }), 's', 2, 1000);
        expect(a.allowed).toBe(true);
        expect(b.allowed).toBe(true);
        security.consumeRateLimit(makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }), 's', 2, 1000);
        const blocked = security.consumeRateLimit(makeReq({ headers: { 'x-forwarded-for': '9.9.9.9' } }), 's', 2, 1000);
        expect(blocked.allowed).toBe(false);
        expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    });

    test('prepareCors handles OPTIONS and rejects non-HTTPS foreign origins', () => {
        const res = makeRes();
        const preflight = security.prepareCors(
            makeReq({ method: 'OPTIONS', headers: { origin: 'https://evil.example.com', host: 'app.vercel.app' } }),
            res
        );
        expect(preflight.handled).toBe(true);
        expect(res.statusCode).toBe(403);
    });

    test('full /api/premium/config handler: headerless request returns 200 JSON, not 500 crash', async () => {
        const res = makeRes();
        await configHandler(makeReq({ headers: {} }), res); // no origin, no host — the old crash case
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.app_name).toBe('Smart Traders Premium');
        expect(body.app_id).toBe('test-app-id');
    });

    test('full /api/premium/config handler: oversized rate burst degrades to 429 (fail closed, no crash)', async () => {
        let last;
        for (let i = 0; i < 130; i += 1) {
            const res = makeRes();
            await configHandler(makeReq({ headers: { 'x-forwarded-for': '7.7.7.7' } }), res);
            last = { status: res.statusCode, body: res.body };
        }
        expect(last.status).toBe(429);
        expect(JSON.parse(last.body).error).toMatch(/Too many requests/i);
    });

    test('me handler: headerless request yields a secure 401 (auth required), never an undefined crash', async () => {
        const res = makeRes();
        await meHandler(makeReq({ headers: {} }), res);
        expect(res.statusCode).toBe(401);
        expect(JSON.parse(res.body).error).toMatch(/Authentication required/i);
    });
});

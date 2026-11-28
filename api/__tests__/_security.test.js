/* eslint-disable @typescript-eslint/no-require-imports */
const {
    authorizeDerivToken,
    isOriginAllowed,
    isValidDerivLoginid,
    listDerivAccountsForToken,
    normalizeDerivLoginid,
} = require('../_security');

describe('API origin validation', () => {
    it('accepts only the exact HTTPS deployment host', () => {
        expect(isOriginAllowed('https://dsmarttraders.com', 'dsmarttraders.com')).toBe(true);
        expect(isOriginAllowed('https://smart-traders-2.vercel.app', 'smart-traders-2.vercel.app')).toBe(true);
        expect(isOriginAllowed('https://attacker.vercel.app', 'smart-traders-2.vercel.app')).toBe(false);
        expect(isOriginAllowed('http://dsmarttraders.com', 'dsmarttraders.com')).toBe(false);
    });

    it('permits matching localhost origins for local development only', () => {
        expect(isOriginAllowed('http://localhost:3000', 'localhost:3000')).toBe(true);
        expect(isOriginAllowed('http://127.0.0.1:3000', '127.0.0.1:3000')).toBe(true);
        expect(isOriginAllowed('http://localhost:3000', 'dsmarttraders.com')).toBe(false);
    });
});

describe('Deriv login ID validation', () => {
    it('normalizes valid selected account IDs', () => {
        expect(normalizeDerivLoginid(' cr900001 ')).toBe('CR900001');
        expect(isValidDerivLoginid(' cr900001 ')).toBe(true);
    });

    it('rejects missing or malformed selected account IDs', () => {
        expect(isValidDerivLoginid('')).toBe(false);
        expect(isValidDerivLoginid('CR 900001')).toBe(false);
        expect(isValidDerivLoginid('../CR900001')).toBe(false);
    });
});

describe('authorizeDerivToken', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it('validates a new Deriv OAuth token through the Options accounts API', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                data: [{ account_id: 'DOT900001', account_type: 'demo', currency: 'USD' }],
            }),
        });

        await expect(authorizeDerivToken('valid-oauth-token')).resolves.toMatchObject({
            loginid: 'DOT900001',
            account_type: 'demo',
            currency: 'USD',
            is_virtual: 1,
        });
        expect(global.fetch).toHaveBeenCalledWith(
            'https://api.derivws.com/trading/v1/options/accounts',
            expect.objectContaining({
                method: 'GET',
                headers: expect.objectContaining({
                    Authorization: 'Bearer valid-oauth-token',
                    'Deriv-App-ID': expect.any(String),
                }),
            })
        );
    });

    it('rejects a requested account that does not belong to the token', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ data: [{ account_id: 'DOT900001', account_type: 'demo' }] }),
        });

        await expect(authorizeDerivToken('valid-oauth-token', 'CR900002')).rejects.toMatchObject({
            code: 'AccountTokenMismatch',
            statusCode: 403,
        });
    });

    it('returns every Options account associated with a trade-enabled token', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                data: [
                    { account_id: 'dot900001', account_type: 'demo', currency: 'USD' },
                    { account_id: 'CR900002', account_type: 'real', currency: 'USD' },
                ],
            }),
        });

        await expect(listDerivAccountsForToken('valid-oauth-token')).resolves.toEqual([
            expect.objectContaining({ loginid: 'DOT900001', is_virtual: 1 }),
            expect.objectContaining({ loginid: 'CR900002', is_virtual: 0 }),
        ]);
    });

    it('preserves authentication failures as client errors', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({ errors: [{ code: 'Unauthorized', message: 'Invalid token' }] }),
        });

        await expect(authorizeDerivToken('expired-oauth-token')).rejects.toMatchObject({
            code: 'Unauthorized',
            statusCode: 401,
        });
    });
});

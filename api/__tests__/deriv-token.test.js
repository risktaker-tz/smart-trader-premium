const { Readable } = require('stream');

const handler = require('../deriv-token');

const createRequest = ({ body = '{}', host = 'dsmarttraders.com', method = 'POST', origin } = {}) => {
    const request = Readable.from([body]);
    request.method = method;
    request.headers = {
        host,
        ...(origin ? { origin } : {}),
    };
    request.socket = { remoteAddress: '127.0.0.1' };
    return request;
};

const createResponse = () => ({
    body: '',
    headers: {},
    setHeader(name, value) {
        this.headers[name] = value;
    },
    end(value = '') {
        this.body = value;
    },
});

describe('Deriv OAuth token endpoint security', () => {
    it('rejects an unrelated Vercel origin before exchanging a token', async () => {
        const response = createResponse();

        await handler(createRequest({ origin: 'https://attacker.vercel.app' }), response);

        expect(response.statusCode).toBe(403);
        expect(JSON.parse(response.body)).toEqual({ error: 'Unsupported request origin' });
    });

    it('rejects a cross-origin redirect URI on the current deployment', async () => {
        const response = createResponse();
        const body = JSON.stringify({
            client_id: '33Iv4avyjrjcCHpv0zWZi',
            code: 'valid-oauth-code',
            code_verifier: 'a'.repeat(43),
            redirect_uri: 'https://attacker.vercel.app/oauth/callback',
        });

        await handler(createRequest({ body, origin: 'https://dsmarttraders.com' }), response);

        expect(response.statusCode).toBe(403);
        expect(JSON.parse(response.body)).toEqual({ error: 'Unsupported redirect_uri' });
    });

    it('retains client-error status codes for malformed JSON', async () => {
        const response = createResponse();

        await handler(createRequest({ body: '{', origin: 'https://dsmarttraders.com' }), response);

        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body)).toEqual({ error: 'Invalid JSON body' });
    });
});

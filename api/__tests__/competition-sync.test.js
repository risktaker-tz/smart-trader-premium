const { getAuthenticatedWebSocketUrl } = require('../competition-sync');

describe('competition sync WebSocket authentication', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
        global.fetch = originalFetch;
        jest.restoreAllMocks();
    });

    it('requests an authenticated WebSocket URL for the selected Options account', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ data: { url: 'wss://ws.derivws.com/websockets/v3?otp=one-time-token' } }),
        });

        await expect(
            getAuthenticatedWebSocketUrl({ token: 'valid-oauth-token', loginid: 'CR900001' })
        ).resolves.toBe('wss://ws.derivws.com/websockets/v3?otp=one-time-token');
        expect(global.fetch).toHaveBeenCalledWith(
            'https://api.derivws.com/trading/v1/options/accounts/CR900001/otp',
            expect.objectContaining({
                method: 'POST',
                headers: expect.objectContaining({
                    Authorization: 'Bearer valid-oauth-token',
                    'Deriv-App-ID': expect.any(String),
                }),
            })
        );
    });

    it('rejects a non-secure WebSocket URL', async () => {
        global.fetch = jest.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ data: { url: 'ws://example.com/socket' } }),
        });

        await expect(
            getAuthenticatedWebSocketUrl({ token: 'valid-oauth-token', loginid: 'CR900001' })
        ).rejects.toMatchObject({ code: 'WebSocketOtpMissing', statusCode: 502 });
    });
});

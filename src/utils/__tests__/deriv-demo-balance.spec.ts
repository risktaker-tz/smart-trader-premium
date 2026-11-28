import { resetDerivDemoBalance } from '../deriv-demo-balance';

describe('resetDerivDemoBalance', () => {
    it('resets the requested demo account with the active OAuth credentials', async () => {
        const fetcher = jest.fn().mockResolvedValue({ ok: true });

        await resetDerivDemoBalance({
            accountId: 'DOT90004580',
            appId: 'app-id',
            token: 'oauth-token',
            fetcher,
        });

        expect(fetcher).toHaveBeenCalledWith(
            'https://api.derivws.com/trading/v1/options/accounts/DOT90004580/reset-demo-balance',
            {
                method: 'POST',
                headers: {
                    Authorization: 'Bearer oauth-token',
                    'Deriv-App-ID': 'app-id',
                },
            }
        );
    });

    it('reports the Deriv API error instead of silently succeeding', async () => {
        const fetcher = jest.fn().mockResolvedValue({
            ok: false,
            json: jest.fn().mockResolvedValue({ errors: [{ message: 'Reset denied' }] }),
        });

        await expect(
            resetDerivDemoBalance({ accountId: 'DOT1', appId: 'app-id', token: 'token', fetcher })
        ).rejects.toThrow('Reset denied');
    });
});

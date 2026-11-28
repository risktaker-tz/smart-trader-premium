type TResetDemoBalanceOptions = {
    accountId: string;
    appId: string;
    token: string;
    fetcher?: typeof fetch;
};

const RESET_DEMO_BALANCE_BASE_URL = 'https://api.derivws.com/trading/v1/options/accounts';

export const resetDerivDemoBalance = async ({
    accountId,
    appId,
    token,
    fetcher = fetch,
}: TResetDemoBalanceOptions): Promise<void> => {
    if (!accountId || !appId || !token) {
        throw new Error('The demo account session is incomplete. Please sign in again.');
    }

    const response = await fetcher(
        `${RESET_DEMO_BALANCE_BASE_URL}/${encodeURIComponent(accountId)}/reset-demo-balance`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Deriv-App-ID': appId,
            },
        }
    );

    if (response.ok) return;

    const payload = await response.json().catch(() => ({}));
    const message = payload?.errors?.[0]?.message || 'Deriv could not reset this demo balance. Please try again.';
    throw new Error(message);
};

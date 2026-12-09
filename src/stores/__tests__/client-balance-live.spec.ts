import ClientStore from '../client-store';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { observer } from '@/external/bot-skeleton';

jest.mock('@/components/shared', () => ({ getAppId: jest.fn(), isEmptyObject: jest.fn() }));
jest.mock('@/components/shared/common/utility', () => ({}));
jest.mock('@/external/bot-skeleton', () => jest.requireActual('@/external/bot-skeleton/utils/observer'));
jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: { api: null, account_id: 'CR1' } }));
jest.mock('@/external/bot-skeleton/services/api/observables/connection-status-stream', () => ({
    authData$: { subscribe: () => ({ unsubscribe: jest.fn() }) },
}));
jest.mock('@/utils/auth-utils', () => ({}));
jest.mock('@/utils/deriv-demo-balance', () => ({}));

const api = api_base as unknown as { api: { send: jest.Mock } | null; account_id: string };
let client: ClientStore;
beforeEach(() => {
    api.api = null;
    api.account_id = 'CR1';
    client = new ClientStore();
    client.setLoginId('CR1');
    client.setAccountList([
        { loginid: 'CR1', currency: 'USD', balance: 100 },
        { loginid: 'VRTC2', currency: 'USD', balance: 1000, is_virtual: 1 },
    ] as Parameters<ClientStore['setAccountList']>[0]);
});
afterEach(() => {
    observer.unregister('balance', client.handleBalanceUpdate);
    observer.unregister('balance.refresh', client.scheduleBalanceRefresh);
    observer.unregister('api.authorize', client.onAuthorizeEvent);
});

test('header and account switcher receive confirmed purchases and settlements immediately, including zero', () => {
    // Client setup deliberately occurred before the socket existed.
    observer.emit('balance', { loginid: 'CR1', currency: 'USD', balance: 0 });
    expect(client.balance).toBe('0');
    expect(client.account_list.find(row => row.loginid === 'CR1')?.balance).toBe(0);
    expect(client.all_accounts_balance?.accounts?.CR1?.balance).toBe(0);
    observer.emit('balance', { loginid: 'VRTC2', currency: 'USD', balance: 50 });
    expect(client.balance).toBe('0');
    observer.emit('balance', { loginid: 'CR1', currency: 'USD', balance: '9.47' });
    expect(client.balance).toBe('9.47');
    expect(client.all_accounts_balance?.accounts?.CR1?.balance).toBe(9.47);
});

test('a slow balance read cannot undo a live balance push or cross an account switch', async () => {
    let resolve!: (result: unknown) => void;
    api.api = { send: jest.fn(() => new Promise(r => { resolve = r; })) };
    const stale = client.refreshBalances();
    observer.emit('balance', { loginid: 'CR1', balance: 97 });
    resolve({ balance: { accounts: { CR1: { balance: 100 } } } });
    await stale;
    expect(client.balance).toBe('97');

    const oldAccount = client.refreshBalances();
    client.setLoginId('VRTC2');
    api.account_id = 'VRTC2';
    observer.emit('balance', { loginid: 'VRTC2', balance: 155 });
    resolve({ balance: { balance: 80 } });
    await oldAccount;
    expect(client.balance).toBe('155');
});

test('a missing balance push uses the existing read-only refresh path', async () => {
    const send = jest.fn().mockResolvedValueOnce({ balance: { accounts: null } })
        .mockResolvedValueOnce({ balance: { balance: 31, loginid: 'CR1' } });
    api.api = { send };
    await client.refreshBalances();
    expect(send.mock.calls).toEqual([[{ balance: 1, account: 'all' }], [{ balance: 1 }]]);
    expect(client.balance).toBe('31');
});

test('transaction fallback tries the active balance first and does not run after a confirmed balance', async () => {
    jest.useFakeTimers();
    const send = jest.fn().mockResolvedValue({ balance: { balance: 44, loginid: 'CR1' } });
    api.api = { send };
    try {
        observer.emit('balance.refresh', { source: 'purchase' });
        observer.emit('balance.refresh', { source: 'transaction', confirmed: true });
        await jest.runOnlyPendingTimersAsync();
        expect(send).not.toHaveBeenCalled();

        observer.emit('balance.refresh', { source: 'transaction' });
        await jest.runOnlyPendingTimersAsync();
        expect(send.mock.calls).toEqual([[{ balance: 1 }]]);
        expect(client.balance).toBe('44');
    } finally { jest.useRealTimers(); }
});

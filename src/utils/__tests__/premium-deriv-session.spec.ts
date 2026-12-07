import { clearAuthData, setLoggedInCookie } from '../auth-utils';
import { verifyPremiumDerivSession } from '../premium/api';
import { premiumDerivKey, stripLegacyDerivCredentials } from '../premium/deriv-session-storage';
import { restoreVerifiedSession } from '../premium/restore-deriv-session';

jest.mock('../auth-utils', () => ({ clearAuthData: jest.fn(), setLoggedInCookie: jest.fn() }));
jest.mock('../premium/api', () => ({ verifyPremiumDerivSession: jest.fn() }));
const verify = jest.mocked(verifyPremiumDerivSession);

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    jest.resetAllMocks();
});

const seedPremium = () => {
    localStorage.setItem(premiumDerivKey('auth.api_mode'), 'deriv_v1');
    localStorage.setItem(premiumDerivKey('authToken'), 'premium-grant');
    localStorage.setItem(premiumDerivKey('active_loginid'), 'VRTC9');
    localStorage.setItem(
        premiumDerivKey('client_account_details'),
        JSON.stringify([
            { loginid: 'CR9', currency: 'USD', is_virtual: false, token: 'stale' },
            { loginid: 'VRTC9', currency: 'USD', is_virtual: true, token: 'stale' },
            { loginid: 'CR999', currency: 'USD', token: 'unrelated' },
        ])
    );
};

test('the Main session is neither restored nor cleared as a Premium session', async () => {
    localStorage.setItem('authToken', 'main-grant');
    localStorage.setItem('active_loginid', 'CR00');
    sessionStorage.setItem('account_token_map', '{"CR00":"main-grant"}');

    await expect(restoreVerifiedSession()).resolves.toBe('ready');
    expect(verify).not.toHaveBeenCalled();
    expect(clearAuthData).not.toHaveBeenCalled();
    expect(setLoggedInCookie).not.toHaveBeenCalled();
    expect(localStorage.getItem('authToken')).toBe('main-grant');
    expect(sessionStorage.getItem('account_token_map')).toBe('{"CR00":"main-grant"}');
});

test('restores only authorized real and demo account IDs with the one verified grant', async () => {
    seedPremium();
    verify.mockResolvedValue({ ok: true, status: 200, data: { matched: true, account_ids: ['CR9', 'VRTC9'] } });

    await expect(restoreVerifiedSession()).resolves.toBe('ready');
    expect(verify).toHaveBeenCalledWith('premium-grant');
    expect(localStorage.getItem(premiumDerivKey('active_loginid'))).toBe('VRTC9');
    expect(JSON.parse(localStorage.getItem(premiumDerivKey('accountsList'))!)).toEqual({
        CR9: 'premium-grant',
        VRTC9: 'premium-grant',
    });
    expect(setLoggedInCookie).toHaveBeenCalledTimes(1);
});

test('a denied restore clears only Premium; a transient error offers retry without clearing', async () => {
    seedPremium();
    verify.mockResolvedValueOnce({ ok: false, status: 502, data: null });
    await expect(restoreVerifiedSession()).resolves.toBe('retry');
    expect(clearAuthData).not.toHaveBeenCalled();
    expect(localStorage.getItem(premiumDerivKey('authToken'))).toBe('premium-grant');

    verify.mockResolvedValueOnce({ ok: false, status: 403, data: null });
    await expect(restoreVerifiedSession()).resolves.toBe('ready');
    expect(clearAuthData).toHaveBeenCalledTimes(1);
    expect(setLoggedInCookie).not.toHaveBeenCalled();
});

test('legacy URL tokens are discarded without swapping or persisting the session', () => {
    window.history.replaceState({}, '', '/premium/home?token1=unused&acct1=CR99&cur1=USD&keep=yes#workspace');
    expect(stripLegacyDerivCredentials()).toBe(true);
    expect(window.location.search).toBe('?keep=yes');
    expect(window.location.hash).toBe('#workspace');
    expect(stripLegacyDerivCredentials()).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
});

import { getActiveDerivStatisticsSession } from '../premium/main-statistics-session';
import { premiumDerivKey } from '../premium/deriv-session-storage';

jest.mock('@/services/copy-trading-service', () => ({ clearAllCopyTradingData: jest.fn(async () => {}) }));

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    jest.clearAllMocks();
});

test('Premium login and logout use only the scoped cookies and keys', () => {
    for (const key of ['authToken', 'active_loginid', 'accountsList', 'google_access_token']) {
        localStorage.setItem(key, 'main');
        localStorage.setItem(premiumDerivKey(key), 'premium');
    }
    sessionStorage.setItem('session_token', 'main-session');
    sessionStorage.setItem(premiumDerivKey('session_token'), 'premium-session');
    const cookies = { set: jest.fn(), remove: jest.fn() };
    jest.isolateModules(() => {
        jest.doMock('js-cookie', () => ({ __esModule: true, default: cookies }));
        const { clearAuthData, setLoggedInCookie } = require('../auth-utils') as typeof import('../auth-utils');
        setLoggedInCookie();
        clearAuthData();
    });

    for (const key of ['authToken', 'active_loginid', 'accountsList', 'google_access_token']) {
        expect(localStorage.getItem(key)).toBe('main');
        expect(localStorage.getItem(premiumDerivKey(key))).toBeNull();
    }
    expect(sessionStorage.getItem('session_token')).toBe('main-session');
    expect(sessionStorage.getItem(premiumDerivKey('session_token'))).toBeNull();
    const options = { path: '/premium', secure: true, sameSite: 'lax' };
    expect(cookies.set.mock.calls).toEqual([
        [premiumDerivKey('logged_state'), 'true', options],
        [premiumDerivKey('logged_state'), 'false', options],
    ]);
    expect(cookies.remove.mock.calls).toEqual([[premiumDerivKey('client_information'), options]]);
});

test('Main Administrator Statistics uses only Main’s token map, not Premium keys', () => {
    localStorage.setItem(premiumDerivKey('authToken'), 'premium-token');
    expect(getActiveDerivStatisticsSession()).toBeNull();
    localStorage.setItem('active_loginid', 'CR9');
    localStorage.setItem('accountsList', '{"CR9":"main-map-token"}');
    localStorage.setItem('authToken', 'main-fallback-token');
    expect(getActiveDerivStatisticsSession()).toEqual({ loginId: 'CR9', token: 'main-map-token' });
});

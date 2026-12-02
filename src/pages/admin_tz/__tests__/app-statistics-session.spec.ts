import {
    getActiveDerivStatisticsSession,
    resolveStatisticsAppId,
    selectOwnApplicationRow,
    shouldAutoConnectDerivStatisticsSession,
    STATISTICS_AUTOCONNECT_ATTEMPT_KEY,
} from '../pages/AppStatistics';

// The statistics session resolver is the guard against the "Deriv Account
// Required" reconnect prompt: a developer account that is already signed
// into the browser must resolve WITHOUT any OAuth round-trip. These tests
// pin the full resolution order against the exact storage shapes every
// login path writes (accountsList + active_loginid token map, the
// authToken / session_token / callback_token single-token keys, and the
// live authorized WS session).
const mockV2State = { loginid: null as string | null, token: null as string | null };
const mockApiBase = { account_id: null as string | null, token: null as string | null };

jest.mock('@/external/bot-skeleton/services/api/appId', () => ({
    V2GetActiveClientId: () => mockV2State.loginid,
    V2GetActiveToken: () => mockV2State.token,
}));

// Getter-based so the factory never dereferences the (hoisting-sensitive)
// state object at module-registration time — only when the resolver reads
// api_base.token / api_base.account_id inside a test.
jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({
    api_base: {
        get account_id() {
            return mockApiBase.account_id;
        },
        get token() {
            return mockApiBase.token;
        },
    },
}));

jest.mock('@/external/bot-skeleton/services/api/analysis-api', () => ({
    __esModule: true,
    default: { init: jest.fn() },
}));

jest.mock('@/hooks/useApiBase', () => ({
    useApiBase: () => ({ activeLoginid: '', isAuthorized: false }),
}));

const clearSessionStorage = () => {
    window.localStorage.clear();
    mockV2State.loginid = null;
    mockV2State.token = null;
    mockApiBase.account_id = null;
    mockApiBase.token = null;
};

describe('getActiveDerivStatisticsSession', () => {
    beforeEach(clearSessionStorage);
    afterAll(clearSessionStorage);

    it('resolves the active-account token map first (existing single source of truth)', () => {
        mockV2State.loginid = 'CR90000100';
        mockV2State.token = 'a1-v2-token';
        window.localStorage.setItem('authToken', 'a1-stale-single-token');

        expect(getActiveDerivStatisticsSession()).toEqual({ loginId: 'CR90000100', token: 'a1-v2-token' });
    });

    it('falls back to authToken when the account map is unavailable — no reconnect prompt', () => {
        window.localStorage.setItem('authToken', 'a1-auth-token');
        window.localStorage.setItem('active_loginid', 'CR90000100');

        expect(getActiveDerivStatisticsSession()).toEqual({ loginId: 'CR90000100', token: 'a1-auth-token' });
    });

    it('derives a neutral loginId for the single-token shape when active_loginid is missing', () => {
        window.localStorage.setItem('authToken', 'a1-auth-token');

        expect(getActiveDerivStatisticsSession()).toEqual({ loginId: 'deriv-active-session', token: 'a1-auth-token' });
    });

    it('prefers authToken, then session_token, then callback_token', () => {
        window.localStorage.setItem('callback_token', 'a1-callback-token');
        expect(getActiveDerivStatisticsSession()?.token).toBe('a1-callback-token');

        window.localStorage.setItem('session_token', 'a1-session-token');
        expect(getActiveDerivStatisticsSession()?.token).toBe('a1-session-token');

        window.localStorage.setItem('authToken', 'a1-auth-token');
        expect(getActiveDerivStatisticsSession()?.token).toBe('a1-auth-token');
    });

    it('ignores blank single-token keys and keeps resolving through the chain', () => {
        window.localStorage.setItem('authToken', '   ');
        window.localStorage.setItem('session_token', '');

        expect(getActiveDerivStatisticsSession()).toBeNull();
    });

    it('resolves the live authorized WS session when nothing is stored', () => {
        mockApiBase.account_id = 'CR90000100';
        mockApiBase.token = 'a1-live-token';

        expect(getActiveDerivStatisticsSession()).toEqual({ loginId: 'CR90000100', token: 'a1-live-token' });
    });

    it('returns null only when no shape holds a session (the reconnect prompt stays accurate)', () => {
        expect(getActiveDerivStatisticsSession()).toBeNull();
    });
});

describe('shouldAutoConnectDerivStatisticsSession', () => {
    beforeEach(clearSessionStorage);
    afterAll(clearSessionStorage);

    it('bridges deriv.com-only sessions silently: no resolvable session and guard unset', () => {
        expect(shouldAutoConnectDerivStatisticsSession(null, false)).toBe(true);
    });

    it('never bridges when a session already exists in this origin — statistics load directly', () => {
        expect(shouldAutoConnectDerivStatisticsSession({ loginId: 'CR90000100', token: 'a1-token' }, false)).toBe(
            false
        );
    });

    it('never bridges twice in the same browser session (redirect-loop guard)', () => {
        expect(shouldAutoConnectDerivStatisticsSession(null, true)).toBe(false);
    });

    it('keeps the silent-bridge guard distinct from the scope-upgrade guard', () => {
        expect(STATISTICS_AUTOCONNECT_ATTEMPT_KEY).toBe('admin_statistics_autoconnect_attempted');
        expect(STATISTICS_AUTOCONNECT_ATTEMPT_KEY).not.toBe('admin_statistics_oauth_attempted');
    });

    it('reaches the bridge decision only after the resolver finds nothing', () => {
        // End-to-end wiring of the decision inputs: a deriv.com-only browser
        // (nothing stored) resolves null, which arms the silent bridge; a stored
        // single-token shape resolves a session, which disarms it.
        expect(shouldAutoConnectDerivStatisticsSession(getActiveDerivStatisticsSession(), false)).toBe(true);

        window.localStorage.setItem('authToken', 'a1-auth-token');
        expect(shouldAutoConnectDerivStatisticsSession(getActiveDerivStatisticsSession(), false)).toBe(false);
    });
});

// The App Statistics request scopes by the Deriv-App-ID header. The chain
// used to fall back to the shared-origin localStorage config.app_id (the
// main site writes its own OAuth client id there on every boot) and to the
// bot-skeleton main-site constant — so this console reported the MAIN app's
// markup statistics. The resolution is now pinned: premium DB value, else
// the premium default; the main app id can never leak in.
describe('resolveStatisticsAppId', () => {
    const PREMIUM_DEFAULT_APP_ID = '3558zVCzEQFe4ptsXiUHR';

    it('prefers the premium DB value (admin configured)', () => {
        expect(resolveStatisticsAppId('configured-premium-app', PREMIUM_DEFAULT_APP_ID)).toBe('configured-premium-app');
        expect(resolveStatisticsAppId(PREMIUM_DEFAULT_APP_ID, PREMIUM_DEFAULT_APP_ID)).toBe(PREMIUM_DEFAULT_APP_ID);
    });

    it('falls back to the premium default and never to the shared-origin main app id', () => {
        expect(resolveStatisticsAppId(null, PREMIUM_DEFAULT_APP_ID)).toBe(PREMIUM_DEFAULT_APP_ID);
        expect(resolveStatisticsAppId(undefined, PREMIUM_DEFAULT_APP_ID)).toBe(PREMIUM_DEFAULT_APP_ID);
        expect(resolveStatisticsAppId('', PREMIUM_DEFAULT_APP_ID)).toBe(PREMIUM_DEFAULT_APP_ID);
        expect(resolveStatisticsAppId('   ', PREMIUM_DEFAULT_APP_ID)).toBe(PREMIUM_DEFAULT_APP_ID);
    });
});

// The statistics token belongs to the OAuth client that issued the grant (the
// main site's client), so THIS application must be picked from the account's
// app_list by its registered redirect — app_get would only describe the
// token's own client, and the breakdown rows must be filtered by the numeric
// app_id of that picked application.
describe('selectOwnApplicationRow', () => {
    const rows = [
        { app_id: 33, name: 'SMART TRADERS', redirect_uri: 'https://dsmarttraders.com/callback' },
        { app_id: 3558, name: 'Smart Traders Premium', redirect_uri: 'https://dsmarttraders.com/premium/callback' },
    ];

    it('selects the application registered for the Premium redirect', () => {
        expect(selectOwnApplicationRow(rows, 'https://dsmarttraders.com/premium/callback')).toBe(rows[1]);
    });

    it('tolerates trailing slashes on the configured redirect', () => {
        expect(selectOwnApplicationRow(rows, 'https://dsmarttraders.com/premium/callback/')).toBe(rows[1]);
    });

    it('rejects a different Premium callback or an ambiguous registration', () => {
        expect(selectOwnApplicationRow(rows, 'https://example.com/other')).toBeNull();
        expect(
            selectOwnApplicationRow([...rows, { ...rows[1], app_id: 10 }], rows[1].redirect_uri)
        ).toBeNull();
    });

    it('returns null when the Premium application is not registered or the list is unusable', () => {
        expect(selectOwnApplicationRow([rows[0]], 'https://dsmarttraders.com/premium/callback')).toBeNull();
        expect(selectOwnApplicationRow([], 'https://dsmarttraders.com/premium/callback')).toBeNull();
        expect(selectOwnApplicationRow('not-a-list', 'https://dsmarttraders.com/premium/callback')).toBeNull();
    });
});

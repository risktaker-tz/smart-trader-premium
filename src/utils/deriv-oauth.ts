import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
const PREMIUM_BASE_PATH = process.env.PREMIUM_BASE_PATH || '/premium';
const CALLBACK_PATH = `${PREMIUM_BASE_PATH}/callback`;
const HOME_PATH = `${PREMIUM_BASE_PATH}/home`;
const OAUTH_STATE_KEY = 'premium_deriv_oauth_state';
const OAUTH_CODE_VERIFIER_KEY = 'premium_deriv_oauth_code_verifier';
const OAUTH_RETURN_PATH_KEY = 'premium_deriv_oauth_return_path';
const OAUTH_ISSUED_AT_KEY = 'premium_deriv_oauth_issued_at';
const OAUTH_EXPIRY_KEY = 'premium_deriv_oauth_expires_at';
const DERIV_OAUTH_APP_ID = '3558zVCzEQFe4ptsXiUHR';
// Layered permissions by design: the everyday app only ever asks Deriv for
// `trade`. The deposit/withdraw area is the ONE place that deliberately asks
// for more — its reconnect grants PAYMENT_OAUTH_SCOPES below (the payment-agent
// REST endpoints require the `payment` scope and the client's payment-agent
// nickname, `GET /account/v1/nickname`, requires `account_manage`). Users are
// never forced to hold the payment permission: they reconnect for it only
// inside the deposit/withdraw area and can disconnect when they leave.
const DEFAULT_OAUTH_SCOPES = 'trade payment';

export const PAYMENT_OAUTH_SCOPES = 'trade payment account_manage';

const safeStorageGet = (storage: Storage | undefined, key: string) => {
    try {
        return storage?.getItem(key) || null;
    } catch {
        return null;
    }
};

const safeStorageSet = (storage: Storage | undefined, key: string, value: string) => {
    try {
        storage?.setItem(key, value);
    } catch {
        // Some mobile/private browsers can block one storage type. The paired storage remains as fallback.
    }
};

const safeStorageRemove = (storage: Storage | undefined, key: string) => {
    try {
        storage?.removeItem(key);
    } catch {
        // Ignore storage cleanup failures.
    }
};

const base64UrlEncode = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');

const randomBase64Url = (byteLength = 32) => {
    const bytes = new Uint8Array(byteLength);
    crypto.getRandomValues(bytes);
    return base64UrlEncode(bytes);
};

const createCodeChallenge = async (code_verifier: string) => {
    if (!window.crypto?.subtle) {
        throw new Error('PKCE S256 is not available in this browser context.');
    }

    const encoded = new TextEncoder().encode(code_verifier);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return base64UrlEncode(new Uint8Array(digest));
};

export const getDerivRedirectUri = () => new URL(CALLBACK_PATH, window.location.origin).href;

export const getStoredOauthState = () =>
    safeStorageGet(window.sessionStorage, OAUTH_STATE_KEY) || safeStorageGet(window.localStorage, OAUTH_STATE_KEY);

export const getStoredOauthCodeVerifier = () =>
    safeStorageGet(window.sessionStorage, OAUTH_CODE_VERIFIER_KEY) ||
    safeStorageGet(window.localStorage, OAUTH_CODE_VERIFIER_KEY);

export const clearStoredOauthState = () => {
    safeStorageRemove(window.sessionStorage, OAUTH_STATE_KEY);
    safeStorageRemove(window.sessionStorage, OAUTH_CODE_VERIFIER_KEY);
    safeStorageRemove(window.localStorage, OAUTH_STATE_KEY);
    safeStorageRemove(window.localStorage, OAUTH_CODE_VERIFIER_KEY);
};

const getSafeReturnPath = (returnPath?: string | null) => {
    if (!returnPath?.trim()) return null;

    try {
        const url = new URL(returnPath.trim(), window.location.origin);
        if (url.origin !== window.location.origin) return null;
        const pathname = url.pathname === PREMIUM_BASE_PATH || url.pathname.startsWith(`${PREMIUM_BASE_PATH}/`)
            ? url.pathname
            : `${PREMIUM_BASE_PATH}${url.pathname}`;
        if (/\/callback\/*$/i.test(pathname)) return null;
        return `${pathname}${url.search}${url.hash}`;
    } catch {
        return null;
    }
};

export const setStoredOauthReturnPath = (returnPath: string) => {
    const safeReturnPath = getSafeReturnPath(returnPath);
    if (!safeReturnPath) return false;
    safeStorageSet(window.sessionStorage, OAUTH_RETURN_PATH_KEY, safeReturnPath);
    safeStorageSet(window.localStorage, OAUTH_RETURN_PATH_KEY, safeReturnPath);
    return true;
};

export const clearStoredOauthReturnPath = () => {
    safeStorageRemove(window.sessionStorage, OAUTH_RETURN_PATH_KEY);
    safeStorageRemove(window.localStorage, OAUTH_RETURN_PATH_KEY);
};

export const consumeStoredOauthReturnPath = (fallbackPath: string) => {
    const storedPath =
        safeStorageGet(window.sessionStorage, OAUTH_RETURN_PATH_KEY) ||
        safeStorageGet(window.localStorage, OAUTH_RETURN_PATH_KEY);
    clearStoredOauthReturnPath();
    return getSafeReturnPath(storedPath) || getSafeReturnPath(fallbackPath) || HOME_PATH;
};

export const storeDerivOAuthExpiry = (expiresIn: unknown) => {
    safeStorageSet(window.localStorage, OAUTH_ISSUED_AT_KEY, String(Date.now()));
    const seconds = Number(expiresIn);
    if (Number.isFinite(seconds) && seconds > 0) {
        safeStorageSet(window.localStorage, OAUTH_EXPIRY_KEY, String(Date.now() + seconds * 1000));
    } else {
        safeStorageRemove(window.localStorage, OAUTH_EXPIRY_KEY);
    }
};

export const getDerivOAuthIssuedAt = () =>
    Number(safeStorageGet(window.localStorage, OAUTH_ISSUED_AT_KEY)) || 0;

export const isDerivOAuthExpired = () => {
    const expiresAt = Number(safeStorageGet(window.localStorage, OAUTH_EXPIRY_KEY));
    return expiresAt > 0 && expiresAt <= Date.now();
};

export const getOAuthClientId = () =>
    process.env.APP_ID?.trim() || DERIV_OAUTH_APP_ID;

export const normalizeDerivOAuthScopes = (scope?: string | null) => {
    // Pure normalization only — trim, fix the 'payments' typo, dedupe. No
    // scope is ever added here: every grant carries exactly what its caller
    // asked for, which is what keeps primary logins trade-only.
    const scopes = `${scope || DEFAULT_OAUTH_SCOPES}`
        .split(/\s+/)
        .map(item => item.trim())
        .filter(Boolean)
        .map(item => (item === 'payments' ? 'payment' : item));

    return Array.from(new Set(scopes)).join(' ') || DEFAULT_OAUTH_SCOPES;
};

export const getOAuthScopes = () =>
    normalizeDerivOAuthScopes(safeStorageGet(window.localStorage, premiumDerivKey('config.oauth_scopes')));

export const generateDerivOAuthUrl = async (requestedScopes = 'trade') => {
    if (!window.crypto?.subtle) {
        throw new Error('Secure Deriv OAuth is not available in this browser context.');
    }

    if (window.location.pathname === HOME_PATH && window.location.hash === '#range_trader') {
        setStoredOauthReturnPath(window.location.pathname + window.location.search + window.location.hash);
    }

    const code_verifier = randomBase64Url(64);
    const code_challenge = await createCodeChallenge(code_verifier);
    const state = randomBase64Url(24);
    const redirect_uri = getDerivRedirectUri();
    const scope = normalizeDerivOAuthScopes(requestedScopes);
    const client_id = getOAuthClientId();

    safeStorageSet(window.sessionStorage, OAUTH_STATE_KEY, state);
    safeStorageSet(window.sessionStorage, OAUTH_CODE_VERIFIER_KEY, code_verifier);
    safeStorageSet(window.localStorage, OAUTH_STATE_KEY, state);
    safeStorageSet(window.localStorage, OAUTH_CODE_VERIFIER_KEY, code_verifier);

    const url = new URL('https://auth.deriv.com/oauth2/auth');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', client_id);
    url.searchParams.set('redirect_uri', redirect_uri);
    url.searchParams.set('scope', scope);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', code_challenge);
    url.searchParams.set('code_challenge_method', 'S256');

    return url.toString();
};

// ---------------------------------------------------------------------
// Statistics OAuth (admin App Statistics) rides the main site's client.
//
// The markup-commissions grant needs `trade payment application_read`, and
// Deriv's OAuth server rejects THIS app's client for it ("The OAuth 2.0
// Client is not allowed to request scope 'payment'") — the Premium client is
// registered for trade only. The main site admin (dsmarttraders.com/admin_tz)
// performs the exact same grant through ITS OAuth client, which is allowed
// those scopes, so the statistics flow mirrors the main site's OAuth call
// precisely: same client id (config.app_id override honoured, same fallback),
// same /callback redirect (same safe-callback rule), same state/verifier
// storage keys. Both apps share the origin, so the MAIN /callback page
// exchanges the code exactly as it does on the main site, writes the shared
// session keys (authToken / session_token / callback_token / active_loginid /
// accountsList) and returns to the premium statistics deep link through the
// main return-path key, where the statistics session resolver picks the
// session up. The member login flow above stays on the Premium client and
// the premium_deriv_* keys — completely untouched.
// ---------------------------------------------------------------------
const STATISTICS_OAUTH_CLIENT_FALLBACK = '33Iv4avyjrjcCHpv0zWZi';
const STATISTICS_OAUTH_STATE_KEY = 'deriv_oauth_state';
const STATISTICS_OAUTH_CODE_VERIFIER_KEY = 'deriv_oauth_code_verifier';
const STATISTICS_OAUTH_RETURN_PATH_KEY = 'deriv_oauth_return_path';

const getStatisticsOAuthClientId = () =>
    safeStorageGet(window.localStorage, 'config.app_id')?.trim() || STATISTICS_OAUTH_CLIENT_FALLBACK;

const getStatisticsOAuthRedirectUri = () => {
    // The main site's safe-callback rule: same origin, /callback path only —
    // anything else falls back to the origin's own /callback.
    const configured_redirect_url = safeStorageGet(window.localStorage, 'config.redirect_url')?.trim();

    if (configured_redirect_url) {
        try {
            const url = new URL(configured_redirect_url, window.location.origin);
            if (url.pathname === '/' || url.pathname === '') {
                url.pathname = '/callback';
            }
            if (url.pathname === '/callback' && url.origin === window.location.origin) {
                return url.toString();
            }
        } catch {
            // Fall through to the origin's own /callback.
        }
    }

    return new URL('/callback', window.location.origin).href;
};

export const setStoredStatisticsOauthReturnPath = (returnPath: string) => {
    // Same base-path-aware validation as the premium return path, but stored
    // under the MAIN site's return-path key so its /callback page sends the
    // browser back to the premium statistics deep link.
    const safeReturnPath = getSafeReturnPath(returnPath);
    if (!safeReturnPath) return false;
    safeStorageSet(window.sessionStorage, STATISTICS_OAUTH_RETURN_PATH_KEY, safeReturnPath);
    safeStorageSet(window.localStorage, STATISTICS_OAUTH_RETURN_PATH_KEY, safeReturnPath);
    return true;
};

export const generateDerivStatisticsOAuthUrl = async (requestedScopes: string) => {
    if (!window.crypto?.subtle) {
        throw new Error('Secure Deriv OAuth is not available in this browser context.');
    }

    const code_verifier = randomBase64Url(64);
    const code_challenge = await createCodeChallenge(code_verifier);
    const state = randomBase64Url(24);
    const redirect_uri = getStatisticsOAuthRedirectUri();
    const scope = normalizeDerivOAuthScopes(requestedScopes);
    const client_id = getStatisticsOAuthClientId();

    // State + verifier live under the MAIN site's OAuth keys so its /callback
    // page owns the exchange; the premium_deriv_* keys stay reserved for the
    // member login flow.
    safeStorageSet(window.sessionStorage, STATISTICS_OAUTH_STATE_KEY, state);
    safeStorageSet(window.sessionStorage, STATISTICS_OAUTH_CODE_VERIFIER_KEY, code_verifier);
    safeStorageSet(window.localStorage, STATISTICS_OAUTH_STATE_KEY, state);
    safeStorageSet(window.localStorage, STATISTICS_OAUTH_CODE_VERIFIER_KEY, code_verifier);

    const url = new URL('https://auth.deriv.com/oauth2/auth');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', client_id);
    url.searchParams.set('redirect_uri', redirect_uri);
    url.searchParams.set('scope', scope);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', code_challenge);
    url.searchParams.set('code_challenge_method', 'S256');

    return url.toString();
};

import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
// Layered payment permissions, session side.
//
// The everyday app logs in with the `trade` scope only. When the user
// reconnects from the deposit/withdraw area, Deriv replaces the session with
// a payment-scoped token (see callback-page). To make that elevation
// reversible — "not forcing the users to always have these permissions on" —
// the pre-reconnect session is snapshotted right before the redirect. The
// deposit/withdraw area then offers a real disconnect: restore the snapshot
// and the app is back on the trade-only permission with no re-login.

const PAYMENT_PERMISSION_SNAPSHOT_KEY = premiumDerivKey('payment_permission_primary_session');

// The session-defining keys, mirroring what the OAuth callback stores
// (callback-page storeUserAccounts) and what a full logout clears
// (auth-utils clearAuthData). Cookies are not captured: the user stays
// logged in across the whole elevation/disconnect round-trip.
const SNAPSHOT_LOCAL_KEYS = [
    'accountsList',
    'clientAccounts',
    'client_account_details',
    'client.accounts',
    'callback_token',
    'authToken',
    'session_token',
    'currency',
    'active_loginid',
    'auth.api_mode',
    'auth.token_scopes',
] as const;

const SNAPSHOT_SESSION_KEYS = ['account_token_map', 'first_account_selected', 'first_account_loginid'] as const;

type TSessionSnapshot = {
    active_loginid: string;
    local: Record<string, string | null>;
    session: Record<string, string | null>;
};

const readStorage = (storage: Storage, key: string) => {
    try {
        return storage.getItem(key);
    } catch {
        return null;
    }
};

const writeStorage = (storage: Storage, key: string, value: string | null) => {
    try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
    } catch {
        // Storage can be unavailable (private mode); the round-trip then
        // degrades gracefully — see restorePrimarySession.
    }
};

const readSnapshot = (): TSessionSnapshot | null => {
    const raw = readStorage(localStorage, PAYMENT_PERMISSION_SNAPSHOT_KEY);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        if (
            !parsed ||
            typeof parsed !== 'object' ||
            typeof parsed.active_loginid !== 'string' ||
            !parsed.active_loginid
        ) {
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
};

const captureCurrentSession = (activeLoginid: string): TSessionSnapshot => ({
    active_loginid: activeLoginid,
    local: SNAPSHOT_LOCAL_KEYS.reduce<Record<string, string | null>>((acc, key) => {
        acc[key] = readStorage(localStorage, premiumDerivKey(key));
        return acc;
    }, {}),
    session: SNAPSHOT_SESSION_KEYS.reduce<Record<string, string | null>>((acc, key) => {
        acc[key] = readStorage(sessionStorage, premiumDerivKey(key));
        return acc;
    }, {}),
});

/**
 * Called right before the app redirects to Deriv for the deposit/withdraw
 * (payment) grant. Captures the current trade-only session so it can be
 * restored on disconnect. A snapshot for the SAME account is never
 * overwritten — it always holds the older, un-elevated session, even if the
 * user reconnects more than once. Switching accounts replaces it.
 */
export const snapshotPrimarySessionForPaymentReconnect = () => {
    const activeLoginid = readStorage(localStorage, premiumDerivKey('active_loginid'));
    if (!activeLoginid) return;
    const existing = readSnapshot();
    if (existing && existing.active_loginid === activeLoginid) return;
    try {
        localStorage.setItem(PAYMENT_PERMISSION_SNAPSHOT_KEY, JSON.stringify(captureCurrentSession(activeLoginid)));
    } catch {
        // Best effort: without a snapshot the disconnect falls back to a
        // fresh primary login instead of a restore.
    }
};

export const discardPaymentPermissionSnapshot = () => {
    try {
        localStorage.removeItem(PAYMENT_PERMISSION_SNAPSHOT_KEY);
    } catch {
        // Ignore storage failures — nothing depends on the removal succeeding.
    }
};

export type TPaymentPermissionRestoreOutcome = 'restored' | 'missing' | 'account-mismatch';

/**
 * Restores the pre-elevation (trade-only) session. Never swaps accounts: if
 * the snapshot belongs to a different loginid it is discarded instead of
 * restored. The caller reloads the page when this returns 'restored'.
 */
export const restorePrimarySession = (): TPaymentPermissionRestoreOutcome => {
    const snapshot = readSnapshot();
    if (!snapshot) return 'missing';
    const activeLoginid = readStorage(localStorage, premiumDerivKey('active_loginid'));
    if (!activeLoginid || snapshot.active_loginid !== activeLoginid) {
        discardPaymentPermissionSnapshot();
        return 'account-mismatch';
    }
    SNAPSHOT_LOCAL_KEYS.forEach(key => writeStorage(localStorage, premiumDerivKey(key), snapshot.local?.[key] ?? null));
    SNAPSHOT_SESSION_KEYS.forEach(key => writeStorage(sessionStorage, premiumDerivKey(key), snapshot.session?.[key] ?? null));
    discardPaymentPermissionSnapshot();
    return 'restored';
};

/**
 * Whether the current session holds the elevated payment permission: either
 * it was restored from a payment reconnect (snapshot present) or the OAuth
 * token itself was granted the `payment` scope (stored by the callback).
 */
export const hasActivePaymentPermission = () => {
    const snapshot = readSnapshot();
    if (snapshot) {
        const activeLoginid = readStorage(localStorage, premiumDerivKey('active_loginid'));
        if (activeLoginid && snapshot.active_loginid === activeLoginid) return true;
    }
    const scopes = readStorage(localStorage, premiumDerivKey('auth.token_scopes')) || '';
    return scopes.split(/\s+/).includes('payment');
};

import Cookies from 'js-cookie';
import { BOT_VERSION_CONFIG } from '@/constants/bot-version';

const AUTH_STORAGE_PREFIXES = ['config.', 'auth.', 'client.'];
// Supabase namespaces its session by project hostname. Both builds run on
// the same origin; protect either project's SDK session and PKCE keys, not
// unrelated caches in an arbitrary sb- or supabase- namespace.
const SUPABASE_AUTH_STORAGE_KEY =
    /^sb-[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?-auth-token(?:-user|-code-verifier|-flows-code-verifier|-flow-[a-z0-9_-]+-code-verifier)?$/i;
const AUTH_STORAGE_KEYS = new Set([
    'accountsList',
    'clientAccounts',
    'client_account_details',
    'active_loginid',
    'active_wallet_loginid',
    'authToken',
    'callback_token',
    'currency',
    'session_token',
    'account_type',
    'client.email',
    'deriv_oauth_state',
    'deriv_oauth_code_verifier',
    'deriv_oauth_return_path',
]);

const AUTH_COOKIE_KEYS = new Set(['logged_state', 'session_token']);

const shouldPreserveStorageKey = (key: string): boolean =>
    key === BOT_VERSION_CONFIG.STORAGE_KEY ||
    AUTH_STORAGE_KEYS.has(key) ||
    SUPABASE_AUTH_STORAGE_KEY.test(key) ||
    AUTH_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix));

/**
 * Clears stale bot-version data without deleting OAuth/account session data.
 * The previous broad clear could erase freshly stored callback accounts on
 * mobile/legacy sessions before the private app shell had time to hydrate.
 */
const clearLocalStorage = (): void => {
    try {
        // Take a names-only snapshot before mutating indexed storage.
        // Remove stale values individually so other same-origin tabs never
        // see live auth keys disappear or get rolled back to an older token.
        const staleKeys: string[] = [];
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key !== null && !shouldPreserveStorageKey(key)) staleKeys.push(key);
        }
        staleKeys.forEach(key => localStorage.removeItem(key));
    } catch (error) {
        console.error('Error clearing localStorage:', error);
    }
};

/**
 * Clears all cookies for the current domain and parent domains
 */
const clearCookies = (): void => {
    try {
        // Get all cookies
        const cookies = document.cookie.split(';');

        // Clear each cookie for different domain variations
        const domains = [`.${document.domain.split('.').slice(-2).join('.')}`, `.${document.domain}`, document.domain];

        const paths = ['/', window.location.pathname.split('/', 2)[1] || ''];

        cookies.forEach(cookie => {
            const cookieName = cookie.split('=')[0].trim();
            if (cookieName && !AUTH_COOKIE_KEYS.has(cookieName)) {
                // Remove cookie for different domain and path combinations
                domains.forEach(domain => {
                    paths.forEach(path => {
                        Cookies.remove(cookieName, { domain, path });
                    });
                });
                // Also try removing without domain/path
                Cookies.remove(cookieName);
            }
        });
    } catch (error) {
        console.error('Error clearing cookies:', error);
    }
};

/**
 * Sets the bot version in localStorage to prevent infinite clearing
 */
const setBotVersion = (): void => {
    try {
        localStorage.setItem(BOT_VERSION_CONFIG.STORAGE_KEY, BOT_VERSION_CONFIG.REQUIRED_VERSION.toString());
    } catch (error) {
        console.error('Error setting bot version:', error);
    }
};

/**
 * Checks if the current bot version matches the required version
 * @returns true if version matches or is not set, false if version is different
 */
const isVersionValid = (): boolean => {
    try {
        const currentVersion = localStorage.getItem(BOT_VERSION_CONFIG.STORAGE_KEY);

        // If no version is set, consider it invalid (needs clearing)
        if (currentVersion === null) {
            return false;
        }

        // Parse the version and check if it matches
        const versionNumber = parseInt(currentVersion, 10);
        return versionNumber === BOT_VERSION_CONFIG.REQUIRED_VERSION;
    } catch (error) {
        console.error('Error checking bot version:', error);
        return false;
    }
};

/**
 * Performs version check and clears storage if necessary
 * This function should be called at the very beginning of app initialization
 * before any other localStorage or cookie operations
 */
export const performVersionCheck = (): void => {
    if (!isVersionValid()) {
        // Remove stale non-auth data
        clearLocalStorage();
        clearCookies();

        // Set the correct version to prevent infinite clearing
        setBotVersion();
    }
};

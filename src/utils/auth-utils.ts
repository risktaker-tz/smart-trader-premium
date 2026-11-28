import Cookies from 'js-cookie';
import { clearAllCopyTradingData } from '@/services/copy-trading-service';
import { clearStoredOauthState } from '@/utils/deriv-oauth';
import { discardPaymentPermissionSnapshot } from '@/utils/payment-permission';
import { removeSessionToken } from '@/utils/session-token-utils';

/**
 * Utility functions for authentication-related operations
 */

export const setLoggedInCookie = () => {
    const rootDomain = `.${window.location.hostname.split('.').slice(-2).join('.')}`;

    Cookies.remove('logged_state');
    Cookies.remove('logged_state', { domain: window.location.hostname });
    Cookies.remove('logged_state', { domain: rootDomain });
    // The site is served exclusively over HTTPS, so the cookies are hardened with
    // Secure and SameSite=Lax (top-level navigations, e.g. the OAuth callback
    // round-trip, still send Lax cookies — audit finding SEC-004).
    Cookies.set('logged_state', 'true', { domain: window.location.hostname, secure: true, sameSite: 'lax' });
    Cookies.set('logged_state', 'true', { domain: rootDomain, secure: true, sameSite: 'lax' });
    Cookies.set('logged_state', 'true', { secure: true, sameSite: 'lax' });
};

/**
 * Clears authentication data from local storage and reloads the page
 */
export const clearAuthData = () => {
    clearStoredOauthState();
    // A full logout also retires the payment-permission restore point: the
    // next login is a fresh primary (trade-only) grant by design.
    discardPaymentPermissionSnapshot();
    localStorage.removeItem('authToken');
    localStorage.removeItem('active_loginid');
    localStorage.removeItem('client.country');
    removeSessionToken();
    localStorage.removeItem('account_type'); // Clear account type when clearing auth data
    localStorage.removeItem('accountsList');
    localStorage.removeItem('clientAccounts');
    localStorage.removeItem('client_account_details');
    localStorage.removeItem('client.accounts');
    localStorage.removeItem('callback_token');
    localStorage.removeItem('session_token');
    localStorage.removeItem('currency');
    localStorage.removeItem('auth.api_mode');
    // Google Drive credential must not survive application logout (audit SEC-002).
    // Drive re-authorization is a single click on the next use.
    localStorage.removeItem('google_access_token');
    localStorage.removeItem('google_access_token_expiry');
    // Residual account/redirect keys that previously survived logout (audit SEC-003).
    localStorage.removeItem('active_wallet_loginid');
    localStorage.removeItem('deriv_oauth_return_path');
    sessionStorage.removeItem('deriv_oauth_return_path');
    sessionStorage.removeItem('account_token_map');
    sessionStorage.removeItem('active_loginid');
    sessionStorage.removeItem('first_account_selected');
    sessionStorage.removeItem('first_account_loginid');
    sessionStorage.removeItem('query_param_currency');
    Cookies.remove('logged_state');
    Cookies.remove('logged_state', { domain: window.location.hostname });
    Cookies.remove('logged_state', { domain: `.${window.location.hostname.split('.').slice(-2).join('.')}` });
    Cookies.set('logged_state', 'false', { secure: true, sameSite: 'lax' });
    // The client_information cookie is set by CoreStoreProvider on the root-domain
    // variant; remove it across the same domain variants (audit SEC-003).
    Cookies.remove('client_information');
    Cookies.remove('client_information', { domain: window.location.hostname });
    Cookies.remove('client_information', { domain: `.${window.location.hostname.split('.').slice(-2).join('.')}` });
    // Remove the legacy skeleton token map unless a bot is mid-run. The app shell
    // uses the stop-button DOM marker as the running signal (same convention as
    // main.tsx) to avoid a circular import with the api_base service.
    if (!document.getElementById('db-animation__stop-button')) {
        localStorage.removeItem('tokenList');
    }
    // Clear copy trading data on logout (includes connection cleanup)
    // Don't await - cleanup happens in background
    clearAllCopyTradingData().catch(() => {
        // Silent failure
    });
};

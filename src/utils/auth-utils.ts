import { premiumDerivKey, premiumDerivCookieOptions, resetVerifiedPremiumDerivSession } from '@/utils/premium/deriv-session-storage';
import Cookies from 'js-cookie';
import { clearAllCopyTradingData } from '@/services/copy-trading-service';
import { clearStoredOauthReturnPath, clearStoredOauthState } from '@/utils/deriv-oauth';
import { discardPaymentPermissionSnapshot } from '@/utils/payment-permission';
import { removeSessionToken } from '@/utils/session-token-utils';

/**
 * Utility functions for authentication-related operations
 */

export const setLoggedInCookie = () =>
    Cookies.set(premiumDerivKey('logged_state'), 'true', premiumDerivCookieOptions);

export const clearPremiumClientInformationCookie = () =>
    Cookies.remove(premiumDerivKey('client_information'), premiumDerivCookieOptions);

/**
 * Clears the Premium session without touching the Main app.
 */
export const clearAuthData = () => {
    resetVerifiedPremiumDerivSession();
    clearStoredOauthState();
    // A full logout also retires the payment-permission restore point: the
    // next login is a fresh primary (trade-only) grant by design.
    discardPaymentPermissionSnapshot();
    localStorage.removeItem(premiumDerivKey('authToken'));
    localStorage.removeItem(premiumDerivKey('active_loginid'));
    localStorage.removeItem(premiumDerivKey('client.country'));
    localStorage.removeItem(premiumDerivKey('client.email'));
    removeSessionToken();
    localStorage.removeItem(premiumDerivKey('account_type')); // Clear account type when clearing auth data
    localStorage.removeItem(premiumDerivKey('accountsList'));
    localStorage.removeItem(premiumDerivKey('clientAccounts'));
    localStorage.removeItem(premiumDerivKey('client_account_details'));
    localStorage.removeItem(premiumDerivKey('client.accounts'));
    localStorage.removeItem(premiumDerivKey('callback_token'));
    localStorage.removeItem(premiumDerivKey('session_token'));
    localStorage.removeItem(premiumDerivKey('currency'));
    localStorage.removeItem(premiumDerivKey('auth.api_mode'));
    localStorage.removeItem(premiumDerivKey('auth.token_scopes'));
    // Google Drive credential must not survive application logout (audit SEC-002).
    // Drive re-authorization is a single click on the next use.
    localStorage.removeItem(premiumDerivKey('google_access_token'));
    localStorage.removeItem(premiumDerivKey('google_access_token_expiry'));
    // Residual account/redirect keys that previously survived logout (audit SEC-003).
    localStorage.removeItem(premiumDerivKey('active_wallet_loginid'));
    clearStoredOauthReturnPath();
    sessionStorage.removeItem(premiumDerivKey('account_token_map'));
    sessionStorage.removeItem(premiumDerivKey('active_loginid'));
    sessionStorage.removeItem(premiumDerivKey('first_account_selected'));
    sessionStorage.removeItem(premiumDerivKey('first_account_loginid'));
    sessionStorage.removeItem(premiumDerivKey('query_param_currency'));
    sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
    sessionStorage.removeItem(premiumDerivKey('redirect_url'));
    Cookies.set(premiumDerivKey('logged_state'), 'false', premiumDerivCookieOptions);
    clearPremiumClientInformationCookie();
    // Remove the legacy skeleton token map unless a bot is mid-run. The app shell
    // uses the stop-button DOM marker as the running signal (same convention as
    // main.tsx) to avoid a circular import with the api_base service.
    if (!document.getElementById('db-animation__stop-button')) {
        localStorage.removeItem(premiumDerivKey('tokenList'));
    }
    // Clear copy trading data on logout (includes connection cleanup)
    // Don't await - cleanup happens in background
    clearAllCopyTradingData().catch(() => {
        // Silent failure
    });
};

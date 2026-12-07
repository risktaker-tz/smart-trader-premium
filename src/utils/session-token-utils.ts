import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
/**
 * Store the Deriv token for this browser tab only.
 * @param token - The session token to store
 * @param expires - Optional ISO 8601 expiry date string from API
 */
export const setSessionToken = (token: string, expires?: string): void => {
    try {
        sessionStorage.setItem(premiumDerivKey('session_token'), token);
        if (expires) sessionStorage.setItem(premiumDerivKey('session_token_expires_at'), expires);
        localStorage.removeItem(premiumDerivKey('session_token'));
    } catch {
        // Authentication flow reports storage failures to the caller.
    }
};

/**
 * Get the current tab's session token.
 * @returns The session token or null if not found
 */
export const getSessionToken = (): string | null => {
    try {
        return sessionStorage.getItem(premiumDerivKey('session_token'));
    } catch {
        return null;
    }
};

/**
 * Remove the current tab's session token and any legacy persistent copy.
 */
export const removeSessionToken = (): void => {
    try {
        sessionStorage.removeItem(premiumDerivKey('session_token'));
        sessionStorage.removeItem(premiumDerivKey('session_token_expires_at'));
        localStorage.removeItem(premiumDerivKey('session_token'));
    } catch {
        // Best-effort logout cleanup.
    }
};

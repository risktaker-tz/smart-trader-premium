import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { useState } from 'react';
import { useEffect } from 'react';
import Cookies from 'js-cookie';
import RootStore from '@/stores/root-store';
import { clearAuthData } from '@/utils/auth-utils';

/**
 * Provides an object with properties: `oAuthLogout`, `retriggerOAuth2Login`, and `isSingleLoggingIn`.
 *
 * `oAuthLogout` is a function that logs out the user of the OAuth2-enabled app.
 *
 * `retriggerOAuth2Login` is a function that retriggers the OAuth2 login flow to get a new token.
 *
 * `isSingleLoggingIn` is a boolean that indicates whether the user is currently logging in.
 *
 * The `handleLogout` argument is an optional function that will be called after logging out the user.
 * If `handleLogout` is not provided, the function will resolve immediately.
 *
 * @param {{ handleLogout?: () => Promise<void> }} [options] - An object with an optional `handleLogout` property.
 * @returns {{ oAuthLogout: () => Promise<void>; retriggerOAuth2Login: () => Promise<void>; isSingleLoggingIn: boolean }}
 */
export const useOauth2 = ({
    handleLogout,
    client,
}: {
    handleLogout?: () => Promise<void>;
    client?: RootStore['client'];
} = {}) => {
    const [isSingleLoggingIn, setIsSingleLoggingIn] = useState(false);
    const getStoredAccountsList = () => {
        try {
            return JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) ?? '{}');
        } catch {
            localStorage.removeItem(premiumDerivKey('accountsList'));
            return {};
        }
    };

    const accountsList = getStoredAccountsList();
    const isClientAccountsPopulated = Object.keys(accountsList).length > 0;
    const isSilentLoginExcluded =
        window.location.pathname.includes('callback') || window.location.pathname.includes('endpoint');

    const loggedState = Cookies.get(premiumDerivKey('logged_state'));

    useEffect(() => {
        // A named handler that the effect removes on unmount. The previous anonymous
        // listener could never be removed and accumulated once per mount across the
        // hook's consumers (audit PERF-003). setIsSingleLoggingIn is a stable state
        // setter, so the zero-dependency effect preserves the exact same semantics.
        const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
            if (event?.reason?.error?.code === 'InvalidToken') {
                setIsSingleLoggingIn(false);
            }
        };
        window.addEventListener('unhandledrejection', handleUnhandledRejection);
        return () => window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    }, []);

    useEffect(() => {
        const willEventuallySSO = loggedState === 'true' && !isClientAccountsPopulated;
        const willEventuallySLO = loggedState === 'false' && isClientAccountsPopulated;

        if (!isSilentLoginExcluded && (willEventuallySSO || willEventuallySLO)) {
            setIsSingleLoggingIn(true);
        } else {
            setIsSingleLoggingIn(false);
        }
    }, [isClientAccountsPopulated, loggedState, isSilentLoginExcluded]);

    const logoutHandler = async () => {
        client?.setIsLoggingOut(true);
        try {
            if (handleLogout) {
                await handleLogout();
            } else {
                await client?.logout();
            }
        } catch (error) {
            // eslint-disable-next-line no-console
            console.error(error);
        } finally {
            clearAuthData();
        }
    };

    const retriggerOAuth2Login = async () => {
        // OAuth2 login is now handled by redirecting to OAuth URL
        window.location.reload();
    };

    return { oAuthLogout: logoutHandler, retriggerOAuth2Login, isSingleLoggingIn };
};

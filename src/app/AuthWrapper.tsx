import { URLUtils } from '@deriv-com/utils';
import { stripLegacyDerivCredentials } from '@/utils/premium/deriv-session-storage';
import React from 'react';
import ErrorModal from '@/components/error-modal';
import PageError from '@/components/page-error';
import PersistentSplashScreen from '@/components/persistent-splash-screen';
import { InitializationProvider, useInitialization } from '@/contexts/initialization-context';
import { getAuthError } from '@/components/shared/utils/constants/error';
import { observer as globalObserver } from '@/external/bot-skeleton/utils/observer';
import { clearAuthData } from '@/utils/auth-utils';
import { restoreVerifiedSession } from '@/utils/premium/restore-deriv-session';
import App from './App';

const PREMIUM_HOME = `${process.env.PREMIUM_BASE_PATH || '/premium'}/home`;
const RESTORE_RETRY_MESSAGE = 'Could not verify your Premium Deriv session. Please try again.';

const AuthWrapperContent = () => {
    const [isAuthComplete, setIsAuthComplete] = React.useState(false);
    const [tokenError, setTokenError] = React.useState<string | null>(null);
    const [isAuthError, setIsAuthError] = React.useState(false);
    const [restoreUnavailable, setRestoreUnavailable] = React.useState(false);
    const hasInitialized = React.useRef(false);
    const { setAuthComplete: setAuthCompleteInContext } = useInitialization();

    // Sync auth state to initialization context
    React.useEffect(() => {
        setAuthCompleteInContext(isAuthComplete);
    }, [isAuthComplete, setAuthCompleteInContext]);

    React.useEffect(() => {
        const initializeAuth = async () => {
            if (hasInitialized.current) return; // Prevent multiple calls
            hasInitialized.current = true;

            const pathname = window.location.pathname.replace(/\/+$/, '');
            const premiumBase = process.env.PREMIUM_BASE_PATH || '/premium';
            const route = pathname.startsWith(`${premiumBase}/`) ? pathname.slice(premiumBase.length) : pathname;

            // Membership recovery, the OAuth callback, and Administrator Statistics
            // must not consume or replace a stored Premium broker grant on entry.
            if (route === '/apply' || route === '/callback' || /^\/admintz(?:\/|$)|^\/admin_tz(?:\/|$)/i.test(route)) {
                setIsAuthComplete(true);
                return;
            }

            if (stripLegacyDerivCredentials()) {
                setTokenError('This login method is no longer supported. Please sign in again with the current Deriv OAuth flow.');
                setIsAuthComplete(true);
                return;
            }

            try {
                if ((await restoreVerifiedSession()) === 'retry') {
                    setRestoreUnavailable(true);
                }
            } catch {
                setRestoreUnavailable(true);
            }
            URLUtils.filterSearchParams(['lang']);
            setIsAuthComplete(true);
        };

        initializeAuth();
    }, []); // Empty dependency array - only run once

    // Handle rejected Deriv sessions after initial restoration
    React.useEffect(() => {
        const handleInvalidToken = () => {
            // Show the invalid-session error page
            setTokenError(getAuthError().description);
            setIsAuthError(true);
            setIsAuthComplete(true);
        };

        globalObserver.register('InvalidToken', handleInvalidToken);

        return () => {
            globalObserver.unregister('InvalidToken', handleInvalidToken);
        };
    }, [setAuthCompleteInContext]);

    if (restoreUnavailable) {
        return (
            <PageError
                header='Premium sign-in unavailable'
                messages={[RESTORE_RETRY_MESSAGE]}
                redirect_labels={['Try again']}
                redirect_urls={[window.location.href]}
                should_redirect={false}
                buttonOnClick={() => window.location.reload()}
            />
        );
    }

    // Show error page if there's an authentication error
    if (tokenError && isAuthError) {
        const authError = getAuthError();
        return (
            <PageError
                header={authError.header}
                messages={[authError.description]}
                redirect_labels={[authError.cta_label]}
                redirect_urls={[PREMIUM_HOME]}
                should_redirect={false}
                buttonOnClick={() => {
                    // Clear auth data and redirect to login only when user clicks the button
                    clearAuthData();
                    window.location.assign(PREMIUM_HOME);
                }}
            />
        );
    }

    // Show error modal for other types of errors (keep existing behavior for non-auth errors)
    if (tokenError) {
        return <ErrorModal messages={[tokenError]} />;
    }

    if (!isAuthComplete) {
        return null; // Persistent splash screen will be shown
    }

    // If no accounts and not on special routes, render App which will show landing page
    // The Layout component will handle showing landing page
    return <App />;
};

export const AuthWrapper = () => {
    return (
        <InitializationProvider>
            <PersistentSplashScreen />
            <AuthWrapperContent />
        </InitializationProvider>
    );
};

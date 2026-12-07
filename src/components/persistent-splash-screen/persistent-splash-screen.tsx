import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import React from 'react';
import Cookies from 'js-cookie';
import SplashScreen from '@/components/splash-screen';
import { useInitialization } from '@/contexts/initialization-context';

const PersistentSplashScreen = () => {
    const { isInitializationComplete, state } = useInitialization();
    const [hasWaitedForAuthenticatedShell, setHasWaitedForAuthenticatedShell] = React.useState(false);

    const hasStoredTradingSession = () => {
        if (typeof window === 'undefined') return false;

        try {
            const accountsList = JSON.parse(window.localStorage.getItem(premiumDerivKey('accountsList')) || '{}');
            const clientAccounts = JSON.parse(window.localStorage.getItem(premiumDerivKey('clientAccounts')) || '{}');
            const hasAccounts =
                Object.keys(accountsList).length > 0 ||
                Object.keys(clientAccounts).length > 0 ||
                Boolean(window.localStorage.getItem(premiumDerivKey('authToken')) || window.localStorage.getItem(premiumDerivKey('session_token')));

            return hasAccounts;
        } catch {
            return Boolean(window.localStorage.getItem(premiumDerivKey('authToken')) || window.localStorage.getItem(premiumDerivKey('session_token')));
        }
    };
    
    // Check if we're on a route that doesn't need full initialization
    // Use window.location (works before Router is initialized)
    const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    const isCallbackPage = pathname === '/callback';
    const isEndpointPage = pathname.includes('endpoint');
    const isSimpleRoute = pathname.startsWith('/admin_tz') || pathname.startsWith('/tutorials');
    const isLoggedInCookie = Cookies.get(premiumDerivKey('logged_state')) === 'true';
    const hasTradingSession = hasStoredTradingSession();
    const isPublicRoute =
        (!isLoggedInCookie || !hasTradingSession) && !isCallbackPage && !isEndpointPage && !isSimpleRoute;
    const hasAuthenticatedShell =
        isLoggedInCookie &&
        hasTradingSession &&
        state.isAuthComplete &&
        state.isAppContentReady;

    React.useEffect(() => {
        if (!isLoggedInCookie || !hasTradingSession || !state.isAuthComplete || state.isAppContentReady) {
            setHasWaitedForAuthenticatedShell(false);
            return;
        }

        const timeout = window.setTimeout(() => {
            setHasWaitedForAuthenticatedShell(true);
        }, 15000);

        return () => window.clearTimeout(timeout);
    }, [hasTradingSession, isLoggedInCookie, state.isAppContentReady, state.isAuthComplete]);
    
    // Determine loading message based on current initialization state
    const getLoadingMessage = () => {
        if (state.loadingMessage) {
            return state.loadingMessage;
        }
        
        if (!state.isAuthComplete) {
            return 'Authenticating...';
        }
        
        if (isSimpleRoute) {
            // Simple routes (admin, tutorials) only need auth to be complete
            return null;
        }

        if (isPublicRoute) {
            return null;
        }
        
        if (!state.isApiInitialized || !state.isStoreReady) {
            return 'Initializing...';
        }
        
        if (!state.isAppContentReady) {
            return 'Loading application...';
        }
        
        return null;
    };

    // For simple routes (admin, tutorials), hide splash screen once auth is complete
    // Public unauthenticated routes should show the landing page without waiting for trading API data
    // For regular routes, wait for all initialization including app content (normal behavior)
    const shouldHideSplash = isPublicRoute
        ? true
        : isSimpleRoute
          ? state.isAuthComplete
          : hasAuthenticatedShell || hasWaitedForAuthenticatedShell || isInitializationComplete;

    // Keep splash screen visible until all initialization is complete
    // Once complete, it will fade out but remain mounted (prevents animation restart)
    return (
        <SplashScreen 
            loadingMessage={getLoadingMessage() || undefined}
            isVisible={!shouldHideSplash}
        />
    );
};

export default PersistentSplashScreen;

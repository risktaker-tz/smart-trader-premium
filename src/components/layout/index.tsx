import { isVerifiedPremiumDerivAccount, premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import Cookies from 'js-cookie';
import { Outlet } from 'react-router-dom';
import { api_base } from '@/external/bot-skeleton';
import { useDevice } from '@deriv-com/ui';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { useApiBase } from '@/hooks/useApiBase';
import { useInitialization } from '@/contexts/initialization-context';
import { crypto_currencies_display_order, fiat_currencies_display_order } from '../shared';
import Footer from './footer';
import AppHeader from './header';
import Body from './main-body';
import LandingPage from '@/pages/landing/landing-page';
import { FloatingMaterialsHost } from '@/components/premium/materials/floating/controls';
import BubbleLabOverlay from '@/components/bubble-lab/BubbleLabOverlay';
import { PremiumProvider } from '@/components/premium/premium-context';
import PremiumGate from '@/components/premium/premium-gate';
import './layout.scss';
import './premium-gold.scss';

const Layout = observer(() => {
    const { isDesktop } = useDevice();
    const store = useStore();
    const { isAuthorized } = useApiBase();
    const { state } = useInitialization();
    
    const client = store?.client;
    
    const pathname = window.location.pathname;
    const isCallbackPage = pathname === '/callback' || pathname === `${process.env.PREMIUM_BASE_PATH || '/premium'}/callback`;
    const isAdminPage = pathname.startsWith('/admin_tz') || pathname.startsWith('/adminTZ');
    // Only the mounted Premium application gets the gold finish, not the
    // public marketing pages, the root Smart Traders app or administration.
    const isPremiumAppPath = /^\/premium\/(?:home|guides|materials|tutorials)(?:\/|$)/.test(pathname);

    const verifiedTradingSession = isVerifiedPremiumDerivAccount(
        localStorage.getItem(premiumDerivKey('authToken')),
        localStorage.getItem(premiumDerivKey('active_loginid'))
    );
    const isLoggedInCookie = Cookies.get(premiumDerivKey('logged_state')) === 'true';
    const isEndpointPage = pathname.includes('endpoint');
    const checkClientAccount = JSON.parse(localStorage.getItem(premiumDerivKey('clientAccounts')) ?? '{}');
    const getQueryParams = new URLSearchParams(window.location.search);
    const currency = getQueryParams.get('account') ?? '';
    const accountsList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) ?? '{}');
    const isClientAccountsPopulated = Object.keys(accountsList).length > 0;
    const hasStoredTradingSession =
        isLoggedInCookie &&
        isClientAccountsPopulated &&
        Boolean(localStorage.getItem(premiumDerivKey('client_account_details')) || localStorage.getItem(premiumDerivKey('clientAccounts'))) &&
        Boolean(localStorage.getItem(premiumDerivKey('authToken')) || localStorage.getItem(premiumDerivKey('session_token')));
    // Check if user is logged in - stored OAuth account data is enough to render the private shell
    // while the Deriv WebSocket reconnects in the background.
    const isLoggedIn = verifiedTradingSession && !!(client?.is_logged_in || isAuthorized || hasStoredTradingSession);
    const ifClientAccountHasCurrency =
        Object.values(checkClientAccount).some((account: any) => account.currency === currency) ||
        currency === 'demo' ||
        currency === '';
    const [clientHasCurrency, setClientHasCurrency] = useState(ifClientAccountHasCurrency);
    const [isAuthenticating, setIsAuthenticating] = useState(true); // Start with true to prevent flashing

    // Expose setClientHasCurrency to window for global access
    useEffect(() => {
        (window as any).setClientHasCurrency = setClientHasCurrency;

        return () => {
            delete (window as any).setClientHasCurrency;
        };
    }, []);

    const validCurrencies = [...fiat_currencies_display_order, ...crypto_currencies_display_order];
    const query_currency = (getQueryParams.get('account') ?? '')?.toUpperCase();
    const isCurrencyValid = validCurrencies.includes(query_currency);
    const api_accounts: any[][] = [];
    const subscription_ref = useRef<{ unsubscribe: () => void } | undefined>(undefined);

    const validateApiAccounts = ({ data }: any) => {
        if (data.msg_type === 'authorize') {
            const account_list = data?.authorize?.account_list || [];
            const account_list_filter = account_list.filter((acc: any) => acc.is_disabled === 0);
            api_accounts.push(account_list_filter || []);
            const allCurrencies = new Set(Object.values(checkClientAccount).map((acc: any) => acc.currency));

            // Skip disabled accounts when checking for missing currency
            const accounts = api_accounts.flat();
            const hasMissingCurrency = accounts.some(data => {
                if (!allCurrencies.has(data.currency)) {
                    sessionStorage.setItem(premiumDerivKey('query_param_currency'), data.currency);
                    return true;
                }
                return false;
            });

            let hasMissingToken = false;
            let missingTokenCurrency = '';

            for (const acc of account_list_filter) {
                if (acc.loginid && !accountsList[acc.loginid]) {
                    hasMissingToken = true;
                    missingTokenCurrency = acc.currency || '';
                    // Store the missing token's currency in session storage
                    if (missingTokenCurrency) {
                        sessionStorage.setItem(premiumDerivKey('query_param_currency'), missingTokenCurrency);
                    }
                    break;
                }
            }

            if (hasMissingCurrency || hasMissingToken) {
                setClientHasCurrency(false);
            } else {
                const account_list_ =
                    account_list_filter?.find((acc: { currency: string }) => acc.currency === currency) ||
                    account_list_filter?.[0];

                const accountCurrency =
                    sessionStorage.getItem(premiumDerivKey('query_param_currency')) || account_list_?.currency || 'USD';
                const url = new URL(window.location.href);
                if (!url.searchParams.has('account')) {
                    url.searchParams.set('account', accountCurrency);
                    window.history.replaceState(window.history.state, '', url);
                }
                setClientHasCurrency(true);
            }

            if (subscription_ref.current) {
                subscription_ref.current?.unsubscribe();
                subscription_ref.current = undefined;
            }
        }
    };

    useEffect(() => {
        if (isCurrencyValid && api_base.api) {
            // Subscribe to the onMessage event
            const is_valid_currency = currency && validCurrencies.includes(currency.toUpperCase());
            if (!is_valid_currency) return;
            subscription_ref.current = api_base.api.onMessage().subscribe(validateApiAccounts);
        }
        // The previous render-scoped subscription handle could never be released on
        // unmount — the unsubscribe only ran when an authorize message arrived. Keep
        // the in-callback unsubscribe as the fast path and add the effect cleanup
        // (audit RT-001).
        return () => {
            subscription_ref.current?.unsubscribe();
            subscription_ref.current = undefined;
        };
    }, []);

    useEffect(() => {
        // Always set the currency in session storage, even if the user is not logged in
        // This ensures the currency is available on the callback page
        setIsAuthenticating(true);
        if (currency) {
            sessionStorage.setItem(premiumDerivKey('query_param_currency'), currency);
        }

        // Authentication is now handled by the OAuth flow
        setIsAuthenticating(false);
    }, [isLoggedInCookie, isClientAccountsPopulated, isEndpointPage, isCallbackPage, clientHasCurrency, currency]);

    // Add a state to track if initial authentication check is complete
    const [isInitialAuthCheckComplete, setIsInitialAuthCheckComplete] = useState(false);

    // Effect to mark initial auth check as complete after a short delay
    useEffect(() => {
        if (!isAuthenticating && !isInitialAuthCheckComplete) {
            // Wait a bit to ensure all state updates have propagated
            const timer = setTimeout(() => {
                setIsInitialAuthCheckComplete(true);
            }, 500); // Give it enough time to stabilize

            return () => clearTimeout(timer);
        }
    }, [isAuthenticating, isInitialAuthCheckComplete]);

    // Show landing page if user is not logged in (except on special routes)
    // CRITICAL: Must wait for initialization to complete first
    // If we show landing page before initialization completes:
    // - <Outlet /> never renders
    // - AppRoot never renders  
    // - AppContent never renders
    // - setAppContentReady never called
    // - Splash screen hangs forever waiting for isAppContentReady
    if (state.isAuthComplete && !isLoggedIn && !isCallbackPage && !isAdminPage && !isEndpointPage) {
        return (
            <PremiumProvider>
                <PremiumGate>
                    <LandingPage />
                </PremiumGate>
            </PremiumProvider>
        );
    }

    return (
        <PremiumProvider>
            <div className={clsx('layout', 'mobile-viewport-fix', { responsive: isDesktop, 'premium-gold-shell': isPremiumAppPath })}>
                {!isCallbackPage && !isAdminPage && <AppHeader isAuthenticating={isAuthenticating || !isInitialAuthCheckComplete} />}
                <Body>
                    {/* Premium membership gate: unverified / pending / suspended
                        members see the access workflow instead of the trading app.
                        OAuth callback, admin and public content bypass the gate. */}
                    <PremiumGate>
                        <Outlet />
                        <FloatingMaterialsHost />
                    </PremiumGate>
                </Body>
                {!isCallbackPage && !isAdminPage && isDesktop && <Footer />}
                {/* Bubble Lab floating assistant — renders only when enabled AND the
                    Trading Lab bridge is registered (supported context). */}
                <BubbleLabOverlay />
            </div>
        </PremiumProvider>
    );
});

export default Layout;

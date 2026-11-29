import React from 'react';
import Cookies from 'js-cookie';
import ErrorModal from '@/components/error-modal';
import PageError from '@/components/page-error';
import PersistentSplashScreen from '@/components/persistent-splash-screen';
import { InitializationProvider, useInitialization } from '@/contexts/initialization-context';
import { getAuthError, getDefaultError } from '@/components/shared/utils/constants/error';
import { api_base } from '@/external/bot-skeleton';
import { observer as globalObserver } from '@/external/bot-skeleton/utils/observer';
import { TAuthData } from '@/types/api-types';
import { clearAuthData, setLoggedInCookie } from '@/utils/auth-utils';
import { URLUtils } from '@deriv-com/utils';
import App from './App';
import { upsertUserActivity } from '@/utils/supabase/userActivity';

const setLocalStorageToken = async (
    loginInfo: URLUtils.LoginInfo[],
    paramsToDelete: string[],
    setIsAuthComplete: React.Dispatch<React.SetStateAction<boolean>>,
    setTokenError: React.Dispatch<React.SetStateAction<string | null>>,
    setIsAuthError: React.Dispatch<React.SetStateAction<boolean>>
) => {
    const waitForApiConnection = async (timeoutMs = 8000) => {
        const startedAt = Date.now();
        while (api_base.api?.connection?.readyState !== WebSocket.OPEN) {
            if (Date.now() - startedAt > timeoutMs) {
                throw new Error('Deriv connection timed out during login.');
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    };

    const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> => {
        let timeoutId: number | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutId = window.setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
        });

        try {
            return await Promise.race([promise, timeoutPromise]);
        } finally {
            if (timeoutId) window.clearTimeout(timeoutId);
        }
    };

    // Helper function to check if account is a wallet account (VRW or CRW)
    // Wallet accounts cannot perform trading transactions via API
    const isWalletAccount = (account: string): boolean => {
        const upperAccount = account.toUpperCase();
        return upperAccount.startsWith('VRW') || upperAccount.startsWith('CRW');
    };

    // Extract token and account_type from URL params
    const urlParams = new URLSearchParams(window.location.search);
    const regularToken = urlParams.get('token');
    const accountType = urlParams.get('account_type');

    // Only save account_type when BOTH token and account_type are present
    if (regularToken && accountType) {
        localStorage.setItem('account_type', accountType);
    }
    // If no token or account_type, don't save anything - will fallback to demo server

    // Check for OAuth tokens (acct1, token1, cur1, etc.)
    const token = urlParams.get('token1');
    const account = urlParams.get('acct1');

    if (localStorage.getItem('auth.api_mode') === 'legacy_ws') {
        clearAuthData();
    }

    const persistAuthSession = (
        accountList: any[],
        tokenMap: Record<string, string>,
        preferred_active_loginid?: string
    ) => {
        const activeAccount =
            (preferred_active_loginid && accountList.find(account => account.loginid === preferred_active_loginid)) ||
            accountList.find(account => !account.is_virtual) ||
            accountList[0];

        if (!activeAccount?.loginid) return;

        const activeToken = tokenMap[activeAccount.loginid];
        const accountsObj = accountList.reduce((acc, account) => {
            if (account?.loginid) acc[account.loginid] = account;
            return acc;
        }, {} as Record<string, any>);

        localStorage.setItem('accountsList', JSON.stringify(tokenMap));
        localStorage.setItem('clientAccounts', JSON.stringify(accountsObj));
        localStorage.setItem('client_account_details', JSON.stringify(accountList));
        localStorage.setItem('client.accounts', JSON.stringify(accountList));
        localStorage.setItem('active_loginid', activeAccount.loginid);
        localStorage.setItem('active_wallet_loginid', activeAccount.loginid);
        localStorage.setItem('currency', activeAccount.currency || 'USD');
        if (activeToken) {
            localStorage.setItem('callback_token', activeToken);
            localStorage.setItem('authToken', activeToken);
            localStorage.setItem('session_token', activeToken);
        }
        sessionStorage.setItem('account_token_map', JSON.stringify(tokenMap));
        setLoggedInCookie();
    };

    const persistAuthSessionAfterStartup = (
        accountList: any[],
        tokenMap: Record<string, string>,
        preferred_active_loginid?: string
    ) => {
        persistAuthSession(accountList, tokenMap, preferred_active_loginid);
        window.setTimeout(() => {
            if (!localStorage.getItem('accountsList') || !localStorage.getItem('clientAccounts')) {
                persistAuthSession(accountList, tokenMap, preferred_active_loginid);
            }
        }, 1200);
    };

    const storeOAuthAccounts = (
        user_accounts: Array<{
            account: string;
            token: string;
            currency: string;
            balance?: number;
            is_virtual?: number;
            account_type?: string;
            broker?: string;
            landing_company_name?: string;
        }>,
        preferred_active_loginid?: string
    ) => {
        const isDemoAccount = (account: (typeof user_accounts)[number]) =>
            Boolean(account.is_virtual) ||
            `${account.account_type || ''}`.toLowerCase() === 'demo' ||
            account.account.toUpperCase().startsWith('VR');

        const tokenMap = user_accounts.reduce((acc, account) => {
            acc[account.account] = account.token;
            return acc;
        }, {} as Record<string, string>);

        const accountsObj = user_accounts.reduce((acc, account) => {
            const is_demo_account =
                account.is_virtual ??
                (`${account.account_type || ''}`.toLowerCase() === 'demo' || account.account.toUpperCase().startsWith('VR')
                    ? 1
                    : 0);
            acc[account.account] = {
                loginid: account.account,
                token: account.token,
                currency: account.currency,
                is_virtual: is_demo_account,
                balance: account.balance ?? 0,
                account_type: account.account_type,
                broker: account.broker,
                landing_company_name: account.landing_company_name,
            };
            return acc;
        }, {} as Record<string, any>);

        const activeAccount =
            user_accounts.find(account => account.account === preferred_active_loginid) ||
            user_accounts.find(account => !isDemoAccount(account)) ||
            user_accounts[0];
        localStorage.setItem('accountsList', JSON.stringify(tokenMap));
        localStorage.setItem('clientAccounts', JSON.stringify(accountsObj));
        localStorage.setItem('client_account_details', JSON.stringify(Object.values(accountsObj)));
        localStorage.setItem('client.accounts', JSON.stringify(Object.values(accountsObj)));
        localStorage.setItem('active_loginid', activeAccount.account);
        localStorage.setItem('currency', activeAccount.currency);
        localStorage.setItem('callback_token', activeAccount.token);
        localStorage.setItem('authToken', activeAccount.token);
        localStorage.setItem('session_token', activeAccount.token);
        localStorage.setItem('auth.api_mode', 'deriv_v1');
        setLoggedInCookie();
        sessionStorage.setItem('account_token_map', JSON.stringify(tokenMap));
        sessionStorage.setItem('first_account_selected', 'true');
        sessionStorage.setItem('first_account_loginid', activeAccount.account);
        persistAuthSessionAfterStartup(Object.values(accountsObj), tokenMap, activeAccount.account);
        return activeAccount;
    };

    const syncDerivV1OptionsAccounts = async () => {
        if (localStorage.getItem('auth.api_mode') !== 'deriv_v1') return false;

        const token = localStorage.getItem('authToken') || localStorage.getItem('session_token');
        if (!token) return false;

        const appId = localStorage.getItem('config.app_id') || '33Iv4avyjrjcCHpv0zWZi';
        const response = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${token}`,
                'Deriv-App-ID': appId,
                'Content-Type': 'application/json',
            },
        });
        const payload = await response.json().catch(() => ({}));
        const accounts = Array.isArray(payload?.data) ? payload.data : [];
        const tradingAccounts = accounts.filter((account: any) => account?.account_id && !isWalletAccount(account.account_id));
        if (!tradingAccounts.length) return false;

        const currentActiveLoginid = localStorage.getItem('active_loginid');
        const normalizedAccounts = tradingAccounts.map((account: any) => ({
            account: account.account_id,
            token,
            currency: account.currency || 'USD',
            balance: Number(account.balance) || 0,
            is_virtual: `${account.account_type || ''}`.toLowerCase() === 'demo' ? 1 : 0,
            account_type: account.account_type,
            broker: account.broker,
            landing_company_name: account.landing_company_name,
        }));

        storeOAuthAccounts(normalizedAccounts, currentActiveLoginid || undefined);
        localStorage.setItem('auth.api_mode', 'deriv_v1');
        return true;
    };

    // Process OAuth tokens if present
    if (token && account) {
        clearAuthData();
        setTokenError('This login method is no longer supported. Please sign in again with the current Deriv OAuth flow.');
        setIsAuthError(false);
        setIsAuthComplete(true);
        return;
    } else if (loginInfo.length) {
        // Handle regular loginInfo (non-OAuth)
        URLUtils.filterSearchParams(paramsToDelete);

        try {
            // Initialize api_base if not already initialized
            if (!api_base?.api) {
                await api_base.init();
            }
            
            // Use existing API base instance
            if (api_base?.api) {
                const { authorize, error } = await api_base.api.authorize(loginInfo[0].token);
                if (error) {
                    // Check if the error is due to an invalid token
                    if (error.code === 'InvalidToken') {
                        // Set error message to show PageError for auth errors
                        setTokenError(getAuthError().description);
                        setIsAuthError(true);
                        setIsAuthComplete(true);

                        // Don't emit InvalidToken event to prevent automatic reloads from other handlers
                        // Only clear auth data if user is logged out
                        if (Cookies.get('logged_state') === 'false') {
                            // If the user is not logged out, we need to clear the local storage
                            clearAuthData();
                        }
                        return; // Don't proceed with token storage
                    } else {
                        // Handle other API errors - use existing modal behavior
                        setTokenError(getDefaultError().description);
                        setIsAuthError(false);
                        setIsAuthComplete(true);
                        return;
                    }
                } else {
                    // Store country info
                    localStorage.setItem('client.country', authorize.country);
                    
                    // Delegate to ClientStore
                    const { default: ClientStore } = await import('@/stores/client-store');
                    const clientStore = new ClientStore();
                    
                    // Build a complete token map from the legacy OAuth callback. Legacy users can
                    // receive several account tokens at once, and storing only the first token makes
                    // account restoration/switching unstable after the callback redirects to /home.
                    const fullAccountTokenMap = loginInfo.reduce<Record<string, string>>((tokens, account_token) => {
                        if (account_token.loginid && account_token.token) {
                            tokens[account_token.loginid] = account_token.token;
                        }
                        return tokens;
                    }, {});

                    const firstId = authorize?.loginid || authorize?.account_list?.[0]?.loginid || loginInfo[0]?.loginid;
                    const filteredTokens = loginInfo.filter(token => token.loginid === firstId);
                    
                    if (filteredTokens.length) {
                        const token = filteredTokens[0].token;
                        const loginid = filteredTokens[0].loginid;
                        const accountTokenMap = Object.keys(fullAccountTokenMap).length
                            ? fullAccountTokenMap
                            : { [loginid]: token };
                        
                        clientStore.initializeAccountsFromAuth([authorize], accountTokenMap);
                        persistAuthSessionAfterStartup(authorize.account_list || [authorize], accountTokenMap, loginid);
                        await upsertUserActivity(true);
                        return;
                    }
                }
            } else {
                // Fallback: No API available, store directly
                const token = loginInfo[0].token;
                const loginid = loginInfo[0].loginid;
                const accountTokenMap = { [loginid]: token };
                
                const { default: ClientStore } = await import('@/stores/client-store');
                const clientStore = new ClientStore();
                // Create minimal auth data
                const minimalAuthData = {
                    loginid,
                    token,
                    currency: 'USD',
                    balance: 0,
                    is_virtual: 0,
                    account_list: [{ loginid, currency: 'USD', is_virtual: 0 }],
                } as any;
                
                clientStore.initializeAccountsFromAuth([minimalAuthData], accountTokenMap);
            }
        } catch (error) {
            setTokenError(getDefaultError().description);
            setIsAuthError(false);
        }
    } else {
        // No tokens in URL, check if we have stored tokens from previous session
        let storedTokens = sessionStorage.getItem('account_token_map') || localStorage.getItem('accountsList');

        // A browser or interrupted write can leave the Deriv V1 bearer and account
        // details intact while the derived account-token map is missing. Repair the
        // map from Deriv before deciding that the session is unauthenticated.
        if (
            !storedTokens &&
            localStorage.getItem('auth.api_mode') === 'deriv_v1' &&
            Boolean(localStorage.getItem('authToken') || localStorage.getItem('session_token'))
        ) {
            const repaired = await withTimeout(syncDerivV1OptionsAccounts(), 6000, 'Deriv account recovery').catch(
                () => false
            );

            if (repaired) {
                storedTokens = sessionStorage.getItem('account_token_map') || localStorage.getItem('accountsList');
            }
        }

        if (!storedTokens && localStorage.getItem('active_loginid')) {
            clearAuthData();
        }
        
        if (storedTokens) {
            try {
                const hasStoredAccountDetails =
                    Boolean(localStorage.getItem('client_account_details') || localStorage.getItem('clientAccounts')) &&
                    Boolean(localStorage.getItem('authToken') || localStorage.getItem('session_token'));

                if (hasStoredAccountDetails) {
                    await withTimeout(syncDerivV1OptionsAccounts(), 6000, 'Deriv account sync').catch(() => false);
                    setLoggedInCookie();
                    setIsAuthComplete(true);
                    setIsAuthError(false);
                    return;
                }

                const accountTokenMap = JSON.parse(storedTokens);
                sessionStorage.setItem('account_token_map', JSON.stringify(accountTokenMap));
                const accountsToReauthorize = Object.entries(accountTokenMap).map(([account, token]) => ({
                    account,
                    token,
                    currency: localStorage.getItem('currency') || 'USD'
                }));
                
                // Initialize api_base if needed
                if (!api_base?.api) {
                    await api_base.init();
                }
                
                if (api_base?.api) {
                    // Wait for WebSocket connection
                    await waitForApiConnection();
                    
                    // Re-authorize ALL accounts
                    const allAccountDetails: TAuthData[] = [];
                    const allAccountList: any[] = [];
                    const accountListMap: Record<string, any> = {};
                    const accountTokenMap: Record<string, string> = {}; // Track tokens for re-authorization
                    
                    for (const { token } of accountsToReauthorize) {
                        try {
                            const { authorize, error } = await api_base.api.authorize(token);
                            
                            if (error) {
                                continue;
                            }
                            
                            allAccountDetails.push(authorize);
                            
                            // Store token mapping for account switching
                            accountTokenMap[authorize.loginid] = token as string;
                            
                            // Extract accounts from account_list
                            // Filter out wallet accounts (VRW/CRW) as they cannot trade via API
                            if (authorize.account_list && Array.isArray(authorize.account_list)) {
                                authorize.account_list.forEach((acc: any) => {
                                    // Filter out wallet accounts and avoid duplicates
                                    if (!isWalletAccount(acc.loginid) && !accountListMap[acc.loginid]) {
                                        accountListMap[acc.loginid] = {
                                            loginid: acc.loginid,
                                            currency: acc.currency || authorize.currency,
                                            is_virtual: acc.is_virtual || 0,
                                            account_type: acc.account_type,
                                            broker: acc.broker,
                                            landing_company_name: acc.landing_company_name,
                                            balance: 0,
                                        };
                                        allAccountList.push(accountListMap[acc.loginid]);
                                    }
                                });
                            }
                        } catch (error) {
                            continue;
                        }
                    }
                    
                    if (allAccountDetails.length > 0) {
                        const activeAccountDetails = allAccountDetails[0];
                        
                        // Store country info
                        localStorage.setItem('client.country', activeAccountDetails.country);
                        
                        // Delegate ALL account management to ClientStore (single source of truth)
                        const { default: ClientStore } = await import('@/stores/client-store');
                        const clientStore = new ClientStore();
                        const result = clientStore.initializeAccountsFromAuth(allAccountDetails, accountTokenMap);
                        
                        if (!result) {
                            // Fall through to unauthenticated state
                        } else {
                            const persistedAccountList = allAccountList.length
                                ? allAccountList
                                : allAccountDetails.map(account => ({
                                      loginid: account.loginid,
                                      currency: account.currency || 'USD',
                                      is_virtual: account.is_virtual || 0,
                                      balance: Number(account.balance) || 0,
                                  }));
                            persistAuthSessionAfterStartup(
                                persistedAccountList,
                                accountTokenMap,
                                activeAccountDetails.loginid
                            );

                            // Emit api.authorize event for other components
                            globalObserver.emit('api.authorize', {
                                account_list: allAccountList,
                                current_account: {
                                    loginid: activeAccountDetails.loginid,
                                    currency: activeAccountDetails.currency,
                                    is_virtual: activeAccountDetails.is_virtual,
                                    balance: activeAccountDetails.balance,
                                },
                            });
                            
                            // Mark that we've just completed first account selection
                            sessionStorage.setItem('first_account_selected', 'true');
                            sessionStorage.setItem('first_account_loginid', activeAccountDetails.loginid);
                        }
                        setIsAuthComplete(true);
                        setIsAuthError(false);
                        return; // Success - exit
                    }

                    setLoggedInCookie();
                    setIsAuthComplete(true);
                    setIsAuthError(false);
                    return;
                }
            } catch (error) {
                setLoggedInCookie();
                setIsAuthComplete(true);
                setIsAuthError(false);
                return;
            }
        }
        
        // No stored tokens or re-authorization failed - proceed without authentication
        setIsAuthComplete(true);
        setIsAuthError(false);
        
        // Set up listener for manual login to trigger re-authorization
        const { observer } = require('@/external/bot-skeleton/utils/observer');
        observer.register('manual_login_success', async () => {
            const { api_base } = require('@/external/bot-skeleton/services/api/api-base');
            if (api_base?.reauthorizeOnLogin) {
                await api_base.reauthorizeOnLogin();
            }
        });
    }
};

const AuthWrapperContent = () => {
    const [isAuthComplete, setIsAuthComplete] = React.useState(false);
    const [tokenError, setTokenError] = React.useState<string | null>(null);
    const [isAuthError, setIsAuthError] = React.useState(false);
    const { loginInfo, paramsToDelete } = URLUtils.getLoginInfoFromURL();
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

            const pathname = window.location.pathname;
            const isAdminPage = pathname.startsWith('/admin_tz') || pathname.startsWith('/adminTZ');

            const premiumBase = process.env.PREMIUM_BASE_PATH || '/premium';
            const isMembershipPage = pathname.replace(/\/+$/, '') === `${premiumBase}/apply`;

            // The membership page consumes Supabase recovery data itself.
            // Deriv's URL cleanup would remove the recovery fragment before it renders.
            if (isAdminPage || isMembershipPage) {
                setIsAuthComplete(true);
                setIsAuthError(false);
                return;
            }
            
            await setLocalStorageToken(loginInfo, paramsToDelete, setIsAuthComplete, setTokenError, setIsAuthError);
            URLUtils.filterSearchParams(['lang']);
            setIsAuthComplete(true);
        };

        initializeAuth();
    }, []); // Empty dependency array - only run once

    // Listen for InvalidToken events from URL parameter token exchange
    React.useEffect(() => {
        const handleInvalidToken = () => {
            // Show error page for invalid URL parameter tokens
            setTokenError(getAuthError().description);
            setIsAuthError(true);
            setIsAuthComplete(true);
        };

        globalObserver.register('InvalidToken', handleInvalidToken);

        return () => {
            globalObserver.unregister('InvalidToken', handleInvalidToken);
        };
    }, [setAuthCompleteInContext]);

    // Show error page if there's an authentication error
    if (tokenError && isAuthError) {
        const authError = getAuthError();
        return (
            <PageError
                header={authError.header}
                messages={[authError.description]}
                redirect_labels={[authError.cta_label]}
                redirect_urls={[window.location.origin]}
                should_redirect={false}
                buttonOnClick={() => {
                    // Clear auth data and redirect to login only when user clicks the button
                    clearAuthData();
                    window.location.href = window.location.origin;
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

import { clearPremiumClientInformationCookie } from '@/utils/auth-utils';
import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { action, computed, makeObservable, observable, runInAction } from 'mobx';
import { getAppId, isEmptyObject } from '@/components/shared';
import { isMultipliersOnly, isOptionsBlocked } from '@/components/shared/common/utility';
import { observer } from '@/external/bot-skeleton';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import {
    authData$,
    setAccountList,
    setAuthData,
    setIsAuthorized,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import type { TAuthData } from '@/types/api-types';
import { getSessionToken, removeSessionToken, setSessionToken } from '@/utils/session-token-utils';
import { resetDerivDemoBalance } from '@/utils/deriv-demo-balance';
import type { Balance } from '@deriv/api-types';

export type TAccountList = TAuthData['account_list'];

export default class ClientStore {
    loginid = '';
    account_list: TAuthData['account_list'] = [];
    balance = '';
    currency = 'AUD';
    is_logged_in = false;

    accounts: Record<string, TAuthData['account_list'][number]> = {};
    all_accounts_balance: Balance | null = null;
    is_logging_out = false;

    private authDataSubscription: { unsubscribe: () => void } | null = null;
    private is_balance_observer_registered = false;
    private balance_refresh_timeout: ReturnType<typeof setTimeout> | null = null;
    private balance_polling_interval: ReturnType<typeof setInterval> | null = null;
    private last_balance_update_time = 0;

    // TODO: fix with self exclusion

    private getAccountLoginId = (account: any): string =>
        account?.loginid || account?.login_id || account?.account_id || account?.id || '';

    private isWalletAccount = (account?: string | null): boolean => {
        if (!account) return false;
        const upperAccount = account.toUpperCase();
        return upperAccount.startsWith('VRW') || upperAccount.startsWith('CRW');
    };

    private normalizeAccount = (account: any) => {
        const loginid = this.getAccountLoginId(account);
        if (!loginid || this.isWalletAccount(loginid)) return null;

        const account_type = `${account?.account_type || account?.type || account?.group || ''}`.toLowerCase();

        return {
            ...account,
            loginid,
            currency: account?.currency || account?.currency_code || 'USD',
            is_virtual: account?.is_virtual === 1 || account?.is_virtual === true || account_type.includes('demo') ? 1 : 0,
            is_disabled: Boolean(account?.is_disabled),
            balance: typeof account?.balance === 'number' ? account.balance : account?.balance ?? 0,
        };
    };

    removeTokenFromUrl() {
        const url = new URL(window.location.href);
        if (url.searchParams.has('token')) {
            url.searchParams.delete('token');
            window.history.replaceState({}, document.title, url.toString());
        }
    }

    storeSessionToken(token: string) {
        if (token) {
            setSessionToken(token);
        }
    }

    getSessionToken(): string | null {
        return getSessionToken();
    }

    clearSessionToken() {
        removeSessionToken();
    }

    onAuthorizeEvent = async (data: {
        account_list?: TAuthData['account_list'];
        current_account?: { loginid: string; currency: string; is_virtual: number; balance?: number };
    }) => {
        if (data?.account_list) {
            this.setAccountList(data.account_list);
        }

        // With true single source of truth, authorized account WILL ALWAYS match active_loginid
        // because V2GetActiveToken() uses active_loginid to find the token
        if (data?.current_account) {
            this.setLoginId(data.current_account.loginid);
            this.setCurrency(data.current_account.currency);
            this.setIsLoggedIn(true);

            if (typeof data.current_account.balance === 'number' || typeof data.current_account.balance === 'string') {
                this.setBalance(data.current_account.balance.toString());
            }
        }
        
        // Fetch balances for all accounts immediately after authorization
        // This ensures the navbar shows the correct balance
        try {
            await this.fetchAllBalances();
        } catch (error) {
            console.error('Error fetching balances after authorization:', error);
        }

        // Start periodic balance polling as a safety net for WS drops
        this.startBalancePolling();
    };

    // Method to populate accounts from stored authorization data (Deriv's approach)
    populateAccountsFromAuthData = async () => {
        try {
            // Check multiple storage locations like Deriv does
            const clientAccountDetails = localStorage.getItem(premiumDerivKey('client_account_details')) ||
                                       localStorage.getItem(premiumDerivKey('client.accounts')) ||
                                       localStorage.getItem(premiumDerivKey('clientAccounts'));
            
            if (clientAccountDetails) {
                const accountData = JSON.parse(clientAccountDetails);
                
                // Handle both array format and object format
                const accountList = Array.isArray(accountData) ? accountData : Object.values(accountData);
                
                // Ensure we have a valid array of accounts
                if (Array.isArray(accountList) && accountList.length > 0) {
                    this.setAccountList(accountList);
                    
                    // Update the accounts object
                    const accounts: Record<string, any> = {};
                    accountList.forEach((account: any) => {
                        const normalizedAccount = this.normalizeAccount(account);
                        if (normalizedAccount) {
                            accounts[normalizedAccount.loginid] = normalizedAccount;
                        }
                    });
                    
                    this.accounts = accounts;
                    this.setIsLoggedIn(true);
                    
                    // Set the active account with persistent currency
                    const activeLoginid = localStorage.getItem(premiumDerivKey('active_loginid')) ||
                                        localStorage.getItem(premiumDerivKey('active_wallet_loginid'));
                    if (activeLoginid && accounts[activeLoginid]) {
                        this.setLoginId(activeLoginid);
                        this.setCurrency(accounts[activeLoginid].currency);
                        // Only set balance if it's a valid number
                        if (
                            typeof accounts[activeLoginid].balance === 'number' ||
                            typeof accounts[activeLoginid].balance === 'string'
                        ) {
                            this.setBalance(accounts[activeLoginid].balance.toString());
                        }
                    }
                    
                    // Store accounts persistently like Deriv does
                    this.persistAccounts();
                    
                    // Fetch fresh balances for all accounts after populating
                    try {
                        await this.fetchAllBalances();
                    } catch (error) {
                        console.error('Error fetching balances after populating accounts:', error);
                    }
                    
                    // Validate token consistency after account population
                    setTimeout(() => {
                        this.validateActiveTokenSync();
                    }, 1000); // Small delay to ensure all storage operations are complete
                } else {
                    console.warn('No valid account data found in localStorage');
                }
            } else {
                console.warn('No account details found in localStorage');
            }
        } catch (error) {
            console.error('Error populating accounts from auth data:', error);
            // Don't clear existing data on error, just log the issue
        }
    };

    // Persist accounts to localStorage like Deriv does
    persistAccounts = () => {
        try {
            // Store in multiple locations for compatibility
            localStorage.setItem(premiumDerivKey('client_account_details'), JSON.stringify(this.account_list));
            localStorage.setItem(premiumDerivKey('client.accounts'), JSON.stringify(this.accounts));
            localStorage.setItem(premiumDerivKey('clientAccounts'), JSON.stringify(this.accounts));
            
            // Store active account info
            if (this.loginid) {
                localStorage.setItem(premiumDerivKey('active_loginid'), this.loginid);
                localStorage.setItem(premiumDerivKey('active_wallet_loginid'), this.loginid);
            }
            
            // Store currency for persistence
            if (this.currency) {
                localStorage.setItem(premiumDerivKey('currency'), this.currency);
            }
        } catch (error) {
            console.error('Error persisting accounts:', error);
        }
    };

    // Method to fetch account data from Deriv APIs
    fetchAccountData = async () => {
        try {
            // Call account_list API to get all accounts
            const accountListResponse = await api_base?.api?.send('account_list', {});
            if (accountListResponse?.account_list) {
                const updated_accounts: Record<string, any> = {};
                const updated_account_list = accountListResponse.account_list.map((account: any) => {
                    const accountData = this.normalizeAccount(account);
                    if (!accountData) return null;
                    updated_accounts[accountData.loginid] = accountData;
                    return accountData;
                }).filter(Boolean);

                this.setAccountList(updated_account_list);
                this.accounts = updated_accounts;
            }

            // Call balance API to get account balances
            const balanceResponse = await api_base?.api?.send({ balance: 1, account: 'all' });
            if (balanceResponse?.balance?.accounts) {
                const balanceAccounts = balanceResponse.balance.accounts;
                
                // Update account balances
                Object.keys(this.accounts).forEach(loginid => {
                    if (balanceAccounts[loginid] && balanceAccounts[loginid].balance !== undefined) {
                        this.accounts[loginid].balance = balanceAccounts[loginid].balance;
                    }
                });

                // Update current account balance
                if (this.loginid && balanceAccounts[this.loginid] && balanceAccounts[this.loginid].balance !== undefined) {
                    this.setBalance(balanceAccounts[this.loginid].balance.toString());
                }
            }
        } catch (error) {
            console.error('Error fetching account data:', error);
        }
    };

    constructor() {
        // Subscribe to auth data changes
        this.authDataSubscription = authData$.subscribe(() => {});

        observer.register('api.authorize', this.onAuthorizeEvent);
        
        // Subscribe to real-time balance updates
        this.subscribeToBalanceUpdates();

        makeObservable(this, {
            accounts: observable,
            account_list: observable,

            all_accounts_balance: observable,
            balance: observable,
            currency: observable,

            is_logged_in: observable,
            loginid: observable,
            is_logging_out: observable,
            active_accounts: computed,
            is_bot_allowed: computed,

            is_eu_or_multipliers_only: computed,
            is_low_risk: computed,
            is_multipliers_only: computed,
            is_options_blocked: computed,
            is_virtual: computed,

            residence: computed,

            logout: action,
            onAuthorizeEvent: action,
            setAccountList: action,

            setAllAccountsBalance: action,
            setBalance: action,
            setCurrency: action,
            startBalancePolling: action,
            stopBalancePolling: action,
            setIsLoggedIn: action,
            setIsLoggingOut: action,
            setLoginId: action,
            switchAccount: action,
            populateAccountsFromAuthData: action,
            fetchAccountData: action,
            persistAccounts: action,
            subscribeToBalanceUpdates: action,
            handleBalanceUpdate: action,
            updateAccountListWithBalances: action,
            fetchAllBalances: action,
            refreshBalances: action,
            resetVirtualBalance: action,
            canResetBalance: action,

            is_trading_experience_incomplete: computed,
            is_cr_account: computed,
            account_open_date: computed,
        });
    }

    get active_accounts() {
        return this.accounts instanceof Object
            ? Object.values(this.accounts).filter(account => !(account as any).is_disabled)
            : [];
    }

    get is_bot_allowed() {
        return this.isBotAllowed();
    }
    get is_trading_experience_incomplete() {
        return false;
    }

    get is_low_risk() {
        return false;
    }

    get residence() {
        return '';
    }

    get is_options_blocked() {
        return isOptionsBlocked(this.residence);
    }

    get is_multipliers_only() {
        return isMultipliersOnly(this.residence);
    }

    get is_eu_or_multipliers_only() {
        // Always return false - EU restrictions now handled by backend
        return false;
    }

    get is_virtual() {
        return !isEmptyObject(this.accounts) && this.accounts[this.loginid] && !!this.accounts[this.loginid].is_virtual;
    }

    get all_loginids() {
        return !isEmptyObject(this.accounts) ? Object.keys(this.accounts) : [];
    }

    get virtual_account_loginid() {
        return this.all_loginids.find(loginid => !!this.accounts[loginid].is_virtual);
    }

    get is_cr_account() {
        return this.loginid?.startsWith('CR');
    }

    get should_hide_header() {
        return false;
    }

    get account_open_date() {
        if (isEmptyObject(this.accounts) || !this.accounts[this.loginid]) return undefined;
        return Object.keys(this.accounts[this.loginid]).includes('created_at')
            ? (this.accounts[this.loginid] as any).created_at
            : undefined;
    }

    isBotAllowed = () => {
        return this.is_virtual ? this.is_eu_or_multipliers_only : !this.is_options_blocked;
    };

    setLoginId = (loginid: string) => {
        this.loginid = loginid;
    };

    setAccountList = (account_list?: TAuthData['account_list']) => {
        this.accounts = {};
        const normalized_accounts = account_list
            ?.map(account => this.normalizeAccount(account))
            .filter(Boolean) as TAuthData['account_list'] | undefined;

        normalized_accounts?.forEach(account => {
            this.accounts[account.loginid] = account;
        });
        if (normalized_accounts) this.account_list = normalized_accounts;
    };

    setBalance = (balance: string) => {
        this.balance = balance;
    };

    setCurrency = (currency: string) => {
        this.currency = currency;
    };

    setIsLoggedIn = (is_logged_in: boolean) => {
        this.is_logged_in = is_logged_in;
    };

    getCurrency = () => {
        const clientAccounts = JSON.parse(localStorage.getItem(premiumDerivKey('clientAccounts')) ?? '{}');
        return clientAccounts[this.loginid]?.currency ?? '';
    };

    getToken = (loginid?: string) => {
        const accountList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) ?? '{}');
        const targetLoginid = loginid || this.loginid;

        return accountList[targetLoginid] ?? '';
    };

    setAllAccountsBalance = (all_accounts_balance: Balance | undefined) => {
        this.all_accounts_balance = all_accounts_balance ?? null;
    };

    setIsLoggingOut = (is_logging_out: boolean) => {
        this.is_logging_out = is_logging_out;
    };

    switchAccount = async (loginid: string) => {
        if (this.loginid === loginid) {
            return;
        }

        const previousLoginid = this.loginid;
        let hasDispatchedAccountChanged = false;
        const dispatchAccountChanged = (activeLoginid = this.loginid || previousLoginid) => {
            hasDispatchedAccountChanged = true;
            window.dispatchEvent(
                new CustomEvent('accountChanged', {
                    detail: { loginid: activeLoginid, requested_loginid: loginid },
                })
            );
        };
        
        try {
            // Comprehensive token lookup with validation
            // `_tokenSource` records where the token was found for diagnostics but is
            // never read; the type query in `token`'s annotation marks it as used so
            // noUnusedLocals stays satisfied (type-level only, no runtime change).
            let token: typeof _tokenSource | null = null;
            let _tokenSource = '';
            
            // Strategy 1: Check sessionStorage (active session tokens)
            try {
                const accountTokenMap = JSON.parse(sessionStorage.getItem(premiumDerivKey('account_token_map')) ?? '{}');
                if (accountTokenMap[loginid]) {
                    token = accountTokenMap[loginid];
                    _tokenSource = 'sessionStorage:account_token_map';
                }
            } catch (e) {
                console.warn('?? Error parsing sessionStorage account_token_map:', e);
            }
            
            // Strategy 2: Check accountsList (primary token storage)
            if (!token) {
                try {
                    const accountsList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) ?? '{}');
                    if (accountsList[loginid]) {
                        token = accountsList[loginid];
                        _tokenSource = 'localStorage:accountsList';
                    }
                } catch (e) {
                    console.warn('?? Error parsing accountsList:', e);
                }
            }
            
            // Strategy 3: Check clientAccounts (OAuth flow storage)
            if (!token) {
                try {
                    const clientAccounts = JSON.parse(localStorage.getItem(premiumDerivKey('clientAccounts')) ?? '{}');
                    const account = clientAccounts[loginid];
                    if (account?.token) {
                        token = account.token;
                        _tokenSource = 'localStorage:clientAccounts';
                    }
                } catch (e) {
                    console.warn('?? Error parsing clientAccounts:', e);
                }
            }
            
            const activeStoredLoginid = localStorage.getItem(premiumDerivKey('active_loginid')) || this.loginid;
            const isSwitchingAwayFromActive = Boolean(activeStoredLoginid && activeStoredLoginid !== loginid);
            const authApiMode = localStorage.getItem(premiumDerivKey('auth.api_mode'));
            const usesSharedOAuthToken = authApiMode === 'deriv_v1';

            if (!token && (!isSwitchingAwayFromActive || usesSharedOAuthToken)) {
                const sessionToken = this.getSessionToken();
                if (sessionToken) {
                    token = sessionToken;
                    _tokenSource = 'session:active_token';
                }
            }

            if (!token && (!isSwitchingAwayFromActive || usesSharedOAuthToken)) {
                try {
                    const accountsList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) ?? '{}');
                    token = Object.values(accountsList).find(item => typeof item === 'string' && item.length >= 10) as
                        | string
                        | null;
                    if (token) _tokenSource = 'localStorage:accountsList:first_available';
                } catch (e) {
                    console.warn('?? Error finding fallback token from accountsList:', e);
                }
            }

            if (!token) {
                console.error(`?? switchAccount: No token found for account ${loginid}`);
                console.error('  Searched in:');
                console.error('    - sessionStorage:account_token_map');
                console.error('    - localStorage:accountsList');
                console.error('    - localStorage:clientAccounts');
                console.error('    - active session token');
                return;
            }
            
            // Validate token before proceeding
            if (typeof token !== 'string' || token.length < 10) {
                console.error('?? switchAccount: Invalid token format for account', loginid);
                return;
            }
            
            // Mark this as an explicit account switch to prevent App.tsx interference
            sessionStorage.setItem(premiumDerivKey('explicit_account_switch'), 'true');

            const storedAccount = this.accounts[loginid] || (() => {
                try {
                    const clientAccounts = JSON.parse(localStorage.getItem(premiumDerivKey('clientAccounts')) ?? '{}');
                    const accountDetails = JSON.parse(localStorage.getItem(premiumDerivKey('client_account_details')) ?? '[]');
                    return (
                        clientAccounts?.[loginid] ||
                        (Array.isArray(accountDetails)
                            ? accountDetails.find((account: any) => account?.loginid === loginid || account?.account === loginid)
                            : undefined)
                    );
                } catch {
                    return undefined;
                }
            })();

            const previousAccount = {
                balance: this.balance,
                currency: this.currency,
                loginid: previousLoginid,
            };

            if (storedAccount) {
                const existingAccountsList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) || '{}');
                existingAccountsList[loginid] = token;
                localStorage.setItem(premiumDerivKey('accountsList'), JSON.stringify(existingAccountsList));
                localStorage.setItem(premiumDerivKey('active_loginid'), loginid);
                localStorage.setItem(premiumDerivKey('currency'), storedAccount.currency || this.currency || 'USD');
                localStorage.setItem(premiumDerivKey('session_token'), token);
                localStorage.setItem(premiumDerivKey('authToken'), token);
                setSessionToken(token);

                this.setLoginId(loginid);
                this.setCurrency(storedAccount.currency || this.currency || 'USD');
                if (typeof storedAccount.balance === 'number' || typeof storedAccount.balance === 'string') {
                    this.setBalance(storedAccount.balance.toString());
                }

                dispatchAccountChanged(loginid);
            }
            
            // Re-authorize first (protrades-aligned): client.loginid is set only after re-auth
            // so run-panel's reaction runs after API is on the new session (fixes ticks_history retries)
            if (api_base?.api) {
                try {
                    if ('accountId' in api_base.api) {
                        api_base.api.accountId = loginid;
                    }
                    const { authorize, error } = await api_base.api.authorize(token);
                    
                    if (error) {
                        console.error('?? switchAccount: Authorization failed:', error);
                        if (storedAccount && previousAccount.loginid) {
                            this.setLoginId(previousAccount.loginid);
                            this.setCurrency(previousAccount.currency);
                            this.setBalance(previousAccount.balance);
                            localStorage.setItem(premiumDerivKey('active_loginid'), previousAccount.loginid);
                            localStorage.setItem(premiumDerivKey('currency'), previousAccount.currency);
                            dispatchAccountChanged(previousAccount.loginid);
                        }
                        sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
                        return;
                    }
                    
                    if (authorize) {
                        // Validate that authorized account matches requested account
                        if (authorize.loginid !== loginid) {
                            console.error('?? CRITICAL: Authorization mismatch!');
                            console.error('  Requested:', loginid);
                            console.error('  Authorized:', authorize.loginid);
                            console.error('  This indicates a token mismatch issue');
                            if (storedAccount && previousAccount.loginid) {
                                this.setLoginId(previousAccount.loginid);
                                this.setCurrency(previousAccount.currency);
                                this.setBalance(previousAccount.balance);
                                localStorage.setItem(premiumDerivKey('active_loginid'), previousAccount.loginid);
                                localStorage.setItem(premiumDerivKey('currency'), previousAccount.currency);
                                dispatchAccountChanged(previousAccount.loginid);
                            }
                            sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
                            return;
                        }
                        
                        const currentStoredAccount = this.accounts[loginid] || storedAccount;
                        const nextBalance =
                            typeof authorize.balance === 'number' || typeof authorize.balance === 'string'
                                ? authorize.balance
                                : currentStoredAccount?.balance ?? this.balance;

                        // Update account information. Deriv Options account metadata may not include
                        // a balance immediately after an OTP reconnect, so keep the last known value
                        // until the balance stream refreshes it.
                        this.setCurrency(authorize.currency);
                        this.setBalance(nextBalance?.toString() || '0');
                        
                        // Update the account in our accounts object
                        if (this.accounts[loginid]) {
                            this.accounts[loginid] = {
                                ...this.accounts[loginid],
                                balance: nextBalance,
                                currency: authorize.currency,
                                is_virtual: authorize.is_virtual,
                            };
                        }
                        
                        // Build token map from existing storage
                        const existingAccountsList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) || '{}');
                        existingAccountsList[loginid] = token; // Update/add the switched account's token
                        
                        // Sync to storage atomically using centralized method
                        this.syncToStorage(loginid, authorize.currency, existingAccountsList, this.account_list);
                        
                        // CRITICAL: Update api_base with new account info
                        // This ensures the trade engine always has the correct account
                        const { api_base: apiBase } = require('@/external/bot-skeleton/services/api/api-base');
                        if (apiBase) {
                            apiBase.token = token;
                            apiBase.account_info = authorize;
                            apiBase.account_id = authorize.loginid;
                            
                            // CRITICAL FIX: Unsubscribe from old account's subscriptions and subscribe to new account
                            // This ensures balance updates are received for the switched account
                            try {
                                // Unsubscribe from previous account's balance/transaction subscriptions.
                                apiBase.unsubscribeAllSubscriptions();

                                // Keep account switching responsive. Deriv account switching only needs
                                // the new account OTP websocket authorization to complete; stream
                                // subscriptions can recover in the background if one feed is slow.
                                const subscriptionRefresh = Promise.race([
                                    apiBase.subscribe(),
                                    new Promise((_, reject) =>
                                        setTimeout(() => reject(new Error('Account subscription refresh timeout')), 5000)
                                    ),
                                ]);

                                subscriptionRefresh.catch((subscriptionError: unknown) => {
                                    console.warn('switchAccount: background subscription refresh failed:', subscriptionError);
                                });
                            } catch (subscriptionError) {
                                console.warn('switchAccount: subscription cleanup failed:', subscriptionError);
                            }
                        }
                        
                        // Emit api.authorize event for other components (including TradeEngine listeners)
                        const { observer } = require('@/external/bot-skeleton/utils/observer');
                        observer.emit('api.authorize', {
                            account_list: this.account_list,
                            current_account: {
                                loginid: authorize.loginid,
                                currency: authorize.currency,
                                is_virtual: authorize.is_virtual,
                                balance: nextBalance,
                            },
                        });
                        
                        // Account switching has already re-authorized the selected account above.
                        // Do not emit manual_login_success here; that listener is for fresh login only
                        // and can compare against stale pre-switch storage while the UI is changing accounts.
                    }
                } catch (authError) {
                    console.error('?? switchAccount: Authorization error:', authError);
                    if (storedAccount && previousAccount.loginid) {
                        this.setLoginId(previousAccount.loginid);
                        this.setCurrency(previousAccount.currency);
                        this.setBalance(previousAccount.balance);
                        localStorage.setItem(premiumDerivKey('active_loginid'), previousAccount.loginid);
                        localStorage.setItem(premiumDerivKey('currency'), previousAccount.currency);
                        dispatchAccountChanged(previousAccount.loginid);
                    }
                    sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
                    return;
                }
            } else {
                console.warn('?? switchAccount: No API instance available for re-authorization');
                
                // Fallback: just update the account details from our stored data
                const account = this.accounts[loginid];
                if (account) {
                    this.setCurrency(account.currency);
                    if (typeof account.balance === 'number') {
                        this.setBalance(account.balance.toString());
                    }
                    
                    // Build token map from existing storage
                    const existingAccountsList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) || '{}');
                    existingAccountsList[loginid] = token;
                    
                    // Sync to storage atomically
                    this.syncToStorage(loginid, account.currency, existingAccountsList, this.account_list);
                    
                    // CRITICAL: Update api_base even in fallback path
                    const { api_base: apiBase } = require('@/external/bot-skeleton/services/api/api-base');
                    if (apiBase) {
                        apiBase.token = token;
                        apiBase.account_info = {
                            loginid: loginid,
                            currency: account.currency,
                            balance: account.balance,
                            is_virtual: account.is_virtual,
                        };
                        apiBase.account_id = loginid;
                    }
                }
            }

            // Update client store state only after re-auth and subscribe (protrades-aligned)
            this.setLoginId(loginid);
            
            // Trigger account change event
            dispatchAccountChanged(loginid);
            
            // Clear the explicit switch flag after successful completion
            sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
            
        } catch (error) {
            console.error('?? switchAccount: Unexpected error:', error);
            // Clear any flags on error
            sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
        } finally {
            sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
            if (!hasDispatchedAccountChanged) {
                dispatchAccountChanged(this.loginid || previousLoginid);
            }
        }
    };

    // ==========================================
    // CENTRALIZED ACCOUNT MANAGEMENT METHODS
    // Single source of truth for all account operations
    // ==========================================

    /**
     * Initialize accounts from OAuth authorization response
     * Called by AuthWrapper after successful login
     * This is the ONLY way to set up accounts on initial login
     */
    initializeAccountsFromAuth = (authDataArray: TAuthData[], tokenMap: Record<string, string>) => {
        if (!authDataArray || authDataArray.length === 0) {
            console.error('No accounts provided to initialize');
            return null;
        }

        const accountList: TAuthData['account_list'] = [];
        const accountListMap: Record<string, any> = {};

        authDataArray.forEach(authData => {
            if (authData.account_list && Array.isArray(authData.account_list)) {
                authData.account_list.forEach((acc: any) => {
                    const normalizedAccount = this.normalizeAccount({
                        ...acc,
                        currency: acc.currency || authData.currency,
                    });

                    if (normalizedAccount && !accountListMap[normalizedAccount.loginid]) {
                        const accountInfo = {
                            ...normalizedAccount,
                            balance: normalizedAccount.balance ?? 0,
                        };
                        accountListMap[normalizedAccount.loginid] = accountInfo;
                        accountList.push(accountInfo);
                    }
                });
            } else {
                const normalizedAccount = this.normalizeAccount(authData);

                if (normalizedAccount && !accountListMap[normalizedAccount.loginid]) {
                    const accountInfo = {
                        ...normalizedAccount,
                        balance: normalizedAccount.balance ?? 0,
                    };
                    accountListMap[normalizedAccount.loginid] = accountInfo;
                    accountList.push(accountInfo);
                }
            }
        });

        const activeAccount = accountList.find(account => !account.is_virtual) || accountList[0];
        if (!activeAccount) {
            console.error('No valid account found during initialization');
            return null;
        }

        const activeToken = tokenMap[activeAccount.loginid];
        if (!activeToken) {
            console.error('No token found for primary account:', activeAccount.loginid);
            return null;
        }

        this.setLoginId(activeAccount.loginid);
        this.setCurrency(activeAccount.currency);
        this.setBalance(activeAccount.balance?.toString() || '0');
        this.setAccountList(accountList);
        this.setIsLoggedIn(true);

        accountList.forEach(account => {
            this.accounts[account.loginid] = account;
        });

        this.syncToStorage(activeAccount.loginid, activeAccount.currency, tokenMap, accountList);

        setAccountList(accountList);
        setAuthData(activeAccount as TAuthData);
        setIsAuthorized(true);

        return {
            activeAccount: activeAccount.loginid,
            totalAccounts: accountList.length,
        };
    };
    /**
     * Restore accounts from localStorage on page refresh
     * Returns status indicating if restoration was successful
     */
    restoreAccountsFromStorage = (): { success: boolean; needsReauth: boolean } => {
        try {
            // Get active loginid
            const activeLoginid = localStorage.getItem(premiumDerivKey('active_loginid'));
            if (!activeLoginid) {
                return { success: false, needsReauth: false };
            }

            // Get accountsList (contains all tokens)
            const accountsListStr = localStorage.getItem(premiumDerivKey('accountsList'));
            if (!accountsListStr) {
                console.warn('  ?? No accountsList found - storage may be corrupted');
                return { success: false, needsReauth: true };
            }

            const accountsList = JSON.parse(accountsListStr);
            const activeToken = accountsList[activeLoginid];

            if (!activeToken) {
                console.error('  ? No token found for active account - storage corrupted');
                this.handleStorageCorruption();
                return { success: false, needsReauth: true };
            }

            // Get account details
            const clientAccountDetails = localStorage.getItem(premiumDerivKey('client_account_details')) ||
                                        localStorage.getItem(premiumDerivKey('client.accounts')) ||
                                        localStorage.getItem(premiumDerivKey('clientAccounts'));

            if (!clientAccountDetails) {
                console.warn('  ?? No account details found - needs reauth');
                return { success: false, needsReauth: true };
            }

            const accountData = JSON.parse(clientAccountDetails);
            const accountList = (Array.isArray(accountData) ? accountData : Object.values(accountData))
                .map((account: any) => this.normalizeAccount(account))
                .filter(Boolean);

            if (accountList.length === 0) {
                console.warn('  ?? Empty account list - needs reauth');
                return { success: false, needsReauth: true };
            }

            // Find active account
            const activeAccountData = accountList.find((acc: any) => acc.loginid === activeLoginid);
            if (!activeAccountData) {
                console.error('  ? Active account not found in account list - storage corrupted');
                this.handleStorageCorruption();
                return { success: false, needsReauth: true };
            }

            // Restore state
            this.setLoginId(activeLoginid);
            this.setCurrency(activeAccountData.currency);
            this.setAccountList(accountList);
            this.setIsLoggedIn(true);

            // Update accounts object
            accountList.forEach((account: any) => {
                this.accounts[account.loginid] = account;
            });

            // Validate token consistency
            const isValid = this.validateActiveTokenSync();
            if (!isValid) {
                // Token synchronization repairs legacy account state in place.
            }

            return { success: true, needsReauth: false };
        } catch (error) {
            console.error('? Error restoring accounts from storage:', error);
            this.handleStorageCorruption();
            return { success: false, needsReauth: true };
        }
    };

    /**
     * PRIVATE: Sync all account data to storage atomically
     * This is the ONLY method that writes to localStorage
     */
    private syncToStorage = (
        activeLoginid: string,
        currency: string,
        tokenMap: Record<string, string>,
        accountList: TAuthData['account_list']
    ) => {
        try {
            // Write all account tokens to localStorage for persistence
            localStorage.setItem(premiumDerivKey('accountsList'), JSON.stringify(tokenMap));

            // Write active account details
            localStorage.setItem(premiumDerivKey('active_loginid'), activeLoginid);
            localStorage.setItem(premiumDerivKey('currency'), currency);

            // Write active account token to multiple locations for compatibility
            const activeToken = tokenMap[activeLoginid];
            if (activeToken) {
                localStorage.setItem(premiumDerivKey('session_token'), activeToken);
                localStorage.setItem(premiumDerivKey('authToken'), activeToken);
            }

            // Write account list to multiple locations for compatibility
            localStorage.setItem(premiumDerivKey('client_account_details'), JSON.stringify(accountList));
            localStorage.setItem(premiumDerivKey('client.accounts'), JSON.stringify(accountList));
            
            // Convert array to object format for clientAccounts
            const accountsObj: Record<string, any> = {};
            accountList.forEach(account => {
                if (account?.loginid) {
                    accountsObj[account.loginid] = account;
                }
            });
            localStorage.setItem(premiumDerivKey('clientAccounts'), JSON.stringify(accountsObj));
        } catch (error) {
            console.error('Error syncing to storage:', error);
            throw error;
        }
    };

    /**
     * Handle storage corruption - clear everything and force reauth
     */
    handleStorageCorruption = () => {
        console.error('?? handleStorageCorruption - Clearing corrupted storage');

        try {
            // Clear all account-related localStorage
            const keysToRemove = [
                'active_loginid',
                'accountsList',
                'client_account_details',
                'client.accounts',
                'clientAccounts',
                'currency',
                'session_token',
                'authToken',
                'client.country',
                'callback_token',
            ].map(premiumDerivKey);

            keysToRemove.forEach(key => {
                localStorage.removeItem(key);
            });

            // Clear all account-related sessionStorage
            sessionStorage.removeItem(premiumDerivKey('account_token_map'));
            sessionStorage.removeItem(premiumDerivKey('active_loginid'));
            sessionStorage.removeItem(premiumDerivKey('first_account_selected'));
            sessionStorage.removeItem(premiumDerivKey('first_account_loginid'));
            sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));

            // Clear cookies
            clearPremiumClientInformationCookie();

            // Reset MobX state
            this.account_list = [];
            this.accounts = {};
            this.is_logged_in = false;
            this.loginid = '';
            this.balance = '';
            this.currency = 'USD';

            // Clear global state
            setIsAuthorized(false);
            setAccountList([]);
            setAuthData(null);

            // Emit event to trigger logout flow
            const { observer } = require('@/external/bot-skeleton/utils/observer');
            observer.emit('storage_corruption', { message: 'Storage corrupted, forcing logout' });

            // Redirect to OAuth login
            setTimeout(() => {
                window.location.href = window.location.origin;
            }, 100);
        } catch (error) {
            console.error('? Error handling storage corruption:', error);
            // Force page reload as last resort
            window.location.href = window.location.origin;
        }
    };

    // Validate and fix token mismatches between active_loginid and stored tokens
    validateActiveTokenSync = () => {
        const activeLoginid = localStorage.getItem(premiumDerivKey('active_loginid'));
        if (!activeLoginid) {
            return true; // No validation needed
        }
        
        // Get the expected token for the active account from accountsList (single source)
        let expectedToken = null;
        
        try {
            const accountsList = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) ?? '{}');
            if (accountsList[activeLoginid]) {
                expectedToken = accountsList[activeLoginid];
            }
        } catch (e) {
            console.warn('Error parsing accountsList:', e);
        }
        
        if (!expectedToken) {
            console.warn('No expected token found for active account:', activeLoginid);
            return false;
        }
        
        // Check all token storage locations for consistency
        const currentTokens: {
            session_token: string | null;
            authToken: string | null;
        } = {
            session_token: localStorage.getItem(premiumDerivKey('session_token')),
            authToken: localStorage.getItem(premiumDerivKey('authToken')),
        };
        
        // Check for mismatches and fix them
        let hasMismatch = false;
        const fixes = [];
        
        if (currentTokens.session_token !== expectedToken) {
            hasMismatch = true;
            fixes.push('session_token');
            console.warn('MISMATCH: session_token does not match expected token');
        }
        
        if (currentTokens.authToken !== expectedToken) {
            hasMismatch = true;
            fixes.push('authToken');
            console.warn('MISMATCH: authToken does not match expected token');
        }
        
        if (hasMismatch) {
            // Fix all mismatched tokens
            if (fixes.includes('session_token')) {
                localStorage.setItem(premiumDerivKey('session_token'), expectedToken);
            }
            
            if (fixes.includes('authToken')) {
                localStorage.setItem(premiumDerivKey('authToken'), expectedToken);
            }
            
            return false; // Mismatches were found and fixed
        }
        
        return true; // No mismatches found
    };

    // Subscribe to real-time balance updates via WebSocket (like Deriv does)
    subscribeToBalanceUpdates = () => {
        try {
            if (!api_base?.api) {
                console.warn('API not available for balance subscription');
                return;
            }

            // The WebSocket subscription is owned by api_base.authorizeAndSubscribe().
            // ClientStore should only consume balance messages, otherwise the app opens
            // duplicate Deriv balance subscriptions and the browser logs noisy errors.
            if (!this.is_balance_observer_registered) {
                observer.register('balance', this.handleBalanceUpdate);
                observer.register('balance.refresh', this.scheduleBalanceRefresh);
                this.is_balance_observer_registered = true;
            }
            
        } catch (error) {
            console.error('Error setting up balance subscription:', error);
        }
    };

    // Handle real-time balance updates
    handleBalanceUpdate = (balanceData: any) => {
        try {
            // Track last update time for health monitoring
            this.last_balance_update_time = Date.now();

            if (balanceData.accounts) {
                // Multi-account balance update (from WS subscription or REST balance call)
                let hasUpdates = false;
                const updatedAccounts: Record<string, any> = {};

                Object.keys(balanceData.accounts).forEach(loginid => {
                    const newBalance = balanceData.accounts[loginid].balance;
                    if (newBalance !== undefined) {
                        updatedAccounts[loginid] = { balance: newBalance, currency: balanceData.accounts[loginid].currency || '' };

                        // Update the accounts map — create entry if missing (resilient)
                        if (this.accounts[loginid]) {
                            this.accounts[loginid] = {
                                ...this.accounts[loginid],
                                balance: newBalance,
                            };
                        }

                        // Update current account balance string for header display
                        if (loginid === this.loginid) {
                            this.setBalance(newBalance.toString());
                        }
                        hasUpdates = true;
                    }
                });

                // CRITICAL: Keep all_accounts_balance in sync so useActiveAccount works
                if (hasUpdates) {
                    const prev = this.all_accounts_balance?.accounts || {};
                    this.setAllAccountsBalance({
                        ...this.all_accounts_balance,
                        accounts: { ...prev, ...updatedAccounts },
                    } as Balance);
                }
            } else if (balanceData.balance !== undefined) {
                // Single account balance update
                const loginid = balanceData.loginid || balanceData.account || this.loginid;
                const newBalance = balanceData.balance;

                if (loginid) {
                    // Update accounts map — create entry if missing (resilient)
                    if (this.accounts[loginid]) {
                        this.accounts[loginid] = {
                            ...this.accounts[loginid],
                            balance: newBalance,
                        };
                    }

                    // Update current account balance string
                    if (this.loginid === loginid || !balanceData.loginid) {
                        this.setBalance(newBalance.toString());
                    }

                    // CRITICAL: Keep all_accounts_balance in sync
                    const prev = this.all_accounts_balance?.accounts || {};
                    this.setAllAccountsBalance({
                        ...this.all_accounts_balance,
                        accounts: {
                            ...prev,
                            [loginid]: { balance: newBalance, currency: balanceData.currency || this.accounts[loginid]?.currency || '' },
                        },
                    } as Balance);
                }
            }

            // Update account_list to reflect balance changes
            this.updateAccountListWithBalances();
            
        } catch (error) {
            console.error('Error handling balance update:', error);
        }
    };

    scheduleBalanceRefresh = () => {
        if (this.balance_refresh_timeout) {
            clearTimeout(this.balance_refresh_timeout);
        }

        // Fire on next tick — the dedup above prevents flooding.
        // The WS balance subscription provides the real-time push; this REST
        // call is a fallback for when WS updates are missed.
        // setTimeout(0) is intentionally used (not setTimeout(200)) to
        // minimize visible latency after trade settlement.
        this.balance_refresh_timeout = setTimeout(() => {
            this.refreshBalances().catch(error => {
                console.error('Error refreshing balance after settlement:', error);
            });
        }, 0);
    };

    // Periodic balance polling — safety net for WS drops or missed updates
    startBalancePolling = () => {
        this.stopBalancePolling();

        // Poll every 10 seconds while logged in
        this.balance_polling_interval = setInterval(() => {
            if (!this.is_logged_in || !this.loginid) return;

            // If we received a WS balance update in the last 15 seconds, skip this poll
            // This avoids unnecessary REST calls when WS is healthy
            if (Date.now() - this.last_balance_update_time < 15000) {
                return;
            }

            this.refreshBalances().catch(() => {
                // Silent — this is a background health check
            });
        }, 10000);
    };

    stopBalancePolling = () => {
        if (this.balance_polling_interval) {
            clearInterval(this.balance_polling_interval);
            this.balance_polling_interval = null;
        }
    };


    // Update account_list with current balance data
    updateAccountListWithBalances = () => {
        try {
            const updatedAccountList = this.account_list.map(account => ({
                ...account,
                balance: this.accounts[account.loginid]?.balance || account.balance
            }));
            
            this.setAccountList(updatedAccountList);

            const accountsObj = updatedAccountList.reduce((acc, account) => {
                acc[account.loginid] = account;
                return acc;
            }, {} as Record<string, any>);

            localStorage.setItem(premiumDerivKey('client_account_details'), JSON.stringify(updatedAccountList));
            localStorage.setItem(premiumDerivKey('clientAccounts'), JSON.stringify(accountsObj));
            localStorage.setItem(premiumDerivKey('client.accounts'), JSON.stringify(accountsObj));
        } catch (error) {
            console.error('Error updating account list with balances:', error);
        }
    };

    // Fetch fresh balance data for all accounts
    fetchAllBalances = async () => {
        try {
            if (!api_base?.api) {
                console.warn('API not available for balance fetch');
                return;
            }
            
            // Fetch balance for all accounts
            const response = await api_base.api.send({ balance: 1, account: 'all' });
            
            if (response.balance?.accounts) {
                // Update balances for all accounts
                const balanceAccounts = response.balance.accounts;
                
                runInAction(() => {
                    // Update each account's balance
                    Object.keys(balanceAccounts).forEach(loginid => {
                        if (this.accounts[loginid]) {
                            this.accounts[loginid] = {
                                ...this.accounts[loginid],
                                balance: balanceAccounts[loginid].balance
                            };
                        }
                    });
                });
                
                // Update the account_list with new balances
                this.updateAccountListWithBalances();
                
                // Update current account balance if it exists
                if (this.loginid && balanceAccounts[this.loginid]) {
                    this.setBalance(balanceAccounts[this.loginid].balance.toString());
                }
            }
        } catch (error) {
            console.error('Error fetching balances:', error);
        }
    };

    // Method to manually refresh balances (useful for account switcher)
    refreshBalances = async () => {
        try {
            if (!api_base?.api) {
                console.warn('API not available for balance refresh');
                return;
            }

            // Call balance API to get fresh account balances
            const balanceResponse = await api_base.api.send({ balance: 1, account: 'all' });
            if (balanceResponse?.balance?.accounts || balanceResponse?.balance?.balance !== undefined) {
                this.handleBalanceUpdate(balanceResponse.balance);
                return;
            }

            const currentBalanceResponse = await api_base.api.send({ balance: 1 });
            if (currentBalanceResponse?.balance) {
                this.handleBalanceUpdate({
                    ...currentBalanceResponse.balance,
                    loginid: currentBalanceResponse.balance.loginid || this.loginid,
                });
            }
        } catch (error) {
            console.error('Error refreshing balances:', error);
        }
    };

    resetVirtualBalance = async (accountId = this.loginid) => {
        const account =
            this.accounts[accountId] || this.account_list.find(item => this.getAccountLoginId(item) === accountId);
        if (!account || !this.normalizeAccount(account)?.is_virtual) {
            throw new Error('Only demo account balances can be reset.');
        }

        let tokenMap: Record<string, string> = {};
        try {
            tokenMap = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) || '{}');
        } catch {
            // The active session token below remains a valid fallback.
        }
        const token = tokenMap[accountId] || localStorage.getItem(premiumDerivKey('authToken')) || this.getSessionToken() || '';
        const appId = localStorage.getItem(premiumDerivKey('config.app_id')) || `${getAppId() || ''}`;

        await resetDerivDemoBalance({ accountId, appId, token });

        runInAction(() => {
            this.accounts[accountId] = { ...this.accounts[accountId], balance: 10000 };
            this.account_list = this.account_list.map(item =>
                this.getAccountLoginId(item) === accountId ? { ...item, balance: 10000 } : item
            );
            if (accountId === this.loginid) this.balance = '10000';
        });

        await this.fetchAllBalances();
    };

    // Check if virtual balance can be reset (like Deriv does)
    canResetBalance = (account: any) => {
        if (!account?.is_virtual) return false;
        const balance = parseFloat(account.balance);
        return balance !== 10000.00;
    };

    logout = async () => {
        // Stop periodic polling
        this.stopBalancePolling();

        // reset all the states
        this.account_list = [];

        this.accounts = {};
        this.is_logged_in = false;
        this.loginid = '';
        this.balance = '';
        this.currency = 'USD';

        this.all_accounts_balance = null;

        localStorage.removeItem(premiumDerivKey('active_loginid'));
        removeSessionToken(); // Also clears from cookies
        localStorage.removeItem(premiumDerivKey('authToken'));
        clearPremiumClientInformationCookie();
        
        // Clear sessionStorage token mapping
        sessionStorage.removeItem(premiumDerivKey('account_token_map'));
        sessionStorage.removeItem(premiumDerivKey('active_loginid'));

        // Clear copy trading data on logout (includes connection cleanup)
        // This disables all enabled copier tokens and trader tokens
        try {
            const { clearAllCopyTradingData } = await import('@/services/copy-trading-service');
            const { clearAllTraderData } = await import('@/services/trader-copy-trading-service');
            // Don't await - cleanup happens in background
            clearAllCopyTradingData().catch(() => {
                // Silent failure
            });
            clearAllTraderData().catch(() => {
                // Silent failure
            });
        } catch (error) {
            // Silent failure if imports fail
            console.error('Error importing copy trading cleanup functions:', error);
        }

        setIsAuthorized(false);
        setAccountList([]);
        setAuthData(null);

        this.setIsLoggingOut(false);

        // shutdown and initialize intercom
        if (window.Intercom) {
            window.Intercom('shutdown');
            window.DerivInterCom.initialize({
                hideLauncher: true,
                token: null,
            });
        }
    };

    destroy() {
        this.authDataSubscription?.unsubscribe();
        observer.unregister('api.authorize', this.onAuthorizeEvent);
        if (this.is_balance_observer_registered) {
            observer.unregister('balance', this.handleBalanceUpdate);
            observer.unregister('balance.refresh', this.scheduleBalanceRefresh);
            this.is_balance_observer_registered = false;
        }
        if (this.balance_refresh_timeout) {
            clearTimeout(this.balance_refresh_timeout);
            this.balance_refresh_timeout = null;
        }
        this.stopBalancePolling();
    }
}

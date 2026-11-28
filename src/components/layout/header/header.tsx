import { useCallback, useEffect, useState } from 'react';
import clsx from 'clsx';
import { observer } from 'mobx-react-lite';
import Button from '@/components/shared_ui/button';
import useActiveAccount from '@/hooks/api/account/useActiveAccount';
import { useOauth2 } from '@/hooks/auth/useOauth2';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { generateDerivOAuthUrl } from '@/utils/deriv-oauth';
import { APP_SETTINGS_CHANGED_EVENT, getAffiliateLinkFromDatabase, getAppSetting } from '@/utils/supabase/appSettings';
import { upsertUserActivity } from '@/utils/supabase/userActivity';
import { Localize } from '@deriv-com/translations';
import { Header, useDevice, Wrapper } from '@deriv-com/ui';
import { AppLogo } from '../app-logo';
import AccountInfo from './account-info';
import AccountsInfoLoader from './account-info-loader';
import MenuItems from './menu-items';
import MobileMenu from './mobile-menu';
import PriceDisplay from './price-display';
import TradingViewEscapeRoute from './trading-view-escape-route';
import './header.scss';

// Default fallback affiliate link
const DEFAULT_AFFILIATE_LINK = 'https://track.deriv.com/_lrL8kwhR7KH1hit6RV3zsGNd7ZgqdRLk/1/';

const getStoredActiveLoginid = () => {
    if (typeof window === 'undefined') return '';

    try {
        return (
            window.localStorage?.getItem('active_loginid') ||
            window.localStorage?.getItem('active_wallet_loginid') ||
            ''
        );
    } catch {
        return '';
    }
};

const getStoredActiveAccountSnapshot = () => {
    if (typeof window === 'undefined') return { balance: undefined, currency: '', is_virtual: undefined };

    try {
        const loginid = getStoredActiveLoginid();
        if (!loginid) return { balance: undefined, currency: '', is_virtual: undefined };

        const clientAccounts = JSON.parse(window.localStorage?.getItem('clientAccounts') || '{}');
        const accountsList = JSON.parse(window.localStorage?.getItem('accountsList') || '[]');
        const clientAccount = clientAccounts?.[loginid] || {};
        const listedAccount = Array.isArray(accountsList)
            ? accountsList.find((account: any) => account?.loginid === loginid || account?.account === loginid)
            : undefined;
        const storedAccount = { ...listedAccount, ...clientAccount };
        const is_virtual =
            typeof storedAccount.is_virtual === 'boolean'
                ? storedAccount.is_virtual
                : storedAccount.is_virtual === 1 ||
                  `${storedAccount.account_type || storedAccount.type || ''}`.toLowerCase() === 'demo';

        return {
            balance: storedAccount.balance,
            currency: storedAccount.currency || window.localStorage?.getItem('currency') || '',
            is_virtual,
        };
    } catch {
        return { balance: undefined, currency: '', is_virtual: undefined };
    }
};

type TAppHeaderProps = {
    isAuthenticating?: boolean;
};

const AppHeader = observer(({ isAuthenticating }: TAppHeaderProps) => {
    const { isDesktop } = useDevice();
    const { isAuthorizing, activeLoginid, setIsAuthorizing } = useApiBase();
    const { client, run_panel } = useStore() ?? {};
    const [authTimeout, setAuthTimeout] = useState(false);
    const [isAccountSwitching, setIsAccountSwitching] = useState(false);
    const [affiliateLink, setAffiliateLink] = useState<string>(DEFAULT_AFFILIATE_LINK);
    const [openSignupInNewTab, setOpenSignupInNewTab] = useState(true);
    const [storedActiveLoginid, setStoredActiveLoginid] = useState('');
    const [storedActiveAccount, setStoredActiveAccount] = useState(getStoredActiveAccountSnapshot);

    // Get bot running state to disable account switching
    const is_bot_running = run_panel?.is_running ?? false;

    // Fetch affiliate link from database on mount
    useEffect(() => {
        const refreshStoredAccount = () => {
            setStoredActiveLoginid(getStoredActiveLoginid());
            setStoredActiveAccount(getStoredActiveAccountSnapshot());
        };

        refreshStoredAccount();

        window.addEventListener('accountChanged', refreshStoredAccount as EventListener);
        window.addEventListener('storage', refreshStoredAccount);

        const fetchLink = async () => {
            try {
                const link = await getAffiliateLinkFromDatabase();
                if (link) {
                    setAffiliateLink(link);
                }
                const signupNewTab = await getAppSetting('signup_new_tab');
                setOpenSignupInNewTab(signupNewTab !== 'false');
            } catch (error) {
                console.error('Failed to fetch affiliate link:', error);
            }
        };
        void fetchLink();
        window.addEventListener(APP_SETTINGS_CHANGED_EVENT, fetchLink);

        return () => {
            window.removeEventListener('accountChanged', refreshStoredAccount as EventListener);
            window.removeEventListener('storage', refreshStoredAccount);
            window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, fetchLink);
        };
    }, []);

    const { data: activeAccount } = useActiveAccount({
        allBalanceData: client?.all_accounts_balance,
        directBalance: client?.balance,
    });
    const { getCurrency, is_virtual } = client ?? {};

    const currency = getCurrency?.();
    const displayCurrency = currency || storedActiveAccount.currency;
    const displayBalance = activeAccount?.balance ?? client?.balance ?? storedActiveAccount.balance;
    const displayIsVirtual = typeof is_virtual === 'boolean' ? is_virtual : storedActiveAccount.is_virtual;
    const { oAuthLogout } = useOauth2({ handleLogout: async () => client?.logout(), client });
    const has_logged_in_account = Boolean(
        activeLoginid || client?.loginid || client?.is_logged_in || storedActiveLoginid
    );

    const handleLogout = useCallback(async () => {
        await upsertUserActivity(false);
        try {
            await oAuthLogout();
            // Reload page after logout - splash screen will initialize and then show landing page
            window.location.reload();
        } catch (error) {
            console.error('Logout failed:', error);
            // Still try to logout even if there's an error
            await oAuthLogout();
            // Reload page after logout even if there was an error
            window.location.reload();
        }
    }, [oAuthLogout]);

    // Handle direct URL access with token and populate OAuth accounts
    useEffect(() => {
        const urlParams = new URLSearchParams(window.location.search);
        const tokenFromUrl = urlParams.get('token');

        // If there's a token in the URL, set authorizing to true
        if (tokenFromUrl) {
            setIsAuthorizing(true);
        }

        // Populate accounts from stored auth data if available
        if (client && activeLoginid) {
            client.populateAccountsFromAuthData();
        }
    }, [setIsAuthorizing, client, activeLoginid]);

    // Add fallback timeout to show login button if auth never fires
    useEffect(() => {
        const timer = setTimeout(() => {
            // If still authorizing after 10 seconds and no activeLoginid, show login button
            if (isAuthorizing && !activeLoginid) {
                setAuthTimeout(true);
                setIsAuthorizing(false);
            }
        }, 5000); // 5 second timeout

        // Clear timeout if user gets authenticated or if not authorizing
        if (activeLoginid || !isAuthorizing) {
            setAuthTimeout(false);
            clearTimeout(timer);
        }

        return () => clearTimeout(timer);
    }, [isAuthorizing, activeLoginid, setIsAuthorizing]);

    // Listen for account switching events
    useEffect(() => {
        const handleAccountSwitchStart = () => {
            // Show skeleton loader immediately when switch starts
            setIsAccountSwitching(true);
        };

        const handleAccountSwitchComplete = () => {
            if (client) {
                if (client.fetchAllBalances) {
                    client.fetchAllBalances().catch((error: any) => {
                        console.error('Error refreshing account balances:', error);
                    });
                }
            }

            // Enforce minimum 500ms skeleton duration from completion
            setTimeout(() => {
                setIsAccountSwitching(false);
            }, 500);
        };

        // Listen for both start and completion events
        window.addEventListener('accountSwitchStarted', handleAccountSwitchStart as EventListener);
        window.addEventListener('accountChanged', handleAccountSwitchComplete as EventListener);

        return () => {
            window.removeEventListener('accountSwitchStarted', handleAccountSwitchStart as EventListener);
            window.removeEventListener('accountChanged', handleAccountSwitchComplete as EventListener);
        };
    }, [client]);

    const handleLogin = useCallback(async () => {
        try {
            // Set authorizing state immediately when login is clicked
            setIsAuthorizing(true);
            const oauthUrl = await generateDerivOAuthUrl();
            window.location.replace(oauthUrl);
        } catch (error) {
            console.error('Login redirection failed:', error);
            // Reset authorizing state if redirection fails
            setIsAuthorizing(false);
        }
    }, [setIsAuthorizing]);

    const handleSignUp = useCallback(async () => {
        const reservedTab = openSignupInNewTab ? window.open('', '_blank') : null;
        const latestAffiliateLink = (await getAffiliateLinkFromDatabase()) || affiliateLink;
        const latestSignupNewTab = await getAppSetting('signup_new_tab');
        const shouldOpenNewTab = latestSignupNewTab === null ? openSignupInNewTab : latestSignupNewTab !== 'false';

        if (shouldOpenNewTab) {
            if (reservedTab) {
                reservedTab.opener = null;
                reservedTab.location.href = latestAffiliateLink;
            } else {
                window.location.href = latestAffiliateLink;
            }
        } else {
            reservedTab?.close();
            window.location.href = latestAffiliateLink;
        }
    }, [affiliateLink, openSignupInNewTab]);

    const renderAccountSection = useCallback(() => {
        // Show account switcher and logout when user is fully authenticated
        if (has_logged_in_account) {
            return (
                <div className='auth-actions'>
                    {isAccountSwitching ? (
                        <AccountsInfoLoader isLoggedIn isMobile={!isDesktop} speed={3} />
                    ) : (
                        <AccountInfo
                            balance={displayBalance}
                            currency={displayCurrency}
                            is_virtual={displayIsVirtual}
                            is_disabled={is_bot_running}
                        />
                    )}
                    {isDesktop && (
                        <Button tertiary disabled={client?.is_logging_out || isAccountSwitching} onClick={handleLogout}>
                            <Localize i18n_default_text='Log out' />
                        </Button>
                    )}
                </div>
            );
        }
        // Show login button when not authorizing, or when auth timeout occurred
        else if ((!isAuthorizing && !has_logged_in_account) || authTimeout) {
            return (
                <div className='auth-actions'>
                    <Button tertiary onClick={handleLogin}>
                        <Localize i18n_default_text='Log in' />
                    </Button>
                    <Button tertiary onClick={handleSignUp}>
                        <Localize i18n_default_text='Sign up' />
                    </Button>
                </div>
            );
        }
        // Default: Show loader during loading states or when authorizing
        else {
            return <AccountsInfoLoader isLoggedIn isMobile={!isDesktop} speed={3} />;
        }
    }, [
        isAuthenticating,
        isAuthorizing,
        isDesktop,
        activeLoginid,
        has_logged_in_account,
        storedActiveLoginid,
        client,
        currency,
        displayBalance,
        displayCurrency,
        displayIsVirtual,
        activeAccount,
        is_virtual,
        handleLogout,
        authTimeout,
        is_bot_running,
        handleLogin,
        handleSignUp,
        isAccountSwitching,
    ]);

    if (client?.should_hide_header) return null;

    return (
        <>
            <Header
                className={clsx('app-header', {
                    'app-header--desktop': isDesktop,
                    'app-header--mobile': !isDesktop,
                })}
            >
                <Wrapper variant='left'>
                    <MobileMenu onLogout={handleLogout} />
                    <AppLogo />
                    {isDesktop && <MenuItems />}
                    <PriceDisplay />
                    <TradingViewEscapeRoute />
                </Wrapper>
                <Wrapper variant='right'>{renderAccountSection()}</Wrapper>
            </Header>
        </>
    );
});

export default AppHeader;

import { useState, useRef, useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { Text, useDevice, Button } from '@deriv-com/ui';
import { Localize, localize } from '@deriv-com/translations';
import { useStore } from '@/hooks/useStore';
// import { TAccountSwitcher } from './common/types';
import AccountList from './account-list';
import AccountWrapper from './account-wrapper';
import Tabs from '@/components/shared_ui/tabs';
import Icon from '@/components/shared_ui/icon/icon';
import './account-switcher.scss';

// Removed wrapper components - using direct conditional rendering instead

const AccountSwitcher = observer(({ 
    toggle, 
    client,
    is_mobile = false
}: { 
    toggle?: () => void; 
    client?: any;
    is_mobile?: boolean;
}) => {
    const { client: storeClient } = useStore() ?? {};
    const { isDesktop } = useDevice();
    const [is_deriv_demo_visible, setDerivDemoVisible] = useState(true);
    const [is_deriv_real_visible, setDerivRealVisible] = useState(true);
    const [resetting_loginid, setResettingLoginid] = useState<string | null>(null);

    const wrapper_ref = useRef<HTMLDivElement>(null);
    // Use passed is_mobile prop or detect from device
    const is_mobile_device = is_mobile || !isDesktop;

    const currentClient = client || storeClient;
    if (!currentClient) return null;

    const {
        accounts,
        account_list,
        loginid: account_loginid,
        is_logged_in,
        switchAccount,
        is_virtual,
    } = currentClient;



    const [active_tab_index, setActiveTabIndex] = useState(!is_virtual ? 0 : 1);

    // Fetch fresh balances when account switcher opens
    useEffect(() => {
        const fetchBalances = async () => {
            if (currentClient?.fetchAllBalances && is_logged_in) {
                try {
                    await currentClient.fetchAllBalances();
                } catch (error) {
                    console.error('Error fetching balances:', error);
                }
            }
        };
        
        fetchBalances();
    }, [currentClient, is_logged_in]);

    const isRealAccountTab = active_tab_index === 0;
    const isDemoAccountTab = active_tab_index === 1;
    
    // Create a mock history object for the custom Tabs component
    const mockHistory = {
        replace: (_path: string) => {},
        location: { pathname: '' }
    };

    const toggleVisibility = (section: string) => {
        switch (section) {
            case 'demo_deriv':
                return setDerivDemoVisible(!is_deriv_demo_visible);
            case 'real_deriv':
                return setDerivRealVisible(!is_deriv_real_visible);
            default:
                return false;
        }
    };

    const closeAccountsDialog = () => {
        if (toggle) toggle();
    };

    const doSwitchWithoutClose = async (loginid: string) => {
        if (account_loginid === loginid) return;
        if (switchAccount) {
            // Immediately dispatch a pre-switch event to show skeleton faster
            window.dispatchEvent(new CustomEvent('accountSwitchStarted', { 
                detail: { loginid, fromLoginid: account_loginid } 
            }));
            
            await switchAccount(loginid);
            closeAccountsDialog();
        }
    };

    // Reset flow aligned with protrades: reset then refresh balance so UI updates (reset button hides when balance === 10000)
    const resetBalanceWithoutClose = async (loginid: string) => {
        if (resetting_loginid) return;

        if (currentClient?.resetVirtualBalance) {
            setResettingLoginid(loginid);
            try {
                await currentClient.resetVirtualBalance(loginid);
            } catch (error) {
                const message = error instanceof Error ? error.message : localize('Unable to reset the demo balance.');
                window.alert(message);
            } finally {
                setResettingLoginid(null);
            }
        } else {
            console.error('Reset virtual balance function not available');
            alert('Reset functionality not available');
        }
    };

    // Helper function to check if account is a wallet account (VRW or CRW)
    // Wallet accounts cannot perform trading transactions via API
    const getLoginId = (account: any): string => account?.loginid || account?.login_id || account?.account_id || account?.id || '';

    const isWalletAccount = (account?: string): boolean => {
        if (!account) return false;
        const upperAccount = account.toUpperCase();
        return upperAccount.startsWith('VRW') || upperAccount.startsWith('CRW');
    };

    const getSortedAccountList = (account_list: any[], accounts: any) => {
        return account_list
            .map(account => {
                const loginid = getLoginId(account);
                const storedAccount = loginid ? accounts?.[loginid] : undefined;

                return {
                    ...account,
                    ...storedAccount,
                    loginid,
                };
            })
            .filter(account => account?.loginid && !account.is_disabled && !isWalletAccount(account.loginid))
            .sort((a, b) => {
                if (a.is_virtual !== b.is_virtual) {
                    return a.is_virtual ? 1 : -1;
                }
                return String(a.loginid).localeCompare(String(b.loginid));
            });
    };

    const canResetBalance = (account: any) => {
        if (!account?.is_virtual) return false;
        const balance = parseFloat(account.balance);
        return balance !== 10000.00;
    };

    const have_more_accounts = (type: string) =>
        getSortedAccountList(account_list, accounts).filter(
            account => !account.is_virtual && account.loginid.startsWith(type)
        ).length > 1;

    if (!is_logged_in) return null;

    const demo_accounts = getSortedAccountList(account_list, accounts).filter(account => account.is_virtual);
    const real_accounts = getSortedAccountList(account_list, accounts).filter(account => !account.is_virtual);

    const demo_account = (
        <div className='acc-switcher__list-wrapper'>
            {demo_accounts.length > 0 && (
                <AccountWrapper
                    header={localize('Deriv account')}
                    is_visible={is_deriv_demo_visible}
                    toggleVisibility={() => toggleVisibility('demo_deriv')}
                >
                    <div className='acc-switcher__accounts'>
                        {demo_accounts.map(account => (
                            <AccountList
                                key={account.loginid}
                                balance={account.balance}
                                currency={account.currency}
                                currency_icon={`IcCurrency-${account.currency?.toLowerCase()}`}
                                display_type={'currency'}
                                has_balance={'balance' in account}
                                has_reset_balance={canResetBalance(account)}
                                is_disabled={account.is_disabled || resetting_loginid === account.loginid}
                                is_virtual={account.is_virtual}
                                loginid={account.loginid}
                                product={account.product}
                                redirectAccount={account.is_disabled ? undefined : () => doSwitchWithoutClose(account.loginid)}
                                onClickResetVirtualBalance={() => resetBalanceWithoutClose(account.loginid)}
                                selected_loginid={account_loginid}
                            />
                        ))}
                    </div>
                </AccountWrapper>
            )}
        </div>
    );

    const handleAddRealAccount = () => {
        // Close the account switcher dialog
        closeAccountsDialog();
        
        // Redirect to account creation page or open modal
        // For now, we'll redirect to the main Deriv website account creation
        window.open('https://deriv.com/account/real-account-signup', '_blank', 'noopener,noreferrer');
    };

    const real_accounts_section = (
        <div className='acc-switcher__list-wrapper'>
            <AccountWrapper
                header={localize(`Deriv ${have_more_accounts('CR') ? 'accounts' : 'account'}`)}
                is_visible={is_deriv_real_visible}
                toggleVisibility={() => toggleVisibility('real_deriv')}
            >
                <div className='acc-switcher__accounts'>
                    {real_accounts.map(account => (
                        <AccountList
                            key={account.loginid}
                            balance={account.balance}
                            currency={account.currency}
                            currency_icon={`IcCurrency-${account.currency?.toLowerCase()}`}
                            display_type={'currency'}
                            has_balance={'balance' in account}
                            is_disabled={account.is_disabled}
                            is_virtual={account.is_virtual}
                            loginid={account.loginid}
                            product={account.product}
                            redirectAccount={account.is_disabled ? undefined : () => doSwitchWithoutClose(account.loginid)}
                            selected_loginid={account_loginid}
                            has_reset_balance={currentClient?.canResetBalance?.(account)}
                            onClickResetVirtualBalance={() => resetBalanceWithoutClose(account.loginid)}
                        />
                    ))}
                    
                    {/* Show Add button when no real accounts exist */}
                    {real_accounts.length === 0 && (
                        <div className='acc-switcher__new-account'>
                            <Icon icon='IcDeriv' size={24} />
                            <Text size='xs' color='general' className='acc-switcher__new-account-text'>
                                <Localize i18n_default_text='Options & Multipliers' />
                            </Text>
                            <Button
                                id='dt_core_account-switcher_add-new-account'
                                onClick={handleAddRealAccount}
                                className='acc-switcher__new-account-btn'
                                variant='outlined'
                                size='sm'
                            >
                                <Localize i18n_default_text='Add' />
                            </Button>
                        </div>
                    )}
                </div>
            </AccountWrapper>
        </div>
    );

    const TradersHubRedirect = () => {
        const handleRedirect = () => {
            closeAccountsDialog();
            // Redirect to traders hub
            window.open('https://deriv.com/traders-hub', '_blank', 'noopener,noreferrer');
        };

        // Show for users with real accounts OR demo accounts, but prioritize based on current tab
        if ((isRealAccountTab && real_accounts.length > 0) || isDemoAccountTab) {
            return (
                <div className='acc-switcher__traders-hub'>
                    <div className='acc-switcher__traders-hub--link' onClick={handleRedirect}>
                        <Text size='xs' align='center' className='acc-switcher__traders-hub--text'>
                            <Localize i18n_default_text="Looking for CFD accounts? Go to Trader's Hub" />
                        </Text>
                    </div>
                </div>
            );
        }

        return null;
    };


    return (
        <div className='acc-switcher__list' ref={wrapper_ref} data-testid='acc-switcher'>
            <Tabs
                active_index={active_tab_index}
                className='acc-switcher__list-tabs'
                onTabItemClick={(index: number) => setActiveTabIndex(index)}
                top
                history={mockHistory as any}
            >
                <div label={localize('Real')} id='real_account_tab'>
                    <div className={is_mobile_device ? 'acc-switcher__list-container' : ''} style={{ height: 'auto' }}>
                        {real_accounts_section}
                    </div>
                </div>
                <div label={localize('Demo')} id='dt_core_account-switcher_demo-tab'>
                    <div className={is_mobile_device ? 'acc-switcher__list-container' : ''} style={{ height: 'auto' }}>
                        {demo_account}
                    </div>
                </div>
            </Tabs>
            <div className={`acc-switcher__separator ${is_mobile_device ? 'acc-switcher__separator--auto-margin' : ''}`} />
            <TradersHubRedirect />
            {isRealAccountTab && (
                <>
                    <div className='acc-switcher__separator' />
                    <div className='acc-switcher__footer'>
                        <button
                            className='acc-switcher__btn--traders_hub'
                            onClick={() => {
                                closeAccountsDialog();
                                // Redirect to account management
                                window.open('https://deriv.com/account/real-account-signup', '_blank', 'noopener,noreferrer');
                            }}
                        >
                            {localize('Manage accounts')}
                        </button>
                    </div>
                </>
            )}
        </div>
    );
});

export default AccountSwitcher;

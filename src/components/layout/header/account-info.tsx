import { useState, useRef, useEffect } from 'react';
import classNames from 'classnames';
import { CSSTransition } from 'react-transition-group';
import { Text } from '@deriv-com/ui';
import { Localize, localize } from '@deriv-com/translations';
import { getCurrencyDisplayCode, formatMoney } from '@/components/shared';
import { useDevice } from '@deriv-com/ui';
import { useStore } from '@/hooks/useStore';
import Icon from '@/components/shared_ui/icon/icon';
import AccountSwitcher from './account-switcher';
import AccountInfoWrapper from './account-info-wrapper';
import AccountInfoIcon from './account-info-icon';
import './account-switcher.scss';

type TAccountInfoProps = {
    balance?: string | number;
    currency?: string;
    is_virtual?: boolean;
    toggleDialog?: () => void;
    is_disabled?: boolean;
    is_mobile?: boolean;
};

const AccountInfo = ({
    balance,
    currency,
    is_virtual,
    toggleDialog,
    is_disabled,
    is_mobile,
}: TAccountInfoProps) => {
    const currency_lower = currency?.toLowerCase();
    const { isDesktop } = useDevice();
    const { client } = useStore() ?? {};
    const [is_dialog_open, setIsDialogOpen] = useState(false);
    const wrapper_ref = useRef<HTMLDivElement>(null);

    const handleToggleDialog = () => {
        // CRITICAL: Check if bot is running (is_disabled) and prevent account switching
        if (is_disabled) {
            return;
        }
        setIsDialogOpen(!is_dialog_open);
        if (toggleDialog) toggleDialog();
    };

    const closeAccountsDialog = () => {
        setIsDialogOpen(false);
        if (toggleDialog) toggleDialog();
    };

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (!is_dialog_open) return;
            
            // Check if click is outside the account info area
            if (wrapper_ref.current && !wrapper_ref.current.contains(event.target as Node)) {
                closeAccountsDialog();
            }
        };

        if (is_dialog_open) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [is_dialog_open]);

    return (
        <div className='acc-info__wrapper' ref={wrapper_ref}>
            {isDesktop && <div className='acc-info__separator' />}
            <AccountInfoWrapper
                is_disabled={is_disabled}
                is_mobile={is_mobile}
            >
                <div
                    data-testid='dt_acc_info'
                    id='dt_core_account-info_acc-info'
                    className={classNames('acc-info', {
                        'acc-info--show': is_dialog_open,
                        'acc-info--is-virtual': is_virtual,
                        'acc-info--is-disabled': is_disabled,
                    })}
                    onClick={handleToggleDialog}
                >
                    <span className='acc-info__id'>
                        {isDesktop ? (
                            <AccountInfoIcon is_virtual={is_virtual} currency={currency_lower} />
                        ) : (
                            (is_virtual || currency) && (
                                <AccountInfoIcon is_virtual={is_virtual} currency={currency_lower} />
                            )
                        )}
                    </span>
                    <div className='acc-info__content'>
                        <div className='acc-info__account-type-header'>
                            <Text as='p' size='2xs' className='acc-info__account-type'>
                                {is_virtual ? localize('Demo') : localize('Real')}
                            </Text>
                            <Icon
                                data_testid='dt_select_arrow'
                                icon='IcChevronDownBold'
                                className='acc-info__select-arrow'
                                size={12}
                            />
                        </div>
                        {(typeof balance !== 'undefined' || !currency) && (
                            <div className='acc-info__balance-section'>
                                <p
                                    data-testid='dt_balance'
                                    className={classNames('acc-info__balance', {
                                        'acc-info__balance--no-currency': !currency && !is_virtual,
                                    })}
                                >
                                    {!currency ? (
                                        <Localize i18n_default_text='No currency assigned' />
                                    ) : (
                                        `${typeof balance === 'number' ? formatMoney(currency, balance, true, 0, 0) : balance} ${getCurrencyDisplayCode(currency)}`
                                    )}
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            </AccountInfoWrapper>
            <div className='acc-info__separator' />
            {isDesktop ? (
                <CSSTransition
                    in={is_dialog_open}
                    timeout={300}
                    classNames={{
                        enter: 'acc-switcher__wrapper--enter',
                        enterDone: 'acc-switcher__wrapper--enter-done',
                        exit: 'acc-switcher__wrapper--exit',
                    }}
                    unmountOnExit
                >
                    <div className='acc-switcher__wrapper'>
                        <AccountSwitcher 
                            toggle={closeAccountsDialog}
                            client={client}
                        />
                    </div>
                </CSSTransition>
            ) : (
                is_dialog_open && (
                    <div className='acc-switcher__mobile-backdrop' onClick={closeAccountsDialog}>
                        <div className='acc-switcher__mobile-dropdown' onClick={(e) => e.stopPropagation()}>
                            <AccountSwitcher
                                toggle={closeAccountsDialog}
                                client={client}
                            />
                        </div>
                    </div>
                )
            )}
        </div>
    );
};

export default AccountInfo;

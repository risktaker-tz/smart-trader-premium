import classNames from 'classnames';
import { Localize, localize } from '@deriv-com/translations';
import { Text } from '@deriv-com/ui';
import { getCurrencyDisplayCode } from '@/components/shared';
import Money from '@/components/shared_ui/money';
import { CurrencyIcon } from '@/components/currency/currency-icon';
import Button from '@/components/shared_ui/button';

type TAccountListProps = {
    balance: number;
    currency: string;
    currency_icon: string;
    display_type: string;
    has_balance: boolean;
    has_reset_balance?: boolean;
    is_disabled: boolean;
    is_virtual: boolean;
    loginid: string;
    product: string;
    redirectAccount?: () => void;
    onClickResetVirtualBalance?: () => void;
    selected_loginid: string;
};

const AccountList = ({
    balance,
    currency,
    display_type,
    has_balance,
    has_reset_balance,
    is_disabled,
    is_virtual,
    loginid,
    product,
    redirectAccount,
    onClickResetVirtualBalance,
    selected_loginid,
}: TAccountListProps) => {
    return (
        <div
            id={`dt_${loginid}`}
            className={classNames('acc-switcher__account', {
                'acc-switcher__account--selected': loginid === selected_loginid,
                'acc-switcher__account--disabled': is_disabled,
            })}
            onClick={() => {
                if (!is_disabled && redirectAccount) redirectAccount();
            }}
        >
            <span className='acc-switcher__id'>
                <span className='acc-switcher__id-icon'>
                    <CurrencyIcon currency={is_virtual ? 'virtual' : currency} isVirtual={is_virtual} />
                </span>
                <span>
                    {display_type === 'currency' ? (
                        <CurrencyDisplay currency={currency} loginid={loginid} is_virtual={is_virtual} />
                    ) : (
                        <AccountDisplay
                            product={product}
                            is_virtual={is_virtual}
                        />
                    )}
                    <div
                        className={classNames('acc-switcher__loginid-text', {
                            'acc-switcher__loginid-text--disabled': is_disabled,
                        })}
                    >
                        {loginid}
                    </div>
                </span>
                {has_reset_balance ? (
                    <Button
                        className='acc-switcher__reset-account-btn'
                        onClick={(e) => {
                            e.stopPropagation();
                            if (onClickResetVirtualBalance) onClickResetVirtualBalance();
                        }}
                        is_disabled={is_disabled}
                        secondary
                        small
                    >
                        {localize('Reset balance')}
                    </Button>
                ) : (
                    has_balance && (
                        <Text
                            size='xs'
                            color='prominent'
                            className='acc-switcher__balance'
                        >
                            {currency && (
                                <Money
                                    currency={getCurrencyDisplayCode(currency)}
                                    amount={balance}
                                    should_format={true}
                                    show_currency
                                    className='acc-switcher__balance-amount'
                                />
                            )}
                        </Text>
                    )
                )}
            </span>
        </div>
    );
};

const CurrencyDisplay = ({ currency, loginid, is_virtual }: { currency: string; loginid: string; is_virtual: boolean }) => {
    const account_type = loginid.replace(/\d/g, '');

    if (account_type === 'MF') {
        return <Localize i18n_default_text='Multipliers' />;
    }

    if (is_virtual) {
        return <Localize i18n_default_text='Demo' />;
    }

    if (!currency) {
        return <Localize i18n_default_text='No currency assigned' />;
    }

    return <>{getCurrencyDisplayCode(currency)}</>;
};

const AccountDisplay = ({ product, is_virtual }: { product: string; is_virtual: boolean }) => {
    if (is_virtual) {
        return <Localize i18n_default_text='Demo' />;
    }

    return <>{product || localize('Real')}</>;
};

export default AccountList;

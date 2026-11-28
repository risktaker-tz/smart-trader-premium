import clsx from 'clsx';
import { localize } from '@deriv-com/translations';
import { AccountSwitcher as UIAccountSwitcher } from '@deriv-com/ui';
import { TNonEUAccounts } from './types';
import type { TModifiedAccount } from './types';

// The runtime account objects carry string balances and an `is_disabled` flag that the
// shared TModifiedAccount type does not declare (type-level widening only).
type TSortedAccount = Omit<TModifiedAccount, 'balance'> & {
    balance: string;
    is_disabled?: boolean | 1 | 0;
};

const NonEUAccounts = ({
    modifiedCRAccountList,
    modifiedMFAccountList,
    switchAccount,
    isVirtual,
    tabs_labels,
    is_low_risk_country,
}: TNonEUAccounts & { residence?: string }) => {
    if (!is_low_risk_country && modifiedCRAccountList && modifiedCRAccountList?.length === 0) {
        return null;
    }

    const account_switcher_title_non_eu =
        modifiedMFAccountList?.length === 0 ? localize('Deriv accounts') : localize('Non-Eu Deriv account');

    const sortedCRAccountList = ([...modifiedCRAccountList] as TSortedAccount[]).sort((a, b) => {
        // Remove commas from balance strings before converting to numbers
        const balanceA = Number(a.balance.toString().replace(/,/g, ''));
        const balanceB = Number(b.balance.toString().replace(/,/g, ''));
        return balanceB - balanceA;
    });

    return (
        <>
            <UIAccountSwitcher.AccountsPanel
                isOpen
                title={account_switcher_title_non_eu}
                className='account-switcher-panel'
                style={{ maxHeight: '220px' }}
                key={!isVirtual ? tabs_labels.demo.toLowerCase() : tabs_labels?.real.toLowerCase()}
            >
                {sortedCRAccountList.map(account => (
                    <span
                        className={clsx('account-switcher__item', {
                            'account-switcher__item--disabled': account.is_disabled,
                        })}
                        key={account.loginid}
                    >
                        <UIAccountSwitcher.AccountsItem
                            account={account}
                            onSelectAccount={() => {
                                if (!account.is_disabled) switchAccount(account.loginid);
                            }}
                        />
                    </span>
                ))}
            </UIAccountSwitcher.AccountsPanel>
        </>
    );
};

export default NonEUAccounts;

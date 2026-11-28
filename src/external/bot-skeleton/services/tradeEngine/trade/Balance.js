import { getFormattedText } from '@/components/shared';
import DBotStore from '../../../scratch/dbot-store';
import { api_base } from '../../api/api-base';
import { info } from '../utils/broadcast';

let balance_string = '';

export default Engine =>
    class Balance extends Engine {
        setLatestRuntimeBalance(balance, currency, loginid) {
            const numericBalance = Number(balance);
            if (!Number.isFinite(numericBalance)) return;

            this.latestRuntimeBalance = {
                balance: numericBalance,
                currency: currency || this.accountInfo?.currency,
                loginid: loginid || this.accountInfo?.loginid,
            };
        }

        observeBalance() {
            if (!api_base.api) return;
            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data?.msg_type === 'balance' && data?.balance) {
                    const {
                        balance: { balance: b, currency, loginid },
                    } = data;

                    this.setLatestRuntimeBalance(b, currency, loginid);

                    balance_string = getFormattedText(b, currency);

                    if (this.accountInfo) info({ accountID: this.accountInfo.loginid, balance: balance_string });
                }
            });
            api_base.pushSubscription(subscription);
        }

        getBalance(type) {
            const { client } = DBotStore.instance;
            const currentLoginId = this.accountInfo?.loginid || client?.loginid;
            const liveBalance = this.latestRuntimeBalance;
            const liveBalanceMatchesAccount =
                liveBalance &&
                (!liveBalance.loginid || !currentLoginId || String(liveBalance.loginid) === String(currentLoginId));
            const balance = liveBalanceMatchesAccount ? liveBalance.balance : (client && client.balance) || 0;
            const currency = liveBalanceMatchesAccount ? liveBalance.currency || client?.currency : client?.currency;

            balance_string = getFormattedText(balance, currency, false);
            return type === 'STR' ? balance_string : balance;
        }
    };

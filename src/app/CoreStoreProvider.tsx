import { isVerifiedPremiumDerivAccount, premiumDerivKey, premiumDerivCookieOptions } from '@/utils/premium/deriv-session-storage';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import Cookies from 'js-cookie';
import { observer } from 'mobx-react-lite';
import { toMoment } from '@/components/shared';
import { FORM_ERROR_MESSAGES } from '@/components/shared/constants/form-error-messages';
import { initFormErrorMessages } from '@/components/shared/utils/validation/declarative-validation-rules';
import { api_base } from '@/external/bot-skeleton';
import { useOauth2 } from '@/hooks/auth/useOauth2';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { TSocketResponseData } from '@/types/api-types';
import { clearInvalidTokenParams } from '@/utils/url-utils';
import { useTranslations } from '@deriv-com/translations';

type TClientInformation = {
    loginid?: string;
    email?: string;
    currency?: string;
    residence?: string | null;
    first_name?: string;
    last_name?: string;
    preferred_language?: string | null;
    user_id?: number | string;
};
const CoreStoreProvider: React.FC<{ children: React.ReactNode }> = observer(({ children }) => {
    const { isAuthorizing, isAuthorized, connectionStatus, accountList, activeLoginid } = useApiBase();

    const appInitialization = useRef(false);
    const accountInitialization = useRef(false);
    const timeInterval = useRef<NodeJS.Timeout | null>(null);
    const msg_listener = useRef<{ unsubscribe: () => void } | null>(null);
    const { client, common } = useStore() ?? {};

    const { currentLang } = useTranslations();

    const { oAuthLogout } = useOauth2({ handleLogout: async () => client.logout(), client });

    const isLoggedOutCookie = Cookies.get(premiumDerivKey('logged_state')) === 'false';
    const getStoredAccountSession = useCallback(() => {
        try {
            const activeLoginid = localStorage.getItem(premiumDerivKey('active_loginid'));
            const tokenMap = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList')) || '{}');
            const rawAccounts =
                localStorage.getItem(premiumDerivKey('client_account_details')) ||
                localStorage.getItem(premiumDerivKey('client.accounts')) ||
                localStorage.getItem(premiumDerivKey('clientAccounts'));
            const parsedAccounts = rawAccounts ? JSON.parse(rawAccounts) : [];
            const accountList = (Array.isArray(parsedAccounts) ? parsedAccounts : Object.values(parsedAccounts)).filter(
                Boolean
            ) as TClientInformation[];
            const activeAccount =
                accountList.find(account => account.loginid === activeLoginid) ||
                accountList.find(account => account.loginid && !`${account.loginid}`.startsWith('VR')) ||
                accountList[0];

            if (!activeAccount?.loginid || !isVerifiedPremiumDerivAccount(tokenMap[activeAccount.loginid], activeAccount.loginid)) return null;

            return {
                activeAccount,
                accountList,
            };
        } catch {
            return null;
        }
    }, []);

    useEffect(() => {
        if (isLoggedOutCookie && client?.is_logged_in) {
            oAuthLogout();
        }
    }, [isLoggedOutCookie, oAuthLogout, client?.is_logged_in]);

    const activeAccount = useMemo(
        () => accountList?.find(account => account.loginid === activeLoginid),
        [activeLoginid, accountList]
    );

    useEffect(() => {
        if (client && activeAccount && isAuthorized) {
            client?.setLoginId(activeLoginid);
            client?.setAccountList(accountList);
            client?.setIsLoggedIn(true);
        } else if (client && !isAuthorized) {
            const storedSession = getStoredAccountSession();
            if (storedSession && Cookies.get(premiumDerivKey('logged_state')) === 'true') {
                const { activeAccount, accountList } = storedSession;
                client?.setLoginId(activeAccount.loginid!);
                client?.setAccountList(accountList as any);
                client?.setCurrency(activeAccount.currency || localStorage.getItem(premiumDerivKey('currency')) || 'USD');
                if (typeof (activeAccount as any).balance === 'number' || typeof (activeAccount as any).balance === 'string') {
                    client?.setBalance(`${(activeAccount as any).balance}`);
                }
                client?.setIsLoggedIn(true);
                return;
            }
            // Ensure client shows as not logged in until authorization is complete
            client?.setIsLoggedIn(false);
        }
    }, [accountList, activeAccount, activeLoginid, client, getStoredAccountSession, isAuthorized]);

    useEffect(() => {
        initFormErrorMessages(FORM_ERROR_MESSAGES());

        return () => {
            if (timeInterval.current) {
                clearInterval(timeInterval.current);
            }
        };
    }, []);

    useEffect(() => {
        if (common && currentLang) {
            common.setCurrentLanguage(currentLang);
        }
    }, [currentLang, common]);

    useEffect(() => {
        if (client && !isAuthorizing && !appInitialization.current) {
            if (!api_base?.api) return;
            appInitialization.current = true;

            // Update server time every 10 seconds
            timeInterval.current = setInterval(() => {
                const setFallbackTime = () => common?.setServerTime(toMoment(Date.now()), true);
                const timeRequest = api_base.api?.time;

                if (typeof timeRequest !== 'function') {
                    setFallbackTime();
                    return;
                }

                timeRequest
                    .call(api_base.api)
                    .then((res: TSocketResponseData<'time'>) => {
                        common?.setServerTime(toMoment(res.time), false);
                    })
                    .catch(setFallbackTime);
            }, 10000);
        }
    }, [client, common, isAuthorizing]);

    const handleMessages = useCallback(
        async (res: Record<string, unknown>) => {
            if (!res) return;
            const data = res.data as TSocketResponseData<'balance'>;
            const { error } = data;

            if (
                error?.code === 'AuthorizationRequired' ||
                error?.code === 'DisabledClient' ||
                error?.code === 'InvalidToken'
            ) {
                // Clear all URL query parameters for these auth errors
                clearInvalidTokenParams();
                await oAuthLogout();
            }

            // Balance updates are handled exclusively by bridgeAccountMessages()
            // in api-base.ts — which emits 'balance' observer events consumed by
            // ClientStore.handleBalanceUpdate. Removing duplicate processing here
            // to prevent double MobX updates and race conditions during bot execution.
        },
        [oAuthLogout]
    );

    useEffect(() => {
        if (!isAuthorizing && client) {
            const subscription = api_base?.api?.onMessage().subscribe(handleMessages);
            msg_listener.current = { unsubscribe: subscription?.unsubscribe };
        }

        return () => {
            if (msg_listener.current) {
                msg_listener.current.unsubscribe?.();
            }
        };
    }, [connectionStatus, handleMessages, isAuthorizing, isAuthorized, client]);

    useEffect(() => {
        if (!isAuthorizing && isAuthorized && !accountInitialization.current && client) {
            accountInitialization.current = true;
            const client_information: TClientInformation = {
                loginid: activeAccount?.loginid,
                email: '',
                currency: client?.currency,
                residence: '',
                first_name: '',
                last_name: '',
                preferred_language: '',
                user_id:
                    (api_base.account_info &&
                    typeof api_base.account_info === 'object' &&
                    'user_id' in api_base.account_info
                        ? (api_base.account_info as { user_id: number }).user_id
                        : null) || activeLoginid,
            };

            Cookies.set(premiumDerivKey('client_information'), JSON.stringify(client_information), premiumDerivCookieOptions);
        }
    }, [isAuthorizing, isAuthorized, client, activeAccount?.loginid, activeLoginid]);

    return <>{children}</>;
});

export default CoreStoreProvider;

import { useEffect, useRef, useState } from 'react';
import { clearAuthData, setLoggedInCookie } from '@/utils/auth-utils';
import {
    clearStoredOauthState,
    consumeStoredOauthReturnPath,
    getDerivRedirectUri,
    getOAuthClientId,
    getStoredOauthCodeVerifier,
    getStoredOauthState,
    storeDerivOAuthExpiry,
} from '@/utils/deriv-oauth';
import { completeMemberRelink, DERIV_RELINK_STATE_PREFIX } from '@/utils/premium/deriv-member-relink';
import { supabase } from '@/utils/supabase/client';
import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { discardPaymentPermissionSnapshot } from '@/utils/payment-permission';
import { Localize } from '@deriv-com/translations';
import { Button } from '@deriv-com/ui';

const AUTH_REQUEST_TIMEOUT_MS = 15000;
const PREMIUM_BASE_PATH = process.env.PREMIUM_BASE_PATH || '/premium';
const CALLBACK_PATH = `${PREMIUM_BASE_PATH}/callback`;
const HOME_PATH = `${PREMIUM_BASE_PATH}/home`;

const fetchWithTimeout = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), AUTH_REQUEST_TIMEOUT_MS);

    try {
        return await fetch(input, { ...init, signal: controller.signal });
    } finally {
        window.clearTimeout(timeoutId);
    }
};

const CallbackPage = () => {
    const [isProcessing, setIsProcessing] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [errorCode, setErrorCode] = useState<string | null>(null);
    const hasProcessedCallback = useRef(false);

    useEffect(() => {
        if (hasProcessedCallback.current) return;
        hasProcessedCallback.current = true;

        const normalizeAccount = (account: Record<string, any>, token: string, fallbackCurrency = 'USD') => {
            const loginid = getAccountLoginId(account);
            if (!loginid) return null;

            const currency = getAccountCurrency(account) || fallbackCurrency;
            return {
                loginid,
                account: loginid,
                token,
                currency,
                is_virtual:
                    account.is_virtual === 1 ||
                    account.is_virtual === true ||
                    `${account.account_type || account.type || account.group || ''}`.toLowerCase().includes('demo')
                        ? 1
                        : 0,
                balance: typeof account.balance === 'number' ? account.balance : 0,
                account_type: account.account_type,
                broker: account.broker,
                landing_company_name: account.landing_company_name,
            };
        };

        const isWalletAccount = (account?: string | null): boolean => {
            if (!account) return false;
            const upperAccount = account.toUpperCase();
            return upperAccount.startsWith('VRW') || upperAccount.startsWith('CRW');
        };

        const getAccountLoginId = (account: Record<string, any>) =>
            account.loginid || account.login_id || account.account_id || account.id;

        const getAccountCurrency = (account: Record<string, any>) => account.currency || account.currency_code || 'USD';

        const storeUserAccounts = (
            user_accounts: Array<{
                account: string;
                loginid?: string;
                token: string;
                currency: string;
                is_virtual?: number;
                balance?: number;
                account_type?: string;
                broker?: string;
                landing_company_name?: string;
            }>,
            api_mode: 'deriv_v1' = 'deriv_v1'
        ) => {
            const isDemoAccount = (account: (typeof user_accounts)[number]) =>
                Boolean(account.is_virtual) ||
                `${account.account_type || ''}`.toLowerCase() === 'demo' ||
                account.account.toUpperCase().startsWith('VR');
            const activeAccount = user_accounts.find(account => !isDemoAccount(account)) || user_accounts[0];

            localStorage.setItem(
                premiumDerivKey('accountsList'),
                JSON.stringify(
                    user_accounts.reduce(
                        (acc, account) => {
                            acc[account.account] = account.token;
                            return acc;
                        },
                        {} as Record<string, string>
                    )
                )
            );

            localStorage.setItem(
                premiumDerivKey('clientAccounts'),
                JSON.stringify(
                    user_accounts.reduce(
                        (acc, account) => {
                            acc[account.account] = {
                                loginid: account.account,
                                token: account.token,
                                currency: account.currency,
                                is_virtual:
                                    account.is_virtual ?? (account.account.toUpperCase().startsWith('VR') ? 1 : 0),
                                balance: account.balance ?? 0,
                                account_type: account.account_type,
                                broker: account.broker,
                                landing_company_name: account.landing_company_name,
                            };
                            return acc;
                        },
                        {} as Record<string, any>
                    )
                )
            );

            localStorage.setItem(
                premiumDerivKey('client_account_details'),
                JSON.stringify(
                    user_accounts.map(account => ({
                        loginid: account.account,
                        token: account.token,
                        currency: account.currency,
                        is_virtual: account.is_virtual ?? (account.account.toUpperCase().startsWith('VR') ? 1 : 0),
                        balance: account.balance ?? 0,
                        account_type: account.account_type,
                        broker: account.broker,
                        landing_company_name: account.landing_company_name,
                    }))
                )
            );
            localStorage.setItem(
                premiumDerivKey('client.accounts'),
                JSON.stringify(
                    user_accounts.map(account => ({
                        loginid: account.account,
                        token: account.token,
                        currency: account.currency,
                        is_virtual: account.is_virtual ?? (account.account.toUpperCase().startsWith('VR') ? 1 : 0),
                        balance: account.balance ?? 0,
                        account_type: account.account_type,
                        broker: account.broker,
                        landing_company_name: account.landing_company_name,
                    }))
                )
            );
            localStorage.setItem(premiumDerivKey('callback_token'), activeAccount.token);
            localStorage.setItem(premiumDerivKey('authToken'), activeAccount.token);
            localStorage.setItem(premiumDerivKey('session_token'), activeAccount.token);
            localStorage.setItem(premiumDerivKey('currency'), activeAccount.currency);
            localStorage.setItem(premiumDerivKey('active_loginid'), activeAccount.account);
            localStorage.setItem(premiumDerivKey('auth.api_mode'), api_mode);
            setLoggedInCookie();
            sessionStorage.setItem(
                premiumDerivKey('account_token_map'),
                JSON.stringify(
                    user_accounts.reduce(
                        (acc, account) => {
                            acc[account.account] = account.token;
                            return acc;
                        },
                        {} as Record<string, string>
                    )
                )
            );
            sessionStorage.setItem(premiumDerivKey('first_account_selected'), 'true');
            sessionStorage.setItem(premiumDerivKey('first_account_loginid'), activeAccount.account);
            return activeAccount;
        };

        const redirectAfterLogin = (currency = 'USD') => {
            const fallbackPath = `${HOME_PATH}?account=${encodeURIComponent(currency)}`;
            const returnPath = consumeStoredOauthReturnPath(fallbackPath);
            // A deposit/withdraw reconnect lands on the payments area — the
            // pre-elevation session snapshot stays so the user can shed the
            // permission later. Any OTHER grant (primary login, admin
            // statistics) re-establishes a normal session and invalidates it.
            if (!returnPath.includes('payments')) discardPaymentPermissionSnapshot();
            window.location.replace(window.location.origin + returnPath);
        };

        const exchangeAuthorizationCode = async (urlParams: URLSearchParams) => {
            const returnedState = urlParams.get('state');
            const storedState = getStoredOauthState();
            const codeVerifier = getStoredOauthCodeVerifier();
            const code = urlParams.get('code');
            const clientId = getOAuthClientId();

            if (!code || !returnedState || !storedState || returnedState !== storedState) {
                throw new Error('OAuth state mismatch. Please try logging in again.');
            }

            if (!codeVerifier || !clientId) {
                throw new Error('OAuth login session expired. Please try logging in again.');
            }

            const { data: sessionResult } = await supabase.auth.getSession();
            const memberToken = sessionResult.session?.access_token;
            if (!memberToken) {
                throw new Error('Sign in to your Premium membership before connecting Deriv.');
            }

            const response = await fetchWithTimeout(`${PREMIUM_BASE_PATH}/api/deriv-token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
                body: JSON.stringify({
                    code,
                    code_verifier: codeVerifier,
                    redirect_uri: getDerivRedirectUri(),
                    client_id: clientId,
                }),
            });

            const tokenPayload = await response.json().catch(() => ({}));
            if (!response.ok || !tokenPayload.access_token) {
                const code = typeof tokenPayload.code === 'string' ? tokenPayload.code : '';
                const count = Number(tokenPayload.attempts);
                if (code.startsWith('DERIV_IDENTITY_')) {
                    clearStoredOauthState();
                    window.history.replaceState({}, document.title, CALLBACK_PATH);
                    setErrorCode(code);
                }
                const warning = code === 'DERIV_IDENTITY_MISMATCH' && count >= 1 && count <= 3
                    ? ` Warning ${count} of 3. A fourth consecutive mismatch suspends Premium access.`
                    : '';
                throw new Error((tokenPayload.error_description || tokenPayload.error || 'Deriv token exchange failed.') + warning);
            }

            clearStoredOauthState();
            window.history.replaceState({}, document.title, CALLBACK_PATH);

            // Remember what Deriv actually granted so the deposit/withdraw
            // area can tell an elevated session from a trade-only one (an
            // absent scope string stays unknown — never treated as elevated).
            try {
                if (typeof tokenPayload.scope === 'string' && tokenPayload.scope.trim()) {
                    localStorage.setItem(premiumDerivKey('auth.token_scopes'), tokenPayload.scope.trim());
                } else {
                    localStorage.removeItem(premiumDerivKey('auth.token_scopes'));
                }
            } catch {
                // Scope bookkeeping must never block the login itself.
            }

            const rawAccounts = Array.isArray(tokenPayload.accounts) ? tokenPayload.accounts : [];
            const user_accounts = rawAccounts
                .map((account: Record<string, any>) => normalizeAccount(account, tokenPayload.access_token))
                .filter(Boolean)
                .filter((account: { account?: string }) => account.account && !isWalletAccount(account.account));

            if (user_accounts.length === 0) {
                throw new Error(
                    'No valid trading accounts found. Wallet accounts cannot perform trading transactions via API.'
                );
            }

            storeDerivOAuthExpiry(tokenPayload.expires_in);
            const activeAccount = storeUserAccounts(user_accounts, 'deriv_v1');
            redirectAfterLogin(activeAccount.currency);
        };

        const processOAuthTokens = async () => {
            try {
                // Extract OAuth tokens from URL parameters
                const urlParams = new URLSearchParams(window.location.search);

                const oauthError = urlParams.get('error_description') || urlParams.get('error');
                if (oauthError) {
                    window.history.replaceState({}, document.title, CALLBACK_PATH);
                    throw new Error(oauthError);
                }

                if (urlParams.get('code')) {
                    await exchangeAuthorizationCode(urlParams);
                    return;
                }

                throw new Error('This login link is no longer supported. Please start a fresh Deriv login.');
            } catch (err) {
                const message =
                    err instanceof DOMException && err.name === 'AbortError'
                        ? 'Deriv login timed out. Please return and try again.'
                        : err instanceof Error
                          ? err.message
                          : 'Unknown error';
                setError(message);
                setIsProcessing(false);
            }
        };

        const params = new URLSearchParams(window.location.search);
        if (params.get('state')?.startsWith(DERIV_RELINK_STATE_PREFIX)) {
            window.history.replaceState({}, document.title, CALLBACK_PATH);
            completeMemberRelink(params).then(() => {
                window.location.replace(`${PREMIUM_BASE_PATH}/apply?account_request=verified`);
            }).catch(() => {
                window.location.replace(`${PREMIUM_BASE_PATH}/apply?account_request=unverified`);
            });
            return;
        }
        processOAuthTokens();
    }, []);

    const riskDisclaimer = (
        <div
            style={{
                position: 'fixed',
                bottom: 0,
                left: 0,
                right: 0,
                padding: '14px 24px',
                fontSize: '13px',
                lineHeight: '1.6',
                color: '#333',
                backgroundColor: '#f5f5f5',
                borderTop: '1px solid #ddd',
                textAlign: 'center',
                zIndex: 1000,
            }}
        >
            Deriv offers complex products, including Options and CFDs, which carry significant risks. Trading CFDs
            involves leverage, which can amplify both profits and losses, potentially leading to the loss of your entire
            investment. Trade only with money you can afford to lose and never borrow to trade. Understand the risks
            before trading.
        </div>
    );

    if (error) {
        return (
            <>
                <div style={{ padding: '20px', textAlign: 'center' }}>
                    <h2>{errorCode === 'DERIV_IDENTITY_SUSPENDED' ? 'Premium access suspended' : 'Deriv sign-in could not be completed'}</h2>
                    <p role='alert'>{error}</p>
                    {errorCode === 'DERIV_IDENTITY_SUSPENDED' && (
                        <a className='premium-btn premium-btn--secondary' href={`${PREMIUM_BASE_PATH}/contact`}>
                            Contact an administrator
                        </a>
                    )}
                    <Button
                        onClick={() => {
                            if (!errorCode?.startsWith('DERIV_IDENTITY_')) clearAuthData();
                            window.location.href = HOME_PATH;
                        }}
                    >
                        <Localize i18n_default_text='Return to Premium' />
                    </Button>
                </div>
                {riskDisclaimer}
            </>
        );
    }

    if (isProcessing) {
        return (
            <>
                <div style={{ padding: '20px', textAlign: 'center' }}>
                    <h2>Processing Authentication...</h2>
                    <p>Please wait while we complete your login.</p>
                </div>
                {riskDisclaimer}
            </>
        );
    }

    return null;
};

export default CallbackPage;

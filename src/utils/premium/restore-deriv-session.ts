import { clearAuthData, setLoggedInCookie } from '@/utils/auth-utils';
import { verifyPremiumDerivSession } from './api';
import { premiumDerivKey, setVerifiedPremiumDerivSession } from './deriv-session-storage';

type StoredAccount = {
    loginid: string;
    currency?: string;
    balance?: number;
    account_type?: string;
    is_virtual?: number | boolean;
};

const readCachedAccountDetails = (): StoredAccount[] => {
    try {
        const raw = localStorage.getItem(premiumDerivKey('client_account_details'));
        const accounts = raw && JSON.parse(raw);
        return Array.isArray(accounts) ? accounts : [];
    } catch {
        return [];
    }
};

export const restoreVerifiedSession = async (): Promise<'ready' | 'retry'> => {
    // The persisted OAuth grant is the primary credential. A transient websocket
    // or unrelated Main token is not a substitute for that grant.
    const token = localStorage.getItem(premiumDerivKey('authToken'));
    const mode = localStorage.getItem(premiumDerivKey('auth.api_mode'));
    if (!token || mode !== 'deriv_v1') {
        if (localStorage.getItem(premiumDerivKey('active_loginid')) || token) clearAuthData();
        return 'ready';
    }

    let accountIds: string[];
    try {
        const result = await verifyPremiumDerivSession(token);
        if (localStorage.getItem(premiumDerivKey('authToken')) !== token) return 'retry';
        if (!result.ok && (result.status === 403 || result.status === 401)) {
            clearAuthData();
            return 'ready';
        }
        if (!result.ok || !result.data?.matched || !Array.isArray(result.data.account_ids)) return 'retry';
        accountIds = result.data.account_ids;
    } catch {
        return 'retry';
    }

    const allowed = new Set(accountIds.map(id => id.toUpperCase()));
    const accounts = readCachedAccountDetails()
        .filter(account => typeof account?.loginid === 'string' && allowed.has(account.loginid.toUpperCase()))
        .map(account => ({ ...account, token }));
    if (!accounts.length) {
        // The current OAuth callback writes metadata and the bearer together; do
        // not reconstruct an interrupted/malformed session from unrelated tokens.
        clearAuthData();
        return 'ready';
    }

    const preferred = localStorage.getItem(premiumDerivKey('active_loginid'));
    const activeAccount =
        accounts.find(account => account.loginid === preferred) ||
        accounts.find(account => !account.is_virtual) ||
        accounts[0];
    const details = Object.fromEntries(accounts.map(account => [account.loginid, account]));
    const tokenMap = JSON.stringify(Object.fromEntries(accounts.map(account => [account.loginid, token])));
    localStorage.setItem(premiumDerivKey('accountsList'), tokenMap);
    localStorage.setItem(premiumDerivKey('clientAccounts'), JSON.stringify(details));
    localStorage.setItem(premiumDerivKey('client_account_details'), JSON.stringify(accounts));
    localStorage.setItem(premiumDerivKey('client.accounts'), JSON.stringify(accounts));
    localStorage.setItem(premiumDerivKey('active_loginid'), activeAccount.loginid);
    localStorage.setItem(premiumDerivKey('currency'), activeAccount.currency || 'USD');
    localStorage.setItem(premiumDerivKey('callback_token'), token);
    sessionStorage.setItem(premiumDerivKey('account_token_map'), tokenMap);
    sessionStorage.setItem(premiumDerivKey('session_token'), token);
    setVerifiedPremiumDerivSession(token, accountIds);
    setLoggedInCookie();
    return 'ready';
};


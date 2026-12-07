// Main and Premium share an origin. Never fall back to an unscoped Deriv key:
// that is Main's session, not evidence of a Premium sign-in.
export const premiumDerivKey = (key: string) => `premium.deriv.${key}`;
export const premiumDerivCookieOptions = {
    path: process.env.PREMIUM_BASE_PATH || '/premium',
    secure: true,
    sameSite: 'lax' as const,
};

// Historical callback URLs may still contain authorization material. Strip it
// without importing it and without touching unrelated query or recovery data.
export const stripLegacyDerivCredentials = (): boolean => {
    const url = new URL(window.location.href);
    const keys = Array.from(url.searchParams.keys());
    const legacy = keys.some(key => /^(?:token|access_token|token\d*|acct\d*)$/i.test(key));
    if (!legacy) return false;

    for (const key of keys) {
        if (/^(?:token|access_token|token\d*|acct\d*|cur\d*|account_type)$/i.test(key)) url.searchParams.delete(key);
    }
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    return true;
};

// Memory only. On each page load the Premium API must verify this OAuth
// bearer before account data can activate the trading shell.
let verifiedToken: string | null = null;
let verifiedAccounts = new Set<string>();

export const setVerifiedPremiumDerivSession = (token: string, accountIds: string[]) => {
    verifiedToken = token;
    verifiedAccounts = new Set(accountIds.map(id => id.toUpperCase()));
};

export const resetVerifiedPremiumDerivSession = () => {
    verifiedToken = null;
    verifiedAccounts.clear();
};

export const isVerifiedPremiumDerivAccount = (token?: string | null, accountId?: string | null) =>
    Boolean(token && token === verifiedToken && accountId && verifiedAccounts.has(accountId.toUpperCase()));

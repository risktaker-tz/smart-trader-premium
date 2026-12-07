const { createHash } = require('node:crypto');

const BROKER_ACCOUNTS_URL = 'https://api.derivws.com/trading/v1/options/accounts';
const ACCOUNT_ID = /^[A-Z0-9]{6,20}$/;
const MAX_ACCOUNTS = 64;
const validDerivBearer = token => typeof token === 'string' &&
    token.length >= 8 && token.length <= 4096 && /^[A-Za-z0-9._~+/-]+=*$/.test(token);

const normalizeBrokerAccounts = payload => {
    if (payload?.error || (Array.isArray(payload?.errors) && payload.errors.length)) return [];
    const list = Array.isArray(payload?.data) ? payload.data
        : Array.isArray(payload?.data?.accounts) ? payload.data.accounts
        : Array.isArray(payload?.accounts) ? payload.accounts : [];
    if (!list.length || list.length > MAX_ACCOUNTS) return [];
    const seen = new Set();
    const accounts = [];
    for (const row of list) {
        const rawId = row?.account_id ?? row?.loginid ?? row?.login_id ?? row?.id;
        const id = typeof rawId === 'string' ? rawId.trim().toUpperCase() : '';
        if (!ACCOUNT_ID.test(id)) return []; // Do not classify an incomplete identity as a mismatch.
        if (/^(?:CRW|VRW)/.test(id) || seen.has(id)) continue;
        seen.add(id);
        const isVirtual = row.is_virtual === 1 || row.is_virtual === true || id.startsWith('VRTC')
            || String(row.account_type ?? row.type ?? row.group ?? '').toLowerCase().includes('demo');
        accounts.push({
            account_id: id,
            currency: typeof (row.currency || row.currency_code) === 'string' ? row.currency || row.currency_code : 'USD',
            account_type: isVirtual ? 'demo' : 'real',
            is_virtual: isVirtual ? 1 : 0,
            balance: typeof row.balance === 'number' ? row.balance : 0,
        });
    }
    return accounts;
};

async function listVerifiedDerivAccounts(token, appId) {
    if (!validDerivBearer(token)) throw Object.assign(new Error('Deriv sign-in could not be verified'), { statusCode: 400 });
    const result = await fetch(BROKER_ACCOUNTS_URL, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Deriv-App-ID': appId },
        signal: AbortSignal.timeout(8000),
    });
    if (!result.ok) {
        const statusCode = result.status === 401 || result.status === 403 ? 401 : 502;
        throw Object.assign(new Error('Deriv sign-in could not be verified'), { statusCode });
    }
    const accounts = normalizeBrokerAccounts(await result.json().catch(() => null));
    if (!accounts.length) throw Object.assign(new Error('Deriv did not provide a verified trading account'), { statusCode: 502 });
    return accounts;
}

async function checkDerivIdentity(supabase, userId, accounts, authorizationCode) {
    const { data, error } = await supabase.rpc('fn_premium_check_deriv_identity', {
        p_user_id: userId,
        p_account_ids: accounts.map(a => a.account_id),
        p_attempt_digest: authorizationCode ? createHash('sha256').update(authorizationCode).digest('hex') : null,
    });
    if (error || typeof data?.code !== 'string') {
        throw Object.assign(new Error('Premium could not verify the linked Deriv account'), { statusCode: 503 });
    }
    return data;
}

const identityError = result => {
    const { code, attempts } = result;
    const extra = Number.isInteger(attempts) ? { attempts } : {};
    if (code === 'DERIV_IDENTITY_SUSPENDED') return {
        status: 403, body: { code, ...extra, error: 'Premium access is suspended after four incorrect Deriv sign-ins. Contact an administrator to restore access.' },
    };
    if (code === 'DERIV_IDENTITY_MISMATCH') return {
        status: 403, body: { code, ...extra, error: 'This membership is linked to a different Deriv account. Sign in with your linked Deriv account to continue.' },
    };
    if (code === 'DERIV_IDENTITY_LINK_REQUIRED') return {
        status: 403, body: { code, error: 'Sign in through Premium to connect your Deriv account.' },
    };
    if (code === 'DERIV_IDENTITY_IN_USE') return {
        status: 409, body: { code, error: 'This Deriv account is already linked to a Premium membership. Choose your own account or contact an administrator.' },
    };
    return { status: 403, body: { code, error: 'Premium could not accept this Deriv sign-in. Return to Premium and try again.' } };
};

module.exports = { validDerivBearer, normalizeBrokerAccounts, listVerifiedDerivAccounts, checkDerivIdentity, identityError };

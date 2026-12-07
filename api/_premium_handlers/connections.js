const { normalizeBrokerAccounts, checkDerivIdentity, identityError } = require('./_deriv_identity');
const {
    consumeRateLimit,
    decryptSecret,
    encryptSecret,
    getUserFromRequest,
    isDerivLoginid,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');

// Lists accounts reachable with the provided token (server-side verification
// via the Deriv REST accounts endpoint) so users cannot bind arbitrary ids.
const listDerivAccounts = async (token, appId) => {
    const response = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Deriv-App-ID': appId },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        const upstream = Array.isArray(payload?.errors) ? payload.errors[0] : payload?.error;
        const error = new Error(upstream?.message || 'Deriv token authorization failed');
        error.statusCode = response.status === 401 || response.status === 403 ? 401 : 502;
        throw error;
    }
    const accounts = Array.isArray(payload?.data) ? payload.data : payload?.data?.accounts || payload?.accounts;
    return Array.isArray(accounts) ? accounts.map(account => ({
        ...account,
        loginid: account.loginid || account.login_id || account.account_id || account.id,
        currency: account.currency || account.currency_code,
    })) : [];
};

module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }

    try {
        const user = await getUserFromRequest(req);
        if (!user) return sendJson(res, 401, { error: 'Authentication required' });
        const supabase = serviceClient();

        // Premium access required to register broker connections.
        const { data: entitled } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
        if (entitled !== true) {
            return sendJson(res, 403, { error: 'Premium access required' });
        }

        if (req.method === 'GET') {
            const { data, error } = await supabase.rpc('fn_list_my_connections', { p_user_id: user.id });
            if (error) throw error;
            return sendJson(res, 200, { connections: data || [] });
        }

        if (req.method === 'POST') {
            const { allowed } = consumeRateLimit(req, 'premium:connections', 10, 60000);
                if (!allowed) {
                    return sendJson(res, 429, { error: 'Too many requests' });
            }
            const body = await readJsonBody(req);
            const apiToken = String(body?.api_token || '').trim();
            const practiceOnly = body?.practice_only === true;
            const oauth = practiceOnly || body?.auth_method === 'oauth';
            // OAuth bearer credentials may be JWTs or opaque and longer than a PAT.
            const validToken = oauth
                ? apiToken.length >= 8 && apiToken.length <= 4096 && /^[A-Za-z0-9._~+/-]+=*$/.test(apiToken)
                : /^[A-Za-z0-9_-]{8,128}$/.test(apiToken);
            if (!validToken) {
                return sendJson(res, 400, { error: 'Invalid API token format' });
            }
            const appId = process.env.APP_ID || '3558zVCzEQFe4ptsXiUHR';
            const accounts = await listDerivAccounts(apiToken, appId);
            if (!Array.isArray(accounts) || accounts.length === 0) {
                return sendJson(res, 400, { error: 'No Deriv accounts found for this token' });
            }
            const identityAccounts = normalizeBrokerAccounts({ data: accounts });
            if (identityAccounts.length === 0) return sendJson(res, 502, { error: 'Deriv could not verify this account' });
            const identity = await checkDerivIdentity(supabase, user.id, identityAccounts);
            if (identity.code !== 'DERIV_IDENTITY_MATCHED') {
                const denied = identityError(identity);
                return sendJson(res, denied.status, denied.body);
            }
            const chosenLoginid = String(body?.loginid || (oauth ? '' : accounts[0]?.loginid) || '').trim();
            if (oauth && !chosenLoginid) {
                return sendJson(res, 400, { error: 'Choose a Deriv account first' });
            }
            const account = accounts.find(a => String(a.loginid || '').toLowerCase() === chosenLoginid.toLowerCase());
            if (!account) return sendJson(res, 400, { error: 'Account not found under this token' });

            const loginid = String(account.loginid || '');
            if (!isDerivLoginid(loginid)) return sendJson(res, 400, { error: 'Invalid account id' });
            if (!identity.account_ids?.includes(loginid.toUpperCase())) {
                return sendJson(res, 403, { error: 'Reconnect through Premium Deriv sign-in to use a newly added account.' });
            }
            const isVirtual = account.is_virtual === 1 || account.is_virtual === true ||
                String(account.account_type || account.type || account.group || '').toLowerCase() === 'demo';
            if (practiceOnly && !isVirtual) return sendJson(res, 400, { error: 'Choose a Demo account first' });

            const enc = encryptSecret(apiToken);
            const { data, error } = await supabase
                .from('deriv_connections')
                .upsert(
                    {
                        user_id: user.id,
                        loginid,
                        is_virtual: Boolean(isVirtual),
                        currency: account.currency || null,
                        encrypted_token: enc.encrypted,
                        token_iv: enc.iv,
                        token_tag: enc.tag,
                        auth_method: oauth ? 'oauth' : 'api_token',
                        status: 'active',
                        revoked_at: null,
                        updated_at: new Date().toISOString(),
                    },
                    { onConflict: 'user_id,loginid' }
                )
                .select('id,loginid,is_virtual,currency,auth_method,status,created_at,updated_at')
                .single();
            if (error) throw error;
            return sendJson(res, 200, {
                connection: data,
                accounts: accounts.map(a => ({
                    loginid: a.loginid,
                    currency: a.currency,
                    is_virtual: a.is_virtual === 1 || a.is_virtual === true,
                })),
            });
        }

        if (req.method === 'DELETE') {
            const url = new URL(req.url, 'https://internal');
            const id = url.searchParams.get('id');
            if (!id) return sendJson(res, 400, { error: 'Missing connection id' });
            const { data, error } = await supabase
                .from('deriv_connections')
                .update({ status: 'revoked', revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
                .eq('id', id)
                .eq('user_id', user.id)
                .select('id,status')
                .single();
            if (error) throw error;
            if (!data) return sendJson(res, 404, { error: 'Connection not found' });
            // Stop active sessions bound to this connection (reconciliation continues).
            const { data: sessions } = await supabase
                .from('bot_sessions')
                .select('id')
                .eq('user_id', user.id)
                .eq('deriv_connection_id', id)
                .in('status', ['ready', 'scheduled', 'running', 'waiting_contract']);
            for (const s of sessions || []) {
                await supabase.rpc('fn_request_stop', {
                    p_session_id: s.id,
                    p_actor: `user:${user.id}`,
                    p_reason: 'connection_revoked',
                });
            }
            return sendJson(res, 200, { revoked: true });
        }

        return sendJson(res, 405, { error: 'Method not allowed' });
    } catch (error) {
        const status = error.statusCode || 500;
        return sendJson(res, status, { error: error.message || 'Internal error' });
    }
};

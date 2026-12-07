const { listVerifiedDerivAccounts, checkDerivIdentity, identityError, validDerivBearer } = require('./_deriv_identity');
const {
    consumeRateLimit,
    getProfile,
    getUserFromRequest,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');

module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'Method not allowed' });

    res.setHeader('Cache-Control', 'private, no-store');
    const query = new URL(req.url || '/', 'https://internal').searchParams;
    const permissionOnly = req.method === 'GET' && query.get('view') === 'trade_permission';
    const { allowed } = consumeRateLimit(req, permissionOnly ? 'premium:trade-permission' : 'premium:me',
        permissionOnly ? 600 : 120, 60000);
        if (!allowed) {
            return sendJson(res, 429, { error: 'Too many requests' });
    }

    try {
        const user = await getUserFromRequest(req, { allowInactiveMembership: true });
        if (!user) return sendJson(res, 401, { error: 'Authentication required' });
        const supabase = serviceClient();
        if (permissionOnly) {
            const loginid = query.get('loginid')?.toUpperCase();
            if (!loginid || !/^[A-Z0-9]{6,20}$/.test(loginid)) {
                return sendJson(res, 403, { error: 'A linked Deriv account is required' });
            }
            const [permission, linked] = await Promise.all([
                supabase.rpc('fn_is_trading_enabled', { p_user_id: user.id }),
                supabase.rpc('fn_premium_deriv_account_allowed', { p_user_id: user.id, p_loginid: loginid }),
            ]);
            if (permission.error || linked.error) return sendJson(res, 503, { error: 'Trading permission could not be verified' });
            return permission.data === true && linked.data === true && user.premiumMembershipStatus === 'approved'
                ? sendJson(res, 200, { trading_enabled: true })
                : sendJson(res, 403, { error: 'New Premium trades are not permitted on this membership' });
        }
        const profile = await getProfile(supabase, user.id);
        if (!profile) return sendJson(res, 404, { error: 'Profile not found' });

        const emailConfirmed = Boolean(user.email_confirmed_at || user.confirmed_at);
        const status = user.premiumMembershipStatus || profile.status;
        if (req.method === 'POST') {
            const body = await readJsonBody(req);
            if (body?.action === 'verify_deriv_identity') {
                if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
                const { allowed: verifyAllowed } = consumeRateLimit(req, 'premium:verify-deriv-identity', 30, 60000);
                if (!verifyAllowed) return sendJson(res, 429, { error: 'Too many identity checks' });
                const { data: entitled, error: entitlementError } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
                if (entitlementError) return sendJson(res, 503, { error: 'Premium access could not be verified' });
                if (entitled !== true) return sendJson(res, 403, { error: 'Premium access required' });
                if (!validDerivBearer(body.deriv_token)) return sendJson(res, 400, { error: 'Invalid Deriv session' });
                let accounts;
                try {
                    accounts = await listVerifiedDerivAccounts(body.deriv_token, process.env.APP_ID || '3558zVCzEQFe4ptsXiUHR');
                } catch (error) {
                    return Number(error?.statusCode) === 401
                        ? sendJson(res, 401, { error: 'Your Deriv session has expired. Sign in again.' })
                        : sendJson(res, 502, { error: 'Deriv could not verify this session' });
                }
                const result = await checkDerivIdentity(supabase, user.id, accounts);
                if (result.code !== 'DERIV_IDENTITY_MATCHED') {
                    const denied = identityError(result);
                    return sendJson(res, denied.status, denied.body);
                }
                return sendJson(res, 200, { matched: true, account_ids: result.account_ids });
            }
            if (body?.action !== 'reapply') return sendJson(res, 400, { error: 'Invalid membership action' });
            if (!emailConfirmed) return sendJson(res, 403, { error: 'Verify your email to reapply' });
            if (status === 'banned') return sendJson(res, 403, { error: 'This member is permanently banned' });
            const { data: result, error } = await supabase.rpc('fn_premium_change_client_lifecycle', {
                p_user_id: user.id,
                p_action: 'reapply',
            });
            if (error) throw error;
            return sendJson(res, result.success ? 200 : Number(result.status) || 409, result);
        }

        const [{ data: subscription, error: subscriptionError }, { data: permission }, { data: claims }, { data: redemptions }, accessControls, membership, trading, derivIdentity] =
            await Promise.all([
                supabase
                    .from('subscriptions')
                    .select('id,plan_name,starts_at,expires_at,status,source,granted_by')
                    .eq('user_id', user.id)
                    .order('created_at', { ascending: false })
                    .limit(5),
                supabase
                    .from('trading_permissions')
                    .select('enabled,updated_by,reason,updated_at,revocation_epoch')
                    .eq('user_id', user.id)
                    .maybeSingle(),
                supabase
                    .from('payment_claims')
                    .select('id,method,reference,status,claimed_at,reviewed_at,reject_reason')
                    .eq('user_id', user.id)
                    .order('claimed_at', { ascending: false })
                    .limit(5),
                supabase
                    .from('code_redemptions')
                    .select('id,redeemed_at')
                    .eq('user_id', user.id)
                    .limit(1),
                supabase.from('premium_client_access_controls').select('trading_paused_at,access_revoked_at').eq('user_id', user.id).maybeSingle(),
                supabase.rpc('fn_has_active_subscription', { p_user_id: user.id }),
                supabase.rpc('fn_is_trading_enabled', { p_user_id: user.id }),
                supabase.from('premium_deriv_identity').select('suspended_at').eq('user_id', user.id).maybeSingle(),
            ]);
        if (accessControls.error || membership.error || trading.error || derivIdentity.error) {
            return sendJson(res, 503, { error: 'Premium access could not be verified' });
        }

        const nowIso = new Date().toISOString();
        const activeSub = (subscription || []).find(
            s => s.status === 'active' && s.starts_at <= nowIso && s.expires_at > nowIso
        );
        const hasActive = membership.data === true && status === 'approved';
        const tradingEnabled = hasActive && trading.data === true;
        // Presentation only: this flag never grants a Premium capability.
        const membershipExpired = Boolean(
            !hasActive &&
            !subscriptionError &&
            emailConfirmed &&
            status === 'approved' &&
            !accessControls.data?.access_revoked_at &&
            (subscription || []).some(term =>
                ['active', 'expired'].includes(term.status) &&
                typeof term.starts_at === 'string' &&
                typeof term.expires_at === 'string' &&
                Date.parse(term.starts_at) <= Date.parse(nowIso) &&
                Date.parse(term.expires_at) <= Date.parse(nowIso)
            )
        );

        // Update last-seen (non-fatal).
        supabase.from('profiles')
            .update({ last_login_at: nowIso })
            .eq('id', user.id)
            .then(() => {}, () => {});

        return sendJson(res, 200, {
            profile: {
                id: profile.id,
                email: profile.email,
                display_name: profile.display_name,
                status,
                rejection_reason: profile.rejection_reason,
                created_at: profile.created_at,
            },
            email_confirmed: emailConfirmed,
            subscription: activeSub || (subscription || [])[0] || null,
            subscription_history: subscription || [],
            trading: {
                enabled: tradingEnabled,
                paused: Boolean(accessControls.data?.trading_paused_at),
                permission: permission
                    ? { enabled: tradingEnabled, updated_at: permission.updated_at }
                    : null,
            },
            payment_claims: claims || [],
            code_redeemed: (redemptions || []).length > 0,
            access_revoked: Boolean(accessControls.data?.access_revoked_at),
            deriv_identity_suspended: Boolean(derivIdentity.data?.suspended_at),
            membership_expired: membershipExpired,
            access: hasActive ? 'granted' : 'restricted',
            server_time: nowIso,
        });
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

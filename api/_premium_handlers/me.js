const { createHash, randomBytes } = require('node:crypto');
const { validMemberAvatar } = require('./_member_avatar');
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
        if (req.method === 'GET' && query.get('view') === 'member_settings') {
            if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
            const [entitlement, identity] = await Promise.all([
                supabase.rpc('fn_has_active_subscription', { p_user_id: user.id }),
                supabase.from('premium_deriv_identity').select('suspended_at').eq('user_id', user.id).maybeSingle(),
            ]);
            if (entitlement.error || identity.error) return sendJson(res, 503, { error: 'Could not verify Premium access' });
            if (entitlement.data !== true || identity.data?.suspended_at) {
                return sendJson(res, 403, { error: 'Premium access required' });
            }
            const [requests, accounts, avatar, policy] = await Promise.all([
                supabase.from('premium_member_change_requests')
                    .select('id,kind,state,requested_email,created_at,expires_at,review_reason,completed_at,last_mail_attempt_at')
                    .eq('user_id', user.id).order('created_at', { ascending: false }).limit(50),
                supabase.from('premium_deriv_identity_accounts').select('account_id')
                    .eq('user_id', user.id).order('account_id').limit(64),
                supabase.from('premium_member_avatars').select('jpeg_data').eq('user_id', user.id).maybeSingle(),
                supabase.from('premium_member_settings_policy').select('daily_email_change_limit').eq('singleton', true).single(),
            ]);
            if (requests.error || accounts.error || avatar.error || policy.error) return sendJson(res, 503, { error: 'Could not load your settings' });
            return sendJson(res, 200, {
                requests: requests.data ?? [],
                avatar_data: avatar.data?.jpeg_data ?? null,
                email_change_limit: policy.data.daily_email_change_limit,
                linked_accounts: (accounts.data ?? []).map(row => ({
                    label: `••••${row.account_id.slice(-4)}`,
                })),
            });
        }
        if (req.method === 'POST') {
            const body = await readJsonBody(req);
            if (body?.action === 'edit_avatar') {
                if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
                if (!validMemberAvatar(body.avatar_data)) return sendJson(res, 400, { error: 'Choose a valid profile photo.' });
                const { data, error } = await supabase.rpc('fn_premium_set_member_avatar', {
                    p_user_id: user.id, p_jpeg_data: body.avatar_data,
                });
                if (error) return sendJson(res, 503, { error: 'Could not save your profile photo.' });
                if (data !== true) return sendJson(res, 403, { error: 'Premium access required' });
                return sendJson(res, 200, { avatar_data: body.avatar_data });
            }
            if (body?.action === 'claim_email_confirmation') {
                if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
                if (typeof body.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.id)) {
                    return sendJson(res, 400, { error: 'Invalid request' });
                }
                const { data, error } = await supabase.rpc('fn_premium_claim_member_email_delivery', {
                    p_user_id: user.id, p_request_id: body.id,
                });
                if (error) return sendJson(res, 503, { error: 'Could not start email confirmation.' });
                if (data === 'daily_limit') return sendJson(res, 429, { error: 'Confirmation was already requested today. Check both inboxes or retry after midnight EAT.' });
                if (data !== 'claimed') return sendJson(res, 409, { error: 'This confirmation is not available.' });
                return sendJson(res, 200, { claimed: true });
            }
            if (body?.action === 'request_email_change') {
                if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
                if (!consumeRateLimit(req, 'premium:email-change-start', 6, 300000).allowed) {
                    return sendJson(res, 429, { error: 'Please wait before starting another request.' });
                }
                const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
                if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    return sendJson(res, 400, { error: 'Enter a valid replacement email.' });
                }
                const { data, error } = await supabase.rpc('fn_premium_request_email_change', {
                    p_user_id: user.id, p_email: email, p_admin_username: null,
                });
                if (error?.code === 'PDM01') return sendJson(res, 429, { error: 'Daily email change limit reached. Try again after midnight EAT.' });
                if (error) return sendJson(res, 503, { error: 'Could not submit the request.' });
                if (!data) return sendJson(res, 409, { error: 'This email cannot be requested or a request is already open.' });
                return sendJson(res, 200, { id: data, state: 'ready_for_review' });
            }
            if (body?.action === 'finalize_deriv_change') {
                if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
                if (typeof body.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.id)) {
                    return sendJson(res, 400, { error: 'Invalid request' });
                }
                const { data, error } = await supabase.rpc('fn_premium_finalize_deriv_change', {
                    p_user_id: user.id, p_request_id: body.id,
                });
                if (error) return sendJson(res, 503, { error: 'Could not apply the Deriv change.' });
                if (data === 'trading_in_progress') {
                    return sendJson(res, 409, { error: 'A Premium run or trade is still active. Let it finish before applying the new link.' });
                }
                if (data !== 'completed') return sendJson(res, 409, { error: 'The Deriv change is no longer available.' });
                return sendJson(res, 200, { state: 'completed' });
            }
            if (body?.action === 'start_deriv_change') {
                if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
                if (!consumeRateLimit(req, 'premium:deriv-change-start', 6, 300000).allowed) {
                    return sendJson(res, 429, { error: 'Please wait before starting another verification.' });
                }
                const state = `prchg_${randomBytes(32).toString('base64url')}`;
                const verifier = randomBytes(48).toString('base64url');
                const hash = value => createHash('sha256').update(value).digest('hex');
                const { data, error } = await supabase.rpc('fn_premium_start_deriv_change', {
                    p_user_id: user.id, p_state_digest: hash(state), p_verifier_digest: hash(verifier),
                });
                if (error) return sendJson(res, 503, { error: 'Could not start Deriv verification.' });
                if (!data) return sendJson(res, 409, { error: 'No eligible linked Deriv account or a request is already under review.' });
                return sendJson(res, 200, { state, verifier });
            }
            if (body?.action === 'edit_display_name') {
                if (!emailConfirmed || status !== 'approved') return sendJson(res, 403, { error: 'Premium access required' });
                const name = typeof body.display_name === 'string' ? body.display_name.normalize('NFC').trim() : '';
                if (!name || Array.from(name).length > 40 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)) {
                    return sendJson(res, 400, { error: 'Enter a username between 1 and 40 characters without invisible controls.' });
                }
                const { data, error } = await supabase.rpc('fn_premium_edit_display_name', {
                    p_user_id: user.id,
                    p_display_name: name,
                });
                if (error) return sendJson(res, 503, { error: 'Could not save your username.' });
                if (!data?.[0]) return sendJson(res, 403, { error: 'Premium access required' });
                return sendJson(res, 200, { display_name: data[0].display_name });
            }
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

/**
 * Smart Traders Premium — admin API.
 * Action-whitelisted, authenticated with the existing admin session RPC
 * (same trust model as /api/admin). Every mutation is audited server-side
 * by the SQL functions themselves; role checks are enforced here (owner-admin
 * only in this release).
 */
const { createHash } = require('node:crypto');
const { GOLD_MIN_SETTING, parseGoldMinimum } = require('../../src/lib/range-trader/gold-rise-fall');
const { parseMinAutonomousSeconds } = require('./_autonomous_duration');
const { RISE_FALL_SERVER_SETTING, RISE_FALL_SERVER_DEFAULT } = require('./_rise_fall_control');
const { publishStrategy } = require('./_strategy_posts');
const { validateChannelPayload } = require('./_contact_validation');
const {
    audit,
    consumeRateLimit,
    getBearerToken,
    isAdminSession,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
    getEntitlement,
} = require('./_prem');

const ACTIONS_MUTATING = new Set([
    'review_claim', 'issue_code', 'revoke_code', 'approve_user', 'set_status',
    'client_remove', 'client_ban', 'set_trading', 'extend_subscription', 'upsert_plan', 'admin_stop_session',
    'member_change_review', 'member_change_review_bulk', 'member_change_assist_email', 'member_email_policy_set', 'client_change_access', 'renew_membership', 'set_incident_status', 'admin_set_setting', 'strategy_publish',
]);

module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });

    try {
        const supabase = serviceClient();
        const admin = await isAdminSession(supabase, req);
        if (!admin) return sendJson(res, 401, { error: 'Admin authentication required' });

        const body = await readJsonBody(req);
        const action = String(body?.action || '');
        const args = body?.args || {};

        const { allowed, retryAfterSeconds } = consumeRateLimit(req, `premium:admin:${action}`, ACTIONS_MUTATING.has(action) ? 30 : 120, 60000);
        if (!allowed) {
            res.setHeader('Retry-After', String(retryAfterSeconds));
            return sendJson(res, 429, { error: 'Too many requests. Try again shortly.' });
        }

        const callRpc = async (fn, params) => {
            const { data, error } = await supabase.rpc(fn, params);
            if (error) throw error;
            return data;
        };

        const readReviewer = async () => {
            const digest = createHash('sha256').update(getBearerToken(req)).digest('hex');
            return supabase.from('admin_sessions').select('username').eq('token_hash', digest).is('revoked_at', null)
                .gt('expires_at', new Date().toISOString()).maybeSingle();
        };
        switch (action) {
            case 'member_email_policy_set': {
                const limit = args.daily_email_change_limit;
                if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
                    return sendJson(res, 400, { error: 'Set a whole number from 1 to 10.' });
                }
                const { data: actor, error } = await readReviewer();
                if (error || !actor?.username) return sendJson(res, 401, { error: 'Admin authentication required' });
                const data = await callRpc('fn_premium_set_member_email_limit', { p_limit: limit, p_admin_username: actor.username });
                if (data !== limit) return sendJson(res, 503, { error: 'Could not save member email settings.' });
                return sendJson(res, 200, { daily_email_change_limit: data });
            }
            case 'member_change_assist_email': {
                const email = typeof args.email === 'string' ? args.email.trim().toLowerCase() : '';
                if (typeof args.user_id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(args.user_id)
                    || !email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    return sendJson(res, 400, { error: 'Select a member and enter a valid replacement email.' });
                }
                const { data: actor, error: actorError } = await readReviewer();
                if (actorError) return sendJson(res, 503, { error: 'Could not verify the administrator' });
                if (!actor?.username) return sendJson(res, 401, { error: 'Admin authentication required' });
                const { data, error } = await supabase.rpc('fn_premium_request_email_change', {
                    p_user_id: args.user_id, p_email: email, p_admin_username: actor.username,
                });
                if (error?.code === 'PDM01') return sendJson(res, 429, { error: 'This member reached the daily email change limit.' });
                if (error) return sendJson(res, 503, { error: 'Could not submit the assisted request.' });
                if (!data) return sendJson(res, 409, { error: 'The member or replacement email is not eligible, or a request is already open.' });
                return sendJson(res, 200, { id: data, state: 'ready_for_review' });
            }
            case 'member_changes': {
                const permitted = ['awaiting_proof', 'ready_for_review', 'approved', 'rejected', 'completed', 'expired', 'canceled'];
                const state = args.state;
                const kind = args.kind;
                if (kind && kind !== 'email' && kind !== 'deriv') return sendJson(res, 400, { error: 'Invalid request type' });
                if (state && !permitted.includes(state)) return sendJson(res, 400, { error: 'Invalid request status' });
                const page = Number(args.page ?? 1);
                if (!Number.isSafeInteger(page) || page < 1 || page > 1000) return sendJson(res, 400, { error: 'Invalid page' });
                const from = 25 * (page - 1);
                let query = supabase.from('premium_member_change_requests')
                    .select('id,user_id,kind,state,initiated_by,requested_email,verified_deriv_ids,created_at,expires_at,reviewed_at,reviewed_by,review_reason,completed_at', { count: 'exact' })
                    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + 24);
                if (state) query = query.eq('state', state);
                if (kind) query = query.eq('kind', kind);
                const [{ data, count, error }, policy] = await Promise.all([
                    query, supabase.from('premium_member_settings_policy').select('daily_email_change_limit').eq('singleton', true).single(),
                ]);
                if (error || policy.error || !policy.data) return sendJson(res, 503, { error: 'Could not load member requests' });
                const memberIds = [...new Set((data ?? []).map(r => r.user_id))];
                const { data: members, error: memberError } = memberIds.length
                    ? await supabase.from('profiles').select('id,email,display_name').in('id', memberIds)
                    : { data: [], error: null };
                if (memberError) return sendJson(res, 503, { error: 'Could not load request members' });
                const memberMap = new Map((members ?? []).map(member => [member.id, member]));
                return sendJson(res, 200, {
                    requests: (data ?? []).map(row => ({ ...row, member: memberMap.get(row.user_id) ?? null })),
                    total: count ?? 0, email_change_limit: policy.data.daily_email_change_limit,
                });
            }
            case 'member_change_review_bulk': {
                const ids = args.ids;
                const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
                if (!Array.isArray(ids) || !ids.length || ids.length > 25 ||
                    ids.some(id => typeof id !== 'string' || !uuid.test(id)) ||
                    new Set(ids.map(id => id.toLowerCase())).size !== ids.length ||
                    !['approved', 'rejected'].includes(args.decision) || typeof args.reason !== 'string' ||
                    !args.reason.trim() || args.reason.trim().length > 500) {
                    return sendJson(res, 400, { error: 'Select up to 25 distinct requests, choose a decision, and enter a reason.' });
                }
                const { data: actor, error: actorError } = await readReviewer();
                if (actorError) return sendJson(res, 503, { error: 'Could not verify the reviewer' });
                if (!actor?.username) return sendJson(res, 401, { error: 'Admin authentication required' });
                const results = [];
                const reviewOne = async id => {
                    try {
                        const { data, error } = await supabase.rpc('fn_premium_review_member_change', {
                            p_request_id: id, p_decision: args.decision, p_actor_id: actor.username, p_reason: args.reason.trim(),
                        });
                        return { id, outcome: error ? 'failed' : data === true ? 'updated' : 'no_longer_eligible' };
                    } catch {
                        return { id, outcome: 'failed' };
                    }
                };
                for (let offset = 0; offset < ids.length; offset += 5) {
                    results.push(...await Promise.all(ids.slice(offset, offset + 5).map(reviewOne)));
                }
                return sendJson(res, 200, { state: args.decision, results });
            }
            case 'member_change_review': {
                if (typeof args.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(args.id)
                    || !['approved', 'rejected'].includes(args.decision) || typeof args.reason !== 'string'
                    || !args.reason.trim() || args.reason.trim().length > 500) {
                    return sendJson(res, 400, { error: 'Choose a decision and enter a reason (up to 500 characters).' });
                }
                const { data: actor, error: actorError } = await readReviewer();
                if (actorError) return sendJson(res, 503, { error: 'Could not verify the reviewer' });
                if (!actor?.username) return sendJson(res, 401, { error: 'Admin authentication required' });
                const { data, error } = await supabase.rpc('fn_premium_review_member_change', {
                    p_request_id: args.id, p_decision: args.decision, p_actor_id: actor.username, p_reason: args.reason.trim(),
                });
                if (error) return sendJson(res, 503, { error: 'Could not save the review' });
                if (!data) return sendJson(res, 409, { error: 'This request is no longer eligible for that decision.' });
                return sendJson(res, 200, { state: args.decision });
            }
            case 'overview': {
                const nowIso = new Date().toISOString();
                const soon = new Date(Date.parse(nowIso) + 7 * 86400000).toISOString();
                const [profiles, subs, claims, codes, sessions, contracts, incidents, settings] = await Promise.all([
                    supabase.from('profiles').select('status', { count: 'exact' }).neq('status', 'removed'),
                    supabase.from('subscriptions').select('id', { count: 'exact', head: true })
                        .eq('status', 'active').lte('starts_at', nowIso).gt('expires_at', nowIso),
                    supabase.from('payment_claims').select('status', { count: 'exact' }).eq('status', 'submitted'),
                    supabase.from('access_codes').select('status', { count: 'exact' }).eq('status', 'active'),
                    supabase.from('bot_sessions').select('status,mode,is_virtual', { count: 'exact' }).in('status', ['running', 'scheduled', 'waiting_contract']),
                    supabase.from('broker_contracts').select('status', { count: 'exact' }).eq('status', 'open'),
                    supabase.from('system_incidents').select('id,type,severity,status,message,created_at').eq('status', 'open').order('created_at', { ascending: false }).limit(20),
                    getEntitlement(supabase),
                ]);
                for (const result of [profiles, subs, claims, codes, sessions, contracts, incidents]) {
                    if (result.error) throw result.error;
                }
                const { count: expiringSoon, error: expiryError } = await supabase
                    .from('subscriptions').select('id', { count: 'exact', head: true })
                    .eq('status', 'active').lte('starts_at', nowIso).gt('expires_at', nowIso).lte('expires_at', soon);
                if (expiryError) throw expiryError;
                const statuses = {};
                for (const row of profiles.data || []) statuses[row.status] = (statuses[row.status] || 0) + 1;
                return sendJson(res, 200, {
                    generated_at: nowIso,
                    clients: { total: profiles.count, by_status: statuses },
                    active_subscriptions: subs.count,
                    pending_claims: claims.count,
                    active_codes: codes.count,
                    active_sessions: sessions.count || 0,
                    open_contracts: contracts.count || 0,
                    expiring_in_7_days: expiringSoon || 0,
                    incidents: incidents.data || [],
                    switches: settings,
                });
            }

            // User Statistics for the admin Statistics panel (same three-card
            // view the main site admin shows: total / active / inactive).
            // Premium member lifecycle maps to the profiles status column:
            // active = approved membership; inactive = pending_approval,
            // rejected or suspended. Read-only, like `overview`.
            case 'admin_get_user_statistics': {
                const profiles = await supabase.from('profiles').select('status', { count: 'exact' }).neq('status', 'removed');
                if (profiles.error) throw profiles.error;
                let active = 0;
                for (const row of profiles.data || []) {
                    if (row.status === 'approved') active += 1;
                }
                const total = profiles.count ?? (profiles.data || []).length;
                return sendJson(res, 200, {
                    total_users: total,
                    active_users: active,
                    inactive_users: total - active,
                    updated_at: new Date().toISOString(),
                });
            }

            case 'clients': {
                const search = String(args.search || '').toLowerCase();
                const statusFilter = String(args.status || '');
                const page = Math.max(1, Number(args.page) || 1);
                const pageSize = Math.min(Math.max(Number(args.page_size) || 25, 1), 100);
                const sort = String(args.sort || 'newest');
                let query = supabase
                    .from('profiles')
                    .select(`id,email,display_name,status,rejection_reason,email:email,created_at,approved_at,last_login_at,
                             subscriptions(plan_name,expires_at,status,starts_at),
                             access_controls:premium_client_access_controls(trading_paused_at,access_revoked_at)`,
                        { count: 'exact' })
                    .neq('status', 'removed')
                    .order(sort === 'email' ? 'email' : 'created_at', { ascending: sort === 'oldest' || sort === 'email' })
                    .order('id', { ascending: true })
                    .range((page - 1) * pageSize, page * pageSize - 1);
                if (statusFilter) query = query.eq('status', statusFilter);
                if (search) query = query.ilike('email', `%${search}%`);
                const { data, error, count } = await query;
                if (error) throw error;
                return sendJson(res, 200, { clients: data, total: count, page, page_size: pageSize });
            }

            case 'client_detail': {
                const id = String(args.user_id || '');
                if (!id) return sendJson(res, 400, { error: 'Missing user_id' });
                const profile = await supabase.from('profiles').select('*').eq('id', id).neq('status', 'removed').maybeSingle();
                if (profile.error) throw profile.error;
                if (!profile.data) return sendJson(res, 404, { error: 'Client not found' });
                const [subs, claims, sessions, contracts, commands, accessControls, trading, renewals, derivIdentity] = await Promise.all([
                    supabase.from('subscriptions').select('*').eq('user_id', id).order('created_at', { ascending: false }).order('id'),
                    supabase.from('payment_claims').select('id,method,reference,note,status,claimed_at,reviewed_at,reviewed_by,reject_reason').eq('user_id', id).order('claimed_at', { ascending: false }).order('id'),
                    supabase.from('bot_sessions').select('*').eq('user_id', id).order('created_at', { ascending: false }).order('id').limit(20),
                    supabase.from('broker_contracts').select('id,broker_contract_id,symbol,contract_type,stake,payout,status,purchase_time,expiry_time,sell_price').eq('user_id', id).order('created_at', { ascending: false }).order('id').limit(50),
                    supabase.from('session_commands').select('*').eq('user_id', id).order('created_at', { ascending: false }).order('id').limit(30),
                    supabase.from('premium_client_access_controls').select('trading_paused_at,access_revoked_at').eq('user_id', id).maybeSingle(),
                    supabase.rpc('fn_is_trading_enabled', { p_user_id: id }),
                    supabase.from('admin_audit_events').select('request_id').eq('target_type', 'profile').eq('target_id', id)
                        .eq('action', 'renew_membership'),
                    supabase.from('premium_deriv_identity').select('consecutive_mismatches,suspended_at').eq('user_id', id).maybeSingle(),
                ]);
                for (const result of [subs, claims, sessions, contracts, commands, accessControls, trading, renewals, derivIdentity]) {
                    if (result.error) throw result.error;
                }
                return sendJson(res, 200, {
                    profile: profile.data,
                    trading_enabled: trading.data === true,
                    access_controls: accessControls.data || null,
                    deriv_identity: derivIdentity.data || null,
                    subscriptions: subs.data || [],
                    payment_claims: claims.data || [],
                    renewed_claim_ids: (renewals.data || []).map(row => row.request_id?.replace(/^renewal:/, '')).filter(Boolean),
                    sessions: sessions.data || [],
                    contracts: contracts.data || [],
                    commands: commands.data || [],
                });
            }

            case 'review_claim':
                return sendJson(res, 200, await callRpc('fn_review_payment_claim', {
                    p_claim_id: args.claim_id, p_outcome: args.outcome, p_actor: 'admin', p_reason: args.reason || null,
                }));

            case 'issue_code': {
                const data = await callRpc('fn_issue_access_code', {
                    p_actor: 'admin',
                    p_expires_hours: Math.min(Math.max(Number(args.expires_hours) || 48, 1), 24 * 30),
                    p_intended_email: args.intended_email ? String(args.intended_email).toLowerCase() : null,
                });
                // The plaintext code is returned exactly once, to the authorized admin.
                return sendJson(res, 200, data);
            }

            case 'list_codes': {
                const { data, error } = await supabase
                    .from('access_codes')
                    .select('id,code_hint,purpose,intended_email,issued_by,issued_at,expires_at,attempts,max_attempts,status,redeemed_at')
                    .order('issued_at', { ascending: false })
                    .limit(200);
                if (error) throw error;
                return sendJson(res, 200, { codes: data }); // hashes never returned
            }

            case 'revoke_code':
                return sendJson(res, 200, await (async () => {
                    const { data, error } = await supabase
                        .from('access_codes')
                        .update({ status: 'revoked' })
                        .eq('id', args.code_id)
                        .eq('status', 'active')
                        .select('id,status')
                        .single();
                    if (error) throw error;
                    await audit(supabase, 'admin', 'revoke_code', 'access_code', args.code_id, null, { status: 'revoked' }, args.reason || null, null);
                    return data;
                })());

            case 'approve_user': {
                const userId = args.user_id;
                if (typeof userId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId)) {
                    return sendJson(res, 400, { error: 'Invalid client ID' });
                }
                const profile = await supabase.from('profiles').select('status').eq('id', userId).maybeSingle();
                if (profile.error) throw profile.error;
                if (!profile.data || profile.data.status === 'removed') {
                    return sendJson(res, 404, { error: 'Client not found; a removed member must reapply.' });
                }
                if (profile.data.status === 'banned') {
                    return sendJson(res, 403, { error: 'This member is permanently banned.' });
                }
                if (profile.data.status === 'approved') {
                    return sendJson(res, 409, { error: 'Already approved. For an expired term, use a verified paid renewal.' });
                }
                const result = await callRpc('fn_approve_user', {
                    p_user_id: userId, p_actor: 'admin',
                    p_plan_id: args.plan_id || null,
                    p_start_mode: args.start_mode === 'scheduled' ? 'scheduled' : 'now',
                    p_start_at: args.start_at || null,
                });
                return sendJson(res, result.success ? 200 : 409, result);
            }

            case 'set_status':
                return sendJson(res, 200, await callRpc('fn_set_profile_status', {
                    p_user_id: args.user_id, p_status: args.status, p_actor: 'admin', p_reason: args.reason || null,
                }));

            case 'client_remove':
            case 'client_ban': {
                const userId = String(args.user_id || '');
                if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
                    return sendJson(res, 400, { error: 'Invalid client ID' });
                }
                const banning = action === 'client_ban';
                let verifiedEmail = null;
                if (banning) {
                    const { data, error } = await supabase.auth.admin.getUserById(userId);
                    if (error) throw error;
                    if (data?.user?.email_confirmed_at) verifiedEmail = data.user.email || null;
                }
                const result = await callRpc('fn_premium_change_client_lifecycle', {
                    p_user_id: userId,
                    p_action: banning ? 'ban' : 'remove',
                    p_verified_email: verifiedEmail,
                });
                return sendJson(res, result.success ? 200 : Number(result.status) || 409, result);
            }

            case 'client_change_access': {
                const id = String(args.user_id || '');
                if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
                    || !['pause', 'resume', 'revoke', 'reapprove'].includes(args.change)) {
                    return sendJson(res, 400, { error: 'Invalid client access action' });
                }
                const result = await callRpc('fn_premium_change_client_access', {
                    p_user_id: id, p_action: args.change,
                    p_reason: typeof args.reason === 'string' ? args.reason.trim().slice(0, 500) : null,
                    p_request_id: typeof args.request_id === 'string' ? args.request_id.slice(0, 128) : null,
                });
                return sendJson(res, result.success ? 200 : Number(result.status) || 409, result);
            }

            case 'set_trading':
                return sendJson(res, 409, { error: 'Trading access follows approved, active Premium membership.' });

            case 'renew_membership': {
                const identifiers = ['user_id', 'claim_id', 'plan_id'];
                if (identifiers.some(key => typeof args[key] !== 'string' ||
                    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(args[key]))) {
                    return sendJson(res, 400, { error: 'Select a client, verified payment claim and subscription plan.' });
                }
                const result = await callRpc('fn_premium_renew_paid_membership', {
                    p_user_id: args.user_id, p_claim_id: args.claim_id, p_plan_id: args.plan_id,
                });
                return sendJson(res, result.success ? 200 : Number(result.status) || 409, result);
            }

            case 'extend_subscription': {
                    const result = await callRpc('fn_extend_subscription', {
                        p_subscription_id: args.subscription_id, p_unit: args.unit, p_count: Number(args.count) || 1,
                        p_actor: 'admin', p_reason: args.reason || null, p_request_id: args.request_id || null,
                    });
                    return sendJson(res, result.success ? 200 : 409, result);
            }

            case 'list_plans': {
                const { data, error } = await supabase.from('subscription_plans').select('*').order('created_at').order('id');
                if (error) throw error;
                return sendJson(res, 200, { plans: data });
            }

            case 'upsert_plan':
                return sendJson(res, 200, await (async () => {
                    const { data, error } = await supabase
                        .from('subscription_plans')
                        .upsert({
                            id: args.id || undefined,
                            name: String(args.name || '').slice(0, 80),
                            unit: ['week', 'month', 'year'].includes(args.unit) ? args.unit : 'month',
                            count: Math.max(1, Number(args.count) || 1),
                            price: args.price != null && Number(args.price) >= 0 ? Number(args.price) : null,
                            currency: args.currency ? String(args.currency).slice(0, 8) : null,
                            is_active: args.is_active !== false,
                            updated_at: new Date().toISOString(),
                        })
                        .select('*')
                        .single();
                    if (error) throw error;
                    await audit(supabase, 'admin', 'upsert_plan', 'subscription_plan', data.id, null, data, args.reason || null, null);
                    return data;
                })());

            case 'sessions': {
                const statusFilter = String(args.status || '');
                let query = supabase
                    .from('bot_sessions')
                    .select(`*, profiles(email), trade_intents(id,status,stake,broker_contract_id,created_at),
                             broker_contracts(id,broker_contract_id,status,payout)`)
                    .order('updated_at', { ascending: false })
                    .limit(Math.min(Math.max(Number(args.limit) || 100, 1), 200));
                if (statusFilter) query = query.eq('status', statusFilter);
                const { data, error } = await query;
                if (error) throw error;
                return sendJson(res, 200, { sessions: data, server_time: new Date().toISOString() });
            }

            case 'admin_stop_session': {
                const data = await callRpc('fn_request_stop', {
                    p_session_id: args.session_id, p_actor: 'admin', p_reason: args.reason || 'admin_stop',
                });
                await audit(supabase, 'admin', 'admin_stop_session', 'bot_session', args.session_id, null, data, args.reason || null, null);
                return sendJson(res, 200, data);
            }

            case 'contracts': {
                const statusFilter = String(args.status || '');
                let query = supabase
                    .from('broker_contracts')
                    .select('*, profiles(email)')
                    .order('created_at', { ascending: false })
                    .limit(Math.min(Math.max(Number(args.limit) || 100, 1), 200));
                if (statusFilter) query = query.eq('status', statusFilter);
                const { data, error } = await query;
                if (error) throw error;
                return sendJson(res, 200, { contracts: data, server_time: new Date().toISOString() });
            }

            case 'audit': {
                const { data, error } = await supabase
                    .from('admin_audit_events')
                    .select('*')
                    .order('created_at', { ascending: false })
                    .range(Number(args.offset) || 0, (Number(args.offset) || 0) + Math.min(Math.max(Number(args.limit) || 100, 1), 200) - 1);
                if (error) throw error;
                return sendJson(res, 200, { events: data });
            }

            case 'incidents': {
                const { data, error } = await supabase
                    .from('system_incidents')
                    .select('*')
                    .order('created_at', { ascending: false })
                    .limit(100);
                if (error) throw error;
                return sendJson(res, 200, { incidents: data });
            }

            case 'set_incident_status':
                return sendJson(res, 200, await (async () => {
                    const { data, error } = await supabase
                        .from('system_incidents')
                        .update({ status: ['open', 'investigating', 'resolved'].includes(args.status) ? args.status : 'investigating', updated_at: new Date().toISOString() })
                        .eq('id', args.incident_id)
                        .select('*')
                        .single();
                    if (error) throw error;
                    await audit(supabase, 'admin', 'set_incident_status', 'incident', args.incident_id, null, { status: data.status }, args.reason || null, null);
                    return data;
                })());

            case 'admin_set_setting': {
                const key = String(args.key || '');
                if (!/^premium_[a-z_]+$/.test(key)) {
                    return sendJson(res, 400, { error: 'Only premium_* settings can be changed here' });
                }
                const value = String(args.value);
                if (key === 'premium_min_autonomous_seconds' && parseMinAutonomousSeconds(value) === null) {
                    return sendJson(res, 400, { error: 'Minimum autonomous contract seconds must be a positive whole number' });
                }
                if (key === GOLD_MIN_SETTING && parseGoldMinimum(value) === null) {
                    return sendJson(res, 400, { error: 'Gold’s autonomous minimum must be a whole number from 300 to 31536000 seconds' });
                }
                if (key === RISE_FALL_SERVER_SETTING && !['true', 'false'].includes(value)) {
                    return sendJson(res, 400, { error: 'Rise/Fall server trading must be true or false' });
                }
                if (key === 'premium_autonomous_enabled' && !['true', 'false'].includes(value)) {
                    return sendJson(res, 400, { error: 'Autonomous trading must be true or false' });
                }
                const { error } = await supabase
                    .from('app_settings')
                    .upsert({
                        key,
                        value,
                        ...(args.description == null ? {} : { description: args.description }),
                        updated_at: new Date().toISOString(),
                    }, { onConflict: 'key' });
                if (error) throw error;
                await audit(supabase, 'admin', 'admin_set_setting', 'app_setting', key, null, { value: String(args.value) }, args.reason || null, null);
                return sendJson(res, 200, { success: true });
            }

            case 'get_settings': {
                const { data, error } = await supabase
                    .from('app_settings')
                    .select('key,value,description,updated_at')
                    .like('key', 'premium_%')
                    .order('key');
                if (error) throw error;
                const settings = data || [];
                if (!settings.some(setting => setting.key === RISE_FALL_SERVER_SETTING)) {
                    settings.push(RISE_FALL_SERVER_DEFAULT);
                }
                return sendJson(res, 200, { settings });
            }

            case 'strategy_publish': {
                const title = typeof args.title === 'string' ? args.title.trim() : '';
                const description = typeof args.description === 'string' ? args.description.trim() : '';
                if (!title || title.length > 120 || !description || description.length > 6000) {
                    return sendJson(res, 400, { error: 'Enter a strategy name and description within the stated limits.' });
                }
                const strategies = await publishStrategy(supabase, title, description);
                if (!strategies) return sendJson(res, 409, { error: 'Strategies changed. Try publishing again.' });
                return sendJson(res, 201, { strategies });
            }

            case 'contact_list': {
                const { data, error } = await supabase
                    .from('premium_public_contact_methods')
                    .select('*')
                    .order('sort_order', { ascending: true })
                    .order('created_at', { ascending: true });
                if (error) throw error;
                return sendJson(res, 200, { channels: data }); // admin view incl. drafts + private notes
            }

            case 'contact_create': {
                const result = validateChannelPayload(args);
                if (!result.ok) return sendJson(res, 400, { error: result.errors.join('; ') });
                const { data, error } = await supabase
                    .from('premium_public_contact_methods')
                    .insert({
                        ...result.value,
                        is_published: false,
                        is_enabled: args.is_enabled === true,
                        is_featured: false,
                        validation_status: 'approved', // validated server-side at write time
                        private_admin_note: String(args.private_admin_note || '').slice(0, 1000) || null,
                        created_by: 'admin',
                        updated_by: 'admin',
                    })
                    .select('*')
                    .single();
                if (error) throw error;
                await audit(supabase, 'admin', 'contact_create', 'contact_channel', data.id,
                    null, { type: data.channel_type, label: data.display_label, destination: data.destination },
                    String(args.reason || ''), null);
                return sendJson(res, 200, { channel: data });
            }

            case 'contact_update': {
                const { data: previous } = await supabase
                    .from('premium_public_contact_methods')
                    .select('*')
                    .eq('id', args.id)
                    .maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Channel not found' });
                // Partial updates merge over the stored row, then the merged
                // payload is re-validated in full — a toggle that sends only
                // { id, is_published } cannot bypass destination validation.
                const result = validateChannelPayload({ ...previous, ...args });
                if (!result.ok) return sendJson(res, 400, { error: result.errors.join('; ') });
                const publishRequested = typeof args.is_published === 'boolean' ? args.is_published : previous.is_published;
                // A channel may only go live while enabled + validated.
                const publishable = publishRequested && result.value.destination && (args.is_enabled !== false);
                const { data, error } = await supabase
                    .from('premium_public_contact_methods')
                    .update({
                        ...result.value,
                        is_published: publishable === true,
                        is_enabled: typeof args.is_enabled === 'boolean' ? args.is_enabled : previous.is_enabled,
                        is_featured: typeof args.is_featured === 'boolean'
                            ? args.is_featured
                            : previous.is_featured,
                        private_admin_note: args.private_admin_note !== undefined
                            ? String(args.private_admin_note || '').slice(0, 1000) || null
                            : previous.private_admin_note,
                        updated_by: 'admin',
                        updated_at: new Date().toISOString(),
                        published_at: publishable === true && !previous.is_published ? new Date().toISOString() : previous.published_at,
                    })
                    .eq('id', args.id)
                    .select('*')
                    .single();
                if (error) throw error;
                // Only one featured WhatsApp at a time when featured is requested.
                if (data.is_featured && data.channel_type === 'whatsapp') {
                    await supabase
                        .from('premium_public_contact_methods')
                        .update({ is_featured: false, updated_by: 'admin', updated_at: new Date().toISOString() })
                        .eq('channel_type', 'whatsapp')
                        .neq('id', data.id)
                        .eq('is_featured', true);
                }
                await audit(supabase, 'admin', 'contact_update', 'contact_channel', data.id,
                    { published: previous.is_published, destination: previous.destination, label: previous.display_label },
                    { published: data.is_published, destination: data.destination, label: data.display_label },
                    String(args.reason || ''), null);
                return sendJson(res, 200, { channel: data });
            }

            case 'contact_delete': {
                const { data: previous } = await supabase
                    .from('premium_public_contact_methods')
                    .select('*')
                    .eq('id', args.id)
                    .maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Channel not found' });
                const { error } = await supabase
                    .from('premium_public_contact_methods')
                    .delete()
                    .eq('id', args.id);
                if (error) throw error;
                await audit(supabase, 'admin', 'contact_delete', 'contact_channel', args.id,
                    { type: previous.channel_type, label: previous.display_label, published: previous.is_published },
                    null, String(args.reason || ''), null);
                return sendJson(res, 200, { deleted: true });
            }

            case 'contact_reorder': {
                const orderedIds = Array.isArray(args.ordered_ids) ? args.ordered_ids.slice(0, 100) : [];
                if (orderedIds.length === 0) return sendJson(res, 400, { error: 'ordered_ids required' });
                const { data: all } = await supabase
                    .from('premium_public_contact_methods')
                    .select('id');
                const known = new Set((all || []).map(row => row.id));
                if (!orderedIds.every(id => known.has(id))) {
                    return sendJson(res, 400, { error: 'Reorder list contains unknown channel ids' });
                }
                for (let i = 0; i < orderedIds.length; i += 1) {
                    const { error } = await supabase
                        .from('premium_public_contact_methods')
                        .update({ sort_order: (i + 1) * 10, updated_by: 'admin', updated_at: new Date().toISOString() })
                        .eq('id', orderedIds[i]);
                    if (error) throw error;
                }
                await audit(supabase, 'admin', 'contact_reorder', 'contact_channel', orderedIds.join(',').slice(0, 200),
                    null, { order: orderedIds }, String(args.reason || ''), null);
                return sendJson(res, 200, { reordered: orderedIds.length });
            }

            default:
                return sendJson(res, 400, { error: `Unknown action: ${action}` });
        }
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

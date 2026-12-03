/**
 * Smart Traders Premium — admin API.
 * Action-whitelisted, authenticated with the existing admin session RPC
 * (same trust model as /api/admin). Every mutation is audited server-side
 * by the SQL functions themselves; role checks are enforced here (owner-admin
 * only in this release).
 */
const { publishStrategy } = require('./_strategy_posts');
const { getSignalCatalog } = require('./_signal_catalog');
const { validateChannelPayload } = require('./_contact_validation');
const { validateSignalPayload, validateSignalExecutionDuration, effectiveStatus, publicationFields, hasScheduledSignalWindow } = require('./_signal_validation');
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
    'set_incident_status', 'admin_set_setting', 'strategy_publish',
    'signal_create', 'signal_update', 'signal_publish', 'signal_pause',
    'signal_resume', 'signal_revoke', 'signal_delete', 'signal_purge_expired', 'signal_reconcile',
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

        switch (action) {
            case 'overview': {
                const [profiles, subs, claims, codes, sessions, contracts, incidents, settings] = await Promise.all([
                    supabase.from('profiles').select('status', { count: 'exact' }),
                    supabase.from('subscriptions').select('status,expires_at', { count: 'exact' }).eq('status', 'active'),
                    supabase.from('payment_claims').select('status', { count: 'exact' }).eq('status', 'submitted'),
                    supabase.from('access_codes').select('status', { count: 'exact' }).eq('status', 'active'),
                    supabase.from('bot_sessions').select('status,mode,is_virtual', { count: 'exact' }).in('status', ['running', 'scheduled', 'waiting_contract']),
                    supabase.from('broker_contracts').select('status', { count: 'exact' }).eq('status', 'open'),
                    supabase.from('system_incidents').select('id,type,severity,status,message,created_at').eq('status', 'open').order('created_at', { ascending: false }).limit(20),
                    getEntitlement(supabase),
                ]);
                const nowIso = new Date().toISOString();
                const soon = new Date(Date.now() + 7 * 86400000).toISOString();
                const { count: expiringSoon } = await supabase
                    .from('subscriptions').select('id', { count: 'exact' })
                    .eq('status', 'active').gt('expires_at', nowIso).lt('expires_at', soon);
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
                const profiles = await supabase.from('profiles').select('status', { count: 'exact' });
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
                let query = supabase
                    .from('profiles')
                    .select(`id,email,display_name,status,rejection_reason,email:email,created_at,approved_at,last_login_at,
                             subscriptions(plan_name,expires_at,status,starts_at)`,
                        { count: 'exact' })
                    .order('created_at', { ascending: false })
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
                const [profile, subs, claims, sessions, contracts, journalAgg, commands] = await Promise.all([
                    supabase.from('profiles').select('*').eq('id', id).maybeSingle(),
                    supabase.from('subscriptions').select('*').eq('user_id', id).order('created_at', { ascending: false }),
                    supabase.from('payment_claims').select('id,method,reference,note,status,claimed_at,reviewed_at,reviewed_by,reject_reason').eq('user_id', id).order('claimed_at', { ascending: false }),
                    supabase.from('bot_sessions').select('*').eq('user_id', id).order('created_at', { ascending: false }).limit(20),
                    supabase.from('broker_contracts').select('id,broker_contract_id,symbol,contract_type,stake,payout,status,purchase_time,expiry_time,sell_price').eq('user_id', id).order('created_at', { ascending: false }).limit(50),
                    supabase.from('journal_entries').select('profit,stake,payout').eq('user_id', id).eq('is_deleted', false),
                    supabase.from('session_commands').select('*').eq('user_id', id).order('created_at', { ascending: false }).limit(30),
                ]);
                const { data: tradingEnabled } = await supabase.rpc('fn_is_trading_enabled', { p_user_id: id });
                const agg = (journalAgg.data || []).reduce(
                    (a, e) => ({ trades: a.trades + 1, net_pl: a.net_pl + (Number(e.profit) || 0) }),
                    { trades: 0, net_pl: 0 }
                );
                return sendJson(res, 200, {
                    profile: profile.data,
                    trading_enabled: tradingEnabled === true,
                    subscriptions: subs.data || [],
                    payment_claims: claims.data || [],
                    sessions: sessions.data || [],
                    contracts: contracts.data || [],
                    journal_summary: agg,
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

            case 'approve_user':
                return sendJson(res, 200, await callRpc('fn_approve_user', {
                    p_user_id: args.user_id, p_actor: 'admin',
                    p_plan_id: args.plan_id || null,
                    p_start_mode: args.start_mode === 'scheduled' ? 'scheduled' : 'now',
                    p_start_at: args.start_at || null,
                }));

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

            case 'set_trading':
                return sendJson(res, 409, { error: 'Trading access follows approved, active Premium membership.' });

            case 'extend_subscription':
                return sendJson(res, 200, await callRpc('fn_extend_subscription', {
                    p_subscription_id: args.subscription_id, p_unit: args.unit, p_count: Number(args.count) || 1,
                    p_actor: 'admin', p_reason: args.reason || null, p_request_id: args.request_id || null,
                }));

            case 'list_plans': {
                const { data, error } = await supabase.from('subscription_plans').select('*').order('created_at');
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

            case 'journal_diagnostics': {
                const { data, error } = await supabase
                    .from('journal_entries')
                    .select('user_id,profit,stake')
                    .eq('is_deleted', false)
                    .limit(5000);
                if (error) throw error;
                const byUser = {};
                for (const row of data || []) {
                    const key = row.user_id;
                    byUser[key] = byUser[key] || { trades: 0, net_pl: 0, stake: 0 };
                    byUser[key].trades += 1;
                    byUser[key].net_pl += Number(row.profit) || 0;
                    byUser[key].stake += Number(row.stake) || 0;
                }
                return sendJson(res, 200, { by_user: byUser });
            }

            case 'admin_set_setting': {
                const key = String(args.key || '');
                if (!/^premium_[a-z_]+$/.test(key)) {
                    return sendJson(res, 400, { error: 'Only premium_* settings can be changed here' });
                }
                const value = String(args.value);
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
                return sendJson(res, 200, { settings: data });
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

            case 'signal_market_catalog': {
                try {
                    return sendJson(res, 200, await getSignalCatalog(args.symbol));
                } catch (error) {
                    if (error.statusCode === 400) return sendJson(res, 400, { error: error.message });
                    if (error.statusCode === 429) {
                        res.setHeader('Retry-After', String(error.retryAfterSeconds));
                        return sendJson(res, 429, { error: error.message, public_catalog_fallback: true });
                    }
                    return sendJson(res, 502, { error: 'Deriv could not provide market information. Try again.', public_catalog_fallback: true });
                }
            }

            case 'signal_list': {
                const pageSize = 40;
                const page = Number(args.page ?? 1);
                if (!Number.isSafeInteger(page) || page < 1 || page > Math.floor(Number.MAX_SAFE_INTEGER / pageSize)) {
                    return sendJson(res, 400, { error: 'Invalid signal list page' });
                }
                const start = (page - 1) * pageSize;
                const now = new Date();
                const { data, error } = await supabase
                    .from('signals')
                    .select('*')
                    .is('deleted_at', null)
                    .order('created_at', { ascending: false })
                    .order('id', { ascending: false })
                    .range(start, start + pageSize);
                if (error) throw error;
                const rows = data || [];
                const signals = rows.slice(0, pageSize)
                    .map(row => ({ ...row, effective_status: effectiveStatus(row, now.getTime()) }));
                return sendJson(res, 200, {
                    signals,
                    next_page: rows.length > pageSize ? page + 1 : null,
                    server_time: now.toISOString(),
                });
            }

            case 'signal_create': {
                const result = validateSignalPayload(args);
                if (!result.ok) return sendJson(res, 400, { error: result.errors.join('; ') });
                const v = result.value;
                const publishing = args.publish_now === true;
                const executionError = publishing && validateSignalExecutionDuration(v);
                if (executionError) return sendJson(res, 400, { error: executionError });
                const publication = publishing ? publicationFields(v) : { fields: { status: 'draft', publish_at: hasScheduledSignalWindow(v) ? v.publish_at : null } };
                if (publication.error) return sendJson(res, 400, { error: publication.error });
                const { data, error } = await supabase
                    .from('signals')
                    .insert({
                        ...v,
                        ...publication.fields,
                        current_revision: 1,
                        version: 1,
                        created_by: 'admin',
                    })
                    .select('*')
                    .single();
                if (error) throw error;
                await supabase.from('signal_revisions').insert({
                    signal_id: data.id,
                    revision: 1,
                    payload: v,
                    change_reason: String(args.reason || 'initial draft'),
                    created_by: 'admin',
                });
                await audit(supabase, 'admin', 'signal_create', 'signal', data.id,
                    null, { title: v.title, symbol: v.symbol, status: data.status },
                    String(args.reason || ''), null);
                return sendJson(res, 200, { signal: { ...data, effective_status: effectiveStatus(data) } });
            }

            case 'signal_update': {
                const { data: previous } = await supabase
                    .from('signals')
                    .select('*')
                    .eq('id', args.id)
                    .maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Signal not found' });
                if (previous.deleted_at) return sendJson(res, 409, { error: 'Signal is soft-deleted' });
                // Optimistic concurrency: client must send the version it read.
                if (args.expected_version && Number(args.expected_version) !== previous.version) {
                    return sendJson(res, 409, { error: 'Version conflict — the signal was modified by someone else', current_version: previous.version });
                }
                // Lifecycle guard: revoked/archived signals are immutable.
                const prevEffective = effectiveStatus(previous);
                if (['revoked', 'archived'].includes(prevEffective)) {
                    return sendJson(res, 409, { error: `Cannot edit a ${prevEffective} signal` });
                }
                const result = validateSignalPayload({ ...previous, ...args });
                if (!result.ok) return sendJson(res, 400, { error: result.errors.join('; ') });
                const executionError = previous.status !== 'draft' && validateSignalExecutionDuration(result.value);
                if (executionError) return sendJson(res, 400, { error: executionError });
                const rescheduling = hasScheduledSignalWindow(result.value);
                const publication = rescheduling && ['live', 'scheduled'].includes(previous.status)
                    ? publicationFields({ ...result.value, published_at: previous.published_at }, Date.now(), {
                        existingActivation: prevEffective === 'live' && Date.parse(result.value.publish_at) === Date.parse(previous.publish_at),
                    }) : null;
                if (publication?.error) return sendJson(res, 400, { error: publication.error });
                const newRevision = previous.current_revision + 1;
                const { data, error } = await supabase
                    .from('signals')
                    .update({
                        ...result.value,
                        status: previous.status,
                        publish_at: rescheduling ? result.value.publish_at : previous.publish_at,
                        ...publication?.fields,
                        current_revision: newRevision,
                        version: previous.version + 1,
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', args.id)
                    .eq('version', previous.version)
                    .select('*')
                    .maybeSingle();
                if (error) throw error;
                if (!data) return sendJson(res, 409, { error: 'The signal was updated. Reload before saving.' });
                await supabase.from('signal_revisions').insert({
                    signal_id: data.id,
                    revision: newRevision,
                    payload: result.value,
                    change_reason: String(args.reason || 'edit'),
                    created_by: 'admin',
                });
                await audit(supabase, 'admin', 'signal_update', 'signal', data.id,
                    { revision: previous.current_revision, status: previous.status },
                    { revision: newRevision, status: data.status },
                    String(args.reason || ''), null);
                return sendJson(res, 200, { signal: { ...data, effective_status: effectiveStatus(data) } });
            }

            case 'signal_publish': {
                const { data: previous } = await supabase
                    .from('signals')
                    .select('*')
                    .eq('id', args.id)
                    .maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Signal not found' });
                if (previous.deleted_at) return sendJson(res, 409, { error: 'Signal is soft-deleted' });
                if (!['draft', 'paused', 'scheduled'].includes(previous.status)) {
                    return sendJson(res, 409, { error: `Cannot publish from status ${previous.status}` });
                }
                const executionError = validateSignalExecutionDuration(previous);
                if (executionError) return sendJson(res, 400, { error: executionError });
                const publication = publicationFields(previous);
                if (publication.error) return sendJson(res, 400, { error: publication.error });
                const { data, error } = await supabase
                    .from('signals')
                    .update({
                        ...publication.fields,
                        version: previous.version + 1,
                    })
                    .eq('id', args.id)
                    .eq('version', previous.version)
                    .select('*')
                    .maybeSingle();
                if (error) throw error;
                if (!data) return sendJson(res, 409, { error: 'The signal was updated. Reload before publishing.' });
                await audit(supabase, 'admin', 'signal_publish', 'signal', data.id,
                    { status: previous.status }, { status: data.status, publish_at: data.publish_at },
                    String(args.reason || ''), null);
                return sendJson(res, 200, { signal: { ...data, effective_status: effectiveStatus(data) } });
            }

            case 'signal_pause': {
                const { data: previous } = await supabase.from('signals').select('*').eq('id', args.id).maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Signal not found' });
                if (previous.status !== 'live' && previous.status !== 'scheduled') {
                    return sendJson(res, 409, { error: `Cannot pause from status ${previous.status}` });
                }
                const { data, error } = await supabase
                    .from('signals')
                    .update({ status: 'paused', version: previous.version + 1, updated_at: new Date().toISOString() })
                    .eq('id', args.id)
                    .select('*')
                    .single();
                if (error) throw error;
                await audit(supabase, 'admin', 'signal_pause', 'signal', data.id,
                    { status: previous.status }, { status: 'paused' }, String(args.reason || ''), null);
                return sendJson(res, 200, { signal: { ...data, effective_status: effectiveStatus(data) } });
            }

            case 'signal_resume': {
                const { data: previous } = await supabase.from('signals').select('*').eq('id', args.id).maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Signal not found' });
                const nowMs = Date.now();
                if (new Date(previous.signal_expires_at).getTime() <= nowMs) {
                    return sendJson(res, 409, { error: 'Signal validity has expired — cannot resume' });
                }
                if (previous.status !== 'paused') return sendJson(res, 409, { error: 'Only paused signals can resume' });
                const target = previous.publish_at && new Date(previous.publish_at) > new Date() ? 'scheduled' : 'live';
                const executionError = validateSignalExecutionDuration(previous);
                if (executionError) return sendJson(res, 400, { error: executionError });
                const { data, error } = await supabase
                    .from('signals')
                    .update({ status: target, version: previous.version + 1, updated_at: new Date().toISOString() })
                    .eq('id', args.id)
                    .select('*')
                    .single();
                if (error) throw error;
                await audit(supabase, 'admin', 'signal_resume', 'signal', data.id,
                    { status: 'paused' }, { status: target }, String(args.reason || ''), null);
                return sendJson(res, 200, { signal: { ...data, effective_status: effectiveStatus(data) } });
            }

            case 'signal_revoke': {
                const { data: previous } = await supabase.from('signals').select('*').eq('id', args.id).maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Signal not found' });
                if (['revoked', 'archived'].includes(previous.status)) {
                    return sendJson(res, 409, { error: 'Signal already revoked or archived' });
                }
                const { data, error } = await supabase
                    .from('signals')
                    .update({ status: 'revoked', version: previous.version + 1, updated_at: new Date().toISOString() })
                    .eq('id', args.id)
                    .select('*')
                    .single();
                if (error) throw error;
                await audit(supabase, 'admin', 'signal_revoke', 'signal', data.id,
                    { status: previous.status }, { status: 'revoked' },
                    String(args.reason || 'revoked by admin'), null);
                return sendJson(res, 200, { signal: { ...data, effective_status: effectiveStatus(data) } });
            }

            case 'signal_delete': {
                // Soft-delete default: history and performance evidence survive.
                const { data: previous } = await supabase.from('signals').select('*').eq('id', args.id).maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Signal not found' });
                if (previous.deleted_at) return sendJson(res, 409, { error: 'Already deleted' });
                const { error } = await supabase
                    .from('signals')
                    .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
                    .eq('id', args.id);
                if (error) throw error;
                await audit(supabase, 'admin', 'signal_delete', 'signal', args.id,
                    { deleted: false }, { deleted: true }, String(args.reason || 'soft delete'), null);
                return sendJson(res, 200, { deleted: true });
            }

            case 'signal_purge_expired': {
                const { data: signal, error: lookupError } = await supabase
                    .from('signals')
                    .select('id,status,version,signal_expires_at')
                    .eq('id', args.id)
                    .maybeSingle();
                if (lookupError) throw lookupError;
                if (!signal) return sendJson(res, 404, { error: 'Signal not found' });
                const now = new Date();
                if (signal.status === 'draft' || Date.parse(signal.signal_expires_at) > now.getTime()) {
                    return sendJson(res, 409, { error: 'Only expired signals can be permanently deleted' });
                }

                const { data: deleted, error } = await supabase
                    .from('signals')
                    .delete()
                    .eq('id', signal.id)
                    .eq('version', signal.version)
                    .neq('status', 'draft')
                    .lte('signal_expires_at', now.toISOString())
                    .select('id')
                    .maybeSingle();
                if (error) throw error;
                if (!deleted) return sendJson(res, 409, { error: 'Signal changed. Refresh and try again.' });
                await audit(supabase, 'admin', 'signal_purge_expired', 'signal', signal.id,
                    { status: signal.status }, { permanently_deleted: true }, null, null);
                return sendJson(res, 200, { deleted: true });
            }

            case 'signal_reconcile': {
                // Server-time sweep: materialize expiry/archival transitions
                // even when schedulers are late or down (spec §6.3).
                const nowIso = new Date().toISOString();
                const { data: active, error } = await supabase
                    .from('signals')
                    .select('id,status,signal_expires_at,version,deleted_at')
                    .in('status', ['draft', 'scheduled', 'live', 'paused'])
                    .is('deleted_at', null)
                    .limit(500);
                if (error) throw error;
                let expired = 0;
                for (const row of active || []) {
                    if (new Date(row.signal_expires_at).getTime() <= Date.now()) {
                        await supabase
                            .from('signals')
                            .update({ status: 'expired_pending_settlement', updated_at: nowIso })
                            .eq('id', row.id);
                        await audit(supabase, 'system', 'signal_expired', 'signal', row.id,
                            { status: row.status }, { status: 'expired_pending_settlement' },
                            'server-time reconcile', null);
                        expired += 1;
                    }
                }
                const { count: archivedCount } = await supabase
                    .from('signals')
                    .select('id', { count: 'exact', head: true })
                    .eq('status', 'expired_pending_settlement');
                return sendJson(res, 200, { expired, expired_pending_settlement: archivedCount || 0, reconciled_at: nowIso });
            }

            case 'signal_attempts': {
                const { data, error } = await supabase
                    .from('signal_attempts')
                    .select('*')
                    .eq('signal_id', args.id)
                    .order('attempt_no', { ascending: true });
                if (error) throw error;
                return sendJson(res, 200, { attempts: data || [] });
            }

            case 'signal_record_reference_outcome': {
                // Publisher reference evidence — explicitly labeled, never a
                // member's real trade, never a fabricated win.
                const { data: previous } = await supabase.from('signals').select('*').eq('id', args.id).maybeSingle();
                if (!previous) return sendJson(res, 404, { error: 'Signal not found' });
                const status = ['won', 'lost', 'void'].includes(args.status) ? args.status : null;
                if (!status) return sendJson(res, 400, { error: 'status must be won|lost|void' });
                const { count } = await supabase
                    .from('signal_attempts')
                    .select('id', { count: 'exact', head: true })
                    .eq('signal_id', args.id)
                    .eq('kind', 'reference');
                const attemptNo = (count || 0) + 1;
                const { data, error } = await supabase
                    .from('signal_attempts')
                    .insert({
                        signal_id: args.id,
                        revision: previous.current_revision,
                        slot_index: Number(args.slot_index) || null,
                        attempt_no: attemptNo,
                        kind: 'reference',
                        direction: previous.direction,
                        duration_value: previous.duration_value,
                        duration_unit: previous.duration_unit,
                        stake: args.stake === undefined || args.stake === '' ? null : Number(args.stake),
                        status,
                        entry_ts: args.entry_ts || null,
                        settled_at: args.settled_at || new Date().toISOString(),
                        result_currency: String(args.result_currency || 'USD').slice(0, 8),
                        pnl: args.pnl === undefined || args.pnl === '' ? null : Number(args.pnl),
                        outcome_source: 'editorial_reference',
                        notes: String(args.notes || '').slice(0, 1000) || null,
                    })
                    .select('*')
                    .single();
                if (error) throw error;
                await audit(supabase, 'admin', 'signal_reference_outcome', 'signal_attempt', data.id,
                    null, { status, attempt_no: attemptNo }, String(args.reason || ''), null);
                return sendJson(res, 200, { attempt: data });
            }

            case 'signal_performance': {
                const { data: rows, error } = await supabase
                    .from('signals')
                    .select('id,title,symbol,signal_expires_at')
                    .eq('id', args.id || args.signal_id)
                    .maybeSingle();
                if (error) throw error;
                if (!rows) return sendJson(res, 404, { error: 'Signal not found' });
                const { data: attempts } = await supabase
                    .from('signal_attempts')
                    .select('kind,status,pnl,settled_at,outcome_source')
                    .eq('signal_id', args.id || args.signal_id);
                const reference = (attempts || []).filter(a => a.kind === 'reference');
                const summary = {
                    signal: rows,
                    reference: {
                        basis: 'editorial_reference — publisher-recorded outcome, NOT a member trade',
                        total: reference.length,
                        wins: reference.filter(a => a.status === 'won').length,
                        losses: reference.filter(a => a.status === 'lost').length,
                        voids: reference.filter(a => a.status === 'void').length,
                        // Explicit denominator definition; voids excluded from win rate.
                        win_rate: reference.length - reference.filter(a => a.status === 'void').length > 0
                            ? reference.filter(a => a.status === 'won').length / (reference.length - reference.filter(a => a.status === 'void').length)
                            : null,
                        insufficient_evidence: reference.length < 3,
                    },
                    verified_broker: { note: 'Per-member outcomes are only visible to that member via their own account binding.' },
                };
                return sendJson(res, 200, summary);
            }

            case 'signal_preview': {
                // Secure validation only — persists nothing.
                const result = validateSignalPayload(args);
                const executionError = result.ok && validateSignalExecutionDuration(result.value);
                const publication = result.ok && !executionError ? publicationFields(result.value) : null;
                const errors = [...result.errors, ...[executionError, publication?.error].filter(Boolean)];
                return sendJson(res, 200, { valid: errors.length === 0, errors, value: result.value });
            }

            default:
                return sendJson(res, 400, { error: `Unknown action: ${action}` });
        }
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

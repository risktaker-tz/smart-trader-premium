/**
 * Smart Traders Premium — admin API.
 * Action-whitelisted, authenticated with the existing admin session RPC
 * (same trust model as /api/admin). Every mutation is audited server-side
 * by the SQL functions themselves; role checks are enforced here (owner-admin
 * only in this release).
 */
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
    'set_trading', 'extend_subscription', 'upsert_plan', 'admin_stop_session',
    'set_incident_status', 'admin_set_setting',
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

        const { allowed } = consumeRateLimit(req, `premium:admin:${action}`, ACTIONS_MUTATING.has(action) ? 30 : 120, 60000);
        if (!allowed) {
            return sendJson(res, 429, { error: 'Too many requests' });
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
                const { count: tradingEnabled } = await supabase
                    .from('trading_permissions').select('user_id', { count: 'exact' }).eq('enabled', true);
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
                    trading_enabled_clients: tradingEnabled || 0,
                    active_sessions: sessions.count || 0,
                    open_contracts: contracts.count || 0,
                    expiring_in_7_days: expiringSoon || 0,
                    incidents: incidents.data || [],
                    switches: settings,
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
                             trading_permissions(enabled,updated_at),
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
                const { data: permission } = await supabase
                    .from('trading_permissions').select('*').eq('user_id', id).maybeSingle();
                const agg = (journalAgg.data || []).reduce(
                    (a, e) => ({ trades: a.trades + 1, net_pl: a.net_pl + (Number(e.profit) || 0) }),
                    { trades: 0, net_pl: 0 }
                );
                return sendJson(res, 200, {
                    profile: profile.data,
                    trading_permission: permission,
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

            case 'set_trading':
                return sendJson(res, 200, await callRpc('fn_set_trading_permission', {
                    p_user_id: args.user_id, p_enabled: args.enabled === true, p_actor: 'admin', p_reason: args.reason || null,
                }));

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
                const { error } = await supabase
                    .from('app_settings')
                    .upsert({ key, value: String(args.value), description: args.description || null, updated_at: new Date().toISOString() });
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

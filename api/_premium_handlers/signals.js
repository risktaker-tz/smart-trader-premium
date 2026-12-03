/**
 * Member Live Signals API — premium-subscriber reads and follow state.
 *
 * Authorization: active membership only (approved profile + unexpired
 * subscription), checked server-side on every request. Signals are advice:
 * following never places a broker order. Safe DTOs only — internal notes,
 * author identity and revision payloads never reach members. All status
 * filtering uses the database server clock.
 */
const {
    consumeRateLimit,
    getUserFromRequest,
    getEntitlement,
    getProfile,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');
const { effectiveStatus, hasScheduledSignalWindow, signalAccessDeadline, signalFeedStatus } = require('./_signal_validation');
const { buildSignalTakePlan } = require('./_signal_take_plan');
const { nextBoundaryMs } = require('../_range_core/clock');
const { findSignalContract } = require('../../src/utils/premium/signal-contracts');

const MEMBER_COLUMNS =
    'id,title,market_rationale,category,symbol,symbol_label,contract_category,direction,barrier,barrier2,' +
    'duration_value,duration_unit,publish_at,entry_window_start,entry_window_end,preferred_entry_at,' +
    'signal_expires_at,participation_minutes,candle_seconds,suggested_max_attempts,max_recovery_attempts,progression_type,' +
    'stop_on_first_win,status,current_revision,version,published_at,updated_at,deleted_at';

/** Active membership gate — identical rule to the /me endpoint. */
const requireActiveMember = async (supabase, user) => {
    const profile = await getProfile(supabase, user.id);
    if (!profile || profile.status !== 'approved') return null;
    const nowIso = new Date().toISOString();
    const { data: subscriptions } = await supabase
        .from('subscriptions')
        .select('status,starts_at,expires_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(5);
    const active = (subscriptions || []).find(
        s => s.status === 'active' && s.starts_at <= nowIso && s.expires_at > nowIso
    );
    return active ? profile : null;
};

const toMemberDto = (row, followState, now = Date.now()) => {
    const accessDeadline = signalAccessDeadline(row);
    const state = signalFeedStatus(row, now);
    const scheduled = hasScheduledSignalWindow(row);
    const nextEntry = scheduled && ['scheduled', 'live'].includes(state)
        ? nextBoundaryMs(Math.max(now + 1, Date.parse(row.entry_window_start)), row.candle_seconds) : null;
    const availableEntry = nextEntry !== null && nextEntry < Date.parse(row.signal_expires_at);
    return {
        id: row.id,
        title: row.title,
        rationale: row.market_rationale || null,
        category: row.category,
        symbol: row.symbol,
        symbol_label: row.symbol_label,
        contract_category: row.contract_category,
        direction: row.direction,
        barrier: findSignalContract(row.contract_category)?.barrier || ['over_under', 'matches_differs'].includes(row.contract_category) ? row.barrier : null,
        barrier2: findSignalContract(row.contract_category)?.barrier2 ? row.barrier2 : null,
        duration: { value: row.duration_value, unit: row.duration_unit },
        schedule: {
            published_at: row.published_at,
            access_until: accessDeadline === null ? null : new Date(accessDeadline).toISOString(),
            candle_seconds: row.candle_seconds,
            entry_window_start: row.entry_window_start,
            entry_window_end: row.entry_window_end,
            preferred_entry_at: nextEntry === null ? row.preferred_entry_at : availableEntry ? new Date(nextEntry).toISOString() : null,
            expires_at: row.signal_expires_at,
        },
        risk_guidance: {
            suggested_max_attempts: row.suggested_max_attempts,
            max_recovery_attempts: row.max_recovery_attempts,
            progression_type: row.progression_type,
            stop_on_first_win: row.stop_on_first_win,
            note: 'Guidance only — recommendations never execute orders or guarantee recovery.',
        },
        status: state,
        can_take: effectiveStatus(row, now) === 'live' && (accessDeadline === null || accessDeadline > now) &&
            (!scheduled || availableEntry),
        revision: row.current_revision,
        version: row.version,
        updated_at: row.updated_at,
        following: Boolean(followState),
    };
};

const memberSignalsAwaitingSettlement = async (supabase, userId, signalIds) => {
    if (signalIds.length === 0) return new Set();
    const { data: takes, error } = await supabase.from('signal_takes')
        .select('signal_id,session_id').eq('user_id', userId).in('signal_id', signalIds);
    if (error) throw error;
    const bySession = new Map((takes || []).map(take => [take.session_id, take.signal_id]));
    if (!bySession.size) return new Set();
    const sessionIds = [...bySession.keys()];
    const [contracts, intents] = await Promise.all([
        supabase.from('range_contracts').select('session_id').in('session_id', sessionIds).in('status', ['open', 'unknown']),
        supabase.from('range_trade_intents').select('session_id').in('session_id', sessionIds).in('status', ['submitted', 'outcome_unknown']),
    ]);
    if (contracts.error) throw contracts.error;
    if (intents.error) throw intents.error;
    return new Set([...(contracts.data || []), ...(intents.data || [])].map(row => bySession.get(row.session_id)));
};

module.exports = async (req, res) => {
    prepareCors(req, res, 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }

    try {
        const supabase = serviceClient();

        // GET branches need auth too — signals are subscriber-only.
        const user = await getUserFromRequest(req);
        if (!user) return sendJson(res, 401, { error: 'Authentication required' });
        const member = await requireActiveMember(supabase, user);
        if (!member) return sendJson(res, 403, { error: 'Active Premium membership required' });

        if (req.method === 'GET') {
            const { allowed } = consumeRateLimit(req, 'premium:signals-read', 240, 60000);
            if (!allowed) {
                res.setHeader('Retry-After', '60');
                return sendJson(res, 429, { error: 'Too many requests' });
            }
            const url = new URL(req.url, 'http://local');
            const id = url.searchParams.get('id');
            const tab = url.searchParams.get('tab') || 'live';

            if (tab === 'active-trades') {
                const { data: takes, error } = await supabase.from('signal_takes')
                    .select('signal_id,session_id').eq('user_id', user.id)
                    .order('created_at', { ascending: false }).limit(100);
                if (error) throw error;
                const sessions = new Map((takes || []).map(take => [take.session_id, take.signal_id]));
                if (sessions.size === 0) return sendJson(res, 200, { positions: [] });

                const { data: positions, error: positionsError } = await supabase.from('range_contracts')
                    .select('id,session_id,symbol,contract_type,currency,stake,status,purchase_time_utc,expiry_time_utc')
                    .in('session_id', [...sessions.keys()]).in('status', ['open', 'unknown'])
                    .order('purchase_time_utc', { ascending: false }).limit(100);
                if (positionsError) throw positionsError;
                return sendJson(res, 200, {
                    positions: (positions || []).map(row => ({ ...row, signal_id: sessions.get(row.session_id) })),
                });
            }

            const { data: follows } = await supabase
                .from('signal_follows')
                .select('signal_id')
                .eq('user_id', user.id);
            const followedIds = new Set((follows || []).map(f => f.signal_id));

            if (id) {
                const { data: row } = await supabase
                    .from('signals')
                    .select(MEMBER_COLUMNS)
                    .eq('id', id)
                    .maybeSingle();
                if (!row || row.deleted_at) return sendJson(res, 404, { error: 'Signal not found' });
                const status = effectiveStatus(row);
                if (['draft', 'soft_deleted'].includes(status)) {
                    return sendJson(res, 404, { error: 'Signal not found' });
                }
                const { data: revisions } = await supabase
                    .from('signal_revisions')
                    .select('revision,change_reason,created_at')
                    .eq('signal_id', id)
                    .order('revision', { ascending: true });
                const { data: attempts } = await supabase
                    .from('signal_attempts')
                    .select('attempt_no,slot_index,kind,status,entry_ts,settled_at,stake,pnl,result_currency,outcome_source')
                    .eq('signal_id', id)
                    .order('attempt_no', { ascending: true });
                return sendJson(res, 200, {
                    signal: toMemberDto(row, followedIds.has(id)),
                    revisions: (revisions || []).map(r => ({
                        revision: r.revision,
                        reason: r.change_reason,
                        at: r.created_at,
                    })),
                    // Reference outcomes are labeled by source; member-verified
                    // outcomes only ever appear for THIS member's own rows.
                    attempts: (attempts || []).filter(
                        a => a.kind === 'reference' || a.user_id === user.id
                    ).map(({ user_id, ...rest }) => rest),
                });
            }

            if (tab === 'history') {
                const page = Number(url.searchParams.get('page') || '1');
                if (!Number.isSafeInteger(page) || page < 1 || page > Math.floor(Number.MAX_SAFE_INTEGER / 40)) {
                    return sendJson(res, 400, { error: 'Invalid signal history page' });
                }
                const pageSize = 40;
                const start = (page - 1) * pageSize;
                const now = new Date().toISOString();
                const { data: history, error } = await supabase
                    .from('signals')
                    .select(MEMBER_COLUMNS)
                    .is('deleted_at', null)
                    .neq('status', 'draft')
                    .or(`status.in.(revoked,expired_pending_settlement,archived),signal_expires_at.lte.${now}`)
                    .order('publish_at', { ascending: false, nullsFirst: false })
                    .order('created_at', { ascending: false })
                    .order('id', { ascending: false })
                    .range(start, start + pageSize);
                if (error) throw error;
                const historyPage = (history || []).slice(0, pageSize);
                const unsettled = await memberSignalsAwaitingSettlement(supabase, user.id, historyPage.map(row => row.id));
                return sendJson(res, 200, {
                    signals: historyPage.filter(row => !unsettled.has(row.id)).map(row => toMemberDto(row, followedIds.has(row.id))),
                    next_page: (history || []).length > pageSize ? page + 1 : null,
                    server_time: now,
                });
            }

            const now = Date.now();
            const serverTime = new Date(now).toISOString();
            let query = supabase.from('signals').select(MEMBER_COLUMNS).is('deleted_at', null).neq('status', 'draft');
            if (tab !== 'mine') {
                query = query.in('status', ['live', 'scheduled', 'paused']).gt('signal_expires_at', serverTime);
            }
            const { data: all, error: allError } = await query
                .order('published_at', { ascending: false, nullsFirst: false })
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(200);
            if (allError) throw allError;

            const withStatus = (all || []).map(row => ({ row, status: signalFeedStatus(row, now) }));

            let selected;
            switch (tab) {
                case 'upcoming':
                    selected = withStatus.filter(x => x.status === 'scheduled');
                    break;
                case 'paused':
                    selected = withStatus.filter(x => x.status === 'paused');
                    break;
                case 'mine':
                    selected = withStatus.filter(x => followedIds.has(x.row.id));
                    break;
                case 'live':
                default:
                    selected = withStatus.filter(x => x.status === 'live');
                    break;
            }
            const transition = Math.min(Infinity, ...withStatus.flatMap(({ row, status }) => {
                if (!['scheduled', 'live', 'paused'].includes(status)) return [];
                const times = [row.signal_expires_at];
                if (status === 'scheduled') {
                    times.push(row.publish_at, row.entry_window_start);
                    if (!hasScheduledSignalWindow(row)) times.push(row.preferred_entry_at);
                }
                const next = times.map(Date.parse);
                if (status === 'live' && hasScheduledSignalWindow(row)) {
                    next.push(nextBoundaryMs(now + 1, row.candle_seconds));
                }
                return next.filter(timestamp => timestamp > now && timestamp <= Date.parse(row.signal_expires_at));
            }));
            return sendJson(res, 200, {
                signals: selected.map(x => toMemberDto(x.row, followedIds.has(x.row.id), now)),
                server_time: serverTime,
                next_transition_at: Number.isFinite(transition) ? new Date(transition).toISOString() : null,
            });
        }

        if (req.method === 'POST') {
            const { allowed } = consumeRateLimit(req, 'premium:signals-follow', 30, 60000);
            if (!allowed) {
                res.setHeader('Retry-After', '60');
                return sendJson(res, 429, { error: 'Too many requests' });
            }
            const body = await readJsonBody(req);
            const signalId = String(body?.signal_id || '');
            const action = String(body?.action || '');
            if (action === 'take') {
                const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
                const connectionId = String(body.deriv_connection_id || '');
                if (!uuid.test(signalId) || !uuid.test(connectionId)) {
                    return sendJson(res, 400, { error: 'Select a signal and a saved Deriv account.' });
                }
                if (req.rangeScheduler?.enabled !== true) {
                    return sendJson(res, 503, { error: 'Signal scheduling is currently unavailable.' });
                }
                const [signalLookup, connectionLookup, settings] = await Promise.all([
                    supabase.from('signals').select(MEMBER_COLUMNS).eq('id', signalId).maybeSingle(),
                    supabase.from('deriv_connections').select('id,is_virtual').eq('id', connectionId)
                        .eq('user_id', user.id).eq('status', 'active').is('revoked_at', null).maybeSingle(),
                    getEntitlement(supabase),
                ]);
                if (signalLookup.error) throw signalLookup.error;
                if (connectionLookup.error) throw connectionLookup.error;
                if (!signalLookup.data || signalLookup.data.deleted_at) return sendJson(res, 404, { error: 'Signal not found.' });
                if (!connectionLookup.data) return sendJson(res, 400, { error: 'Select an active Deriv connection.' });
                if (!settings.globalNewBuysEnabled || !settings.autonomousEnabled ||
                    (!connectionLookup.data.is_virtual && process.env.PRODUCTION_TRADING_ENABLED !== 'true')) {
                    return sendJson(res, 403, { error: 'New purchases are paused for this account.' });
                }

                const result = buildSignalTakePlan(signalLookup.data, body, settings);
                if (result.error) return sendJson(res, result.status, { error: result.error });

                const { data, error } = await supabase.rpc('fn_premium_take_signal', {
                    p_user_id: user.id,
                    p_signal_id: signalId,
                    p_connection_id: connectionId,
                    p_version: Number(body.version),
                    p_plan: result.plan,
                });
                if (error) throw error;
                if (data?.error) return sendJson(res, data.status, { error: data.error });
                if (!data?.session_id) throw new Error('Signal scheduling did not return a session.');
                let armed = false;
                try {
                    armed = (await req.rangeScheduler.arm(data.session_id)) !== false;
                } catch {
                    // The pending event remains visible to the scheduler sweep.
                }
                return sendJson(res, data.already_taken ? 200 : 201, { ...data, scheduler_armed: armed });
            }

            if (!signalId || !['follow', 'unfollow'].includes(action)) {
                return sendJson(res, 400, { error: 'signal_id and action (follow|unfollow) required' });
            }
            const { data: row } = await supabase
                .from('signals')
                .select('id,deleted_at,status,signal_expires_at')
                .eq('id', signalId)
                .maybeSingle();
            if (!row || row.deleted_at) return sendJson(res, 404, { error: 'Signal not found' });

            if (action === 'follow') {
                const { error } = await supabase
                    .from('signal_follows')
                    .upsert({ signal_id: signalId, user_id: user.id }, { onConflict: 'signal_id,user_id' });
                if (error) throw error;
                return sendJson(res, 200, { following: true });
            }
            const { error } = await supabase
                .from('signal_follows')
                .delete()
                .eq('signal_id', signalId)
                .eq('user_id', user.id);
            if (error) throw error;
            return sendJson(res, 200, { following: false });
        }

        return sendJson(res, 405, { error: 'Method not allowed' });
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

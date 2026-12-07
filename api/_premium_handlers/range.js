/**
 * Smart Traders Premium — Range Trader API handler (action=range).
 * /premium/api/premium/range
 *
 * Layer-1 (membership + subscription) and the trading eligibility are
 * re-derived server-side on every protected operation; live
 * purchases additionally require PRODUCTION_TRADING_ENABLED=true (owner
 * approval flag) — fail closed otherwise. Practice flows run immediately.
 */
const {
    consumeRateLimit,
    decryptSecret,
    getUserFromRequest,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');
const { DerivBroker } = require('./_range_broker');
const { LEAD_MS, warmRangeEntry } = require('./_range_entry_warmup');
const { SupabaseRangeStore } = require('./_range_store');
const { GRID_PRESETS_SECONDS, RANGE_DEFAULT_SECONDS, RANGE_MIN_SECONDS, UNIT_MS } = require('../_range_core/types');
const {
    startSession,
    stopBot,
    stopContract,
    stopLayer,
    resumeLayer,
    editLayerSettings,
    addLayer,
    forceSyncLayer,
    sellContracts,
    processDueEvents,
    sessionSnapshot,
} = require('../_range_core/engine');

const { nextBoundaryMs } = require('../_range_core/clock');
const { effectiveStatus } = require('./_signal_validation');
const { SIGNAL_CONTRACTS } = require('../../src/utils/premium/signal-contracts');
const SYSTEM_CLOCK = { nowMs: () => Date.now() };

const buildDeps = (supabase, broker) => ({
    store: new SupabaseRangeStore(supabase, broker),
    broker,
    clock: SYSTEM_CLOCK,
    // Measured-and-tunable tolerances (see docs/RANGE_TRADER_TIMING_EVIDENCE.md).
    onBoundaryToleranceMs: Number(process.env.RANGE_BOUNDARY_TOLERANCE_MS || 2000),
    executionLatencyMs: Number(process.env.RANGE_EXECUTION_LATENCY_MS || 700),
    alignmentToleranceMs: Number(process.env.RANGE_ALIGNMENT_TOLERANCE_MS || 5000),
    reconcilePollMs: 5000,
    skipBrokerPreparation: true,
    signalCanBuy: async (sessionId, sourceId) => {
        const { data, error } = await supabase.from('signal_takes')
            .select('signal_version,signals!inner(id,version,status,publish_at,entry_window_start,signal_expires_at,deleted_at)')
            .eq('session_id', sessionId).eq('signal_id', sourceId).maybeSingle();
        if (error) throw error;
        const now = Date.now();
        return !!data?.signals && data.signal_version === data.signals.version &&
            effectiveStatus(data.signals, now) === 'live' && Date.parse(data.signals.entry_window_start) <= now;
    },
});

const getConnection = async (supabase, userId, connectionId) => {
    const { data: connection, error } = await supabase
        .from('deriv_connections')
        .select('id,loginid,is_virtual,currency,status,encrypted_token,token_iv,token_tag')
        .eq('id', connectionId)
        .eq('user_id', userId)
        .eq('status', 'active')
        .is('revoked_at', null)
        .maybeSingle();
    if (error) throw error;
    if (!connection) return null;
    return {
        row: connection,
        creds: {
            token: decryptSecret(connection.encrypted_token, connection.token_iv, connection.token_tag),
            connectionId: connection.id,
            userId,
            loginid: connection.loginid,
            is_virtual: connection.is_virtual,
            currency: connection.currency,
        },
    };
};

const liveBlocked = (accountKind) =>
    accountKind === 'live' && process.env.PRODUCTION_TRADING_ENABLED !== 'true';

// Resolve the broker connection for a persisted session. A session keeps the
// connection id it was started with; when that row has since been revoked or
// deactivated (the operator re-linked the Deriv account), fall back to the
// owner's ACTIVE connection for the SAME login and account kind. Without this,
// every already-queued session silently strands after a reconnect.
const resolveSessionConnection = async (supabase, session) => {
    const direct = await getConnection(supabase, session.user_id, session.deriv_connection_id);
    if (direct) return direct;
    const { data: rows, error } = await supabase
        .from('deriv_connections')
        .select('id,loginid,is_virtual,currency,status,encrypted_token,token_iv,token_tag')
        .eq('user_id', session.user_id)
        .eq('loginid', session.loginid)
        .eq('is_virtual', session.account_kind === 'practice')
        .eq('status', 'active')
        .is('revoked_at', null)
        .order('created_at', { ascending: false })
        .limit(1);
    if (error) throw error;
    const row = (rows || [])[0];
    if (!row) return null;
    return {
        row,
        creds: {
            token: decryptSecret(row.encrypted_token, row.token_iv, row.token_tag),
            connectionId: row.id,
            userId: session.user_id,
            loginid: row.loginid,
            is_virtual: row.is_virtual,
            currency: row.currency,
        },
    };
};

// Make scheduler suspensions observable: a saved eligible session that the
// runner refuses to execute must leave a trace with the specific reason.
// Throttled so a permanently suspended session cannot flood the journal.
const SUSPENSION_JOURNAL_KIND = 'scheduler_suspended';
const SUSPENSION_THROTTLE_MS = 30 * 60_000;
const journalSchedulerSuspension = async (supabase, sessionId, reason) => {
    try {
        const since = new Date(Date.now() - SUSPENSION_THROTTLE_MS).toISOString();
        const { data: recent } = await supabase
            .from('range_journal_entries')
            .select('id')
            .eq('session_id', sessionId)
            .eq('kind', SUSPENSION_JOURNAL_KIND)
            .gte('at_utc', since)
            .limit(1);
        if (recent && recent.length) return;
        await supabase.from('range_journal_entries').insert({
            session_id: sessionId,
            kind: SUSPENSION_JOURNAL_KIND,
            at_utc: new Date().toISOString(),
            detail: { reason },
        });
    } catch {
        // Observation is best-effort — never block the scheduler on it.
    }
};

const finalizeRequestedStop = async (supabase, sessionId) => {
    const { data, error } = await supabase.rpc('fn_range_finalize_requested_stop', { p_session_id: sessionId });
    if (error) throw error;
    return data === true;
};

const resolveDeadline = (seconds, nowMs) => {
    if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
    const deadline = new Date(nowMs + seconds * 1000);
    return Number.isFinite(deadline.getTime()) ? deadline.toISOString() : null;
};

// §6: the persisted Reset baseline for one user's Range display views.
const getDisplayBaseline = async (supabase, userId) => {
    const { data } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', `range_display_baseline:${userId}`)
        .maybeSingle();
    const value = data && typeof data.value === 'string' ? data.value : null;
    return value && Number.isFinite(Date.parse(value)) ? value : null;
};

const sanitizeMoneyManagement = (raw) => {
    if (raw == null) return undefined;
    const { system } = raw;
    let activation;
    if (raw.activation != null && system !== 'none') {
        const { trigger } = raw.activation;
        const threshold = Number(raw.activation.threshold);
        const amount = trigger === 'drawdown' || trigger === 'profit_target';
        if (!['loss', 'win', 'recovery_win', 'drawdown', 'total_trades', 'profit_target'].includes(trigger) ||
            !Number.isFinite(threshold) || (amount ? threshold < 0.01 : !Number.isSafeInteger(threshold) || threshold < 1)) return null;
        activation = { trigger, threshold };
    }
    const parameter = Number(raw.parameter);
    if (system === 'martingale' && parameter >= 1 && parameter <= 5) return { system, parameter, activation };
    if (system === 'add' && Number.isFinite(parameter) && parameter > 0) return { system, parameter, activation };
    if (system === 'percentage' && parameter > 0 && parameter <= 100) return { system, parameter, activation };
    if (['none', 'compound_win', 'compound_loss'].includes(system)) return { system, parameter: 0, activation };
    return null;
};

const sanitizeStrategy = (raw) => ({
    duration_value: Math.max(1, Math.round(Number(raw && raw.duration_value) || 15)),
    duration_unit: ['s', 'm', 'h', 'd'].includes(raw && raw.duration_unit) ? raw.duration_unit : 'm',
    grid_seconds: raw?.grid_seconds == null ? RANGE_DEFAULT_SECONDS : Number(raw.grid_seconds),
    base_stake: Number(raw && raw.base_stake) || 0,
    max_stake: Number(raw && raw.max_stake) || 0,
    max_layer_stake: Number(raw && raw.max_layer_stake) || 0,
    max_open_exposure: Number(raw && raw.max_open_exposure) || 0,
    max_daily_loss: Number(raw && raw.max_daily_loss) || 0,
    max_trades_per_session: Math.min(Math.max(Math.round(Number(raw && raw.max_trades_per_session) || 50), 1), 500),
    max_layers: Math.min(Math.max(Math.round(Number(raw && raw.max_layers) || 3), 1), 8),
    max_recovery_rounds: Math.min(Math.max(Math.round(Number(raw && raw.max_recovery_rounds) || 0), 0), 8),
    recovery_enabled: (raw && raw.recovery_enabled) === true,
    recovery_multiplier: Math.min(Math.max(Number(raw && raw.recovery_multiplier) || 2, 1), 5),
    take_profit: raw && raw.take_profit != null && Number(raw.take_profit) > 0 ? Number(raw.take_profit) : null,
    stop_loss: raw && raw.stop_loss != null && Number(raw.stop_loss) > 0 ? Number(raw.stop_loss) : null,
    trading_deadline_utc: raw && raw.trading_deadline_utc ? String(raw.trading_deadline_utc) : null,
    allow_sub_15m_supervised: (raw && raw.allow_sub_15m_supervised) === true,
});

// §3: validate a per-layer settings snapshot. Absent → undefined (legacy
// inherit); malformed → null (the op is rejected with a field-specific
// explanation — an explicitly chosen value is never silently replaced).
const sanitizeLayerSettings = (raw, sessionStrategy, accountKind) => {
    if (raw == null) return undefined;
    const durationValue = Number(raw.duration_value);
    const durationUnit = raw.duration_unit;
    if (!Number.isSafeInteger(durationValue) || durationValue < 1 ||
        !['s', 'm', 'h', 'd'].includes(durationUnit)) {
        return { error: 'Duration must be a positive whole number of seconds, minutes, hours or days.' };
    }
    if (durationValue * UNIT_MS[durationUnit] / 1000 < RANGE_MIN_SECONDS) {
        return { error: `Offline scheduled contracts require at least ${RANGE_MIN_SECONDS / 60} minutes.` };
    }
    const baseStake = Number(raw.base_stake);
    if (!Number.isFinite(baseStake) || baseStake < 0.35) {
        return { error: 'Base stake must be at least 0.35.' };
    }
    const maxTrades = Number(raw.max_trades);
    if (!Number.isSafeInteger(maxTrades) || maxTrades < 0 || maxTrades > 500) {
        return { error: 'Max trades must be 0 (inherit the session limit) or between 1 and 500.' };
    }
    const stopLoss = raw.stop_loss != null && Number(raw.stop_loss) > 0 ? Number(raw.stop_loss) : null;
    const takeProfit = raw.take_profit != null && Number(raw.take_profit) > 0 ? Number(raw.take_profit) : null;
    // Mixed-version rollout (§3.4): a settings block without a method falls
    // back to the session's method (initial default), never to a silent guess.
    const managementSource = raw.money_management ?? sessionStrategy?.money_management ?? { system: 'none', parameter: 0 };
    const management = sanitizeMoneyManagement(managementSource);
    if (management === null) {
        return { error: 'Check the Money Management method and amount.' };
    }
    // Supervised-mode rule (MASTER BRIEF): sub-15-minute terms are Demo-only.
    if (accountKind === 'live' && durationValue * UNIT_MS[durationUnit] / 1000 < 900) {
        return { error: 'Contracts under 15 minutes are available on Demo accounts only.' };
    }
    return {
        duration_value: durationValue,
        duration_unit: durationUnit,
        base_stake: Math.round(baseStake * 100) / 100,
        // Persist the explicit choice — 'none' must not silently inherit a
        // session-level method.
        money_management: management,
        max_trades: maxTrades,
        stop_loss: stopLoss,
        take_profit: takeProfit,
        settings_revision: 1,
    };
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
        const { data: entitled, error: entitlementError } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
        if (entitlementError) return sendJson(res, 503, { error: 'Premium entitlement check unavailable' });
        if (entitled !== true && req.method !== 'POST') return sendJson(res, 403, { error: 'Premium access required' });

        /* ---------------- GET: sessions | snapshot | journal | catalog -------- */
        if (req.method === 'GET') {
            const url = new URL(req.url || '/', 'https://internal');
            const op = url.searchParams.get('op') || url.searchParams.get('session_id') || 'sessions';

            if (op === 'sessions' || op === 'snapshot') {
                const { allowed } = consumeRateLimit(req, 'premium:range:get', 120, 60000);
                if (!allowed) return sendJson(res, 429, { error: 'Too many requests' });
                const store = new SupabaseRangeStore(supabase);
                const { data: sessions, error } = await supabase
                    .from('range_sessions')
                    .select('*')
                    .eq('user_id', user.id)
                    .order('created_at', { ascending: false })
                    .limit(20);
                if (error) {
                    if (/relation|does not exist|schema cache|Could not find the table/i.test(String(error.message))) {
                        return sendJson(res, 503, {
                            error: 'Range Trader schema not migrated yet — run supabase/migrations/premium/0006_range_trader.sql',
                        });
                    }
                    throw error;
                }
                const out = [];
                for (const s of sessions || []) {
                    const snap = await sessionSnapshot(buildDeps(supabase, null), s.id).catch(() => null);
                    out.push({
                        session: s,
                        layers: snap ? snap.layers : [],
                        open_contracts: snap ? snap.open : [],
                        entitlement: snap ? { subscription_active: snap.entitlement.subscription_active, trading_enabled: snap.entitlement.trading_enabled } : null,
                        account: snap ? { balance: snap.account.balance, open_exposure: snap.account.open_exposure } : null,
                    });
                }
                return sendJson(res, 200, { sessions: out, server_time: new Date().toISOString() });
            }

            if (op === 'catalog') {
                const connId = url.searchParams.get('connection_id') || '';
                const sym = url.searchParams.get('symbol') || 'R_100';
                const conn = await getConnection(supabase, user.id, connId);
                if (!conn) return sendJson(res, 400, { error: 'Unknown or inactive Deriv connection' });
                const broker = new DerivBroker(conn.creds, supabase);
                const catalog = await broker.getCatalog(sym);
                return sendJson(res, 200, { ...catalog, server_time: new Date().toISOString() });
            }

            if (op === 'transactions') {
                const { allowed } = consumeRateLimit(req, 'premium:range:activity', 60, 60000);
                if (!allowed) return sendJson(res, 429, { error: 'Too many requests' });
                const sessionId = url.searchParams.get('session_id');
                if (!sessionId) return sendJson(res, 400, { error: 'Choose a Range Trader session' });
                // §6: a persisted display baseline keeps cleared history from
                // repopulating; actionable open positions stay visible.
                const baseline = await getDisplayBaseline(supabase, user.id);
                const orFilter = baseline
                    ? `or(purchase_time_utc.gte.${baseline},status.in.(open,unknown))`
                    : null;
                let q = supabase.from('range_contracts')
                    .select('id,broker_contract_id,symbol,contract_type,currency,stake,payout,profit,status,purchase_time_utc,expiry_time_utc,layer_id,range_layers(status,suppress_auto_replace,config),range_sessions!inner()')
                    .eq('range_sessions.user_id', user.id)
                    .eq('session_id', sessionId)
                    .order('created_at', { ascending: false })
                    .limit(500);
                if (orFilter) q = q.or(orFilter);
                const { data, error } = await q;
                if (error) throw error;
                // Authoritative per-contract action eligibility: whether the
                // owning layer has stopped THIS contract's chain.
                const transactions = (data || []).map((row) => ({
                    ...row,
                    chain_stopped: Boolean(
                        row.layer_id &&
                        Array.isArray(row.range_layers?.config?.stopped_contracts) &&
                        row.range_layers.config.stopped_contracts.includes(row.id)
                    ),
                }));
                return sendJson(res, 200, { transactions, display_baseline: baseline });
            }

            if (op === 'journal') {
                const sessionId = url.searchParams.get('session_id');
                const baseline = await getDisplayBaseline(supabase, user.id);
                let q = supabase
                    .from('range_journal_entries')
                    .select('*,range_sessions!inner()')
                    .eq('range_sessions.user_id', user.id)
                    .order('at_utc', { ascending: false })
                    .limit(200);
                if (baseline) q = q.gte('at_utc', baseline);
                if (sessionId) q = q.eq('session_id', sessionId);
                const { data, error } = await q;
                if (error) throw error;
                return sendJson(res, 200, { entries: data || [] });
            }
            return sendJson(res, 400, { error: 'Unknown GET op' });
        }

        /* ---------------- POST: commands -------------------------------------- */
        const { allowed } = consumeRateLimit(req, 'premium:range:post', 40, 60000);
        if (!allowed) return sendJson(res, 429, { error: 'Too many requests' });
        const body = await readJsonBody(req);
        const op = String(body && body.op || '');
        const actor = `user:${user.id}`;
        if (entitled !== true) {
            if (!['stop', 'stop_contract', 'stop_layer', 'sell'].includes(op))
                return sendJson(res, 403, { error: 'Premium access required' });
            const controls = await supabase.from('premium_client_access_controls')
                .select('access_revoked_at').eq('user_id', user.id).maybeSingle();
            if (controls.error || !controls.data?.access_revoked_at)
                return sendJson(res, 403, { error: 'Premium access required' });
        }
        if (['force_sync', 'add_layer', 'resume_layer'].includes(op)) {
            const { data: tradingAllowed, error } = await supabase.rpc('fn_is_trading_enabled', { p_user_id: user.id });
            if (error) return sendJson(res, 503, { error: 'Trading permission check unavailable' });
            if (tradingAllowed !== true)
                return sendJson(res, 403, { error: 'Active Premium trading permission is required.' });
        }
        if (req.rangeScheduler && req.rangeScheduler.enabled !== true &&
            ['start', 'force_sync', 'add_layer', 'sell', 'pump'].includes(op)) {
            return sendJson(res, 503, { error: 'Range execution is paused by the operator' });
        }

        if (op === 'start') {
            const settings = await (async () => {
                const { data: rows } = await supabase.from('app_settings').select('*').limit(200);
                const map = {};
                for (const r of rows || []) map[r.key] = r.value;
                return map;
            })();
            const { data: tradingAllowed } = await supabase.rpc('fn_is_trading_enabled', { p_user_id: user.id });
            if (tradingAllowed !== true)
                return sendJson(res, 403, { error: 'Active Premium trading permission is required.' });
            if (settings.premium_autonomous_enabled === 'false')
                return sendJson(res, 503, { error: 'Autonomous trading is currently disabled' });

            const conn = await getConnection(supabase, user.id, String(body.deriv_connection_id || ''));
            if (!conn) return sendJson(res, 400, { error: 'Unknown or inactive Deriv connection' });

            if (settings.premium_global_new_buys_enabled === 'false' || settings.premium_global_new_buys_enabled === false) {
                return sendJson(res, 503, { error: 'New Range Trader purchases are paused for this account type' });
            }
            const strategy = sanitizeStrategy(body.strategy);
            const management = sanitizeMoneyManagement(body.strategy?.money_management);
            if (management === null) {
                return sendJson(res, 400, { error: 'Check the selected Money Management method and amount.' });
            }
            if (management) strategy.money_management = management;
            if (body.deadline_after_seconds != null) {
                const deadline = resolveDeadline(body.deadline_after_seconds, SYSTEM_CLOCK.nowMs());
                if (!deadline) return sendJson(res, 400, { error: 'Trade deadline must be a positive, valid duration.' });
                strategy.trading_deadline_utc = deadline;
            }
            const layers = Array.isArray(body.layers) ? body.layers.slice(0, 8) : [];
            if (!layers.length) return sendJson(res, 400, { error: 'At least one layer configuration is required' });

            // Live accounts require the owner-approved production flag.
            if (liveBlocked(conn.row.is_virtual ? 'practice' : 'live')) {
                return sendJson(res, 403, { error: 'Live Range Trader purchases are paused.' });
            }

            const broker = new DerivBroker(conn.creds, supabase);
            const deps = buildDeps(supabase, broker);
            const accountKind = conn.row.is_virtual ? 'practice' : 'live';
            const configuredLayers = layers.map(l => {
                const settings = sanitizeLayerSettings(l.settings, strategy, accountKind);
                if (settings?.error) throw Object.assign(new Error(settings.error), { code: 'BAD_SETTINGS' });
                return {
                    symbol: String(l.symbol || ''),
                    contract_type: String(l.contract_type || ''),
                    direction: String(l.direction || 'call'),
                    barrier: l.barrier ?? null,
                    ...(l.barrier2 == null ? {} : { barrier2: l.barrier2 }),
                    barrier_offset: l.barrier_offset ?? null,
                    ...(settings ? { settings } : {}),
                };
            });

            if (body.signal_id != null) {
                const entryMode = body.signal_entry_mode ?? 'candle';
                if (!['candle', 'now'].includes(entryMode)) {
                    return sendJson(res, 400, { error: 'Select a valid signal entry mode.' });
                }
                const enterNow = entryMode === 'now';
                const signalId = String(body.signal_id);
                const version = Number(body.signal_version);
                if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(signalId) ||
                    !Number.isSafeInteger(version) || version < 1 || configuredLayers.length !== 1) {
                    return sendJson(res, 400, { error: 'Select a valid signal and one initial layer.' });
                }
                const { data: source, error } = await supabase.from('signals')
                    .select('id,version,status,publish_at,entry_window_start,entry_window_end,preferred_entry_at,signal_expires_at,deleted_at')
                    .eq('id', signalId).maybeSingle();
                if (error) throw error;
                const now = SYSTEM_CLOCK.nowMs();
                if (!source || source.version !== version || effectiveStatus(source, now) !== 'live' ||
                    Date.parse(source.entry_window_start) > now) {
                    return sendJson(res, 409, { error: 'This signal changed or is not Live. Reload it from Live Signals.' });
                }
                const [layer] = configuredLayers;
                const terms = layer.settings;
                const seconds = terms ? terms.duration_value * UNIT_MS[terms.duration_unit] / 1000 : 0;
                const grid = strategy.grid_seconds;
                if (seconds < RANGE_MIN_SECONDS || seconds > 31536000 ||
                    !Number.isSafeInteger(grid) || grid < RANGE_MIN_SECONDS || grid > 31536000 ||
                    (!GRID_PRESETS_SECONDS.includes(grid) && grid !== seconds) ||
                    !Number.isFinite(strategy.max_stake) || !Number.isFinite(strategy.max_open_exposure) ||
                    strategy.max_stake < terms.base_stake || strategy.max_open_exposure < terms.base_stake) {
                    return sendJson(res, 400, { error: 'Check the entry grid, duration, stake and exposure limits.' });
                }
                const contract = SIGNAL_CONTRACTS.find(item => Object.values(item.codes).includes(layer.contract_type)) ??
                    (['CALLE', 'PUTE'].includes(layer.contract_type) ? { barrier: false, barrier2: false } : null);
                const price = value => typeof value === 'string' && /^[+-]?\\d+(?:\\.\\d+)?$/.test(value);
                if (!contract || (contract.barrier && !price(layer.barrier)) ||
                    (contract.barrier2 && (!price(layer.barrier2) || Number(layer.barrier) <= Number(layer.barrier2) ||
                        /^[+-]/.test(layer.barrier) !== /^[+-]/.test(layer.barrier2) ||
                        (seconds >= 86400 && /^[+-]/.test(layer.barrier))))) {
                    return sendJson(res, 400, { error: 'Select an eligible timed contract and check its barriers.' });
                }
                if (!contract.barrier) layer.barrier = null;
                if (!contract.barrier2) delete layer.barrier2;
                const families = await broker.getContractsFor(layer.symbol);
                if (!families.some(family => family.contract_type === layer.contract_type &&
                    family.duration_ranges.some(rule => rule.duration_unit === terms.duration_unit &&
                        terms.duration_value >= rule.min && terms.duration_value <= rule.max))) {
                    return sendJson(res, 400, { error: 'Deriv does not offer those terms for the selected account.' });
                }
                const memberCutoff = Math.min(Date.parse(source.signal_expires_at),
                    strategy.trading_deadline_utc ? Date.parse(strategy.trading_deadline_utc) : Infinity);
                const requestedAt = SYSTEM_CLOCK.nowMs();
                const deadline = enterNow ? memberCutoff : Math.min(memberCutoff, Date.parse(source.entry_window_end));
                const firstEntry = enterNow ? requestedAt : nextBoundaryMs(requestedAt + 1, grid);
                if (!Number.isFinite(deadline) || firstEntry >= deadline) {
                    return sendJson(res, 409, { error: 'There is no eligible entry before the signal expiry or your trading deadline.' });
                }
                const { data: result, error: saveError } = await supabase.rpc('fn_premium_take_signal', {
                    p_user_id: user.id, p_signal_id: signalId, p_connection_id: conn.row.id, p_version: version,
                    p_plan: {
                        range_editor: true,
                        entry_mode: entryMode,
                        ...(enterNow ? {} : { first_entry_utc: new Date(firstEntry).toISOString() }),
                        member_expires_at: new Date(memberCutoff).toISOString(),
                        strategy: { ...strategy, signal_source_id: signalId, signal_candle_entries: true, trading_deadline_utc: new Date(deadline).toISOString() },
                        layer,
                    },
                });
                if (saveError) throw saveError;
                if (result?.error) return sendJson(res, result.status, { error: result.error });
                if (!result?.session_id) throw new Error('The linked signal session could not be saved.');
                const session = await deps.store.loadSession(result.session_id);
                if (!session || session.loginid !== conn.row.loginid || session.account_kind !== accountKind) {
                    return sendJson(res, 409, { error: 'This signal was already started on another account.' });
                }
                const armed = result.already_taken ? true : await req.rangeScheduler?.arm(session.id);
                return sendJson(res, 200, { session, scheduler_armed: armed !== false,
                    note: result.already_taken ? 'This signal already has a Range Trader session.' : armed === false
                        ? 'Signal session saved. The scheduler will retry the handoff.' : enterNow
                            ? 'Immediate signal entry was queued for execution.' : 'Signal session saved on the candle grid.' });
            }

            const session = await startSession(deps, {
                name: String(body.name || 'Range session').slice(0, 80),
                user_id: user.id,
                strategy,
                account_kind: accountKind,
                deriv_connection_id: conn.row.id,
                loginid: conn.row.loginid,
                is_virtual: conn.row.is_virtual,
                currency: conn.row.currency || 'USD',
                layers: configuredLayers,
            });
            const armed = await req.rangeScheduler?.arm(session.id);
            return sendJson(res, 200, {
                session,
                scheduler_armed: armed !== false,
                note: armed === false
                    ? 'The range session was saved. The scheduler will retry the alarm handoff.'
                    : 'Range session saved on the UTC grid. The coordinator purchases at eligible boundaries even when your browser is offline.',
            });
        }

        if (op === 'stop') {
            const sessionId = String(body.session_id || '');
            const { data, error } = await supabase.rpc('fn_range_user_request_stop', {
                p_session_id: sessionId,
                p_user_id: user.id,
            });
            if (error) throw error;
            let schedulerArmed = null;
            if (data?.stopped) schedulerArmed = (await req.rangeScheduler?.arm(sessionId)) !== false;
            return sendJson(res, 200, { ...data, scheduler_armed: schedulerArmed });
        }

        if (op === 'force_sync') {
            const session = await (new SupabaseRangeStore(supabase)).loadSession(String(body.session_id || ''));
            if (!session || session.user_id !== user.id) return sendJson(res, 404, { error: 'Session not found' });
            if (liveBlocked(session.account_kind)) return sendJson(res, 403, { error: 'Live Range Trader purchases are paused.' });
            const conn = await resolveSessionConnection(supabase, session);
            if (!conn) return sendJson(res, 400, { code: 'DERIV_CONNECTION_RELINK_REQUIRED', error: 'This session has no active Deriv connection for its login — reconnect the account and try again.' });
            const deps = buildDeps(supabase, new DerivBroker(conn.creds, supabase));
            const result = await forceSyncLayer(deps, session.id, String(body.layer_id || ''), actor, { queue: true });
            const armed = await req.rangeScheduler?.arm(session.id);
            if (armed === false) return sendJson(res, 200, {
                ...result, scheduler_armed: false, reason: 'Force Sync was saved. The scheduler will retry the alarm handoff if the target is still eligible.',
            });
            return sendJson(res, 200, { ...result, scheduler_armed: armed !== false });
        }

        if (op === 'add_layer') {
            const store = new SupabaseRangeStore(supabase);
            const session = await store.loadSession(String(body.session_id || ''));
            if (!session || session.user_id !== user.id) return sendJson(res, 404, { error: 'Session not found' });
            const conn = await resolveSessionConnection(supabase, session);
            if (!conn) return sendJson(res, 400, { code: 'DERIV_CONNECTION_RELINK_REQUIRED', error: 'This session has no active Deriv connection for its login — reconnect the account and try again.' });
            // §3: the new layer snapshots the CURRENT form — an explicit 5
            // minutes is validated and persisted, never replaced by 15.
            const settings = sanitizeLayerSettings(
                body.layer && body.layer.settings,
                session.strategy,
                session.account_kind
            );
            if (settings && settings.error) {
                return sendJson(res, 400, { code: 'BAD_SETTINGS', error: settings.error });
            }
            const deps = buildDeps(supabase, new DerivBroker(conn.creds, supabase));
            const layer = await addLayer(deps, session.id, {
                symbol: String(body.layer && body.layer.symbol || ''),
                contract_type: String(body.layer && body.layer.contract_type || ''),
                direction: String(body.layer && body.layer.direction || 'call'),
                barrier: body.layer && body.layer.barrier,
                barrier2: body.layer && body.layer.barrier2,
                barrier_offset: body.layer && body.layer.barrier_offset,
                ...(settings ? { settings } : {}),
            }, actor);
            const armed = await req.rangeScheduler?.arm(session.id);
            return sendJson(res, 200, { layer, scheduler_armed: armed !== false });
        }

        if (op === 'stop_contract') {
            // Per-contract Stop: only THIS contract's chain is affected. The
            // owning layer keeps its grid cadence; siblings are untouched.
            const store = new SupabaseRangeStore(supabase);
            const session = await store.loadSession(String(body.session_id || ''));
            if (!session || session.user_id !== user.id) return sendJson(res, 404, { error: 'Session not found' });
            const deps = buildDeps(supabase, null);
            const result = await stopContract(deps, session.id, String(body.contract_row_id || ''), actor);
            return sendJson(res, 200, {
                ...result,
                message: result.already_settled
                    ? 'This contract has already settled — it is cleared from positions; nothing to stop.'
                    : 'Stop is in force for this contract. It stays open and reconciles; when it settles it clears from positions while the layer keeps trading.',
            });
        }

        if (op === 'stop_layer') {
            const store = new SupabaseRangeStore(supabase);
            const session = await store.loadSession(String(body.session_id || ''));
            if (!session || session.user_id !== user.id) return sendJson(res, 404, { error: 'Session not found' });
            const deps = buildDeps(supabase, null);
            const { layer, openContract } = await stopLayer(deps, session.id, String(body.layer_id || ''), actor);
            return sendJson(res, 200, {
                stopped: true,
                layer_id: layer.id,
                repeat_ack: false,
                open_contract_kept: openContract ? openContract.broker_contract_id : null,
                message: openContract
                    ? 'Stop is in force for this layer. Its current contract remains open and keeps reconciling.'
                    : 'Stop is in force for this layer.',
            });
        }

        if (op === 'resume_layer') {
            const store = new SupabaseRangeStore(supabase);
            const session = await store.loadSession(String(body.session_id || ''));
            if (!session || session.user_id !== user.id) return sendJson(res, 404, { error: 'Session not found' });
            const deps = buildDeps(supabase, null);
            const layer = await resumeLayer(deps, session.id, String(body.layer_id || ''), actor);
            const armed = await req.rangeScheduler?.arm(session.id);
            return sendJson(res, 200, {
                resumed: true,
                layer_id: layer.id,
                scheduler_armed: armed !== false,
                message: 'Layer resumed under its own settings and limits.',
            });
        }

        if (op === 'edit_layer') {
            const store = new SupabaseRangeStore(supabase);
            const session = await store.loadSession(String(body.session_id || ''));
            if (!session || session.user_id !== user.id) return sendJson(res, 404, { error: 'Session not found' });
            const input = body.settings && typeof body.settings === 'object' ? body.settings : null;
            if (!input) return sendJson(res, 400, { code: 'BAD_SETTINGS', error: 'Layer settings payload is required.' });
            const management = sanitizeMoneyManagement(input.money_management ?? { system: 'none', parameter: 0 });
            if (management === null) return sendJson(res, 400, { code: 'BAD_SETTINGS', error: 'Check the Money Management method and amount.' });
            const deps = buildDeps(supabase, null);
            const saved = await editLayerSettings(deps, session.id, String(body.layer_id || ''), actor, {
                duration_value: Number(input.duration_value),
                duration_unit: String(input.duration_unit || 'm'),
                base_stake: Number(input.base_stake),
                money_management: management,
                max_trades: Number(input.max_trades),
                stop_loss: input.stop_loss != null && Number(input.stop_loss) > 0 ? Number(input.stop_loss) : null,
                take_profit: input.take_profit != null && Number(input.take_profit) > 0 ? Number(input.take_profit) : null,
                expected_revision: input.expected_revision != null ? Number(input.expected_revision) : undefined,
            });
            const armed = await req.rangeScheduler?.arm(session.id);
            return sendJson(res, 200, {
                settings: saved,
                scheduler_armed: armed !== false,
                message: `Saved. Revision ${saved.settings_revision} governs the layer's next eligible purchase.`,
            });
        }

        if (op === 'reset_display') {
            // §6: persist a display baseline so server polling cannot
            // repopulate cleared history for this account's Range views.
            // Broker records, reconciliation, risk counters and active
            // settings are untouched; open positions stay visible.
            const key = `range_display_baseline:${user.id}`;
            const stamp = new Date().toISOString();
            const { error } = await supabase
                .from('app_settings')
                .upsert({ key, value: stamp }, { onConflict: 'key' });
            if (error) throw error;
            return sendJson(res, 200, { reset: true, baseline: stamp });
        }

        if (op === 'sell') {
            const store = new SupabaseRangeStore(supabase);
            const session = await store.loadSession(String(body.session_id || ''));
            if (!session || session.user_id !== user.id) return sendJson(res, 404, { error: 'Session not found' });
            const conn = await resolveSessionConnection(supabase, session);
            if (!conn) return sendJson(res, 400, { code: 'DERIV_CONNECTION_RELINK_REQUIRED', error: 'This session has no active Deriv connection for its login — reconnect the account and try again.' });
            const deps = buildDeps(supabase, new DerivBroker(conn.creds, supabase));
            const scope = ['one', 'selected', 'all_eligible'].includes(body.scope) ? body.scope : 'one';
            const ids = Array.isArray(body.contract_row_ids) ? body.contract_row_ids.map(String) : [];
            const results = await sellContracts(deps, session.id, scope, ids, actor);
            return sendJson(res, 200, { results });
        }

        if (op === 'journal_delete') {
            const ids = Array.isArray(body.entry_ids) ? body.entry_ids.map(String) : [];
            if (!ids.length) return sendJson(res, 400, { error: 'No journal entries selected' });
            const { data: sessions, error: sessErr } = await supabase.from('range_sessions').select('id').eq('user_id', user.id);
            if (sessErr) throw sessErr;
            const own = new Set((sessions || []).map((s) => s.id));
            if (!own.size) return sendJson(res, 400, { error: 'No sessions found for this account — nothing to delete' });
            const { error, count } = await supabase
                .from('range_journal_entries')
                .delete({ count: 'exact' })
                .in('id', ids)
                .in('session_id', [...own]);
            if (error) throw error;
            return sendJson(res, 200, { deleted: count || 0 });
        }

        if (op === 'pump') {
            // Drive the durable event pump for this user's active sessions.
            // Called by client heartbeat and the monitor sweep; after the
            // Cloudflare migration the Durable Object alarm owns this.
            const store = new SupabaseRangeStore(supabase);
            const { data: sessions, error: sessErr } = await supabase
                .from('range_sessions')
                .select('id,deriv_connection_id,status')
                .eq('user_id', user.id)
                .in('status', ['waiting_boundary', 'preparing_entry', 'buy_outcome_unknown', 'open', 'reconciling', 'stop_requested']);
            if (sessErr) {
                if (/relation|does not exist|schema cache|Could not find the table/i.test(String(sessErr.message))) {
                    return sendJson(res, 503, {
                        error: 'Range Trader schema not migrated yet — run supabase/migrations/premium/0006_range_trader.sql',
                    });
                }
                throw sessErr;
            }
            const processed = [];
            for (const s of (sessions || []).slice(0, 5)) {
                if (req.rangeScheduler) {
                    req.rangeScheduler.arm(s.id);
                    continue;
                }
                const conn = await getConnection(supabase, user.id, s.deriv_connection_id);
                if (!conn) continue;
                const deps = buildDeps(supabase, new DerivBroker(conn.creds, supabase));
                const r = await processDueEvents(deps, s.id);
                processed.push({ session_id: s.id, events: r.length });
            }
            return sendJson(res, 200, { processed, server_time: new Date().toISOString() });
        }

        return sendJson(res, 400, { error: 'Unknown range op' });
    } catch (error) {
        if (['BAD_GRID', 'BAD_DURATION', 'SUB_GRID_MIN', 'BAD_SETTINGS', 'MIN_STAKE',
            'BAD_MAX_TRADES', 'BAD_LIMIT', 'STALE_SETTINGS', 'NOT_STOPPED',
            'SESSION_STOPPED', 'TERMINAL', 'LAYER_CAP'].includes(error?.code)) {
            return sendJson(res, 400, { code: error.code, error: error.message });
        }
        if (error?.code === 'NOT_FOUND') {
            return sendJson(res, 404, { code: error.code, error: error.message });
        }
        if (error?.code === 'BROKER_KEY_CONFIGURATION') {
            return sendJson(res, 503, { code: error.code, error: error.message });
        }
        if (error?.code === 'BROKER_CREDENTIAL_UNREADABLE') {
            console.warn('Range Trader broker connection failed', { stage: 'stored_credential' });
            return sendJson(res, 409, {
                code: 'DERIV_CONNECTION_RELINK_REQUIRED',
                error: 'Refresh the saved Deriv connection to start server-side trading.',
            });
        }
        if (error?.statusCode === 401 || /^(AuthorizationRequired|InvalidToken|InvalidAuthorization|PermissionDenied)$/i.test(error?.derivCode || '')) {
            console.warn('Range Trader broker connection failed', { stage: error?.brokerStage || 'broker_authorization' });
            return sendJson(res, 401, { code: 'DERIV_REAUTH_REQUIRED', error: 'Reconnect your Deriv account and try again.' });
        }
        if (error?.brokerRateLimited) {
            const seconds = error.retryAfterSeconds;
            if (Number.isSafeInteger(seconds) && seconds >= 0) res.setHeader('Retry-After', String(seconds));
            return sendJson(res, 429, {
                code: 'DERIV_BUSY',
                error: Number.isSafeInteger(seconds) && seconds > 0
                    ? `Deriv is limiting connections. Try again in ${seconds} seconds.`
                    : 'Deriv is limiting connections. Wait briefly and try again.',
            });
        }
        return sendJson(res, error?.statusCode === 502 ? 502 : 500, { error: String((error && error.message) || error) });
    }
};

const nextRangeEvent = async (supabase, sessionId) => {
    const { data, error } = await supabase.from('range_events')
        .select('id,kind,due_utc,payload').eq('session_id', sessionId).eq('status', 'pending')
        .order('due_utc', { ascending: true }).limit(1).maybeSingle();
    if (error) throw error;
    return data;
};

const isWarmableEvent = event =>
    (event?.kind === 'entry_due' && !event.payload?.previous_contract) ||
    (event?.kind === 'bridge_due' && event.payload?.warm_connection === true);
const canWarmEvent = (session, event) => isWarmableEvent(event) &&
    session?.account_kind === 'practice' && ['waiting_boundary', 'open'].includes(session.status);

module.exports.nextRangeEvent = async sessionId => {
    const supabase = serviceClient();
    const event = await nextRangeEvent(supabase, sessionId);
    if (!event) {
        await finalizeRequestedStop(supabase, sessionId);
        return null;
    }
    if (!isWarmableEvent(event)) return event.due_utc;
    const session = await new SupabaseRangeStore(supabase).loadSession(sessionId);
    if (canWarmEvent(session, event)) {
        const dueMs = Date.parse(event.due_utc);
        const notBefore = Number(event.payload?.broker_not_before_ms) || 0;
        return new Date(Math.min(dueMs, Math.max(dueMs - LEAD_MS, notBefore))).toISOString();
    }
    return event.due_utc;
};

module.exports.runRangeEvents = async (sessionId, signal) => {
    const supabase = serviceClient();
    const session = await new SupabaseRangeStore(supabase).loadSession(sessionId);
    if (!session) return false;
    if (liveBlocked(session.account_kind)) {
        await journalSchedulerSuspension(supabase, sessionId, 'live_trading_disabled');
        return false;
    }

    const connection = await resolveSessionConnection(supabase, session);
    if (!connection) {
        await journalSchedulerSuspension(supabase, sessionId, 'connection_inactive');
        return false;
    }
    if (connection.row.loginid !== session.loginid ||
        connection.row.is_virtual !== (session.account_kind === 'practice')) {
        await journalSchedulerSuspension(supabase, sessionId, 'connection_identity_mismatch');
        return false;
    }
    const broker = new DerivBroker(connection.creds, supabase);
    const deps = buildDeps(supabase, broker);
    await broker.run(async () => {
        if (signal && ['waiting_boundary', 'open'].includes(session.status)) {
            const event = await nextRangeEvent(supabase, sessionId);
            const dueMs = Date.parse(event?.due_utc || '');
            const gapMs = dueMs - deps.clock.nowMs();
            if (canWarmEvent(session, event) && gapMs > 0 && gapMs <= LEAD_MS) {
                await warmRangeEntry({
                    broker, dueMs, signal,
                    mayContinue: async () => {
                        const current = await deps.store.loadSession(sessionId);
                        if (!canWarmEvent(current, event) || current.generation !== session.generation) return false;
                        const entitlement = await deps.store.getEntitlement(current.user_id);
                        return entitlement.subscription_active && entitlement.trading_enabled &&
                            entitlement.global_new_buys_enabled && entitlement.autonomous_enabled && entitlement.deriv_token_valid;
                    },
                    observe: (state, attempt, retrySeconds) => {
                        console.info('Range Trader connection preparation', { state, attempt, retrySeconds });
                    },
                });
            }
        }
        if (signal?.aborted) return;
        // A settlement can enqueue an immediate entry, which can enqueue a
        // due bridge. Drain those steps on the same socket before rearming.
        for (let step = 0; step < 3 && !signal?.aborted; step++) {
            const processed = await processDueEvents(deps, sessionId);
            if (!processed.some(event => ['settled_next_scheduled', 'continuation_bridge_queued', 'missed_entry_bridge_queued'].includes(event.action))) break;
        }
    });
    return true;
};

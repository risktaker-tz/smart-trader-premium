const {
    consumeRateLimit,
    getEntitlement,
    getUserFromRequest,
    isDerivLoginid,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');

const listSessions = async (supabase, userId) => {
    const { data, error } = await supabase
        .from('bot_sessions')
        .select(`*,
            trade_intents(id,status,stake,broker_contract_id,created_at,resolved_at),
            broker_contracts(id,broker_contract_id,symbol,contract_type,stake,payout,status,expiry_time,purchase_time)`)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50);
    if (error) throw error;
    return data || [];
};

const validateStrategyConfig = (cfg, settings) => {
    const out = {
        recovery_enabled: cfg?.recovery_enabled === true,
        recovery_multiplier: Math.min(Math.max(Number(cfg?.recovery_multiplier) || 2, 1), 5),
        max_stake: Number(cfg?.max_stake) || 0,
        max_recovery_rounds: Math.min(
            Math.max(Number(cfg?.max_recovery_rounds) || settings.maxRecoveryRounds, 0),
            settings.maxRecoveryRounds
        ),
    };
    if (out.max_stake && out.max_stake < 0.35) out.max_stake = 0.35;
    return out;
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

        if (req.method === 'GET') {
            const sessions = await listSessions(supabase, user.id);
            return sendJson(res, 200, { sessions, server_time: new Date().toISOString() });
        }

        if (req.method === 'POST') {
            const { allowed } = consumeRateLimit(req, 'premium:sessions', 20, 60000);
                if (!allowed) {
                    return sendJson(res, 429, { error: 'Too many requests' });
            }
            const body = await readJsonBody(req);
            const settings = await getEntitlement(supabase);

            // --- Server-side entitlement gate (every start) ---
            const { data: entitled } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
            if (entitled !== true) {
                return sendJson(res, 403, { error: 'Premium access required (active subscription + approval)' });
            }
            const { data: tradingAllowed } = await supabase.rpc('fn_is_trading_enabled', { p_user_id: user.id });
            if (tradingAllowed !== true) {
                return sendJson(res, 403, {
                    error: 'Trading is disabled for your account. An administrator must enable trading.',
                });
            }

            if (!settings.globalNewBuysEnabled) {
                return sendJson(res, 503, { error: 'New purchases are globally paused by the administrator' });
            }

            const connectionId = String(body?.deriv_connection_id || '');
            const { data: connection } = await supabase
                .from('deriv_connections')
                .select('id,loginid,is_virtual,currency,status')
                .eq('id', connectionId)
                .eq('user_id', user.id)
                .eq('status', 'active')
                .maybeSingle();
            if (!connection) {
                return sendJson(res, 400, { error: 'Unknown or inactive Deriv connection' });
            }

            const symbol = String(body?.symbol || '').trim();
            const contractType = String(body?.contract_type || '').trim();
            const mode = String(body?.mode || 'autonomous') === 'supervised' ? 'supervised' : 'autonomous';
            const durationSeconds = Math.max(0, Math.round(Number(body?.duration_seconds) || 0));
            const baseStake = Number(body?.base_stake) || 0;
            if (!symbol || !contractType) {
                return sendJson(res, 400, { error: 'Symbol and contract type are required' });
            }
            if (!(baseStake >= 0.35)) {
                return sendJson(res, 400, { error: 'Base stake must be at least 0.35' });
            }
            if (!settings.autonomousEnabled && mode === 'autonomous') {
                return sendJson(res, 503, { error: 'Autonomous trading is currently disabled' });
            }

            // --- Mode boundary: >= 15 minutes for autonomous, supervised otherwise ---
            if (mode === 'autonomous' && durationSeconds < settings.minAutonomousSeconds) {
                return sendJson(res, 400, {
                    error: `Autonomous mode requires contract duration of at least ${settings.minAutonomousSeconds / 60} minutes`,
                });
            }

            const { data: permission } = await supabase
                .from('trading_permissions')
                .select('enabled,revocation_epoch,updated_at')
                .eq('user_id', user.id)
                .maybeSingle();

            const strategyConfig = validateStrategyConfig(body?.strategy_config, settings);
            const scheduledEntry = body?.scheduled_entry ? new Date(body.scheduled_entry) : null;
            const sessionEndMinutes = Math.min(Math.max(Number(body?.session_window_minutes) || 720, 15), 60 * 24 * 7);
            const takeProfit = body?.take_profit != null && Number(body.take_profit) > 0 ? Number(body.take_profit) : null;
            const stopLoss = body?.stop_loss != null && Number(body.stop_loss) > 0 ? Number(body.stop_loss) : null;
            const maxTrades = Math.min(
                Math.max(Number(body?.max_trades) || 10, 1),
                settings.maxTradesPerSession
            );

            // Only one running/autonomous session per user at a time.
            const { data: existing } = await supabase
                .from('bot_sessions')
                .select('id')
                .eq('user_id', user.id)
                .in('status', ['ready', 'scheduled', 'running', 'waiting_contract'])
                .eq('mode', 'autonomous');
            if (mode === 'autonomous' && (existing || []).length > 0) {
                return sendJson(res, 409, { error: 'You already have an active autonomous session. Stop it first.' });
            }

            const nowIso = new Date().toISOString();
            const scheduledValid = scheduledEntry && !Number.isNaN(scheduledEntry.getTime()) && scheduledEntry.getTime() > Date.now();

            const { data: session, error: insertError } = await supabase
                .from('bot_sessions')
                .insert({
                    user_id: user.id,
                    deriv_connection_id: connection.id,
                    loginid: connection.loginid,
                    is_virtual: connection.is_virtual,
                    mode,
                    strategy_key: 'continuation', // offline-eligible strategy (no live-tick dependency)
                    strategy_config: strategyConfig,
                    symbol,
                    contract_type: contractType,
                    currency: connection.currency,
                    base_stake: baseStake,
                    current_stake: baseStake,
                    duration_seconds: durationSeconds,
                    duration_label: body?.duration_label || null,
                    status: scheduledValid ? 'scheduled' : 'running',
                    permission_epoch: permission?.revocation_epoch || 0,
                    take_profit: takeProfit,
                    stop_loss: stopLoss,
                    max_trades: maxTrades,
                    max_recovery_rounds: strategyConfig.max_recovery_rounds,
                    scheduled_entry: scheduledValid ? scheduledEntry.toISOString() : null,
                    session_end: new Date(Date.now() + sessionEndMinutes * 60000).toISOString(),
                    next_check_at: scheduledValid ? scheduledEntry.toISOString() : nowIso,
                    started_at: scheduledValid ? null : nowIso,
                })
                .select('*')
                .single();
            if (insertError) throw insertError;

            await supabase.from('session_commands').insert({
                session_id: session.id,
                user_id: user.id,
                command: 'start',
                actor: `user:${user.id}`,
                payload: { mode, symbol, contract_type: contractType, duration_seconds: durationSeconds },
            });

            return sendJson(res, 200, {
                session,
                note:
                    mode === 'autonomous'
                        ? 'Autonomous session armed. The server monitor will purchase and settle contracts even when your browser is offline.'
                        : 'Supervised session registered. Keep this tab open — supervised automation runs in your browser.',
            });
        }

        if (req.method === 'PUT') {
            // Stop: durable, fenced (generation bump). Manual stop has highest precedence.
            const body = await readJsonBody(req);
            const sessionId = String(body?.session_id || '');
            if (!sessionId) return sendJson(res, 400, { error: 'Missing session_id' });
            const { data, error } = await supabase.rpc('fn_user_request_stop', {
                p_session_id: sessionId,
                p_user_id: user.id,
            });
            if (error) throw error;
            return sendJson(res, 200, data);
        }

        return sendJson(res, 405, { error: 'Method not allowed' });
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

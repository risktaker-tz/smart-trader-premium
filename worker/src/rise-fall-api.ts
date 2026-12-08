import { getUserFromRequest, serviceClient, consumeRateLimit, getAppSettings } from '../../api/_premium_handlers/_prem.js';
import { resolveMinAutonomousSeconds } from '../../api/_premium_handlers/_autonomous_duration.js';
import { readRiseFallPurchaseControl } from '../../api/_premium_handlers/_rise_fall_control.js';
import { GOLD_MIN_SETTING, GOLD_MIN_SECONDS, GOLD_SYMBOL, goldMinimum } from '../../src/lib/range-trader/gold-rise-fall.js';
import type { TradingLabStakeConfig } from '../../src/pages/digit-trading-lab/trading-lab-money-management';


const STRATEGY = 'rise_fall_settlement';
const ACTIVE = ['ready', 'scheduled', 'running', 'waiting_contract', 'stop_requested'];
const SESSION_FIELDS = 'id,loginid,is_virtual,symbol,contract_type,currency,status,current_stake,trade_count,cumulative_pl,stop_reason,duration_seconds,last_error,strategy_config,scheduled_entry';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNITS = { s: 1, m: 60, h: 3600, d: 86400 } as const;
const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readScheduledMinimum(client: ReturnType<typeof serviceClient>) {
    const { data, error } = await client.from('app_settings').select('value')
        .eq('key', 'premium_min_autonomous_seconds').maybeSingle();
    return error ? null : resolveMinAutonomousSeconds(data?.value);
}

export async function handleRiseFall(request: Request, namespace: DurableObjectNamespace) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return response({ error: 'Origin not allowed.' }, 403);
    const auth = { headers: { authorization: request.headers.get('Authorization') ?? '' } };
    const user = await getUserFromRequest(auth, { allowInactiveMembership: true });
    if (!user) return response({ error: 'Authentication required.' }, 401);
    const supabase = serviceClient();
    const rateRequest = { headers: { 'x-forwarded-for': request.headers.get('CF-Connecting-IP') ?? 'unknown' } };
    if (!consumeRateLimit(rateRequest, `premium:rise-fall:${user.id}:${request.method}`, 60, 60_000).allowed) {
        return response({ error: 'Too many requests.' }, 429);
    }
    const worker = (id: string, action: string, extra = {}) => namespace.get(namespace.idFromName(id)).fetch(
        'https://rise-fall.internal/command', { method: 'POST', body: JSON.stringify({ id, action, ...extra }) });
    if (request.method === 'GET') {
        const receiptId = url.searchParams.get('session_id');
        if (receiptId !== null && !UUID.test(receiptId)) return response({ error: 'Invalid session ID.' }, 400);
        const loginid = url.searchParams.get('loginid');
        const [control, membership, sessionsResult, positionsResult, unresolvedResult, scheduledMinimum] = await Promise.all([
            readRiseFallPurchaseControl(supabase),
            supabase.rpc('fn_is_trading_enabled', { p_user_id: user.id }),
            supabase.from('bot_sessions').select(SESSION_FIELDS)
                .eq('user_id', user.id).eq('strategy_key', STRATEGY).in('status', ACTIVE)
                .order('created_at', { ascending: false }),
            supabase.from('broker_contracts').select('id,session_id,broker_contract_id,stake,expiry_time,bot_sessions!inner(strategy_key)')
                .eq('user_id', user.id).eq('bot_sessions.strategy_key', STRATEGY).eq('status', 'open'),
            supabase.from('trade_intents').select('session_id,status,bot_sessions!inner(strategy_key)')
                .eq('user_id', user.id).eq('bot_sessions.strategy_key', STRATEGY).in('status', ['in_flight', 'unknown']),
            readScheduledMinimum(supabase),
        ]);
        if (membership.error || sessionsResult.error || positionsResult.error || unresolvedResult.error) {
            return response({ error: 'Live Trades could not be loaded.' }, 503);
        }
        if (membership.data !== true) {
            const controls = await supabase.from('premium_client_access_controls')
                .select('access_revoked_at').eq('user_id', user.id).maybeSingle();
            if (controls.error) return response({ error: 'Live Trades could not be loaded.' }, 503);
            if (controls.data?.access_revoked_at) return response({ error: 'Premium access required.' }, 403);
        }
        const positions = new Map((positionsResult.data ?? []).map(row => [row.session_id, {
            id: row.id, broker_contract_id: row.broker_contract_id, stake: row.stake, expiry_time: row.expiry_time,
        }]));
        const purchaseStates = new Map<string, 'in_flight' | 'unknown'>();
        for (const row of unresolvedResult.data ?? []) {
            if (!row.session_id) continue;
            if (row.status === 'unknown' || !purchaseStates.has(row.session_id)) {
                purchaseStates.set(row.session_id, row.status === 'unknown' ? 'unknown' : 'in_flight');
            }
        }
        const active = sessionsResult.data ?? [];
        const listed = new Set(active.map(row => row.id));
        const detached = [...new Set([...positions.keys(), ...purchaseStates.keys()])].filter(id => id && !listed.has(id));
        if (detached.length) {
            const extra = await supabase.from('bot_sessions').select(SESSION_FIELDS)
                .eq('user_id', user.id).eq('strategy_key', STRATEGY).in('id', detached);
            if (extra.error) return response({ error: 'Open contracts could not be loaded.' }, 503);
            active.push(...(extra.data ?? []));
        }
        const withPosition = ({ strategy_config, ...row }: (typeof active)[number]) => ({
            ...row, gold_rise_fall: strategy_config?.goldRiseFall === true, force_sync: strategy_config?.forceSync === true, open_contract: positions.get(row.id) ?? null, unresolved: purchaseStates.has(row.id),
            purchase_state: purchaseStates.get(row.id) ?? null,
        });
        let receipt = receiptId ? active.find(row => row.id === receiptId) : undefined;
        if (receiptId && !receipt) {
            const result = await supabase.from('bot_sessions').select(SESSION_FIELDS)
                .eq('user_id', user.id).eq('strategy_key', STRATEGY).eq('id', receiptId).maybeSingle();
            if (result.error) return response({ error: 'Start status could not be loaded.' }, 503);
            receipt = result.data ?? undefined;
        }
        const receiptSettlement = receipt && receipt.trade_count > 0
            ? await supabase.from('trade_settlements').select('broker_contract_id,profit,settled_at')
                .eq('user_id', user.id).eq('session_id', receipt.id).eq('loginid', receipt.loginid)
                .order('settled_at', { ascending: false }).limit(1).maybeSingle()
            : null;
        if (url.searchParams.get('reconcile') === '1' && loginid) {
            const overdue = active.filter(row => {
                const expiry = positions.get(row.id)?.expiry_time;
                return row.loginid === loginid && expiry && Date.parse(expiry) <= Date.now();
            });
            await Promise.allSettled(overdue.map(row => worker(row.id, 'reconcile')));
        }
        return response({
            enabled: control.enabled && membership.data === true && !['removed', 'banned'].includes(user.premiumMembershipStatus),
            scheduled_min_autonomous_seconds: scheduledMinimum,
            sessions: active.map(withPosition),
            ...(receiptId ? { receipt: receipt ? { ...withPosition(receipt), last_settlement: receiptSettlement?.data ?? null } : null } : {}),
        });
    }
    if (request.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);
    const text = await request.text();
    if (text.length > 16_384) return response({ error: 'Invalid request.' }, 413);
    let input;
    try { input = JSON.parse(text); } catch { return response({ error: 'Invalid request.' }, 400); }
    if (!input || typeof input !== 'object') return response({ error: 'Invalid request.' }, 400);
    if (input.action === 'start') {
        if (['removed', 'banned'].includes(user.premiumMembershipStatus)) return response({ error: 'Premium access required.' }, 403);
        const { data: tradingAllowed, error: tradingError } = await supabase.rpc('fn_is_trading_enabled', { p_user_id: user.id });
        if (tradingError) return response({ error: 'Trading permission could not be verified.' }, 503);
        if (tradingAllowed !== true) return response({ error: 'Active Premium trading permission is required.' }, 403);
        const config = validStart(input);
        if (config?.goldRiseFall) {
            const minimum = goldMinimum((await getAppSettings(supabase))[GOLD_MIN_SETTING]);
            if (config.duration * UNITS[config.unit] < minimum) {
                return response({ error: `Gold autonomous trades require at least ${minimum} seconds.` }, 400);
            }
        }
        if (!config) return response({ error: 'Invalid Rise/Fall settings.' }, 400);
        if (!config.forceSync && !config.goldRiseFall) {
            const minimum = await readScheduledMinimum(supabase);
            if (minimum === null) return response({ error: 'The scheduled trade minimum could not be verified.' }, 503);
            if (config.duration * UNITS[config.unit] < minimum) {
                return response({ error: `Scheduled Rise/Fall trades require at least ${minimum} seconds.` }, 400);
            }
        }
        const { data: connection, error: connectionError } = await supabase.from('deriv_connections').select('id')
            .eq('user_id', user.id).eq('loginid', input.loginid).eq('is_virtual', input.is_virtual)
            .eq('status', 'active').is('revoked_at', null).maybeSingle();
        if (connectionError) return response({ error: 'Could not verify the selected Deriv account.' }, 503);
        if (!connection) return response({ error: 'Link the selected Deriv account in Premium before starting.' }, 409);
        const { data: session, error } = await supabase.rpc('fn_start_premium_rise_fall', {
            p_user_id: user.id, p_request_id: input.request_id, p_connection_id: connection.id,
            p_loginid: input.loginid, p_is_virtual: input.is_virtual, p_symbol: input.symbol, p_contract_type: input.contract_type,
            p_duration_seconds: config.duration * UNITS[config.unit], p_base_stake: config.baseStake,
            p_strategy_config: config.forceSync ? config : { ...config, scheduledEntryV1: true }, p_take_profit: config.takeProfit || null, p_stop_loss: config.stopLoss || null,
            p_max_trades: config.tradeLimit, p_session_end: null,
        });
        if (error?.code === '42501') return response({ error: 'Active Premium membership is required.' }, 403);
        if (error?.code === '22023' && config.goldRiseFall) {
            return response({ error: 'The Gold duration or Start settings are no longer eligible. Refresh and try again.' }, 400);
        }
        if (error?.code === '22023' && !config.forceSync) {
            return response({ error: 'The scheduled duration or Start settings are no longer eligible. Refresh and try again.' }, 400);
        }
        if (error?.code === '55000') return response({ error: 'Server-side Rise/Fall purchases are paused.' }, 409);
        if (error || !session?.id) return response({ error: 'Could not confirm the Rise/Fall session. Retry the same Start.' }, 503);
        // Fail closed during a partial rollout. A saved request must be
        // idempotent; never convert an older immediate session into a schedule.
        if (!config.forceSync && !Number.isFinite(Date.parse(session.scheduled_entry ?? ''))) {
            return response({ error: 'Scheduled entry was not confirmed. No new order was sent by this request.' }, 503);
        }
        const armed = await worker(session.id, 'arm');
        if (!armed.ok) return response({ error: 'Session saved. Retry the same Start to confirm the handoff.' }, 503);
        return response({ id: session.id, server_owned: true, ...(session.scheduled_entry ?
            { scheduled_entry: session.scheduled_entry } : {}) }, 202);
    }
    if (!['stop', 'quote', 'sell'].includes(input.action) || !UUID.test(input.id ?? '') ||
        (input.action !== 'stop' && !UUID.test(input.contract ?? '')) ||
        (input.action === 'sell' && (!Number.isFinite(input.price) || input.price < 0))) {
        return response({ error: 'Invalid contract action.' }, 400);
    }
    const { data: owned, error } = await supabase.from('bot_sessions').select('id')
        .eq('id', input.id).eq('user_id', user.id).eq('strategy_key', STRATEGY).maybeSingle();
    if (error) return response({ error: 'Could not verify session ownership.' }, 503);
    if (!owned) return response({ error: 'Rise/Fall session unavailable.' }, 404);
    if (input.action === 'stop') {
        const { data, error: stopError } = await supabase.rpc('fn_request_stop', {
            p_session_id: owned.id, p_actor: 'rise_fall', p_reason: 'manual_stop', p_fencing_user: user.id,
        });
        return stopError || !data?.success
            ? response({ error: 'Could not confirm Stop.' }, 503) : response({ stopped: true });
    }
    return worker(owned.id, input.action, { contract: input.contract, price: input.price });
}

function validStart(input: Record<string, any>): (TradingLabStakeConfig & {
    duration: number; unit: keyof typeof UNITS; forceSync: boolean; goldRiseFall?: boolean;
}) | null {
    const c = input.settings;
    const gold = input.gold_rise_fall === true;
    const unit = input.unit as keyof typeof UNITS;
    if (!UUID.test(input.request_id ?? '') || typeof input.is_virtual !== 'boolean' ||
        !/^[a-z0-9]{6,20}$/i.test(input.loginid ?? '') || !/^[a-z0-9_]{1,40}$/i.test(input.symbol ?? '') ||
        !['CALL', 'PUT'].includes(input.contract_type) || !Object.prototype.hasOwnProperty.call(UNITS, unit) ||
        !Number.isSafeInteger(input.duration) || input.duration <= 0 ||
        (gold && input.symbol !== GOLD_SYMBOL) ||
        input.duration * UNITS[unit] < (gold ? GOLD_MIN_SECONDS : input.force_sync === true ? 1800 : 1) || input.duration * UNITS[unit] > 31_536_000 || !c) return null;
    const numeric = (value: unknown, min = 0, max = 1e10) =>
        typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
    if (!numeric(c.baseStake, 0.01) || !numeric(c.percentageStake, 0.01, 100) ||
        !numeric(c.takeProfit) || !numeric(c.stopLoss) || !numeric(c.mmParam) ||
        !numeric(c.cwrRecoveryMultiplier) || !numeric(c.activationCount) || !numeric(c.resetStakeProfitThreshold) ||
        !Number.isSafeInteger(c.tradeLimit) || c.tradeLimit < 0 || c.tradeLimit > 2_147_483_647 ||
        !Number.isSafeInteger(c.resetStakeCount) || c.resetStakeCount < 0 ||
        !['fixed', 'percentage'].includes(c.stakeMode) ||
        !['none', 'martingale', 'add', 'percentage', 'stake_list', 'compound_win', 'compound_loss', 'cwr'].includes(c.mmType) ||
        !['none', 'martingale', 'add_fixed', 'percentage_balance'].includes(c.cwrRecoveryMode) ||
        ![null, 'loss', 'win', 'recovery_win', 'drawdown', 'total_trades', 'profit_target'].includes(c.activationTrigger) ||
        !['loss', 'win', 'profit_gte'].includes(c.resetStakeTrigger) ||
        !['base_stake', 'custom'].includes(c.resetStakeProfitMode) ||
        typeof c.resetStakeEnabled !== 'boolean' || typeof c.stakeList !== 'string' || c.stakeList.length > 4096) return null;
    const { baseStake, stakeMode, percentageStake, takeProfit, stopLoss, tradeLimit, mmType, mmParam, stakeList,
        cwrRecoveryMode, cwrRecoveryMultiplier, activationTrigger, activationCount, resetStakeEnabled,
        resetStakeTrigger, resetStakeCount, resetStakeProfitMode, resetStakeProfitThreshold } = c;
    return { baseStake, stakeMode, percentageStake, takeProfit, stopLoss, tradeLimit, mmType, mmParam, stakeList,
        cwrRecoveryMode, cwrRecoveryMultiplier, activationTrigger, activationCount, resetStakeEnabled,
        resetStakeTrigger, resetStakeCount, resetStakeProfitMode, resetStakeProfitThreshold,
        duration: input.duration, unit, forceSync: input.force_sync === true, ...(gold ? { goldRiseFall: true } : {}) };
}


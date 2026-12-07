/**
 * Smart Traders Premium — autonomous trading monitor.
 *
 * Sweep-based durable executor for bot sessions with contract duration
 * >= 15 minutes (enforced at session creation). Invoked by Vercel Cron
 * (Authorization: Bearer CRON_SECRET is attached automatically when the env
 * var exists) or an external scheduler with X-Monitor-Secret, or an admin
 * session.
 *
 * Guarantees implemented here:
 * - Intent BEFORE buy; unique active intent per session (DB constraint).
 * - Revalidation (entitlement, trading permission epoch, stop generation,
 *   global switches, session window, limits) immediately before every buy.
 * - Unknown buy outcomes block new purchases until broker reconciliation
 *   resolves them; unresolved outcomes suspend the session + raise incident.
 * - Settlements posted exactly once (unique settlement key) with signed P/L.
 * - Manual/admin Stop bumps the session generation and wins all races:
 *   stale sweeps read the fresh generation before buying and back off.
 */
const {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    decryptSecret,
    getBearerToken,
    getEntitlement,
    isAdminSession,
    logIncident,
    prepareCors,
    sendJson,
    serviceClient,
} = require('./_prem');
const deriv = require('./_deriv');
const { authorizePurchase } = require('./_purchase_authorization');

const WORKER = `monitor-${process.env.VERCEL_REGION || 'local'}`;
const SESSION_BATCH = Number(process.env.MONITOR_SESSION_BATCH) || 20;
const TASK_BATCH = Number(process.env.MONITOR_TASK_BATCH) || 25;

const hasMonitorAuth = async (req, supabase) => {
    const secret = process.env.MONITOR_SECRET || process.env.CRON_SECRET;
    const bearer = getBearerToken(req);
    if (secret && bearer && bearer === secret) return true;
    if (req.headers['x-monitor-secret'] && secret && req.headers['x-monitor-secret'] === secret) return true;
    if (req.headers['x-vercel-cron'] && secret && bearer && bearer === secret) return true;
    if (await isAdminSession(supabase, req)) return true;
    return false;
};

const addSeconds = (iso, seconds) => new Date(new Date(iso).getTime() + seconds * 1000).toISOString();

const enqueueTask = async (supabase, taskKey, sessionId, dueAtSeconds, payload) => {
    await supabase.from('reconciliation_tasks').upsert(
        {
            task_key: taskKey,
            session_id: sessionId,
            status: 'pending',
            due_at: new Date(Date.now() + dueAtSeconds * 1000).toISOString(),
            payload: payload || {},
        },
        { onConflict: 'task_key' }
    );
};

const completeTask = async (supabase, taskId, status, lastError) => {
    await supabase
        .from('reconciliation_tasks')
        .update({ status, last_error: lastError || null, updated_at: new Date().toISOString() })
        .eq('id', taskId);
};

const failTask = async (supabase, task, error, retryDelaySeconds) => {
    const attempts = task.attempts || 1;
    const max = task.max_attempts || 6;
    if (attempts >= max) {
        await completeTask(supabase, task.id, 'abandoned', String(error).slice(0, 500));
        return;
    }
    await supabase
        .from('reconciliation_tasks')
        .update({
            status: 'pending',
            last_error: String(error).slice(0, 500),
            due_at: new Date(Date.now() + retryDelaySeconds * 1000).toISOString(),
            updated_at: new Date().toISOString(),
        })
        .eq('id', task.id);
};

const getCredsForSession = async (supabase, session) => {
    if (!session.deriv_connection_id) return null;
    const { data: connection } = await supabase
        .from('deriv_connections')
        .select('*')
        .eq('id', session.deriv_connection_id)
        .eq('user_id', session.user_id)
        .eq('loginid', session.loginid)
        .eq('status', 'active')
        .is('revoked_at', null)
        .maybeSingle();
    if (!connection) return null;
    return {
        token: decryptSecret(connection.encrypted_token, connection.token_iv, connection.token_tag),
        loginid: connection.loginid,
        is_virtual: connection.is_virtual === true,
    };
};

const checkStopsAndEntitlement = async (supabase, session, settings) => {
    const [{ data: profile }, { data: subOk }, { data: tradeOk }, { data: permission }, { data: sessionNow }] =
        await Promise.all([
            supabase.from('profiles').select('status').eq('id', session.user_id).maybeSingle(),
            supabase.rpc('fn_has_active_subscription', { p_user_id: session.user_id }),
            supabase.rpc('fn_is_trading_enabled', { p_user_id: session.user_id }),
            supabase.from('trading_permissions').select('revocation_epoch').eq('user_id', session.user_id).maybeSingle(),
            supabase.from('bot_sessions').select('status,generation,permission_epoch,stop_reason').eq('id', session.id).maybeSingle(),
        ]);
    const fresh = sessionNow?.data || sessionNow;
    return {
        fresh,
        profileApproved: profile?.status === 'approved',
        subscriptionActive: subOk === true,
        tradingEnabled: tradeOk === true,
        epochChanged: !permission || (permission.revocation_epoch || 0) !== (fresh?.permission_epoch ?? session.permission_epoch),
        stopRequested: fresh?.status === 'stop_requested' || fresh?.status === 'stopped',
        generation: fresh?.generation ?? session.generation,
        globalNewBuysEnabled: settings.globalNewBuysEnabled,
        autonomousEnabled: settings.autonomousEnabled,
    };
};

const suspendSession = async (supabase, session, reason) => {
    await supabase
        .from('bot_sessions')
        .update({ status: 'suspended', stop_reason: reason, last_error: reason, next_check_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', session.id);
};

const completeSession = async (supabase, session, reason) => {
    await supabase
        .from('bot_sessions')
        .update({ status: 'completed', stopped_at: new Date().toISOString(), stop_reason: reason, updated_at: new Date().toISOString() })
        .eq('id', session.id);
};

// ---------------------------------------------------------------------
// Settlement: broker-confirmed, posted exactly once
// ---------------------------------------------------------------------
const settleContract = async (supabase, contractRow, brokerStatus, session) => {
    if (!brokerStatus.is_settled && !brokerStatus.is_sold) return { settled: false };
    const settledAt = brokerStatus.expiry_time ? new Date(brokerStatus.expiry_time).toISOString() : new Date().toISOString();
    const profit =
        brokerStatus.is_sold && brokerStatus.sell_price != null
            ? Number(brokerStatus.sell_price) - Number(contractRow.stake || 0)
            : brokerStatus.profit != null
              ? Number(brokerStatus.profit)
              : (Number(brokerStatus.payout || 0) || 0) - Number(contractRow.stake || 0);

    const posted = await supabase.rpc('fn_post_settlement_once', {
        p_loginid: contractRow.loginid,
        p_broker_contract_id: contractRow.broker_contract_id,
        p_user_id: contractRow.user_id,
        p_session_id: contractRow.session_id,
        p_profit: profit,
        p_contract_uuid: contractRow.id,
        p_settled_at: settledAt,
    });

    const alreadyPosted = posted?.data === false;
    if (!alreadyPosted) {
        await supabase
            .from('broker_contracts')
            .update({
                status: brokerStatus.is_sold ? 'sold' : 'settled',
                payout: brokerStatus.payout,
                sell_price: brokerStatus.sell_price,
                is_sold: brokerStatus.is_sold,
                sell_time: brokerStatus.is_sold ? settledAt : null,
                updated_at: new Date().toISOString(),
            })
            .eq('id', contractRow.id);

        await supabase.from('journal_entries').insert({
            user_id: contractRow.user_id,
            session_id: contractRow.session_id,
            loginid: contractRow.loginid,
            broker_contract_id: contractRow.broker_contract_id,
            symbol: contractRow.symbol,
            contract_type: contractRow.contract_type,
            duration_label: session?.duration_label || null,
            stake: contractRow.stake,
            payout: brokerStatus.payout,
            profit,
            currency: session?.currency || null,
            mode: session?.mode || 'autonomous',
            purchased_at: contractRow.purchase_time,
            settled_at: settledAt,
            notes: brokerStatus.is_sold ? 'Sold early (user or monitor)' : 'Settled by broker',
        });

        if (session) {
            const won = profit > 0;
            const lost = profit < 0;
            await supabase
                .from('bot_sessions')
                .update({
                    trade_count: session.trade_count + 1,
                    win_count: session.win_count + (won ? 1 : 0),
                    loss_count: session.loss_count + (lost ? 1 : 0),
                    cumulative_pl: Number(session.cumulative_pl) + profit,
                    recovery_level: won ? 0 : Math.min(session.recovery_level + (lost ? 1 : 0), session.max_recovery_rounds + 5),
                    updated_at: new Date().toISOString(),
                })
                .eq('id', session.id);
            session.trade_count += 1;
            session.cumulative_pl = Number(session.cumulative_pl) + profit;
            session.recovery_level = won ? 0 : session.recovery_level + (lost ? 1 : 0);
        }
    }
    return { settled: true, profit, alreadyPosted };
};

const reconcileOpenContracts = async (supabase, session, creds) => {
    const { data: openContracts } = await supabase
        .from('broker_contracts')
        .select('*')
        .eq('session_id', session.id)
        .eq('status', 'open');
    let anyOpen = false;
    for (const row of openContracts || []) {
        if (!creds) { anyOpen = true; continue; }
        try {
            const status = await deriv.getContractStatus(creds, row.broker_contract_id);
            const result = await settleContract(supabase, row, status, session);
            if (!result.settled) anyOpen = true;
        } catch (error) {
            anyOpen = true;
            await enqueueTask(supabase, `settle_check:${row.id}`, session.id, 60, { contract_row_id: row.id });
        }
    }
    return anyOpen;
};

// ---------------------------------------------------------------------
// Next-buy decision + execution
// ---------------------------------------------------------------------
const computeStake = session => {
    const cfg = session.strategy_config || {};
    const base = Number(session.base_stake) || 0;
    const multiplier = cfg.recovery_enabled === false ? 1 : Math.min(Math.max(Number(cfg.recovery_multiplier) || 2, 1), 5);
    const cappedMultiplier = Math.min(multiplier, 2.5);
    const cap = Number(cfg.max_stake) || base * Math.pow(cappedMultiplier, Math.min(session.max_recovery_rounds, 4));
    const raw = base * Math.pow(cfg.recovery_enabled === false ? 1 : cappedMultiplier, session.recovery_level);
    return Math.min(Number(raw.toFixed(2)), Number(cap.toFixed(2)));
};

const buyNext = async (supabase, session, creds, settings) => {
    const fence = await checkStopsAndEntitlement(supabase, session, settings);
    const fresh = fence.fresh || {};
    const statusNow = fresh.status || session.status;

    // Hard fencing: stop/manual stop/admin disable always wins.
    if (['stop_requested', 'stopped', 'completed', 'suspended', 'error'].includes(statusNow)) {
        return { bought: false, reason: `status:${statusNow}` };
    }

    // Entitlement gates on every buy.
    if (!fence.profileApproved || !fence.subscriptionActive) {
        await suspendSession(supabase, session, 'subscription_inactive');
        return { bought: false, reason: 'entitlement' };
    }
    if (!fence.tradingEnabled || fence.epochChanged) {
        await suspendSession(supabase, session, 'trading_disabled_by_admin');
        return { bought: false, reason: 'trading_permission' };
    }
    if (!fence.globalNewBuysEnabled || (!settings.autonomousEnabled && session.mode === 'autonomous')) {
        return { bought: false, reason: 'global_switch' };
    }

    // Session-level limits.
    if (fresh.generation !== undefined && fresh.generation !== session.generation) {
        return { bought: false, reason: 'generation_fence' };
    }
    if (session.session_end && new Date(session.session_end).getTime() <= Date.now()) {
        await completeSession(supabase, session, 'session_end');
        return { bought: false, reason: 'session_end' };
    }
    if (session.trade_count >= session.max_trades) {
        await completeSession(supabase, session, 'max_trades');
        return { bought: false, reason: 'max_trades' };
    }
    if (session.recovery_level > session.max_recovery_rounds) {
        await completeSession(supabase, session, 'max_recovery_rounds');
        return { bought: false, reason: 'max_recovery' };
    }
    const tp = session.take_profit != null ? Number(session.take_profit) : null;
    const sl = session.stop_loss != null ? Number(session.stop_loss) : null;
    if (tp != null && Number(session.cumulative_pl) >= tp) {
        await completeSession(supabase, session, 'take_profit');
        return { bought: false, reason: 'take_profit' };
    }
    if (sl != null && Number(session.cumulative_pl) <= -sl) {
        await completeSession(supabase, session, 'stop_loss');
        return { bought: false, reason: 'stop_loss' };
    }

    // Scheduled first entry in the future?
    if (session.status === 'scheduled' && session.scheduled_entry && new Date(session.scheduled_entry).getTime() > Date.now()) {
        await supabase
            .from('bot_sessions')
            .update({ next_check_at: session.scheduled_entry, updated_at: new Date().toISOString() })
            .eq('id', session.id);
        return { bought: false, reason: 'scheduled_future' };
    }

    if (!creds) {
        await suspendSession(supabase, session, 'broker_credentials_unavailable');
        return { bought: false, reason: 'no_creds' };
    }

    // Resolve any leftover active intent first (duplicate-purchase guard).
    const { data: activeIntent } = await supabase
        .from('trade_intents')
        .select('*')
        .eq('session_id', session.id)
        .in('status', ['pending', 'in_flight', 'unknown'])
        .maybeSingle();
    if (activeIntent) {
        await reconcileIntent(supabase, activeIntent, session, creds);
        return { bought: false, reason: 'active_intent' };
    }

    const cfg = session.strategy_config || {};
    const tradeParams = cfg.trade_params || {};
    const stake = computeStake(session);
    const durationUnit =
        tradeParams.duration_unit ||
        (session.duration_seconds % 3600 === 0 ? 'h' : session.duration_seconds % 60 === 0 ? 'm' : 's');
    const currency = session.currency || 'USD';

    // 1) Record intent durably BEFORE the broker call (unique active-intent guard).
    const reqId = `mon_${session.id.slice(0, 8)}_${Date.now()}`;
    const { data: intent, error: intentError } = await supabase
        .from('trade_intents')
        .insert({
            session_id: session.id,
            user_id: session.user_id,
            loginid: session.loginid,
            generation: session.generation,
            status: 'pending',
            symbol: session.symbol,
            contract_type: session.contract_type,
            stake,
            duration_seconds: session.duration_seconds,
            params: { duration_unit: durationUnit, currency, barrier: tradeParams.barrier ?? null },
            req_id: reqId,
        })
        .select('*')
        .single();
    if (intentError) {
        // Unique-constraint conflict means another sweep/worker owns the buy.
        return { bought: false, reason: 'intent_conflict' };
    }

    // 2) Final pre-flight revalidation (fresh generation/epoch/entitlement).
    const preflight = await checkStopsAndEntitlement(supabase, session, settings);
    if (preflight.stopRequested || preflight.fresh?.status === 'stop_requested') {
        await supabase.from('trade_intents').update({ status: 'cancelled', resolved_at: new Date().toISOString() }).eq('id', intent.id);
        return { bought: false, reason: 'stopped_before_buy' };
    }
    if (!preflight.tradingEnabled || preflight.epochChanged || !preflight.subscriptionActive || !preflight.profileApproved) {
        await supabase.from('trade_intents').update({ status: 'cancelled', resolved_at: new Date().toISOString() }).eq('id', intent.id);
        await suspendSession(supabase, session, 'entitlement_lost_before_buy');
        return { bought: false, reason: 'entitlement_lost_before_buy' };
    }

    // 3) In flight → proposal → buy (single controlled call).
    await supabase.from('trade_intents').update({ status: 'in_flight' }).eq('id', intent.id);
    try {
        const proposal = await deriv.getProposal(creds, {
            amount: stake,
            contract_type: session.contract_type,
            currency,
            duration: session.duration_seconds,
            duration_unit: durationUnit,
            symbol: session.symbol,
            barrier: tradeParams.barrier,
            prediction: tradeParams.prediction,
        });
        if (!proposal?.id) throw new Error('No proposal id returned');
        const buy = await deriv.buyContract(creds, {
            proposal_id: proposal.id,
            max_price: stake,
            authorize: () => {
                if (!creds.is_virtual && process.env.PRODUCTION_TRADING_ENABLED !== 'true') return { reason: 'denied' };
                return authorizePurchase(supabase, {
                    userId: session.user_id, engine: 'legacy', sessionId: session.id, generation: preflight.generation,
                });
            },
        });
        if (!buy?.contract_id) throw new Error('No contract id returned');

        // 4) Confirmed — persist broker contract + session bookkeeping.
        const expiryIso = buy.purchase_time
            ? addSeconds(new Date(buy.purchase_time).toISOString(), session.duration_seconds)
            : addSeconds(new Date().toISOString(), session.duration_seconds);
        await supabase.from('trade_intents').update({ status: 'confirmed', broker_contract_id: buy.contract_id, resolved_at: new Date().toISOString() }).eq('id', intent.id);
        await supabase.from('broker_contracts').insert({
            user_id: session.user_id,
            session_id: session.id,
            intent_id: intent.id,
            loginid: session.loginid,
            broker_contract_id: buy.contract_id,
            symbol: session.symbol,
            contract_type: session.contract_type,
            stake: buy.buy_price ?? stake,
            payout: buy.payout ?? proposal.payout,
            purchase_time: buy.purchase_time ? new Date(buy.purchase_time).toISOString() : new Date().toISOString(),
            expiry_time: expiryIso,
            status: 'open',
        });
        await supabase
            .from('bot_sessions')
            .update({
                status: 'waiting_contract',
                current_stake: stake,
                next_check_at: expiryIso,
                last_error: null,
                updated_at: new Date().toISOString(),
            })
            .eq('id', session.id);
        return { bought: true, contract_id: buy.contract_id, stake };
    } catch (error) {
        if (error.purchaseAuthorization) {
            // This is a definitive local cancellation, never an unknown broker order.
            await supabase.from('trade_intents')
                .update({ status: 'cancelled', resolved_at: new Date().toISOString() })
                .eq('id', intent.id).eq('status', 'in_flight');
            const reason = error.purchaseAuthorization === 'expired' ? 'subscription_inactive'
                : error.purchaseAuthorization === 'unavailable' ? 'purchase_authorization_unavailable'
                : 'authorization_changed_before_buy';
            await supabase.from('bot_sessions').update({ status: 'suspended', stop_reason: reason, last_error: reason })
                .eq('id', session.id).eq('generation', preflight.generation)
                .in('status', ['running', 'scheduled', 'waiting_contract']);
            return { bought: false, reason };
        }
        const timedOut = error.timeout === true || /timed out/i.test(String(error.message || ''));
        if (timedOut) {
            // Outcome unknown: block new buys for this session, reconcile via broker evidence.
            await supabase.from('trade_intents').update({ status: 'unknown' }).eq('id', intent.id);
            await enqueueTask(supabase, `reconcile_intent:${intent.id}`, session.id, 60, { intent_id: intent.id });
            await supabase
                .from('bot_sessions')
                .update({ status: 'waiting_contract', last_error: 'BUY_OUTCOME_UNKNOWN', next_check_at: new Date(Date.now() + 60000).toISOString(), updated_at: new Date().toISOString() })
                .eq('id', session.id);
            await logIncident(supabase, 'buy_outcome_unknown', 'warning', `Buy response lost for intent ${intent.id}`, { session_id: session.id, intent_id: intent.id });
            return { bought: false, reason: 'unknown_outcome' };
        }
        // Definitive broker rejection: resolve intent, schedule controlled retry.
        await supabase.from('trade_intents').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', intent.id);
        await supabase
            .from('bot_sessions')
            .update({ last_error: String(error.message || 'buy rejected').slice(0, 300), next_check_at: new Date(Date.now() + 60000).toISOString(), updated_at: new Date().toISOString() })
            .eq('id', session.id);
        return { bought: false, reason: 'broker_rejected', detail: String(error.message).slice(0, 200) };
    }
};

// ---------------------------------------------------------------------
// Intent reconciliation (unknown outcomes)
// ---------------------------------------------------------------------
const reconcileIntent = async (supabase, intent, session, creds) => {
    if (!creds) {
        await enqueueTask(supabase, `reconcile_intent:${intent.id}`, session.id, 120, { intent_id: intent.id });
        return;
    }
    try {
        const openList = await deriv.listRecentOpenContracts(creds);
        const createdWindowMs = 30 * 60 * 1000;
        const match = (openList || []).find(
            c =>
                c.symbol === intent.symbol &&
                Math.abs(Number(c.stake || 0) - Number(intent.stake || 0)) < 0.01 &&
                (!c.purchase_time || Date.now() - c.purchase_time < createdWindowMs)
        );
        if (match) {
            await supabase.from('trade_intents').update({ status: 'confirmed', broker_contract_id: match.contract_id, resolved_at: new Date().toISOString() }).eq('id', intent.id);
            await supabase.from('broker_contracts').insert({
                user_id: intent.user_id,
                session_id: session.id,
                intent_id: intent.id,
                loginid: intent.loginid,
                broker_contract_id: match.contract_id,
                symbol: match.symbol,
                contract_type: match.contract_type,
                stake: match.stake,
                payout: match.payout,
                purchase_time: match.purchase_time ? new Date(match.purchase_time).toISOString() : new Date().toISOString(),
                expiry_time: match.expiry_time ? new Date(match.expiry_time).toISOString() : null,
                status: 'open',
            });
            await supabase
                .from('bot_sessions')
                .update({
                    status: 'waiting_contract',
                    next_check_at: match.expiry_time ? new Date(match.expiry_time).toISOString() : addSeconds(new Date().toISOString(), session.duration_seconds),
                    last_error: null,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', session.id);
            await logIncident(supabase, 'unknown_outcome_resolved', 'info', `Intent ${intent.id} reconciled to contract ${match.contract_id}`, { session_id: session.id });
            return;
        }
        // Not found yet — keep blocking new purchases for this session and retry
        // a bounded number of times; never assume rejection after one look.
        const attempts = (intent.params?.reconcile_attempts || 0) + 1;
        if (attempts >= 5) {
            await supabase.from('trade_intents').update({ status: 'unknown', params: { ...intent.params, reconcile_attempts: attempts, unresolved: true } }).eq('id', intent.id);
            await suspendSession(supabase, session, 'unresolved_purchase_outcome_requires_review');
            await logIncident(supabase, 'unresolved_purchase_outcome', 'critical', `Intent ${intent.id} unresolved after repeated reconciliation`, { session_id: session.id, intent_id: intent.id });
            return;
        }
        await supabase.from('trade_intents').update({ params: { ...intent.params, reconcile_attempts: attempts } }).eq('id', intent.id);
        await enqueueTask(supabase, `reconcile_intent:${intent.id}`, session.id, 90, { intent_id: intent.id });
    } catch (error) {
        await enqueueTask(supabase, `reconcile_intent:${intent.id}`, session.id, 120, { intent_id: intent.id });
    }
};

// ---------------------------------------------------------------------
// Per-session processing
// ---------------------------------------------------------------------
const processSession = async (supabase, session, settings) => {
    const outcome = { session_id: session.id, actions: [] };

    const fence = await checkStopsAndEntitlement(supabase, session, settings);
    const fresh = fence.fresh || {};
    const statusNow = fresh.status || session.status;
    if (['stopped', 'completed'].includes(statusNow)) {
        outcome.actions.push('already_stopped');
        return outcome;
    }
    if (fence.stopRequested) {
        // Stop requested: reconcile outstanding contracts only; never buy.
        const creds = await getCredsForSession(supabase, session);
        const stillOpen = await reconcileOpenContracts(supabase, { ...session, status: 'stop_requested' }, creds);
        if (stillOpen && ['client_access_pause', 'client_access_revoke'].includes(fresh.stop_reason)) {
            await supabase.from('bot_sessions').update({ next_check_at: new Date(Date.now() + 60_000).toISOString() })
                .eq('id', session.id).eq('status', 'stop_requested');
            outcome.actions.push('stop_waiting_settlement');
            return outcome;
        }
        await supabase
            .from('bot_sessions')
            .update({ status: 'stopped', stopped_at: new Date().toISOString(), stop_reason: fresh.stop_reason || 'manual_stop', updated_at: new Date().toISOString() })
            .eq('id', session.id);
        outcome.actions.push('stop_finalized');
        return outcome;
    }
    if (!fence.profileApproved || !fence.subscriptionActive) {
        const creds = await getCredsForSession(supabase, session);
        await reconcileOpenContracts(supabase, session, creds);
        await suspendSession(supabase, session, 'subscription_inactive');
        outcome.actions.push('suspended:subscription');
        return outcome;
    }
    if (!fence.tradingEnabled || fence.epochChanged) {
        const creds = await getCredsForSession(supabase, session);
        await reconcileOpenContracts(supabase, session, creds);
        await suspendSession(supabase, session, 'trading_disabled_by_admin');
        outcome.actions.push('suspended:trading_permission');
        return outcome;
    }

    const creds = await getCredsForSession(supabase, session);

    // 1) Reconcile any open contracts to settlement.
    const anyOpen = await reconcileOpenContracts(supabase, session, creds);
    if (anyOpen) {
        outcome.actions.push('open_contract_watched');
        return outcome;
    }

    // 2) Session still active → consider the next eligible purchase.
    if (['running', 'scheduled'].includes(statusNow)) {
        const result = await buyNext(supabase, session, creds, settings);
        outcome.actions.push(result.bought ? `bought:${result.contract_id}` : `skip:${result.reason}`);
        if (result.detail) outcome.detail = result.detail;
        return outcome;
    }
    if (statusNow === 'waiting_contract') {
        // Contracts settled above; if none open and no active intent, resume buying.
        const { data: activeIntent } = await supabase
            .from('trade_intents')
            .select('id,status')
            .eq('session_id', session.id)
            .in('status', ['pending', 'in_flight', 'unknown'])
            .maybeSingle();
        if (!activeIntent) {
            await supabase.from('bot_sessions').update({ status: 'running', updated_at: new Date().toISOString() }).eq('id', session.id);
            const result = await buyNext(supabase, { ...session, status: 'running' }, creds, settings);
            outcome.actions.push(result.bought ? `bought:${result.contract_id}` : `skip:${result.reason}`);
        } else {
            await reconcileIntent(supabase, activeIntent, session, creds);
            outcome.actions.push('intent_reconciled');
        }
        return outcome;
    }
    outcome.actions.push(`noop:${statusNow}`);
    return outcome;
};

// ---------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------
module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }

    const supabase = serviceClient();
    const authorized = await hasMonitorAuth(req, supabase);
    if (!authorized) return sendJson(res, 401, { error: 'Monitor authentication required' });

    const started = Date.now();
    const summary = { sessions_processed: 0, tasks_processed: 0, results: [], errors: [] };

    try {
        // Maintenance: expire subscriptions/codes (protected ops re-check anyway).
        await supabase.rpc('fn_expire_subscriptions');

        const settings = await getEntitlement(supabase);

        // 1) Due sessions.
        const { data: dueSessions } = await supabase.rpc('fn_claim_due_sessions', {
            p_limit: SESSION_BATCH,
            p_worker: WORKER,
        });
        for (const session of dueSessions || []) {
            try {
                const result = await processSession(supabase, session, settings);
                summary.results.push(result);
                summary.sessions_processed += 1;
            } catch (error) {
                summary.errors.push({ session_id: session.id, error: String(error.message || error).slice(0, 200) });
                await supabase
                    .from('bot_sessions')
                    .update({ next_check_at: new Date(Date.now() + 60000).toISOString(), last_error: String(error.message || error).slice(0, 300) })
                    .eq('id', session.id);
                await enqueueTask(supabase, `session_retry:${session.id}:${Date.now()}`, session.id, 60, {});
            }
        }

        // 2) Reconciliation tasks.
        const { data: tasks } = await supabase.rpc('fn_claim_reconciliation_tasks', {
            p_limit: TASK_BATCH,
            p_worker: WORKER,
        });
        for (const task of tasks || []) {
            summary.tasks_processed += 1;
            try {
                const payload = task.payload || {};
                if (task.task_key.startsWith('reconcile_intent:')) {
                    const { data: intent } = await supabase.from('trade_intents').select('*').eq('id', payload.intent_id || task.task_key.split(':')[1]).maybeSingle();
                    if (!intent || ['confirmed', 'rejected', 'cancelled', 'expired'].includes(intent.status)) {
                        await completeTask(supabase, task.id, 'done');
                        continue;
                    }
                    const { data: session } = await supabase.from('bot_sessions').select('*').eq('id', intent.session_id).maybeSingle();
                    const creds = session ? await getCredsForSession(supabase, session) : null;
                    if (!session) {
                        await completeTask(supabase, task.id, 'abandoned', 'session missing');
                        continue;
                    }
                    await reconcileIntent(supabase, intent, session, creds);
                    await completeTask(supabase, task.id, 'done');
                } else if (task.task_key.startsWith('settle_check:')) {
                    const { data: contractRow } = await supabase.from('broker_contracts').select('*').eq('id', payload.contract_row_id || task.task_key.split(':')[1]).maybeSingle();
                    if (!contractRow || contractRow.status !== 'open') {
                        await completeTask(supabase, task.id, 'done');
                        continue;
                    }
                    const { data: session } = contractRow.session_id
                        ? await supabase.from('bot_sessions').select('*').eq('id', contractRow.session_id).maybeSingle()
                        : { data: null };
                    const creds = await getCredsForSession(supabase, session || contractRow);
                    if (!creds) {
                        await failTask(supabase, task, 'no credentials', 120);
                        continue;
                    }
                    const status = await deriv.getContractStatus(creds, contractRow.broker_contract_id);
                    await settleContract(supabase, contractRow, status, session);
                    await completeTask(supabase, task.id, 'done');
                } else {
                    await completeTask(supabase, task.id, 'done');
                }
            } catch (error) {
                await failTask(supabase, task, error.message || error, 90);
                summary.errors.push({ task: task.task_key, error: String(error.message || error).slice(0, 200) });
            }
        }

        summary.duration_ms = Date.now() - started;
        return sendJson(res, 200, summary);
    } catch (error) {
        summary.duration_ms = Date.now() - started;
        summary.fatal = String(error.message || error).slice(0, 300);
        await logIncident(supabase, 'monitor_fatal', 'critical', String(error.message || error).slice(0, 300), {});
        return sendJson(res, 500, summary);
    }
};

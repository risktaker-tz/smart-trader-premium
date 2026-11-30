import { createClient } from '@supabase/supabase-js';
import { SupabaseRangeStore } from '../../api/_premium_handlers/_range_store.js';
import { startSession, EngineError, type EngineDeps, type StartCommand } from '../../src/lib/range-trader/engine';
import type { RangeStore } from '../../src/lib/range-trader/store';
import type { Env } from './index';
import { WorkerDerivBroker } from './range-do';
import { decryptToken } from './crypto';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type StartInput = {
    name?: string;
    deriv_connection_id?: string;
    strategy?: Partial<StartCommand['strategy']>;
    layers?: StartCommand['layers'];
};

const sanitizeStrategy = (raw: StartInput['strategy']): StartCommand['strategy'] => ({
    duration_value: Math.max(1, Math.round(Number(raw && raw.duration_value) || 15)),
    duration_unit: raw?.duration_unit && ['s', 'm', 'h', 'd'].includes(raw.duration_unit) ? raw.duration_unit : 'm',
    grid_seconds: Math.max(15 * 60, Math.round(Number(raw && raw.grid_seconds) || 900)),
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

const fail = (status: number, error: string) => Response.json({ error }, { status });

export const runRangeCommand = async (
    env: Env,
    userId: string,
    command: StartInput & { op?: string; session_id?: string }
): Promise<Response> => {
    const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
    });

    const stop = async (sessionId: string) => supabase.rpc('fn_range_worker_request_stop', {
        p_session_id: sessionId,
        p_user_id: userId,
    });

    if (command.op === 'stop') {
        if (typeof command.session_id !== 'string' || !UUID.test(command.session_id)) {
            return fail(400, 'Invalid session id');
        }
        const { data, error } = await stop(command.session_id);
        if (error) return fail(503, 'Range stop is temporarily unavailable');
        return Response.json(data);
    }

    if (typeof command.deriv_connection_id !== 'string' || !UUID.test(command.deriv_connection_id)) {
        return fail(400, 'A valid Deriv Demo connection is required');
    }
    const layers = Array.isArray(command.layers) ? command.layers.slice(0, 8) : [];
    if (!layers.length || layers.some(layer => !layer || !layer.symbol || !layer.contract_type ||
        (layer.direction !== 'call' && layer.direction !== 'put'))) {
        return fail(400, 'At least one valid Range Trader layer is required');
    }

    const store = new SupabaseRangeStore(supabase) as RangeStore;
    const entitlement = await store.getEntitlement(userId);
    if (!entitlement.subscription_active || !entitlement.trading_enabled) {
        return fail(403, 'Premium membership and trading permission are required');
    }
    if (!entitlement.global_new_buys_enabled || !entitlement.autonomous_enabled || !entitlement.deriv_token_valid) {
        return fail(403, 'Range Trader is paused or the Deriv connection needs authorization');
    }

    const { data: connection, error: connectionError } = await supabase
        .from('deriv_connections')
        .select('id,loginid,is_virtual,currency,encrypted_token,token_iv,token_tag')
        .eq('id', command.deriv_connection_id)
        .eq('user_id', userId)
        .eq('status', 'active')
        .maybeSingle();
    if (connectionError) return fail(503, 'Deriv connection lookup unavailable');
    if (!connection || connection.is_virtual !== true) return fail(403, 'An active Demo connection is required');

    const token = decryptToken(
        connection.encrypted_token, connection.token_iv, connection.token_tag,
        env.PREMIUM_ENCRYPTION_KEY || env.COPY_TRADING_ENCRYPTION_KEY, env.SUPABASE_SERVICE_ROLE_KEY
    );
    const broker = new WorkerDerivBroker({ token, loginid: connection.loginid }, {
        DERIV_REST_BASE_URL: env.DERIV_REST_BASE_URL || 'https://api.derivws.com',
        APP_ID: env.APP_ID,
    });
    const identity = await broker.identity().catch(() => null);
    if (!identity || identity.loginid !== connection.loginid || identity.is_virtual !== true) {
        return fail(401, 'Reconnect the Deriv Demo account and try again');
    }

    const sessionId = crypto.randomUUID();
    const stopPreflight = await stop(sessionId);
    if (stopPreflight.error || stopPreflight.data?.stopped !== false) {
        return fail(503, 'Range start requires the staging stop procedure to be available');
    }
    const deps: EngineDeps = {
        store, broker, clock: { nowMs: () => Date.now() },
        onBoundaryToleranceMs: Number(env.RANGE_BOUNDARY_TOLERANCE_MS || 2000),
        executionLatencyMs: Number(env.RANGE_EXECUTION_LATENCY_MS || 700),
        alignmentToleranceMs: Number(env.RANGE_ALIGNMENT_TOLERANCE_MS || 5000),
        reconcilePollMs: 20000,
    };

    try {
        const session = await startSession(deps, {
            session_id: sessionId, name: String(command.name || 'Range session').slice(0, 80),
            user_id: userId, strategy: sanitizeStrategy(command.strategy), account_kind: 'practice',
            deriv_connection_id: connection.id, loginid: connection.loginid, is_virtual: true,
            currency: connection.currency || identity.currency, layers,
        });
        const stub = env.RANGE_COORDINATOR.get(env.RANGE_COORDINATOR.idFromName(sessionId));
        const response = await stub.fetch(new Request(`https://do/range/${sessionId}/arm`, { method: 'POST' }));
        if (!response.ok) throw new Error('Coordinator could not arm the session');
        return Response.json({ session });
    } catch (error) {
        if (error instanceof EngineError) return fail(400, error.message);
        const rollback = await stop(sessionId).catch(() => null);
        if (!rollback || rollback.error) return fail(503, 'Range start failed and stop status could not be confirmed');
        return fail(503, 'Range start failed. No session was confirmed as armed.');
    }
};

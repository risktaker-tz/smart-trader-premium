import { consumeRateLimit, getUserFromRequest, serviceClient } from '../../api/_premium_handlers/_prem.js';
import { settlementActivity, type SettlementRecord } from './settlement-activity';

const strategies = { signal: 'signal_lab_rise_fall', trading: 'rise_fall_settlement' } as const;
const reply = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

export async function handleSettlementActivity(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return reply({ error: 'Origin not allowed.' }, 403);
    if (request.method !== 'GET') return reply({ error: 'Method not allowed.' }, 405);
    const auth = { headers: {
        authorization: request.headers.get('Authorization') ?? '',
        'x-forwarded-for': request.headers.get('CF-Connecting-IP') ?? 'unknown',
    } };
    const user = await getUserFromRequest(auth);
    if (!user) return reply({ error: 'Authentication required.' }, 401);
    const loginid = url.searchParams.get('loginid') ?? '';
    const lab = url.searchParams.get('lab');
    const variant = url.searchParams.get('variant');
    if (!/^[A-Za-z0-9]{6,20}$/.test(loginid) || (lab !== 'signal' && lab !== 'trading') ||
        (lab === 'trading' && variant !== 'standard' && variant !== 'gold')) {
        return reply({ error: 'Invalid account or lab.' }, 400);
    }
    if (!consumeRateLimit(auth, 'premium:settlement-activity:' + user.id, 45, 60_000).allowed) {
        return reply({ error: 'Too many requests.' }, 429);
    }

    const client = serviceClient();
    const { data: active, error: membershipError } = await client.rpc('fn_has_active_subscription', { p_user_id: user.id });
    if (membershipError) return reply({ error: 'Premium access could not be verified.' }, 503);
    if (active !== true) return reply({ error: 'Active Premium membership required.' }, 403);
    const strategy = strategies[lab];
    let query = client.from('trade_settlements')
        .select('id,session_id,profit,settled_at,broker_contracts!inner(stake,status,symbol,contract_type,bot_sessions!inner(strategy_key,status,stop_reason,scheduled_entry,currency,cumulative_pl,take_profit,stop_loss,max_trades,trade_count))')
        .eq('user_id', user.id).eq('loginid', loginid)
        .eq('broker_contracts.bot_sessions.user_id', user.id)
        .eq('broker_contracts.bot_sessions.loginid', loginid)
        .eq('broker_contracts.bot_sessions.strategy_key', strategy)
        .in('broker_contracts.status', ['settled', 'sold']);
    if (lab === 'trading') {
        query = variant === 'gold'
            ? query.eq('broker_contracts.bot_sessions.strategy_config->>goldRiseFall', 'true')
            : query.or('strategy_config->>goldRiseFall.is.null,strategy_config->>goldRiseFall.neq.true', { referencedTable: 'broker_contracts.bot_sessions' });
    }

    const { data, error } = await query.order('settled_at', { ascending: false }).order('id', { ascending: false }).limit(40);
    if (error) return reply({ error: 'Recent settlements could not be loaded.' }, 503);
    const rows = (data ?? []) as unknown as SettlementRecord[];
    if (!rows.length) return reply({ settlements: [] });
    const ids = [...new Set(rows.map(row => row.session_id))];
    const [open, intents] = await Promise.all([
        client.from('broker_contracts').select('session_id,purchase_time')
            .eq('user_id', user.id).eq('loginid', loginid).eq('status', 'open').in('session_id', ids),
        client.from('trade_intents').select('session_id,status')
            .eq('user_id', user.id).eq('loginid', loginid).in('status', ['in_flight', 'unknown']).in('session_id', ids),
    ]);
    if (open.error || intents.error) return reply({ error: 'Recent settlement actions could not be verified.' }, 503);
    return reply({ settlements: settlementActivity(rows, open.data ?? [], intents.data ?? [], { tradingLab: lab === 'trading' }) });
}

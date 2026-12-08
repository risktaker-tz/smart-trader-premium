import { consumeRateLimit, getUserFromRequest, serviceClient } from '../../api/_premium_handlers/_prem.js';
import { getSignalLabContracts } from '../../api/_premium_handlers/_signal_lab_market_catalog.js';
import { durationSeconds, SIGNAL_LAB_MIN_SECONDS } from '../../api/_premium_handlers/_signal_lab_schedule.js';
import { normalizeSignalLabSettings } from '../../api/_premium_handlers/_signal_lab_settings.js';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ok = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});
const fail = (error: string, status: number) => ok({ error }, status);
const STRATEGY = 'signal_lab_rise_fall';
const LOGIN_ID = /^[A-Za-z0-9]{6,20}$/;
const ACTIVE_LAYER = ['ready', 'running', 'waiting_contract'];

async function confirmArm(namespace: DurableObjectNamespace, id: string, userId: string) {
    try {
        const stub = namespace.get(namespace.idFromName(id));
        const armed = await stub.fetch('https://signal-lab.internal/command', {
            method: 'POST', body: JSON.stringify({ id, action: 'arm' }),
        });
        if (!armed.ok) return false;
        const marker = await serviceClient().from('premium_signal_lab_layers')
            .update({ armed_at: new Date().toISOString() }).eq('session_id', id).eq('user_id', userId).is('armed_at', null);
        return !marker.error;
    } catch { return false; }
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
    const stream = request.body?.getReader();
    if (!stream) throw new RangeError('A request body is required.');
    const decoder = new TextDecoder();
    let text = '', length = 0, completed = false;
    try {
        for (;;) {
            const { done, value } = await stream.read();
            if (done) { completed = true; break; }
            length += value.length;
            if (length > 16_384) throw new RangeError('Request body is too large.');
            text += decoder.decode(value, { stream: true });
        }
        const body = JSON.parse(text + decoder.decode());
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RangeError('Invalid request.');
        return body;
    } finally {
        if (!completed) await stream.cancel().catch(() => undefined);
        stream.releaseLock();
    }
}

export async function handleSignalLabRuns(request: Request, namespace: DurableObjectNamespace): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return fail('Origin not allowed.', 403);
    if (!['GET', 'POST'].includes(request.method)) return fail('Method not allowed.', 405);
    const req = { headers: {
        authorization: request.headers.get('Authorization') ?? '',
        'x-forwarded-for': request.headers.get('CF-Connecting-IP') ?? 'unknown',
    } };
    const user = await getUserFromRequest(req, { allowInactiveMembership: true });
    if (!user) return fail('Authentication required.', 401);
    if (!consumeRateLimit(req, 'premium:signal-lab-runs:' + user.id + ':' + request.method, 100, 60_000).allowed) {
        return fail('Too many requests.', 429);
    }
    const client = serviceClient();
    if (request.method === 'GET') {
        const membership = await client.rpc('fn_has_active_subscription', { p_user_id: user.id });
        if (membership.error) return fail('Premium access could not be verified.', 503);
        if (membership.data !== true) return fail('Active Premium membership required.', 403);
        if (url.searchParams.get('view') === 'live') {
            const beforeTime = url.searchParams.get('before_time');
            const beforeId = url.searchParams.get('before_id');
            const cursorTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
            if ((beforeTime === null) !== (beforeId === null) ||
                (beforeTime !== null && (!cursorTimestamp.test(beforeTime) || !Number.isFinite(Date.parse(beforeTime)))) ||
                (beforeId !== null && !UUID.test(beforeId))) return fail('Invalid live trades page.', 400);
            const { data, error } = await client.rpc('fn_premium_signal_lab_live_page', {
                p_user_id: user.id, p_before_time: beforeTime, p_before_id: beforeId,
            });
            return !error && data ? ok(data) : fail('Could not load your live trades.', 503);
        }
        const signalId = url.searchParams.get('signal_id');
        const page = Number(url.searchParams.get('page') ?? 0);
        if ((signalId && !UUID.test(signalId)) || !Number.isInteger(page) || page < 0 || page > 10_000) return fail('Invalid signal or page.', 400);
        const groupQuery = client.from('premium_signal_lab_groups')
            .select('id,signal_id,connection_id,trade_limit,take_profit,stop_loss,stop_reason,created_at,independent_limits')
            .eq('user_id', user.id);
        if (signalId) groupQuery.eq('signal_id', signalId).order('independent_limits', { ascending: true });
        const { data: foundGroups, error } = await groupQuery.order('created_at', { ascending: false })
            .order('id', { ascending: false }).range(page * 20, (page + 1) * 20);
        if (error) return fail('Could not load your Signal Lab runs.', 503);
        const groups = foundGroups ?? [];
        if (!groups.length) return ok({ groups: [], layers: [], has_more: false });
        const groupIds = groups.slice(0, 20).map(row => row.id);
        const layersResult = await client.from('premium_signal_lab_layers')
            .select('session_id,group_id,signal_revision,request_id,armed_at,bot_sessions!inner(id,loginid,is_virtual,symbol,contract_type,status,scheduled_entry,trade_count,cumulative_pl,stop_reason,last_error,currency,duration_seconds)')
            .eq('user_id', user.id).eq('bot_sessions.user_id', user.id).eq('bot_sessions.strategy_key', STRATEGY)
            .in('group_id', groupIds).order('created_at', { ascending: false }).limit(500);
        if (layersResult.error) return fail('Could not load your Signal Lab layers.', 503);
        const layers = layersResult.data ?? [];
        const ids = layers.map(row => row.session_id);
        const result = ids.length ? await client.from('broker_contracts')
            .select('session_id,expiry_time,purchase_time,stake').eq('user_id', user.id)
            .eq('status', 'open').in('session_id', ids) : { data: [], error: null };
        if (result.error) return fail('Could not load open contracts.', 503);
        const positions = new Map((result.data ?? []).map(row => [row.session_id, row]));
        return ok({ groups: groups.slice(0, 20), layers: layers.map(row => ({
            session_id: row.session_id, group_id: row.group_id, signal_revision: row.signal_revision,
            request_id: row.request_id, arm_confirmed: Boolean(row.armed_at),
            session: row.bot_sessions, open_contract: positions.get(row.session_id) ?? null,
        })), has_more: groups.length > 20 });
    }
    let input;
    try { input = await readBody(request); } catch { return fail('Invalid request.', 400); }
    const uuid = (name: string) => typeof input[name] === 'string' && UUID.test(input[name] as string);
    if (input.action === 'dismiss_outcome') {
        if (!uuid('id')) return fail('Invalid layer.', 400);
        const result = await client.rpc('fn_premium_signal_lab_dismiss_outcome', {
            p_user_id: user.id, p_session_id: input.id,
        });
        if (result.error) return fail('Could not remove this outcome.', 503);
        return result.data === true ? ok({ dismissed: true }) : fail('Outcome not found or no longer ended.', 404);
    }
    if (input.action === 'resale_quote' || input.action === 'resale_sell') {
        const sell = input.action === 'resale_sell';
        if (!uuid('id') || !uuid('contract_id') ||
            typeof input.account_loginid !== 'string' || !LOGIN_ID.test(input.account_loginid) ||
            (sell && (!uuid('offer_id') || typeof input.price !== 'number' || !Number.isFinite(input.price) ||
                input.price <= 0 || input.price > 1e10))) {
            return fail('Invalid resale request.', 400);
        }
        const owned = await client.from('premium_signal_lab_layers')
            .select('session_id,bot_sessions!inner(loginid)').eq('session_id', input.id)
            .eq('user_id', user.id).eq('bot_sessions.user_id', user.id)
            .eq('bot_sessions.strategy_key', STRATEGY).maybeSingle();
        if (owned.error) return fail('Could not verify the Signal Lab layer.', 503);
        if (!owned.data) return fail('Signal Lab layer not found.', 404);
        const session = owned.data.bot_sessions as unknown as { loginid: string };
        if (session.loginid !== input.account_loginid) {
            return fail('Select the Deriv account originally used for this layer.', 409);
        }
        const position = await client.from('broker_contracts').select('id').eq('id', input.contract_id)
            .eq('session_id', owned.data.session_id).eq('user_id', user.id).eq('loginid', session.loginid)
            .eq('status', 'open').maybeSingle();
        if (position.error) return fail('Could not verify the open contract.', 503);
        if (!position.data) return fail('This contract is no longer open.', 409);
        try {
            const stub = namespace.get(namespace.idFromName(owned.data.session_id));
            const result = await stub.fetch('https://signal-lab.internal/command', {
                method: 'POST',
                body: JSON.stringify({ id: owned.data.session_id, action: sell ? 'sell' : 'quote',
                    contract: position.data.id, ...(sell ? { offer: input.offer_id, price: input.price } : {}) }),
            });
            const data = await result.json() as {
                quote?: { sell_price?: number } | null; offer_id?: string; sold?: boolean;
            };
            if (result.ok && !sell) {
                if (data.quote === null) return ok({ quote: null });
                const price = data.quote?.sell_price;
                if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) {
                    return fail('Deriv resale offer is temporarily unavailable.', 502);
                }
                return ok({ quote: { sell_price: price },
                    ...(data.offer_id && UUID.test(data.offer_id) ? { offer_id: data.offer_id } : {}) });
            }
            return ok(data, result.status);
        } catch {
            return fail(sell ? 'Sale could not be confirmed. Check its status before trying again.'
                : 'Deriv resale offer is temporarily unavailable.', 502);
        }
    }
    if (input.action === 'stop') {
        if (!uuid('id')) return fail('Invalid layer.', 400);
        const { data: layer, error } = await client.from('premium_signal_lab_layers').select('session_id')
            .eq('session_id', input.id).eq('user_id', user.id).maybeSingle();
        if (error) return fail('Could not verify the layer.', 503);
        if (!layer) return fail('Layer not found.', 404);
        const result = await client.rpc('fn_request_stop', {
            p_session_id: layer.session_id, p_actor: 'signal_lab', p_reason: 'manual_stop', p_fencing_user: user.id,
        });
        return !result.error && result.data?.success ? ok({ stopped: true }) : fail('Could not confirm Stop.', 503);
    }
    if (['start', 'arm_saved'].includes(input.action as string)) {
        const { data, error } = await client.rpc('fn_is_trading_enabled', { p_user_id: user.id });
        if (error) return fail('Trading permission could not be verified.', 503);
        if (data !== true) return fail('Active Premium trading permission is required.', 403);
    }
    if (input.action === 'arm_saved') {
        if (!uuid('id') || (input.connection_id !== undefined && !uuid('connection_id')) ||
            (input.account_loginid !== undefined && (typeof input.account_loginid !== 'string' || !LOGIN_ID.test(input.account_loginid)))) {
            return fail('Invalid layer or selected account.', 400);
        }
        if (['removed', 'banned'].includes(user.premiumMembershipStatus)) return fail('Active Premium membership required.', 403);
        const { data: layer, error } = await client.from('premium_signal_lab_layers')
            .select('session_id,armed_at,bot_sessions!inner(status,loginid,deriv_connection_id)').eq('session_id', input.id)
            .eq('user_id', user.id).eq('bot_sessions.user_id', user.id).eq('bot_sessions.strategy_key', STRATEGY).maybeSingle();
        if (error) return fail('Could not verify the layer.', 503);
        if (!layer) return fail('Layer not found.', 404);
        const session = layer.bot_sessions as unknown as { status: string; loginid: string; deriv_connection_id: string };
        if ((input.account_loginid !== undefined && input.account_loginid !== session.loginid) ||
            (input.connection_id !== undefined && input.connection_id !== session.deriv_connection_id)) {
            return fail('Select the same linked Deriv account used for this layer.', 409);
        }
        if (input.account_loginid !== undefined || input.connection_id !== undefined) {
            const linked = await client.from('deriv_connections').select('id').eq('id', session.deriv_connection_id)
                .eq('user_id', user.id).eq('loginid', session.loginid).eq('status', 'active').is('revoked_at', null).maybeSingle();
            if (linked.error) return fail('Could not verify the selected Deriv account.', 503);
            if (!linked.data) return fail('Link the selected Deriv account in Premium before resuming this layer.', 409);
        }
        if (!ACTIVE_LAYER.includes(session.status)) return fail('This layer is no longer active.', 409);
        if (layer.armed_at) return ok({ id: layer.session_id, armed: true });
        return await confirmArm(namespace, layer.session_id, user.id)
            ? ok({ id: layer.session_id, armed: true }, 202) : fail('The saved layer was not confirmed. You can retry this layer.', 503);
    }
    if (input.action !== 'start' || !['signal_id', 'connection_id', 'request_id'].every(uuid) ||
        typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 1 ||
        (input.direction !== 'CALL' && input.direction !== 'PUT') ||
        (input.mode !== 'synchronized' && input.mode !== 'force_sync') || typeof input.add_layer !== 'boolean') {
        return fail('Invalid Start request.', 400);
    }
    if (['removed', 'banned'].includes(user.premiumMembershipStatus)) return fail('Active Premium membership required.', 403);
    // Older persisted envelopes do not gain new timing on retry.
    const forceLayerTiming = input.force_sync_layer_timing === true;
    if (input.force_sync_layer_timing !== undefined &&
        (!forceLayerTiming || input.mode !== 'force_sync' || input.add_layer !== true)) {
        return fail('Invalid Force Sync layer settings.', 400);
    }
    const independentLimits = input.independent_layer_limits === true;
    if (input.independent_layer_limits !== undefined && (!independentLimits || input.add_layer !== true ||
        (input.mode === 'force_sync' && !forceLayerTiming))) {
        return fail('Invalid independent layer settings.', 400);
    }
    const hasDuration = input.duration_value !== undefined || input.duration_unit !== undefined;
    if (input.account_loginid !== undefined &&
        (typeof input.account_loginid !== 'string' || !LOGIN_ID.test(input.account_loginid))) {
        return fail('Select a valid linked Deriv account.', 400);
    }
    if (hasDuration) {
        try {
            const seconds = durationSeconds(input.duration_value, input.duration_unit);
            if (seconds < SIGNAL_LAB_MIN_SECONDS) return fail('Signal Lab purchases require at least 5 minutes.', 400);
        } catch { return fail('Select a valid Signal Lab purchase duration.', 400); }
    }
    let settings;
    try { settings = normalizeSignalLabSettings(input.settings); } catch {
        return fail('Check your trade settings before starting.', 400);
    }
    const account = client.from('deriv_connections').select('id').eq('id', input.connection_id)
        .eq('user_id', user.id).eq('status', 'active').is('revoked_at', null);
    if (typeof input.account_loginid === 'string') account.eq('loginid', input.account_loginid);
    const link = await account.maybeSingle();
    if (link.error) return fail('Could not verify the selected Deriv account.', 503);
    if (!link.data) return fail('Link the selected Deriv account in Premium before starting.', 409);

    // A saved Start can retry arming even if the catalog is temporarily unavailable
    // or the published card revision has since changed; SQL still matches the entire input.
    const existing = await client.from('premium_signal_lab_layers').select('session_id')
        .eq('user_id', user.id).eq('request_id', input.request_id).maybeSingle();
    if (existing.error) return fail('Could not verify Start. Retry the same request.', 503);
    if (!existing.data) {
        const signal = await client.from('premium_signal_lab_signals')
            .select('market_symbol,duration_value,duration_unit,closes_at').eq('id', input.signal_id)
            .eq('revision', input.revision).maybeSingle();
        if (signal.error) return fail('The signal could not be verified.', 503);
        if (!signal.data) return fail('The admin updated the signal. Review it again before starting.', 409);
        if (!(Date.parse(signal.data.closes_at) > Date.now())) return fail('Signal enrollment is closed.', 409);
        const value = hasDuration ? input.duration_value as number : signal.data.duration_value;
        const unit = hasDuration ? input.duration_unit as string : signal.data.duration_unit;
        try {
            if (durationSeconds(value, unit) < SIGNAL_LAB_MIN_SECONDS)
                return fail('Signal Lab purchases require at least 5 minutes.', 400);
            const { families } = await getSignalLabContracts(signal.data.market_symbol, { allowRecentVerifiedFallback: true });
            const ranges = families.find((family: { contract_type: string }) => family.contract_type === input.direction)?.duration_ranges ?? [];
            if (!ranges.some((range: { duration_unit: string; min: number; max: number }) =>
                range.duration_unit === unit && range.min <= value && value <= range.max)) {
                return fail('Deriv does not support this duration for the selected market and direction.', 400);
            }
        } catch {
            // This request did not reach enrollment. Do not mislabel it as a
            // saved or uncertain Start; a dropped response after enrollment is different.
            return ok({
                error: 'Deriv could not verify this duration right now. No new run was scheduled.',
                code: 'duration_verification_unavailable',
            }, 503);
        }
    }
    const { data, error } = await client.rpc('fn_enroll_premium_signal_lab', {
        p_user_id: user.id, p_signal_id: input.signal_id, p_signal_revision: input.revision, p_request_id: input.request_id,
        p_connection_id: input.connection_id, p_direction: input.direction,
        p_mode: independentLimits
            ? forceLayerTiming ? 'force_sync_independent_layer' : 'synchronized_independent_layer'
            : forceLayerTiming ? 'force_sync_layer_v2' : input.mode,
        p_add_layer: input.add_layer, p_settings: settings,
        p_duration_value: hasDuration ? input.duration_value : null,
        p_duration_unit: hasDuration ? input.duration_unit : null,
        p_account_loginid: input.account_loginid ?? null,
    });
    if (error?.code === '42501') return fail('Active Premium membership required.', 403);
    if (error?.code === '40001') return fail('The admin updated the signal. Review it again before starting.', 409);
    if (error?.code === '55000') return fail('This enrollment or layer is no longer available. Refresh the signal and check your settings.', 409);
    if (error?.code === '22023') return fail('Check your linked account and Start settings.', 400);
    if (error || !data?.id) return fail('Could not confirm Start. Retry the same request.', 503);
    if (!await confirmArm(namespace, data.id, user.id)) return fail('Layer saved but not confirmed armed. Retry the same request.', 503);
    return ok({ id: data.id, group_id: data.group_id, armed: true }, 202);
}

/**
 * Worker-side premium API dispatch.
 *
 * Cloudflare-native phase: the flagship Range Trader + identity are served
 * natively here; actions not yet ported from the Vercel handler modules
 * return a structured 501 with `ported: false` so the cutover checklist can
 * verify route-by-route (see docs/PORTABILITY_GAP_MATRIX.md). The dispatch
 * contract mirrors api/premium/[action].js.
 */
import type { Env } from './index';

const jsonResponse = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });

export const handlePremiumApi = async (
    request: Request,
    env: Env,
    action: string,
    url: URL
): Promise<Response> => {
    if (request.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: {
                'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
                'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
                'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey',
            },
        });
    }

    if (action === 'healthz') {
        return jsonResponse({ ok: true, runtime: 'cloudflare-worker', time: new Date().toISOString() });
    }

    if (action === 'range') {
        // Range commands run through the per-session coordinator so alarm
        // ownership stays consistent (no double pumps from two runtimes).
        const authHeader = request.headers.get('Authorization') || '';
        if (!authHeader.startsWith('Bearer ')) return jsonResponse({ error: 'Authentication required' }, 401);
        const token = authHeader.slice(7);
        const supabaseHeaders = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
        try {
            const authRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
                headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
            });
            const user = (await authRes.json()) as { id?: string; email?: string };
            if (!authRes.ok || !user?.id) return jsonResponse({ error: 'Authentication required' }, 401);

            const entitlement = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/fn_has_active_subscription`, {
                method: 'POST',
                headers: supabaseHeaders,
                body: JSON.stringify({ p_user_id: user.id }),
            });
            if (!entitlement.ok) return jsonResponse({ error: 'Premium entitlement check unavailable' }, 503);
            if ((await entitlement.json()) !== true) return jsonResponse({ error: 'Premium access required' }, 403);

            if (request.method === 'GET' && url.searchParams.get('op') === 'sessions') {
                const res = await fetch(
                    `${env.SUPABASE_URL}/rest/v1/range_sessions?select=*&user_id=eq.${user.id}&order=created_at.desc&limit=20`,
                    { headers: supabaseHeaders }
                );
                if (!res.ok) return jsonResponse({ error: 'Range sessions unavailable' }, 503);
                const sessions = (await res.json()) as Array<Record<string, unknown>>;
                return jsonResponse({ sessions: (sessions || []).map((s) => ({ session: s, layers: [], open_contracts: [] })), server_time: new Date().toISOString(), note: 'layers/open contracts resolve through the session coordinator' });
            }

            const body = (await request.json().catch(() => ({}))) as { op?: string; session_id?: string };
            if (request.method === 'POST' && (body.op === 'pump' || body.op === 'start' || body.op === 'stop')) {
                if (body.op === 'start') return jsonResponse({ error: 'Range start is pending Cloudflare migration', ported: false }, 501);
                if (typeof body.session_id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.session_id)) {
                    return jsonResponse({ error: 'Valid session ID required' }, 400);
                }
                const params = new URLSearchParams({ select: 'id', id: `eq.${body.session_id}`, user_id: `eq.${user.id}`, limit: '1' });
                const sessionRes = await fetch(`${env.SUPABASE_URL}/rest/v1/range_sessions?${params}`, { headers: supabaseHeaders });
                if (!sessionRes.ok) return jsonResponse({ error: 'Range sessions unavailable' }, 503);
                const sessions = (await sessionRes.json()) as Array<{ id: string }>;
                if (sessions.length !== 1) return jsonResponse({ error: 'Session not found' }, 404);
                if (body.op === 'stop') {
                    const stopRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/fn_range_user_request_stop`, {
                        method: 'POST',
                        headers: supabaseHeaders,
                        body: JSON.stringify({ p_session_id: body.session_id, p_user_id: user.id }),
                    });
                    if (!stopRes.ok) return jsonResponse({ error: 'Range session could not be stopped' }, 503);
                    return jsonResponse(await stopRes.json());
                }

                const stub = env.RANGE_COORDINATOR.get(env.RANGE_COORDINATOR.idFromName(body.session_id));
                return stub.fetch(new Request(`https://do/range/${body.session_id}`, { method: 'POST' }));
            }
            return jsonResponse({ error: 'Unknown range op on worker' }, 400);
        } catch (error) {
            return jsonResponse({ error: String((error as Error)?.message || error) }, 500);
        }
    }

    // Not yet ported actions — the Vercel path remains authoritative for them
    // until their cutover rows in PORTABILITY_GAP_MATRIX.md flip to done.
    return jsonResponse(
        {
            error: `Action '${action}' is not yet served by the Cloudflare-native worker`,
            ported: false,
            cutoverStatus: 'pending — served by the Vercel premium path until migration completes',
        },
        501
    );
};

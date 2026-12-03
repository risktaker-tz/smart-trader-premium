/**
 * Worker-side premium API dispatch.
 *
 * The Worker serves shared Premium endpoints and the Range coordinator bridge.
 * Actions not yet ported from the Vercel handler modules
 * return a structured 501 with `ported: false` so the cutover checklist can
 * verify route-by-route (see docs/PORTABILITY_GAP_MATRIX.md). The dispatch
 * contract mirrors api/premium/[action].js.
 */
import contacts from '../../api/_premium_handlers/contacts.js';
import config from '../../api/_premium_handlers/config.js';
import connections from '../../api/_premium_handlers/connections.js';
import posts from '../../api/_premium_handlers/posts.js';
import me from '../../api/_premium_handlers/me.js';
import type { Env } from './index';
import { runRangeCommand } from './range-commands';

type HandlerRequest = {
    method: string;
    url: string;
    headers: Record<string, string | undefined>;
    [Symbol.asyncIterator](): AsyncGenerator<Uint8Array>;
};
type HandlerResponse = {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(body?: string): void;
};
type PremiumHandler = (request: HandlerRequest, response: HandlerResponse) => Promise<unknown>;

const runPremiumHandler = async (handler: PremiumHandler, request: Request, url: URL): Promise<Response> => {
    const headers = new Headers();
    let response: Response | undefined;
    const reply: HandlerResponse = {
        statusCode: 200,
        setHeader(name, value) {
            headers.set(name, value);
        },
        end(body) {
            response ??= new Response(body ?? null, { status: this.statusCode, headers });
        },
    };

    await handler({
        method: request.method,
        url: url.href,
        async *[Symbol.asyncIterator]() {
            const reader = request.body?.getReader();
            if (!reader) return;
            try {
                while (true) {
                    const chunk = await reader.read();
                    if (chunk.done) break;
                    yield chunk.value;
                }
            } finally {
                reader.releaseLock();
            }
        },
        headers: {
            origin: request.headers.get('origin') ?? undefined,
            authorization: request.headers.get('authorization') ?? undefined,
            host: url.host,
            // Supply the Cloudflare-managed address to the shared rate limiter.
            'x-forwarded-for': request.headers.get('cf-connecting-ip') ?? undefined,
        },
    }, reply);

    return response ?? jsonResponse({ error: 'Premium API handler did not respond' }, 500);
};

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
    if (action === 'contacts' || action === 'config') {
        return runPremiumHandler(action === 'contacts' ? contacts : config, request, url);
    }

    if (action === 'posts') {
        return runPremiumHandler(posts, request, url);
    }

    if (action === 'me') {
        return runPremiumHandler(me, request, url);
    }

    if (action === 'connections' && (request.method === 'GET' || request.method === 'OPTIONS')) {
        return runPremiumHandler(connections, request, url);
    }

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
            if (!authRes.ok) return jsonResponse({ error: 'Authentication required' }, 401);
            const user = (await authRes.json()) as { id?: string; email?: string };
            if (!user?.id) return jsonResponse({ error: 'Authentication required' }, 401);

            if (request.method === 'GET' && url.searchParams.get('op') === 'sessions') {
                const res = await fetch(
                    `${env.SUPABASE_URL}/rest/v1/range_sessions?select=*&user_id=eq.${user.id}&order=created_at.desc&limit=20`,
                    { headers: supabaseHeaders }
                );
                const sessions = (await res.json()) as Array<Record<string, unknown>>;
                return jsonResponse({ sessions: (sessions || []).map((s) => ({ session: s, layers: [], open_contracts: [] })), server_time: new Date().toISOString(), note: 'layers/open contracts resolve through the session coordinator' });
            }

            const body = (await request.json().catch(() => null)) as Parameters<typeof runRangeCommand>[2] | null;
            if (!body) return jsonResponse({ error: 'Expected a JSON command' }, 400);
            if (request.method === 'POST' && body.op === 'pump') {
                const sessionId = body.session_id;
                if (!sessionId) return jsonResponse({ processed: 0, note: 'no session id supplied' });
                if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) {
                    return jsonResponse({ error: 'Invalid session id' }, 400);
                }

                const query = new URLSearchParams({ select: 'id', id: `eq.${sessionId}`, user_id: `eq.${user.id}`, limit: '1' });
                const ownedSession = await fetch(`${env.SUPABASE_URL}/rest/v1/range_sessions?${query}`, { headers: supabaseHeaders });
                if (!ownedSession.ok) return jsonResponse({ error: 'Session lookup unavailable' }, 502);
                const sessions = (await ownedSession.json()) as Array<{ id: string }>;
                if (!sessions.length) return jsonResponse({ error: 'Session not found' }, 404);

                const stub = env.RANGE_COORDINATOR.get(env.RANGE_COORDINATOR.idFromName(sessions[0].id));
                const doRes = await stub.fetch(new Request(`https://do/range/${sessions[0].id}`, { method: 'POST' }));
                return jsonResponse(await doRes.json(), doRes.status);
            }

            if (request.method === 'POST' && (body.op === 'start' || body.op === 'stop')) {
                const result = await runRangeCommand(env, user.id, body);
                return jsonResponse(await result.json(), result.status);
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
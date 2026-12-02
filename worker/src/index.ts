/**
 * Smart Traders Premium — Cloudflare Worker entry (Cloudflare-native phase).
 *
 * Topology (MASTER BRIEF §10): this worker is the origin for ALL /premium UI
 * and APIs. The original Smart Traders Vercel project keeps serving every
 * non-Premium path (routed at the Cloudflare zone, not by this worker).
 *
 * - Static assets served through the ASSETS binding with SPA fallback.
 * - /premium/api/* dispatched BEFORE the SPA fallback (run_worker_first) so
 *   no API request can ever receive 200 index.html.
 * - Range Trader autonomous coordination runs in the RangeCoordinator
 *   Durable Object (SQLite + alarms), one DO per session id.
 */

import { RangeCoordinator } from './range-do';
import rangeHandler from '../../api/_premium_handlers/range.js';

export { RangeCoordinator };

export interface Env {
    ASSETS: { fetch: (request: Request) => Promise<Response> };
    RANGE_COORDINATOR: DurableObjectNamespace;
    SUPABASE_URL: string;
    SUPABASE_ANON_KEY: string;
    SUPABASE_SERVICE_ROLE_KEY: string;
    PREMIUM_ENCRYPTION_KEY: string;
    DERIV_REST_BASE_URL: string;
    APP_ID: string;
    RANGE_BOUNDARY_TOLERANCE_MS: string;
    RANGE_EXECUTION_LATENCY_MS: string;
    RANGE_ALIGNMENT_TOLERANCE_MS: string;
    COORDINATOR_SECRET: string;
    RANGE_COORDINATOR_ENABLED?: string;
    PRODUCTION_TRADING_ENABLED?: string;
    LEGACY_MONITOR_ENABLED?: string;
    MONITOR_SECRET?: string;
}

const API_PATH = /^\/premium\/api\/(?:premium\/)?([a-zA-Z-]+)$/;
const PUBLIC_HOSTS = new Set(['dsmarttraders.com', 'www.dsmarttraders.com']);
const ASSET_PATH = /^\/(?:static\/|js\/|assets\/|smartcharts-champion\/|custom-logos\/|(?:service-worker\.js|manifest\.json|preboot\.js|admin-manifest\.json|release\.json)$)/;

const jsonResponse = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        },
    });

export function wakeRangeCoordinator(env: Env, sessionId: string, rescue = false): Promise<Response> {
    const stub = env.RANGE_COORDINATOR.get(env.RANGE_COORDINATOR.idFromName(sessionId));
    return stub.fetch(new Request(`https://do/range/${sessionId}${rescue ? '/rescue' : ''}`, { method: 'POST' }));
}

// Direct execution fallback: when the Durable Object alarm cannot be armed
// (free-tier rows-written quota exhaustion, restart race, namespace error),
// run the due Range work in the Worker itself — no DO storage required. The
// engine's exactly-once intent keys make this safe even if a DO alarm later
// fires for the same events, and the trailing nextRangeEvent call finalizes a
// requested Stop once the drain leaves no pending events (the same gate the
// DO's arm() uses).
const runRangeEventsDirectly = async (sessionId: string): Promise<boolean> => {
    try {
        await rangeHandler.runRangeEvents(sessionId, undefined);
    } finally {
        await rangeHandler.nextRangeEvent(sessionId).catch(() => null);
    }
    return true;
};

export default {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, '') || '/';
        const isPremiumPath = url.pathname === '/premium' || url.pathname.startsWith('/premium/');
        const isPublicHost = PUBLIC_HOSTS.has(url.hostname);
        if (!isPremiumPath) {
            if (isPublicHost) return fetch(request);
            if (path !== '/healthz') return jsonResponse({ error: 'Not found' }, 404);
        }

        if (path === '/premium/healthz' || path === '/healthz') {
            return jsonResponse({
                ok: true,
                runtime: 'cloudflare-worker',
                rangeCoordinatorEnabled: env.RANGE_COORDINATOR_ENABLED === 'true',
                liveRangeTradingEnabled: env.PRODUCTION_TRADING_ENABLED === 'true',
                time: new Date().toISOString(),
            });
        }

        // Range coordinator wake-up (cron sweep / manual) — secret-gated,
        // before the API dispatch so the generic API matcher cannot shadow it.
        if (path.startsWith('/premium/api/range-coordinator/')) {
            if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);
            const secret = request.headers.get('x-coordinator-secret');
            if (!env.COORDINATOR_SECRET || !secret || secret !== env.COORDINATOR_SECRET) {
                return jsonResponse({ error: 'Coordinator secret missing or mismatched' }, 403);
            }
            const sessionId = path.slice('/premium/api/range-coordinator/'.length);
            if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId)) {
                return jsonResponse({ error: 'Invalid session ID' }, 400);
            }
            return wakeRangeCoordinator(env, sessionId);
        }

        // API dispatch before SPA fallback.
        const apiMatch = API_PATH.exec(path);
        if (apiMatch) {
            const action = apiMatch[1];
            try {
                const { handlePremiumApi } = await import('./api-dispatch');
                const endpoint = path === '/premium/api/admin' ? 'admin-login' : action;
                return await handlePremiumApi(request, endpoint, url, {
                    enabled: env.RANGE_COORDINATOR_ENABLED === 'true',
                    arm: (sessionId: string) => {
                        if (env.RANGE_COORDINATOR_ENABLED !== 'true') return Promise.resolve(false);
                        const handoff = (async () => {
                            try {
                                const response = await wakeRangeCoordinator(env, sessionId);
                                if (response.ok) return true;
                                console.error('Range coordinator rejected an alarm request', response.status);
                            } catch {
                                console.error('Range coordinator alarm request failed');
                            }
                            // The DO alarm is unavailable (tier quota, restart
                            // race): execute the due work directly so durable
                            // work is never stranded until the next cron sweep.
                            return runRangeEventsDirectly(sessionId);
                        })();
                        ctx.waitUntil(handoff);
                        return handoff;
                    },
                }, env.LEGACY_MONITOR_ENABLED === 'true');
            } catch (error) {
                return jsonResponse({ error: String((error as Error)?.message || error) }, 500);
            }
        }

        if (path === '/premium/api' || path.startsWith('/premium/api/')) {
            return jsonResponse({ error: 'Unknown Premium API route' }, 404);
        }

        if (path === '/premium/downloads/ds-logo.svg') return jsonResponse({ error: 'Not found' }, 404);
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return jsonResponse({ error: 'Method not allowed' }, 405);
        }

        // The bundle is stored at the asset binding root; its public URLs
        // retain /premium. SPA deep links load the same entry document.
        const assetUrl = new URL(request.url);
        const relativePath = url.pathname.slice('/premium'.length);
        const isAsset = ASSET_PATH.test(relativePath);
        assetUrl.pathname = isAsset ? relativePath : '/index.html';
        const response = await env.ASSETS.fetch(new Request(assetUrl, request));
        if (isAsset && response.headers.get('Content-Type')?.includes('text/html')) {
            return jsonResponse({ error: 'Asset not found' }, 404);
        }
        return response;
    },

    // Rescue missed handoffs without running a second execution engine.
    async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
        if (env.LEGACY_MONITOR_ENABLED === 'true') {
            ctx.waitUntil((async () => {
                if (!env.MONITOR_SECRET) throw new Error('Trading Lab monitor secret is not configured');
                const { runPremiumHandler } = await import('./node-handler-adapter');
                const request = new Request('https://scheduler/premium/api/premium/monitor', {
                    headers: { 'x-monitor-secret': env.MONITOR_SECRET },
                });
                const response = await runPremiumHandler(request, 'monitor', { enabled: false, arm: async () => false });
                if (!response.ok) throw new Error(`Trading Lab monitor returned HTTP ${response.status}`);
            })());
        }
        if (env.RANGE_COORDINATOR_ENABLED !== 'true') return;

        // Re-arm both overdue alarms and upcoming boundaries so sessions
        // already armed before deployment can use the preparation window.
        const now = new Date().toISOString();
        const horizon = new Date(Date.now() + 345_000).toISOString();
        const params = new URLSearchParams({
            select: 'session_id,due_utc,range_sessions!inner(account_kind)',
            status: 'eq.pending',
            or: `(due_utc.lte.${now},and(kind.in.(entry_due,bridge_due),due_utc.lte.${horizon}))`,
            order: 'due_utc.asc', limit: '100',
        });
        const headers = {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        };
        const stoppingParams = new URLSearchParams({ select: 'id', status: 'eq.stop_requested' });
        const [res, stopping] = await Promise.all([
            fetch(`${env.SUPABASE_URL}/rest/v1/range_events?${params}`, { headers }),
            fetch(`${env.SUPABASE_URL}/rest/v1/range_sessions?${stoppingParams}`, { headers }),
        ]);
        if (!stopping.ok) throw new Error('Range Stop sweep query failed');
        // The joined event query depends on PostgREST resolving the
        // range_events → range_sessions relationship. If that ever fails
        // (schema drift, relationship ambiguity), fall back to a plain event
        // scan plus a session-kind lookup so the recovery layer survives
        // instead of silently dying every cron tick.
        let events: Array<{ session_id: string; due_utc: string; range_sessions: { account_kind: string } }>;
        if (res.ok) {
            events = await res.json() as Array<{ session_id: string; due_utc: string; range_sessions: { account_kind: string } }>;
        } else {
            console.error('Range event sweep joined query failed; falling back', res.status);
            const plainParams = new URLSearchParams({
                select: 'session_id,due_utc',
                status: 'eq.pending',
                or: `(due_utc.lte.${now},and(kind.in.(entry_due,bridge_due),due_utc.lte.${horizon}))`,
                order: 'due_utc.asc', limit: '100',
            });
            const fallback = await fetch(`${env.SUPABASE_URL}/rest/v1/range_events?${plainParams}`, { headers });
            if (!fallback.ok) throw new Error('Range event sweep query failed (joined and plain forms)');
            const raw = await fallback.json() as Array<{ session_id: string; due_utc: string }>;
            const ids = [...new Set(raw.map(item => item.session_id))];
            const kinds = ids.length
                ? await fetch(`${env.SUPABASE_URL}/rest/v1/range_sessions?${
                    new URLSearchParams({ select: 'id,account_kind', id: `in.(${ids.join(',')})` })
                }`, { headers })
                : null;
            const kindRows = kinds && kinds.ok
                ? await kinds.json() as Array<{ id: string; account_kind: string }>
                : [];
            const kindById = new Map(kindRows.map(row => [row.id, row.account_kind]));
            events = raw
                .filter(item => kindById.has(item.session_id))
                .map(item => ({ ...item, range_sessions: { account_kind: kindById.get(item.session_id)! } }));
        }
        const sessionsToWake = events
            .filter(event => event.range_sessions.account_kind === 'practice' ||
                (env.PRODUCTION_TRADING_ENABLED === 'true' && Date.parse(event.due_utc) <= Date.parse(now)))
            .map(event => event.session_id);
        const stoppingSessions = await stopping.json() as Array<{ id: string }>;
        const stoppingIds = new Set(stoppingSessions.map(session => session.id));
        for (const sessionId of new Set([...sessionsToWake, ...stoppingIds])) {
            try {
                const response = await wakeRangeCoordinator(env, sessionId, !stoppingIds.has(sessionId));
                if (!response.ok) {
                    console.error('Range event sweep wake rejected', response.status);
                    ctx.waitUntil(runRangeEventsDirectly(sessionId).catch(() => {
                        console.error('Range direct execution fallback failed');
                    }));
                }
            } catch {
                console.error('Range event sweep wake failed');
                ctx.waitUntil(runRangeEventsDirectly(sessionId).catch(() => {
                    console.error('Range direct execution fallback failed');
                }));
            }
        }
    },
};

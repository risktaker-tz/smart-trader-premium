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
}

const PREMIUM_PATH = '/premium';
const API_PREFIX = `${PREMIUM_PATH}/api`;
const API_PATH = /^\/premium\/api\/(?:premium\/)?([a-zA-Z]+)$/;

const jsonResponse = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        },
    });

export default {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, '') || '/';

        // Health probe for the staging workers.dev domain (never a final domain).
        if (path === '/premium/healthz' || path === '/healthz') {
            return jsonResponse({ ok: true, runtime: 'cloudflare-worker', time: new Date().toISOString() });
        }

        // Range coordinator wake-up (cron sweep / manual) — secret-gated,
        // before the API dispatch so the generic API matcher cannot shadow it.
        if (path.startsWith('/premium/api/range-coordinator/')) {
            const secret = request.headers.get('x-coordinator-secret');
            if (!env.COORDINATOR_SECRET || !secret || secret !== env.COORDINATOR_SECRET) {
                return jsonResponse({ error: 'Coordinator secret missing or mismatched' }, 403);
            }
            const sessionId = path.split('/').pop() || '';
            const stub = env.RANGE_COORDINATOR.get(env.RANGE_COORDINATOR.idFromName(sessionId));
            return stub.fetch(new Request(`https://do/range/${sessionId}`, { method: 'POST' }));
        }

        // API dispatch before SPA fallback.
        const apiMatch = API_PATH.exec(path);
        if (apiMatch) {
            const action = apiMatch[1];
            try {
                const { handlePremiumApi } = await import('./api-dispatch');
                return await handlePremiumApi(request, env, action, url);
            } catch (error) {
                return jsonResponse({ error: String((error as Error)?.message || error) }, 500);
            }
        }

        if (path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)) {
            return jsonResponse({ error: 'Unknown premium API path' }, 404);
        }

        // Rsbuild emits files at the root of dist, with URLs prefixed by /premium.
        if (path === PREMIUM_PATH || path.startsWith(`${PREMIUM_PATH}/`)) {
            url.pathname = url.pathname.slice(PREMIUM_PATH.length) || '/';
            return env.ASSETS.fetch(new Request(url, request));
        }
        return env.ASSETS.fetch(request);
    },

    // Low-frequency supervisory sweep: find active range sessions in Supabase
    // and poke their coordinators. Idempotent; never buys blindly — it runs
    // the same engine state machine with freshness checks.
    async scheduled(_event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
        try {
            const res = await fetch(
                `${env.SUPABASE_URL}/rest/v1/range_sessions?select=id&status=in.("waiting_boundary","preparing_entry","buy_outcome_unknown","open","reconciling","stop_requested")&limit=100`,
                {
                    headers: {
                        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
                        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
                    },
                }
            );
            const sessions = (await res.json()) as Array<{ id: string }>;
            for (const s of sessions || []) {
                const stub = env.RANGE_COORDINATOR.get(env.RANGE_COORDINATOR.idFromName(s.id));
                await stub.fetch(new Request(`https://do/range/${s.id}`, { method: 'POST' })).catch(() => {});
            }
        } catch {
            // Sweeps are best-effort; the per-session DO alarms remain the
            // primary scheduler.
        }
    },
};

/**
 * Worker-side premium API dispatch.
 *
 * Shared handlers retain the existing Premium API contract on Workers.
 * Broker-consuming actions remain gated until their runtime and scheduling are verified.
 */
import { runPremiumHandler, type RangeScheduler } from './node-handler-adapter';

const PORTED_ACTIONS = new Set(['admin', 'claim', 'config', 'connections', 'contacts', 'journal', 'me', 'redeem', 'sessions', 'signals', 'positions', 'posts', 'range', 'deriv-token', 'trading-lab-config', 'user-activity', 'admin-login']);


const jsonResponse = (payload: unknown, status = 200): Response =>
    new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });

export const handlePremiumApi = async (
    request: Request,
    action: string,
    url: URL,
    rangeScheduler: RangeScheduler,
    monitorEnabled: boolean
): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return jsonResponse({ error: 'Origin not allowed' }, 403);

    if (PORTED_ACTIONS.has(action)) return runPremiumHandler(request, action, rangeScheduler);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });

    if (action === 'healthz') {
        return jsonResponse({ ok: true, runtime: 'cloudflare-worker', time: new Date().toISOString() });
    }

    if (action === 'monitor') {
        if (!monitorEnabled) return jsonResponse({ error: 'Autonomous Trading Lab monitor is paused' }, 503);
        return runPremiumHandler(request, action, rangeScheduler);
    }

    return jsonResponse({ error: 'Unknown Premium API action' }, 404);
};

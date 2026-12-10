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
 */

import { handleRiseFall } from './rise-fall-api';
import { handleSignalLabRuns } from './signal-lab-runs-api';
import { handleSettlementActivity } from './settlement-activity-api';
import { handleTradingJournal } from './trading-journal-api';

export { RiseFallSession, SignalLabSession } from './rise-fall-session';

export interface Env {
    RISE_FALL_SESSIONS?: DurableObjectNamespace;
    SIGNAL_LAB_SESSIONS?: DurableObjectNamespace;
    ASSETS: { fetch: (request: Request) => Promise<Response> };
    SUPABASE_URL: string;
    SUPABASE_ANON_KEY: string;
    SUPABASE_SERVICE_ROLE_KEY: string;
    PREMIUM_ENCRYPTION_KEY: string;
    DERIV_REST_BASE_URL: string;
    APP_ID: string;
    LEGACY_MONITOR_ENABLED?: string;
    MONITOR_SECRET?: string;
}

const API_PATH = /^\/premium\/api\/(?:premium\/)?([a-zA-Z-]+)$/;
const PUBLIC_HOSTS = new Set(['dsmarttraders.com', 'www.dsmarttraders.com']);
const ASSET_PATH = /^\/(?:static\/|js\/|assets\/|smartcharts-champion\/|custom-logos\/|(?:service-worker\.js|offline\.html|manifest\.json|preboot\.js|admin-install\.js|admin-manifest\.json|release\.json)$)/;

const ADMIN_INSTALL_PATH = '/premium/adminTZ/install';
const ADMIN_MANIFEST_PATH = '/premium/admin-manifest.json';
const ADMIN_ICON_PATH = '/premium/custom-logos/premium-admin-192.png';
const ADMIN_SHELL_PATH = /^\/premium\/(?:adminTZ|admin_tz)(?:\/(?:bots_management|statics))?$/i;

const adminNoStore = (response: Response) => {
    const copy = new Response(response.body, response);
    copy.headers.set('Cache-Control', 'no-store');
    return copy;
};

const securePremiumDocument = (response: Response, authCallback = false) => {
    const isHtml = response.headers.get('Content-Type')?.toLowerCase().includes('text/html');
    if (!isHtml) return response;
    const secured = new Response(response.body, response);
    secured.headers.set('X-Content-Type-Options', 'nosniff');
    secured.headers.set('X-Frame-Options', 'SAMEORIGIN');
    secured.headers.set('Referrer-Policy', authCallback ? 'no-referrer' : 'strict-origin-when-cross-origin');
    if (authCallback) secured.headers.set('Cache-Control', 'no-store');
    return secured;
};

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
    async fetch(request: Request, env: Env, context?: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, '') || '/';
        // Deriv reads the HTML head at the exact backup host root (not /premium/).
        if (url.hostname === 'smart-traders-premium.zachariafx.workers.dev' && url.pathname === '/' &&
            (request.method === 'GET' || request.method === 'HEAD')) {
            return securePremiumDocument(new Response(request.method === 'HEAD' ? null : [
                '<!doctype html><html lang="en"><head><meta charset="utf-8">',
                '<meta name="deriv-site-verification" content="cda36da350beec640865ef1585a9893a39d8fe0544accae95efee61301142d69">',
                '<title>Smart Traders Premium</title></head><body>',
                '<a href="https://dsmarttraders.com/premium/">Open Smart Traders Premium</a></body></html>',
            ].join(''), {
                headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
                    'X-Robots-Tag': 'noindex' },
            }));
        }
        const isPremiumPath = url.pathname === '/premium' || url.pathname.startsWith('/premium/');
        const isPublicHost = PUBLIC_HOSTS.has(url.hostname);
        if (!isPremiumPath) {
            if (isPublicHost) return fetch(request);
            if (path !== '/healthz') return jsonResponse({ error: 'Not found' }, 404);
        }

        // /premium (without the slash) is outside the manifest and SW scope.
        if (url.pathname === '/premium' && (request.method === 'GET' || request.method === 'HEAD')) {
            url.pathname = '/premium/';
            return Response.redirect(url.href, 307);
        }

        // The existing install URL is intentional; keep its identity and
        // send only launcher traffic to the in-app Home/auth gate. The public
        // Premium root and explicit marketing navigation stay public.
        if (url.pathname === '/premium/' && url.searchParams.get('source') === 'premium-launcher' &&
            (request.method === 'GET' || request.method === 'HEAD')) {
            url.pathname = '/premium/home';
            url.searchParams.delete('source');
            url.hash = 'home';
            return Response.redirect(url.href, 307);
        }

        if (path === '/premium/healthz' || path === '/healthz') {
            return jsonResponse({
                ok: true,
                runtime: 'cloudflare-worker',
                time: new Date().toISOString(),
            });
        }

        if (path === '/premium/api/premium/rise-fall' && env.RISE_FALL_SESSIONS) {
            try {
                return await handleRiseFall(request, env.RISE_FALL_SESSIONS);
            } catch {
                return jsonResponse({ error: 'Rise/Fall request could not be verified.' }, 503);
            }
        }

        if (path === '/premium/api/premium/signal-lab-runs') {
            if (!env.SIGNAL_LAB_SESSIONS) return jsonResponse({ error: 'Signal Lab is unavailable.' }, 503);
            try {
                return await handleSignalLabRuns(request, env.SIGNAL_LAB_SESSIONS);
            } catch {
                return jsonResponse({ error: 'Signal Lab request could not be verified.' }, 503);
            }
        }

        if (path === '/premium/api/premium/settlement-activity') {
            try {
                return await handleSettlementActivity(request);
            } catch {
                return jsonResponse({ error: 'Recent settlements could not be loaded.' }, 503);
            }
        }

        if (path === '/premium/api/premium/trading-journal') {
            try {
                return await handleTradingJournal(request);
            } catch {
                return jsonResponse({ error: 'Could not load your journal history.' }, 503);
            }
        }

        // API dispatch before SPA fallback.
        const apiMatch = API_PATH.exec(path);
        if (apiMatch) {
            const action = apiMatch[1];
            try {
                const { handlePremiumApi } = await import('./api-dispatch');
                const endpoint = path === '/premium/api/admin' ? 'admin-login' : action;
                return await handlePremiumApi(request, endpoint, url, { enabled: false, arm: async () => false },
                    env.LEGACY_MONITOR_ENABLED === 'true', endpoint === 'signal-lab' && context ? work => context.waitUntil(work) : undefined);
            } catch {
                return jsonResponse({ error: 'The Premium request could not be completed.' }, 500);
            }
        }

        if (path === '/premium/api' || path.startsWith('/premium/api/')) {
            return jsonResponse({ error: 'Unknown Premium API route' }, 404);
        }

        if (path === '/premium/downloads/ds-logo.svg') return jsonResponse({ error: 'Not found' }, 404);
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return jsonResponse({ error: 'Method not allowed' }, 405);
        }

        if (path === '/premium/admin-install.html') {
            url.pathname = ADMIN_INSTALL_PATH;
            return Response.redirect(url.href, 307);
        }
        if (path === ADMIN_INSTALL_PATH) {
            url.pathname = '/admin-install.html';
            url.search = '';
            const installer = await env.ASSETS.fetch(new Request(url, request));
            return securePremiumDocument(adminNoStore(installer));
        }

        // The bundle is stored at the asset binding root; its public URLs
        // retain /premium. SPA deep links load the same entry document.
        const assetUrl = new URL(request.url);
        const relativePath = url.pathname.slice('/premium'.length);
        const isAsset = ASSET_PATH.test(relativePath);
        assetUrl.pathname = isAsset ? relativePath : '/index.html';
        const response = await env.ASSETS.fetch(new Request(assetUrl, request));
        if (isAsset && relativePath !== '/offline.html' && response.headers.get('Content-Type')?.includes('text/html')) {
            return jsonResponse({ error: 'Asset not found' }, 404);
        }
        if (relativePath === '/admin-manifest.json') return adminNoStore(response);
        if (ADMIN_SHELL_PATH.test(path) && response.headers.get('Content-Type')?.includes('text/html')) {
            const manifest = new HTMLRewriter()
                .on('link[rel="manifest"]', { element: el => { el.setAttribute('href', ADMIN_MANIFEST_PATH); } })
                .on('link[rel="icon"]', { element: el => { el.setAttribute('href', ADMIN_ICON_PATH); } })
                .on('link[rel="apple-touch-icon"]', { element: el => { el.setAttribute('href', ADMIN_ICON_PATH); } });
            return securePremiumDocument(adminNoStore(manifest.transform(response)));
        }
        return securePremiumDocument(response, /^\/premium\/callback$/i.test(path));
    },
};

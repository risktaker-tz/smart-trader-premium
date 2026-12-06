import dispatch from '../../api/premium/[action].js';
import adminLogin from '../../api/admin.js';
import derivToken from '../../api/deriv-token.js';
import tradingLabConfig from '../../api/trading-lab-config.js';
import userActivity from '../../api/user-activity.js';
import signalLab from '../../api/_premium_handlers/signal-lab.js';

const directHandlers = new Map([
    ['admin-login', adminLogin],
    ['deriv-token', derivToken],
    ['trading-lab-config', tradingLabConfig],
    ['user-activity', userActivity],
    ['signal-lab', signalLab],
]);

export interface RangeScheduler {
    enabled: boolean;
    arm(sessionId: string): Promise<boolean>;
}

export async function runPremiumHandler(request: Request, action: string, rangeScheduler: RangeScheduler,
    signalCatalogBackground?: (work: Promise<unknown>) => void): Promise<Response> {
    const url = new URL(request.url);
    const requestHeaders = Object.fromEntries(request.headers);
    requestHeaders.host = url.host;
    // The Worker obtains the client address from Cloudflare, never from a
    // supplied forwarding chain or a legacy hosting-provider header.
    delete requestHeaders['x-vercel-forwarded-for'];
    requestHeaders['x-forwarded-for'] = request.headers.get('CF-Connecting-IP') ?? 'unknown';

    const legacyRequest = {
        method: request.method,
        rangeScheduler,
        signalCatalogBackground,
        url: url.pathname + url.search,
        headers: requestHeaders,
        query: { ...Object.fromEntries(url.searchParams), action },
        async *[Symbol.asyncIterator]() {
            const reader = request.body?.getReader();
            if (!reader) return;
            let done = false;
            try {
                while (!done) {
                    const chunk = await reader.read();
                    done = chunk.done;
                    if (chunk.value) yield chunk.value;
                }
            } finally {
                if (!done) await reader.cancel().catch(() => undefined);
                reader.releaseLock();
            }
        },
    };

    const headers = new Headers();
    let responseBody: string | null = null;
    const legacyResponse = {
        statusCode: 200,
        setHeader: (name: string, value: string) => headers.set(name, value),
        end: (body?: string) => { responseBody = body ?? null; },
    };
    const handler = directHandlers.get(action) ?? dispatch;
    await handler(legacyRequest, legacyResponse);
    return new Response(responseBody, { status: legacyResponse.statusCode, headers });
}

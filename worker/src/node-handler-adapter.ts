import dispatch from '../../api/premium/[action].js';

export interface RangeScheduler {
    enabled: boolean;
    arm(sessionId: string): void;
}

export async function runPremiumHandler(request: Request, action: string, rangeScheduler: RangeScheduler): Promise<Response> {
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
    await dispatch(legacyRequest, legacyResponse);
    return new Response(responseBody, { status: legacyResponse.statusCode, headers });
}

const TOKEN_ENDPOINT = 'https://auth.deriv.com/oauth2/token';
const { consumeRateLimit, isOriginAllowed, readJsonBody, sendJson } = require('./_security');
const ALLOWED_CLIENT_IDS = new Set(['33Iv4avyjrjcCHpv0zWZi', process.env.APP_ID].filter(Boolean));
const MAX_BODY_BYTES = 16 * 1024;
const OAUTH_CODE_PATTERN = /^[A-Za-z0-9._~-]{10,2048}$/;
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

module.exports = async (request, response) => {
    const requestOrigin = request.headers.origin;
    const requestHost = request.headers.host;
    const originAllowed = isOriginAllowed(requestOrigin, requestHost);

    if (requestOrigin && originAllowed) {
        response.setHeader('Access-Control-Allow-Origin', requestOrigin);
        response.setHeader('Vary', 'Origin');
    }

    if (request.method === 'OPTIONS') {
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Max-Age', '600');
        response.statusCode = originAllowed ? 204 : 403;
        response.end();
        return;
    }

    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
    }

    if (requestOrigin && !originAllowed) {
        sendJson(response, 403, { error: 'Unsupported request origin' });
        return;
    }

    const rate = consumeRateLimit(request, 'deriv-token', 12, 5 * 60 * 1000);
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        sendJson(response, 429, { error: 'Too many token exchange attempts. Please wait and try again.' });
        return;
    }

    try {
        const parsedBody = await readJsonBody(request, MAX_BODY_BYTES);

        const { code, code_verifier, redirect_uri, client_id } = parsedBody;

        if (!code || !code_verifier || !redirect_uri || !client_id) {
            sendJson(response, 400, { error: 'Missing OAuth token exchange fields' });
            return;
        }

        const normalizedClientId = String(client_id).trim();
        const normalizedCode = String(code).trim();
        const normalizedVerifier = String(code_verifier).trim();
        const normalizedRedirectUri = String(redirect_uri).trim();

        if (!ALLOWED_CLIENT_IDS.has(normalizedClientId)) {
            sendJson(response, 403, { error: 'Unsupported Deriv client_id' });
            return;
        }

        if (!OAUTH_CODE_PATTERN.test(normalizedCode)) {
            sendJson(response, 400, { error: 'Invalid OAuth code' });
            return;
        }

        if (!PKCE_VERIFIER_PATTERN.test(normalizedVerifier)) {
            sendJson(response, 400, { error: 'Invalid code_verifier' });
            return;
        }

        let parsedRedirect;
        try {
            parsedRedirect = new URL(normalizedRedirectUri);
        } catch {
            sendJson(response, 400, { error: 'Invalid redirect_uri' });
            return;
        }

        // Premium base path (/premium/callback) and legacy root /callback both allowed.
        const premiumCallbackPath = `${process.env.PREMIUM_BASE_PATH || '/premium'}/callback`;
        if (parsedRedirect.pathname !== premiumCallbackPath && parsedRedirect.pathname !== '/callback') {
            sendJson(response, 403, { error: 'Unsupported redirect_uri' });
            return;
        }

        if (!isOriginAllowed(parsedRedirect.origin, requestHost)) {
            sendJson(response, 403, { error: 'Unsupported redirect_uri' });
            return;
        }

        const form = new URLSearchParams();
        form.set('grant_type', 'authorization_code');
        form.set('client_id', normalizedClientId);
        form.set('code', normalizedCode);
        form.set('code_verifier', normalizedVerifier);
        form.set('redirect_uri', normalizedRedirectUri);

        const derivResponse = await fetch(TOKEN_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString(),
        });

        const payload = await derivResponse.json().catch(() => ({}));

        if (!derivResponse.ok) {
            sendJson(response, derivResponse.status, {
                error: payload.error || 'Deriv token exchange failed',
            });
            return;
        }

        sendJson(response, 200, payload);
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 500;
        sendJson(response, statusCode, {
            error: statusCode >= 500 ? 'Token exchange failed' : error.message,
        });
    }
};

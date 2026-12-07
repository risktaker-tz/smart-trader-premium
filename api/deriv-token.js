const { createHash } = require('node:crypto');
const TOKEN_ENDPOINT = 'https://auth.deriv.com/oauth2/token';
const { consumeRateLimit, isOriginAllowed, readJsonBody, sendJson } = require('./_security');
const { getUserFromRequest, serviceClient } = require('./_premium_handlers/_prem');
const { listVerifiedDerivAccounts, checkDerivIdentity, identityError } = require('./_premium_handlers/_deriv_identity');
const ALLOWED_CLIENT_IDS = new Set([process.env.APP_ID?.trim() || '3558zVCzEQFe4ptsXiUHR']);
const MAX_BODY_BYTES = 16 * 1024;
const OAUTH_CODE_PATTERN = /^[A-Za-z0-9._~-]{10,2048}$/;
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

module.exports = async (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store');
    const requestOrigin = request.headers.origin;
    const requestHost = request.headers.host;
    const originAllowed = isOriginAllowed(requestOrigin, requestHost);

    if (requestOrigin && originAllowed) {
        response.setHeader('Access-Control-Allow-Origin', requestOrigin);
        response.setHeader('Vary', 'Origin');
    }

    if (request.method === 'OPTIONS') {
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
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

        const premiumCallbackPath = `${process.env.PREMIUM_BASE_PATH || '/premium'}/callback`;
        if (normalizedRedirectUri !== `${parsedRedirect.origin}${premiumCallbackPath}`) {
            sendJson(response, 403, { error: 'Unsupported redirect_uri' });
            return;
        }

        if (!isOriginAllowed(parsedRedirect.origin, requestHost)) {
            sendJson(response, 403, { error: 'Unsupported redirect_uri' });
            return;
        }

        const user = await getUserFromRequest(request);
        if (!user || user.premiumMembershipStatus !== 'approved' || !(user.email_confirmed_at || user.confirmed_at)) {
            return sendJson(response, 403, { error: 'Sign in to your approved Premium membership first' });
        }
        const supabase = serviceClient();
        const { data: entitled, error: entitlementError } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
        if (entitlementError) return sendJson(response, 503, { error: 'Premium access could not be verified' });
        if (entitled !== true) {
            const { data: link } = await supabase.from('premium_deriv_identity').select('suspended_at')
                .eq('user_id', user.id).maybeSingle();
            if (link?.suspended_at) {
                const denied = identityError({ code: 'DERIV_IDENTITY_SUSPENDED', attempts: 4 });
                return sendJson(response, denied.status, denied.body);
            }
            return sendJson(response, 403, { error: 'Active Premium membership is required' });
        }

        const changeMode = parsedBody.member_relink === true;
        const state = parsedBody.change_state;
        const hash = value => createHash('sha256').update(value).digest('hex');
        if (changeMode && (typeof state !== 'string' || !/^prchg_[A-Za-z0-9_-]{43}$/.test(state))) {
            return sendJson(response, 400, { error: 'Invalid account-change state' });
        }
        if (!changeMode && state !== undefined) return sendJson(response, 400, { error: 'Invalid account-change mode' });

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
            signal: AbortSignal.timeout(8000),
        });

        const payload = await derivResponse.json().catch(() => ({}));

        if (!derivResponse.ok) {
            sendJson(response, derivResponse.status, {
                error: payload.error || 'Deriv token exchange failed',
            });
            return;
        }

        // No Deriv token is released to the browser until the account set and
        // membership binding have both been verified on the server.
        const accounts = await listVerifiedDerivAccounts(payload.access_token, normalizedClientId);
        if (changeMode) {
            const { data: proved, error } = await supabase.rpc('fn_premium_prove_deriv_change', {
                p_user_id: user.id,
                p_state_digest: hash(state),
                p_verifier_digest: hash(normalizedVerifier),
                p_ids: accounts.map(account => account.account_id),
            });
            if (error) return sendJson(response, 503, { error: 'Could not record account verification.' });
            if (!proved) return sendJson(response, 409, { error: 'The account could not be verified for this request. Try again from the Members Area.' });
            return sendJson(response, 200, { verified_for_review: true });
        }
        const decision = await checkDerivIdentity(supabase, user.id, accounts, normalizedCode);
        if (decision.code !== 'DERIV_IDENTITY_MATCHED') {
            const denied = identityError(decision);
            return sendJson(response, denied.status, denied.body);
        }
        const approvedAccounts = accounts.filter(account => decision.account_ids?.includes(account.account_id));
        if (!approvedAccounts.length) return sendJson(response, 503, { error: 'Premium could not verify the linked Deriv account' });
        sendJson(response, 200, {
            access_token: payload.access_token, scope: payload.scope, expires_in: payload.expires_in, accounts: approvedAccounts,
        });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 500;
        sendJson(response, statusCode, {
            error: statusCode >= 500 ? 'Token exchange failed' : error.message,
        });
    }
};

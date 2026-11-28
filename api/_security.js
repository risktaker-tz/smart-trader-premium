const DERIV_REST_BASE_URL = 'https://api.derivws.com';
const DERIV_APP_ID = process.env.APP_ID || '33Iv4avyjrjcCHpv0zWZi';
const TOKEN_PATTERN = /^[A-Za-z0-9._~-]{10,4096}$/;
const DERIV_LOGINID_PATTERN = /^[A-Z0-9]{2,32}$/;
const rateBuckets = new Map();

const getClientAddress = request =>
    String(
        request?.headers?.['x-vercel-forwarded-for'] ||
            request?.headers?.['x-forwarded-for'] ||
            request?.socket?.remoteAddress ||
            'unknown'
    )
        .split(',')[0]
        .trim()
        .slice(0, 128);

const isOriginAllowed = (requestOrigin, requestHost) => {
    if (!requestOrigin) return true;
    try {
        const origin = new URL(requestOrigin);
        const host = String(requestHost || '')
            .split(':')[0]
            .toLowerCase();
        const hostname = origin.hostname.toLowerCase();
        const isLocal = ['localhost', '127.0.0.1'].includes(hostname);
        if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && isLocal)) {
            return false;
        }
        return Boolean(host && hostname === host);
    } catch {
        return false;
    }
};

const sendJson = (response, statusCode, payload) => {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.end(JSON.stringify(payload));
};

const prepareCors = (request, response, methods = 'POST, OPTIONS') => {
    const origin = request.headers.origin;
    const allowed = isOriginAllowed(origin, request.headers.host);
    if (origin && allowed) {
        response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
        response.setHeader('Access-Control-Allow-Methods', methods);
        response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        response.setHeader('Access-Control-Max-Age', '600');
        response.statusCode = allowed ? 204 : 403;
        response.end();
        return { handled: true, allowed };
    }
    return { handled: false, allowed };
};

const readJsonBody = async (request, maximumBytes = 16 * 1024) => {
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += bytes.length;
        if (totalBytes > maximumBytes) {
            const error = new Error('Request body too large');
            error.statusCode = 413;
            throw error;
        }
        chunks.push(bytes);
    }
    try {
        return JSON.parse(Buffer.concat(chunks, totalBytes).toString('utf8') || '{}');
    } catch {
        const error = new Error('Invalid JSON body');
        error.statusCode = 400;
        throw error;
    }
};

const getBearerToken = request => {
    const authorization = String(request.headers.authorization || '');
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const token = match?.[1]?.trim() || '';
    return TOKEN_PATTERN.test(token) ? token : '';
};

const normalizeDerivLoginid = value =>
    String(value || '')
        .trim()
        .toUpperCase();
const isValidDerivLoginid = value => DERIV_LOGINID_PATTERN.test(normalizeDerivLoginid(value));

const consumeRateLimit = (request, scope, maximum, windowMs) => {
    const now = Date.now();
    const key = `${scope}:${getClientAddress(request)}`;
    const existing = rateBuckets.get(key);
    const bucket = !existing || existing.resetAt <= now ? { count: 0, resetAt: now + windowMs } : existing;
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (rateBuckets.size > 2000) {
        for (const [entryKey, entry] of rateBuckets) {
            if (entry.resetAt <= now) rateBuckets.delete(entryKey);
        }
    }
    return {
        allowed: bucket.count <= maximum,
        remaining: Math.max(0, maximum - bucket.count),
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
};

const listDerivAccountsForToken = async token => {
    const response = await fetch(`${DERIV_REST_BASE_URL}/trading/v1/options/accounts`, {
        method: 'GET',
        headers: {
            Authorization: `Bearer ${token}`,
            'Deriv-App-ID': DERIV_APP_ID,
            'Content-Type': 'application/json',
        },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        const upstreamError = Array.isArray(payload?.errors) ? payload.errors[0] : payload?.error;
        const error = new Error(upstreamError?.message || 'Deriv authorization failed');
        error.code = upstreamError?.code || 'DerivAuthorizationFailed';
        error.statusCode = response.status === 401 || response.status === 403 ? response.status : 502;
        throw error;
    }

    const accounts = Array.isArray(payload?.data) ? payload.data : [];
    return accounts
        .map(account => {
            const loginid = normalizeDerivLoginid(account?.account_id);
            const accountType = String(account?.account_type || '').toLowerCase();
            const currency = String(account?.currency || '').trim().toUpperCase();
            if (!isValidDerivLoginid(loginid) || !['demo', 'real'].includes(accountType)) return null;
            if (!/^[A-Z0-9]{2,16}$/.test(currency)) return null;
            return {
                ...account,
                loginid,
                account_type: accountType,
                currency,
                is_virtual: accountType === 'demo' ? 1 : 0,
            };
        })
        .filter(Boolean);
};

const authorizeDerivToken = async (token, expectedLoginid = '') => {
    const accounts = await listDerivAccountsForToken(token);
    const normalizedExpectedLoginid = normalizeDerivLoginid(expectedLoginid);
    const account = normalizedExpectedLoginid
        ? accounts.find(item => item.loginid === normalizedExpectedLoginid)
        : accounts[0];
    if (!account) {
        const error = new Error(
            normalizedExpectedLoginid
                ? 'Deriv token does not match the active account.'
                : 'No Deriv Options account was returned for this token.'
        );
        error.code = normalizedExpectedLoginid ? 'AccountTokenMismatch' : 'OptionsAccountMissing';
        error.statusCode = 403;
        throw error;
    }
    return account;
};

module.exports = {
    authorizeDerivToken,
    consumeRateLimit,
    getBearerToken,
    isValidDerivLoginid,
    isOriginAllowed,
    listDerivAccountsForToken,
    normalizeDerivLoginid,
    prepareCors,
    readJsonBody,
    sendJson,
};

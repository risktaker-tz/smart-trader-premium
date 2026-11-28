/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Mobile Payments (Mobile Services) — Deripay third-party Deriv transactions proxy.
 *
 * Contract: the "Deripay Third-Party Deriv Transactions API" handoff spec.
 * Security rules enforced here (they are part of that contract):
 *   - The Deripay API key and base URL exist ONLY on the backend; the browser
 *     never sees either and must call THIS proxy, never Deripay directly.
 *   - No `Authorization: Bearer ...` is ever sent to Deripay — partner calls
 *     authenticate with `X-API-Key` only. The customer's Deriv bearer token is
 *     used once per connect to authorize the Deripay connection and is never
 *     stored by this service.
 *   - `connection_id` is stored server-side (Supabase, service role) against
 *     the authenticated Deriv login and is NEVER returned to the browser —
 *     transaction records are sanitized before leaving this function.
 *   - No Deriv tokens, verification codes, API keys, connection ids, M-Pesa
 *     callback payloads or raw provider responses are logged.
 *
 * The customer authenticates every request to this proxy with their own Deriv
 * OAuth bearer token (validated against Deriv's REST accounts endpoint), so a
 * customer can only ever reach their own connection.
 */
const { createClient } = require('@supabase/supabase-js');
const {
    consumeRateLimit,
    getBearerToken,
    isOriginAllowed,
    listDerivAccountsForToken,
    normalizeDerivLoginid,
    prepareCors,
    readJsonBody,
    sendJson,
} = require('./_security');

/**
 * Deployment configuration — the three values the Vercel project must configure
 * (DERIPAY_API_URL + DERIPAY_API_KEY + SUPABASE_SERVICE_ROLE_KEY), exactly as
 * the spec's own backend wrapper reads them (`process.env.DERIPAY_API_URL`,
 * `process.env.DERIPAY_API_KEY`). SECURITY AUDIT (SEC-001): no secret literal
 * may ever exist in source — a previous hardcoded fallback for the Deripay API
 * key and the Supabase service-role key was removed. Secrets live ONLY in the
 * Vercel environment; if one is missing the service fails closed with 503 and
 * never guesses. The base URL is issued per partner during onboarding and is
 * therefore environment-configuration only — it is never invented here. All
 * values stay server-side and never reach the browser bundle.
 */
const DERIPAY_API_URL = (process.env.DERIPAY_API_URL || '').replace(/\/+$/, '');
const DERIPAY_API_KEY = process.env.DERIPAY_API_KEY || '';
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://dlqubqbeemtjrqdbrvag.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '';
// The new-platform Deriv OAuth client id the customer authorizes (the same
// application the site logs in with). Legacy numeric app ids are not accepted.
const DERIV_OAUTH_CLIENT_ID = process.env.APP_ID || '33Iv4avyjrjcCHpv0zWZi';

const MAX_BODY_BYTES = 16 * 1024;
const MONITOR_HARD_STOP_MS = 55 * 1000; // stays under the function maxDuration
const DERIPAY_TIMEOUT_MS = 30 * 1000; // spec's own wrapper default

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const PHONE_PATTERN = /^[+0-9][0-9 ()-]{5,19}$/;
const COUNTRY_PATTERN = /^[A-Za-z]{2}$/;
const OPERATOR_PATTERN = /^[a-z0-9_]{2,32}$/;
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9]{10,64}$/;
const OTP_PATTERN = /^[A-Za-z0-9]{3,12}$/; // spec: 3-12 ASCII letters or digits
const LOGINID_PATTERN = /^[A-Za-z0-9]{2,32}$/;

// Per-action rate limiting (per client address, mirroring api/_security.js).
const RATE_LIMITS = {
    status: [90, 5 * 60 * 1000],
    connect: [6, 5 * 60 * 1000],
    disconnect: [10, 5 * 60 * 1000],
    corridors: [30, 5 * 60 * 1000],
    rates: [90, 5 * 60 * 1000],
    balance: [90, 5 * 60 * 1000],
    deposit: [12, 5 * 60 * 1000],
    otp: [20, 5 * 60 * 1000],
    'withdraw-verify': [12, 5 * 60 * 1000],
    'withdraw-resend': [10, 5 * 60 * 1000],
    withdraw: [20, 5 * 60 * 1000],
    transaction: [150, 5 * 60 * 1000],
    transactions: [40, 5 * 60 * 1000],
    'default-phone': [10, 5 * 60 * 1000],
    monitor: [40, 5 * 60 * 1000],
    statistics: [60, 5 * 60 * 1000],
    'statistics-export': [12, 5 * 60 * 1000],
};

// Actions reserved to the admin session. They bypass the customer-facing
// maintenance switch so the partner report stays readable while Mobile
// Services is turned off for site users.
const ADMIN_ONLY_ACTIONS = new Set(['statistics', 'statistics-export']);

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
});

// Fail closed, loudly and once, when the deployment is missing its server-only
// secrets (security audit SEC-001): the function answers 503 for every action
// instead of attempting calls that could never authenticate.
const isDeripayServiceConfigured = () => Boolean(DERIPAY_API_URL && DERIPAY_API_KEY && SUPABASE_SERVICE_ROLE_KEY);

class ActionError extends Error {
    constructor(statusCode, code, message, extra = {}) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.extra = extra;
    }
}

const fail = (statusCode, code, message, extra = {}) => {
    throw new ActionError(statusCode, code, message, extra);
};

const requireDeripayConfig = () => {
    // SEC-001: both partner values are env-only. Failing closed here keeps any
    // future call site honest even if the handler-level guard is bypassed.
    if (!DERIPAY_API_URL || !DERIPAY_API_KEY) {
        // Machine-readable code only — the text stays generic so no
        // deployment/configuration detail ever reaches a site user.
        fail(503, 'MPAY_NOT_CONFIGURED', 'Mobile Services is temporarily unavailable. Please try again later.');
    }
};

/**
 * Single server-side Deripay call site. Attaches only the headers the spec
 * requires — X-API-Key, Accept, Content-Type and (when money-moving) the
 * Idempotency-Key. Never sends a bearer token to Deripay.
 */
const deripayTimeoutSignal = () => {
    try {
        return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(DERIPAY_TIMEOUT_MS)
            : undefined;
    } catch {
        return undefined;
    }
};

/**
 * Performs the upstream call and reads its body. Everything after the managed
 * try/catch stays await-only in THIS function: the repo's babel regenerator
 * transform keeps a completed try region armed, so a SYNCHRONOUS throw raised
 * later in the same function is re-dispatched into this catch clause (this
 * misrouting was reproduced against the repo's babel config; plain Node does
 * not do it). The response/error classification therefore lives in deripay().
 */
const deripayFetch = async (
    path,
    { method = 'GET', body, idempotencyKey, signal, accept = 'application/json' } = {}
) => {
    const headers = {
        'X-API-Key': DERIPAY_API_KEY,
        Accept: accept,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    let response;
    try {
        response = await fetch(`${DERIPAY_API_URL}${path}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            cache: 'no-store',
            signal: signal === undefined ? deripayTimeoutSignal() : signal,
        });
    } catch (error) {
        if (error && error.name === 'AbortError')
            fail(504, 'MPAY_TIMEOUT', 'Mobile Services timed out. Retry the same request.');
        fail(502, 'MPAY_UNREACHABLE', 'Mobile Services is unreachable right now. Retry the same request.');
    }

    const raw = await response.text().catch(() => '');
    return { raw, response };
};

/** Single server-side Deripay call site. Attaches only the headers the spec
 * requires — X-API-Key, Accept, Content-Type and (when money-moving) the
 * Idempotency-Key. Never sends a bearer token to Deripay. */
const deripay = async (path, options = {}) => {
    const { raw, response } = await deripayFetch(path, options);

    let payload = null;
    try {
        payload = raw ? JSON.parse(raw) : null;
    } catch {
        payload = null;
    }

    if (!response.ok || (payload && payload.success === false)) {
        const upstreamError = payload && payload.error ? payload.error : {};
        fail(
            response.status >= 500 ? 502 : response.status || 502,
            String(upstreamError.code || (response.ok ? 'MPAY_ERROR' : `MPAY_HTTP_${response.status}`)),
            String(upstreamError.message || 'Mobile Services request failed.'),
            response.status === 429
                ? { retryAfterSeconds: Number(response.headers.get('retry-after')) || undefined }
                : {}
        );
    }

    return payload && payload.data !== undefined ? payload.data : payload;
};

// ---------------------------------------------------------- market catalogue
// The corridor list is a read-only public catalogue that changes rarely, so
// the last successful list is kept in module scope. When the provider (or the
// Deriv token check in front of it) hiccups, the bounded retry below rides
// the failure out inside the same request and the last-good cache keeps every
// available market visible instead of blanking the customer's workspace.
// Only the public catalogue is cached — never anything customer-specific.
const CORRIDORS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CATALOGUE_RETRY_DELAYS_MS = [400, 1200];
let corridorsCache = { at: 0, list: [] };

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Reduces whatever wrapper the provider used to the plain corridor array. */
const corridorListFromPayload = data => {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') return [];
    for (const key of ['corridors', 'markets', 'data', 'results', 'items']) {
        if (Array.isArray(data[key])) return data[key];
    }
    return Object.values(data).find(Array.isArray) || [];
};

// Kenya is the provider's original default market: its deposits move through
// the legacy amount_kes contract that needs no country parameter at all, so
// Kenya stays fully supported even when the newer corridor catalogue doesn't
// list it (the live catalogue currently serves Tanzania only). The served
// list is therefore the live catalogue PLUS the guaranteed legacy corridor —
// catalogue entries always win for their own fields, the legacy corridor only
// fills the gap, and any market the provider adds later appears untouched.
const LEGACY_DEFAULT_CORRIDOR = Object.freeze({
    country: 'KE',
    currency: 'KES',
    dialingCode: '254',
    name: 'Kenya',
    nationalNumberLength: 9,
});

const supportableCorridors = list => {
    const countries = new Set(list.map(item => item.country));
    return countries.has(LEGACY_DEFAULT_CORRIDOR.country) ? list : [LEGACY_DEFAULT_CORRIDOR, ...list];
};

// ISO 3166-1 alpha-2 → ITU E.164 international dialing code (digits only, no
// plus). The complete standard assignment list, so a dialing code resolves for
// ANY country the provider may enable — new markets adapt with no code change.
const COUNTRY_DIALING_CODES = Object.freeze({
    AC: '247',
    AD: '376',
    AE: '971',
    AF: '93',
    AG: '1268',
    AI: '1264',
    AL: '355',
    AM: '374',
    AO: '244',
    AR: '54',
    AS: '1684',
    AT: '43',
    AU: '61',
    AW: '297',
    AX: '358',
    AZ: '994',
    BA: '387',
    BB: '1246',
    BD: '880',
    BE: '32',
    BF: '226',
    BG: '359',
    BH: '973',
    BI: '257',
    BJ: '229',
    BL: '590',
    BM: '1441',
    BN: '673',
    BO: '591',
    BQ: '599',
    BR: '55',
    BS: '1242',
    BT: '975',
    BV: '47',
    BW: '267',
    BY: '375',
    BZ: '501',
    CA: '1',
    CD: '243',
    CF: '236',
    CG: '242',
    CH: '41',
    CI: '225',
    CK: '682',
    CL: '56',
    CM: '237',
    CN: '86',
    CO: '57',
    CR: '506',
    CU: '53',
    CV: '238',
    CW: '599',
    CX: '61',
    CY: '357',
    CZ: '420',
    DE: '49',
    DJ: '253',
    DK: '45',
    DM: '1767',
    DO: '1809',
    DZ: '213',
    EC: '593',
    EE: '372',
    EG: '20',
    EH: '212',
    ER: '291',
    ES: '34',
    ET: '251',
    FI: '358',
    FJ: '679',
    FK: '500',
    FM: '691',
    FO: '298',
    FR: '33',
    GA: '241',
    GB: '44',
    GD: '1473',
    GE: '995',
    GF: '594',
    GG: '44',
    GH: '233',
    GI: '350',
    GL: '299',
    GM: '220',
    GN: '224',
    GP: '590',
    GQ: '240',
    GR: '30',
    GS: '500',
    GT: '502',
    GU: '1671',
    GW: '245',
    GY: '592',
    HK: '852',
    HN: '504',
    HR: '385',
    HT: '509',
    HU: '36',
    ID: '62',
    IE: '353',
    IL: '972',
    IM: '44',
    IN: '91',
    IO: '246',
    IQ: '964',
    IR: '98',
    IS: '354',
    IT: '39',
    JE: '44',
    JM: '1876',
    JO: '962',
    JP: '81',
    KE: '254',
    KG: '996',
    KH: '855',
    KI: '686',
    KM: '269',
    KN: '1869',
    KP: '850',
    KR: '82',
    KW: '965',
    KY: '1345',
    KZ: '7',
    LA: '856',
    LB: '961',
    LC: '1758',
    LI: '423',
    LK: '94',
    LR: '231',
    LS: '266',
    LT: '370',
    LU: '352',
    LV: '371',
    LY: '218',
    MA: '212',
    MC: '377',
    MD: '373',
    ME: '382',
    MF: '590',
    MG: '261',
    MH: '692',
    MK: '389',
    ML: '223',
    MM: '95',
    MN: '976',
    MO: '853',
    MP: '1670',
    MQ: '596',
    MR: '222',
    MS: '1664',
    MT: '356',
    MU: '230',
    MV: '960',
    MW: '265',
    MX: '52',
    MY: '60',
    MZ: '258',
    NA: '264',
    NC: '687',
    NE: '227',
    NF: '672',
    NG: '234',
    NI: '505',
    NL: '31',
    NO: '47',
    NP: '977',
    NR: '674',
    NU: '683',
    NZ: '64',
    OM: '968',
    PA: '507',
    PE: '51',
    PF: '689',
    PG: '675',
    PH: '63',
    PK: '92',
    PL: '48',
    PM: '508',
    PN: '64',
    PR: '1787',
    PS: '970',
    PT: '351',
    PW: '680',
    PY: '595',
    QA: '974',
    RE: '262',
    RO: '40',
    RS: '381',
    RU: '7',
    RW: '250',
    SA: '966',
    SB: '677',
    SC: '248',
    SD: '249',
    SE: '46',
    SG: '65',
    SH: '290',
    SI: '386',
    SJ: '47',
    SK: '421',
    SL: '232',
    SM: '378',
    SN: '221',
    SO: '252',
    SR: '597',
    SS: '211',
    ST: '239',
    SV: '503',
    SX: '1721',
    SY: '963',
    SZ: '268',
    TA: '290',
    TC: '1649',
    TD: '235',
    TG: '228',
    TH: '66',
    TJ: '992',
    TL: '670',
    TM: '993',
    TN: '216',
    TO: '676',
    TR: '90',
    TT: '1868',
    TV: '688',
    TW: '886',
    TZ: '255',
    UA: '380',
    UG: '256',
    UM: '1',
    US: '1',
    UY: '598',
    UZ: '998',
    VA: '379',
    VC: '1784',
    VE: '58',
    VG: '1284',
    VI: '1340',
    VN: '84',
    VU: '678',
    WF: '681',
    WS: '685',
    XK: '383',
    YE: '967',
    YT: '262',
    ZA: '27',
    ZM: '260',
    ZW: '263',
});

/** Reads the dialing prefix off a provider corridor without ever mistaking an
 * ISO alpha-2 country code for a phone prefix: the provider's own field always
 * wins, common renames are honoured, and a two-letter value in a prefix-named
 * field is treated as the country code it is — never as a phone prefix. An
 * E.164 code never starts with 0, so a zero-led value is junk, not a code. */
const dialingCodeFromCorridor = item => {
    const candidates = [
        item.dialingCode,
        item.dialing_code,
        item.dial_code,
        item.calling_code,
        item.phone_code,
        item.prefix,
        item.country_code,
    ];
    for (const candidate of candidates) {
        const digits = `${candidate ?? ''}`.replace(/\D/g, '');
        if (digits && !digits.startsWith('0')) return digits;
    }
    return '';
};

/** The one dialingCode guarantee for every served corridor: the provider's own
 * value wins, and when the provider omits it (or renames the field) the ITU
 * dialing code for the corridor's validated country fills in — so the market
 * picker, the deposit/withdraw forms and phone normalization always show a
 * complete "+code" no matter how the provider formats its catalogue. */
const resolveCorridorDialingCode = item => dialingCodeFromCorridor(item) || COUNTRY_DIALING_CODES[item.country] || '';

/** Keeps the entries the market picker can actually use: a corridor object
 * with a two-letter country code. The provider's own fields pass through
 * untouched — the ONLY derived value is the dialingCode guarantee above, so
 * newly enabled markets appear as-is with their dialing codes resolved. */
const normalizeCorridors = data =>
    corridorListFromPayload(data)
        .filter(item => item && typeof item === 'object' && !Array.isArray(item))
        .map(item => {
            const country = typeof item.country === 'string' ? item.country.trim().toUpperCase() : '';
            if (!/^[A-Z]{2}$/.test(country)) return null;
            const dialingCode = resolveCorridorDialingCode({ ...item, country });
            return dialingCode ? { ...item, country, dialingCode } : { ...item, country };
        })
        .filter(Boolean);

/** Read-only catalogue GET with bounded retries. Transient failures (provider
 * timeout, unreachable, 5xx, provider rate limit) are retried inside this one
 * request; definitive 4xx failures surface immediately. Money-moving calls
 * stay single-shot by design. */
const deripayCatalogue = async path => {
    let lastError;
    for (let attempt = 0; attempt <= CATALOGUE_RETRY_DELAYS_MS.length; attempt += 1) {
        try {
            return await deripay(path);
        } catch (error) {
            lastError = error;
            const status = error instanceof ActionError ? error.statusCode : 0;
            const transient = status === 0 || status === 429 || status >= 500;
            if (!transient || attempt === CATALOGUE_RETRY_DELAYS_MS.length) throw error;
            await sleep(CATALOGUE_RETRY_DELAYS_MS[attempt]);
        }
    }
    throw lastError;
};

const authenticate = async request => {
    const token = getBearerToken(request);
    if (!token) fail(401, 'MPAY_UNAUTHENTICATED', 'Log in with your Deriv account to use Mobile Services.');
    let accounts;
    try {
        accounts = await listDerivAccountsForToken(token);
        if (!accounts.length) {
            fail(403, 'MPAY_DERIV_AUTH_FAILED', 'No Deriv Options account was returned for this login. Log in again.');
        }
    } catch (error) {
        if (error instanceof ActionError) throw error;
        fail(
            error.statusCode === 401 || error.statusCode === 403 ? 401 : 502,
            'MPAY_DERIV_AUTH_FAILED',
            'Your Deriv login could not be verified. Log in again.'
        );
    }
    return { token, loginid: normalizeDerivLoginid(accounts[0].loginid), accounts };
};

const externalCustomerIdFor = loginid => `st_${loginid}`;

const findConnectionRow = async loginid => {
    const { data, error } = await supabase
        .from('mobile_payments_connections')
        .select('*')
        .eq('deriv_primary_login_id', loginid)
        .maybeSingle();
    if (error) fail(502, 'MPAY_STORAGE_ERROR', 'The Mobile Services connection store is unavailable.');
    return data || null;
};

const saveConnectionRow = async row => {
    const { error } = await supabase.from('mobile_payments_connections').upsert(
        {
            external_customer_id: externalCustomerIdFor(row.derivPrimaryLoginId),
            deripay_connection_id: row.deripayConnectionId,
            deriv_client_id: row.derivClientId,
            deriv_primary_login_id: row.derivPrimaryLoginId,
            authorization_status: row.authorizationStatus || 'active',
            default_phone_number: row.defaultPhoneNumber ?? null,
            reauthorized_at: row.reauthorizedAt ?? null,
            updated_at: new Date().toISOString(),
        },
        { onConflict: 'deriv_primary_login_id' }
    );
    if (error) fail(502, 'MPAY_STORAGE_ERROR', 'The Mobile Services connection could not be saved.');
};

const deleteConnectionRow = async loginid => {
    const { error } = await supabase.from('mobile_payments_connections').delete().eq('deriv_primary_login_id', loginid);
    if (error) fail(502, 'MPAY_STORAGE_ERROR', 'The Mobile Services connection could not be removed.');
};

const updateConnectionStatus = async (loginid, authorizationStatus) => {
    await supabase
        .from('mobile_payments_connections')
        .update({ authorization_status: authorizationStatus, updated_at: new Date().toISOString() })
        .eq('deriv_primary_login_id', loginid);
};

/** Connection summary for the browser — never includes connection_id. */
const sanitizedConnection = row => ({
    connected: true,
    authorization_status: row.authorization_status || 'active',
    deriv_primary_login_id: row.deriv_primary_login_id,
    default_phone_number: row.default_phone_number || '',
    connected_at: row.created_at || null,
    reauthorized_at: row.reauthorized_at || null,
});

/**
 * Transaction record for the browser — stable partner fields only. Strips the
 * sensitive connection reference and the diagnostic provider objects the spec
 * says not to copy wholesale.
 */
const sanitizedTransaction = record => {
    if (!record || typeof record !== 'object') return record;
    const {
        connectionId: _strippedConnection,
        mpesa: _mpesa,
        payclave: _payclave,
        deriv: _deriv,
        b2c: _b2c,
        auditTrail: _auditTrail,
        ...safe
    } = record;
    return safe;
};

const requireConnection = async loginid => {
    const row = await findConnectionRow(loginid);
    if (!row) fail(404, 'MPAY_NOT_CONNECTED', 'Connect your Deriv account to Mobile Services first.');
    return row;
};

/** Live connection state from Deripay; Deripay itself decides reconnect_required. */
const refreshConnectionStatus = async row => {
    try {
        const data = await deripay(`/api/deriv/connections/${encodeURIComponent(row.deripay_connection_id)}`);
        const status = String(data?.deriv_account?.authorization_status || '').trim();
        if (status && status !== row.authorization_status) {
            await updateConnectionStatus(row.deriv_primary_login_id, status);
            row.authorization_status = status;
        }
    } catch (error) {
        if (isReconnectCode(error.code)) {
            await updateConnectionStatus(row.deriv_primary_login_id, 'reconnect_required');
            row.authorization_status = 'reconnect_required';
        }
        // Status refresh is best-effort: report the stored durable signal.
    }
    return row;
};

const RECONNECT_CODE_FRAGMENTS = ['DERIV_RECONNECT_REQUIRED', 'DERIV_AUTH_FAILED', 'SESSION_APP_MISMATCH'];
const isReconnectCode = code =>
    Boolean(code) &&
    (code === 'DERIV_SESSION_EXPIRED' || RECONNECT_CODE_FRAGMENTS.some(fragment => code.includes(fragment)));

const respondError = (response, error) => {
    if (error instanceof ActionError) {
        if (error.extra && error.extra.retryAfterSeconds) {
            response.setHeader('Retry-After', String(error.extra.retryAfterSeconds));
        }
        sendJson(response, error.statusCode, { success: false, error: { code: error.code, message: error.message } });
        return;
    }
    sendJson(response, 500, {
        success: false,
        error: { code: 'MPAY_INTERNAL_ERROR', message: 'Mobile Services request failed.' },
    });
};

const getQueryValue = (request, key) => {
    const value = request.query && request.query[key];
    return Array.isArray(value) ? String(value[0] || '') : String(value || '');
};

const validatePositiveInteger = (value, code, label) => {
    const raw = String(value === undefined || value === null ? '' : value).trim();
    if (!/^\d+$/.test(raw) || Number(raw) <= 0) fail(400, code, `${label} must be a whole number of currency units.`);
    return Number(raw);
};

const validateUsdAmount = value => {
    const raw = String(value === undefined || value === null ? '' : value).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
        fail(400, 'WITHDRAWAL_INVALID_WITHDRAWAL_AMOUNT', 'Enter a USD amount up to two decimal places.');
    }
    return Number(raw);
};

const validatePhone = value => {
    const raw = String(value || '').trim();
    if (!PHONE_PATTERN.test(raw)) fail(400, 'MPAY_INVALID_PHONE', 'Enter a valid mobile money number.');
    return raw;
};

const consumeActionRate = (request, response, action) => {
    const [maximum, windowMs] = RATE_LIMITS[action] || [60, 5 * 60 * 1000];
    const rate = consumeRateLimit(request, `deripay:${action}`, maximum, windowMs);
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        fail(429, 'MPAY_RATE_LIMITED', 'Too many Mobile Services requests. Wait a moment and try again.');
    }
};

const readActionBody = async request => {
    const body = await readJsonBody(request, MAX_BODY_BYTES);
    return body && typeof body === 'object' ? body : {};
};

// ------------------------------------------------ admin commission dashboard
// The partner statistics API (GET /api/deriv/statistics and its CSV export)
// is the report engine behind the Deripay partner workspace dashboard:
// currency-separated volumes, customer activity, period comparisons and the
// estimated partner earnings (48% share per the docs; scope
// transactions:read). It is exposed to ADMIN sessions only — the customer
// surface never reaches these routes and the report never contains any
// connection_id.
const STATISTICS_PARAM_RULES = {
    from: value => (/^\d{4}-\d{2}-\d{2}(T[0-9:.+Z-]{1,24})?$/.test(value) ? value : null),
    to: value => (/^\d{4}-\d{2}-\d{2}(T[0-9:.+Z-]{1,24})?$/.test(value) ? value : null),
    timezone: value => (/^[A-Za-z0-9_+/-]{1,64}$/.test(value) ? value : null),
    granularity: value => (['day', 'week', 'month'].includes(value) ? value : null),
    type: value => (['DEPOSIT', 'WITHDRAWAL'].includes(value) ? value : null),
    status: value => (['successful', 'pending', 'failed'].includes(value) ? value : null),
    currency: value => (/^[A-Z]{3}$/.test(value) ? value : null),
    payment_method: value =>
        ['mpesa', 'honeycoin_mobile_money', 'payclave_crypto', 'unknown'].includes(value) ? value : null,
};

const requireAdminSession = async request => {
    const sessionToken = getBearerToken(request);
    if (!sessionToken) fail(401, 'MPAY_ADMIN_REQUIRED', 'An admin session is required.');
    const { data, error } = await supabase.rpc('is_admin_session_valid', { p_session_token: sessionToken });
    if (error) fail(502, 'MPAY_STORAGE_ERROR', 'The admin session store is unavailable.');
    if (data !== true) fail(401, 'MPAY_ADMIN_REQUIRED', 'Your admin session has expired. Log in again.');
};

// Admin-controlled master switch (app_settings.mobile_services_enabled).
// When an admin turns Mobile Services off for maintenance, every customer
// action is refused with a generic message — the service is then completely
// unavailable to site users, exactly like the pre-Mobile-Services state of
// the deposit & withdraw page, while the admin statistics dashboard stays
// readable. A transient flag-store hiccup never locks customers out of an
// enabled service (fail-open), and the wording mirrors MPAY_NOT_CONFIGURED
// so no maintenance detail leaks to any caller.
const MOBILE_SERVICES_ENABLED_KEY = 'mobile_services_enabled';
const MOBILE_SERVICES_UNAVAILABLE_MESSAGE = 'Mobile Services are temporarily unavailable. Please try again later.';
const requireMobileServicesEnabled = async () => {
    try {
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', MOBILE_SERVICES_ENABLED_KEY)
            .maybeSingle();
        if (!error && data && typeof data.value === 'string' && data.value.trim() === 'false') {
            fail(503, 'MPAY_SERVICE_UNAVAILABLE', MOBILE_SERVICES_UNAVAILABLE_MESSAGE);
        }
    } catch (error) {
        if (error instanceof ActionError) throw error;
    }
};

const buildStatisticsQuery = request => {
    const params = new URLSearchParams();
    for (const [key, validate] of Object.entries(STATISTICS_PARAM_RULES)) {
        const value = getQueryValue(request, key).trim();
        if (!value) continue;
        const accepted = validate(value);
        if (!accepted) fail(400, 'MPAY_INVALID_STATISTICS_FILTER', `Invalid statistics filter: ${key}.`);
        params.set(key, accepted);
    }
    const query = params.toString();
    return query ? `?${query}` : '';
};

module.exports = async (request, response) => {
    const { handled } = prepareCors(request, response, 'GET, POST, PATCH, OPTIONS');
    if (handled) return;

    // Same-origin enforcement (mirrors api/deriv-token.js): a browser origin
    // that is not this deployment never reaches a partner route.
    if (request.headers.origin && !isOriginAllowed(request.headers.origin, request.headers.host)) {
        sendJson(response, 403, {
            success: false,
            error: { code: 'MPAY_UNSUPPORTED_ORIGIN', message: 'Unsupported request origin.' },
        });
        return;
    }

    const action = getQueryValue(request, 'action').trim();

    try {
        if (!action) fail(400, 'MPAY_INVALID_ACTION', 'A Mobile Services action is required.');
        consumeActionRate(request, response, action);

        // SEC-001 fail closed: without the server-only partner configuration no
        // action can ever succeed, so the service answers 503 instead of
        // emitting calls that could never authenticate. The `status` action is
        // deliberately exempt — it reports `{ configured: false }` honestly so
        // the UI can explain that Mobile Services is not active. The wording
        // mirrors the established MPAY_NOT_CONFIGURED convention: machine
        // readable code only, no deployment detail ever reaches a caller.
        if (action !== 'status' && !isDeripayServiceConfigured()) {
            fail(503, 'MPAY_NOT_CONFIGURED', 'Mobile Services is temporarily unavailable. Please try again later.');
        }

        // Maintenance master switch: admin-only report actions are exempt so
        // the partner dashboard keeps working while customers are locked out.
        if (!ADMIN_ONLY_ACTIONS.has(action)) {
            await requireMobileServicesEnabled();
        }

        switch (action) {
            // ------------------------------------------------- customer connection
            case 'status': {
                const { loginid } = await authenticate(request);
                // An unconfigured deployment is reported honestly (no mock
                // data) so the UI can explain that the service is not active.
                if (!isDeripayServiceConfigured()) {
                    sendJson(response, 200, { success: true, data: { connected: false, configured: false } });
                    return;
                }
                const row = await findConnectionRow(loginid);
                if (!row) {
                    sendJson(response, 200, {
                        success: true,
                        data: { connected: false, configured: true, deriv_primary_login_id: loginid },
                    });
                    return;
                }
                await refreshConnectionStatus(row);
                sendJson(response, 200, { success: true, data: { configured: true, ...sanitizedConnection(row) } });
                return;
            }

            case 'connect': {
                const { token, loginid, accounts } = await authenticate(request);
                requireDeripayConfig();
                const body = await readActionBody(request);
                // Prefer the explicit preferred account only when it is one of
                // the token's real USD logins (the spec requires a real USD
                // account; demo/non-USD accounts are not eligible).
                const preferred = normalizeDerivLoginid(body.preferred_account_id || '');
                const preferredAccount = preferred
                    ? accounts.find(
                          item =>
                              item.loginid === preferred &&
                              !item.is_virtual &&
                              String(item.currency || '').toUpperCase() === 'USD'
                      )
                    : null;

                // Spec flow step 3: the backend authorizes the connection with
                // the customer's fresh Deriv OAuth bearer token. The token is
                // forwarded once and never stored.
                const data = await deripay('/api/deriv/customers/authorize', {
                    method: 'POST',
                    body: {
                        client_id: DERIV_OAUTH_CLIENT_ID,
                        external_customer_id: externalCustomerIdFor(loginid),
                        deriv_api_token: token,
                        ...(Number.isFinite(Number(body.token_expires_in)) && Number(body.token_expires_in) > 0
                            ? { token_expires_in: Number(body.token_expires_in) }
                            : {}),
                        ...(preferredAccount ? { preferred_account_id: preferredAccount.loginid } : {}),
                    },
                });

                const connectionId = String(data?.connection_id || '');
                if (!connectionId) fail(502, 'MPAY_CONNECT_FAILED', 'Mobile Services did not return a connection.');

                const primaryLoginId = normalizeDerivLoginid(data?.deriv_account?.primary_login_id) || loginid;
                const authorizationStatus =
                    String(data?.deriv_account?.authorization_status || 'active') === 'reconnect_required'
                        ? 'reconnect_required'
                        : 'active';

                await saveConnectionRow({
                    derivPrimaryLoginId: primaryLoginId,
                    deripayConnectionId: connectionId,
                    derivClientId: DERIV_OAUTH_CLIENT_ID,
                    authorizationStatus,
                    reauthorizedAt: new Date().toISOString(),
                    defaultPhoneNumber: data?.default_phone_number || null,
                });

                const freshRow = await findConnectionRow(primaryLoginId);
                sendJson(response, 200, {
                    success: true,
                    data: {
                        configured: true,
                        ...(freshRow
                            ? sanitizedConnection(freshRow)
                            : {
                                  connected: true,
                                  authorization_status: authorizationStatus,
                                  deriv_primary_login_id: primaryLoginId,
                              }),
                    },
                });
                return;
            }

            case 'disconnect': {
                const { loginid } = await authenticate(request);
                await deleteConnectionRow(loginid);
                sendJson(response, 200, { success: true, data: { connected: false } });
                return;
            }

            case 'default-phone': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const body = await readActionBody(request);
                const phone = validatePhone(body.phone_number);
                const data = await deripay(
                    `/api/deriv/connections/${encodeURIComponent(row.deripay_connection_id)}/default-phone`,
                    { method: 'PATCH', body: { phone_number: phone } }
                );
                const stored = String(data?.deriv_account?.default_phone_number || '').replace(/[^0-9]/g, '');
                await supabase
                    .from('mobile_payments_connections')
                    .update({
                        default_phone_number: stored && stored.length >= 9 ? stored : null,
                        updated_at: new Date().toISOString(),
                    })
                    .eq('deriv_primary_login_id', loginid);
                sendJson(response, 200, { success: true, data: { default_phone_number: stored || '' } });
                return;
            }

            // ------------------------------------------------------------- markets
            case 'corridors': {
                await authenticate(request);
                requireDeripayConfig();
                try {
                    const data = await deripayCatalogue('/api/corridors');
                    const list = normalizeCorridors(data);
                    // Refresh the last-good catalogue on every successful read.
                    // The cache holds the provider's own catalogue only — the
                    // legacy default corridor is a serve-time guarantee below,
                    // never a cached fabrication.
                    if (list.length) corridorsCache = { at: Date.now(), list };
                    sendJson(response, 200, { success: true, data: supportableCorridors(list) });
                } catch (error) {
                    // Stale-while-error: while the provider recovers, the last
                    // good catalogue keeps every market accessible instead of
                    // showing the customer an empty workspace.
                    const cached =
                        corridorsCache.list.length && Date.now() - corridorsCache.at <= CORRIDORS_CACHE_TTL_MS;
                    if (!cached) throw error;
                    sendJson(response, 200, { success: true, data: supportableCorridors(corridorsCache.list) });
                }
                return;
            }

            case 'rates': {
                await authenticate(request);
                requireDeripayConfig();
                const country = getQueryValue(request, 'country').trim().toUpperCase();
                if (country && !COUNTRY_PATTERN.test(country)) {
                    fail(400, 'MPAY_INVALID_COUNTRY', 'Unsupported market.');
                }
                const data = await deripayCatalogue(
                    `/api/rates${country ? `?country=${encodeURIComponent(country)}` : ''}`
                );
                sendJson(response, 200, { success: true, data });
                return;
            }

            // --------------------------------------------------------- balance
            case 'balance': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const data = await deripay(
                    `/api/deriv/connections/${encodeURIComponent(row.deripay_connection_id)}/balance`
                );
                sendJson(response, 200, { success: true, data });
                return;
            }

            // --------------------------------------------------------- deposits
            case 'deposit': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const body = await readActionBody(request);

                const idempotencyKey = String(body.idempotency_key || '').trim();
                if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
                    fail(
                        400,
                        'DEPOSIT_INVALID_REQUEST',
                        'A unique deposit reference is required. Retry the same deposit to reuse it.'
                    );
                }
                const phone = validatePhone(body.phone_number);
                const country = String(body.country || '')
                    .trim()
                    .toUpperCase();
                if (country && !COUNTRY_PATTERN.test(country))
                    fail(400, 'DEPOSIT_INVALID_REQUEST', 'Unsupported market.');
                const operator = String(body.operator || '').trim();
                if (operator && !OPERATOR_PATTERN.test(operator))
                    fail(400, 'DEPOSIT_INVALID_REQUEST', 'Unsupported operator.');

                // Kenya uses the legacy amount_kes field; every other market
                // takes `amount` in whole units of its own currency. Local
                // amounts are whole units — a decimal part is rejected, never
                // rounded (spec rule).
                let payload;
                if (!country || country === 'KE') {
                    if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
                        fail(400, 'DEPOSIT_INVALID_REQUEST', 'Kenyan deposits take whole shillings in amount_kes.');
                    }
                    payload = {
                        amount_kes: validatePositiveInteger(
                            body.amount_kes,
                            'DEPOSIT_INVALID_DEPOSIT_AMOUNT',
                            'The deposit amount'
                        ),
                    };
                } else {
                    if (body.amount_kes !== undefined && body.amount_kes !== null && body.amount_kes !== '') {
                        fail(400, 'DEPOSIT_INVALID_REQUEST', 'Non-Kenyan deposits take `amount`, not amount_kes.');
                    }
                    payload = {
                        amount: validatePositiveInteger(
                            body.amount,
                            'DEPOSIT_INVALID_DEPOSIT_AMOUNT',
                            'The deposit amount'
                        ),
                    };
                }

                const accountLoginId = normalizeDerivLoginid(body.account_login_id || '');
                const data = await deripay('/api/mpesa/deposit', {
                    method: 'POST',
                    idempotencyKey,
                    body: {
                        connection_id: row.deripay_connection_id,
                        phone_number: phone,
                        ...(country ? { country } : {}),
                        ...payload,
                        ...(operator ? { operator } : {}),
                        ...(accountLoginId && LOGINID_PATTERN.test(accountLoginId)
                            ? { account_login_id: accountLoginId }
                            : {}),
                    },
                });

                sendJson(response, 200, { success: true, data: sanitizedTransaction(data) });
                return;
            }

            case 'crypto-deposit': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const body = await readActionBody(request);
                const idempotencyKey = String(body.idempotency_key || '').trim();
                if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
                    fail(
                        400,
                        'DEPOSIT_INVALID_REQUEST',
                        'A unique deposit reference is required. Retry the same deposit to reuse it.'
                    );
                }
                const accountLoginId = normalizeDerivLoginid(body.account_login_id || '');
                const data = await deripay('/api/crypto/deposit', {
                    method: 'POST',
                    idempotencyKey,
                    body: {
                        connection_id: row.deripay_connection_id,
                        amount_kes: validatePositiveInteger(
                            body.amount_kes,
                            'DEPOSIT_INVALID_DEPOSIT_AMOUNT',
                            'The deposit amount'
                        ),
                        ...(accountLoginId && LOGINID_PATTERN.test(accountLoginId)
                            ? { account_login_id: accountLoginId }
                            : {}),
                    },
                });
                sendJson(response, 200, {
                    success: true,
                    data: {
                        transaction: sanitizedTransaction(data?.transaction),
                        checkoutUrl: String(data?.checkoutUrl || ''),
                        checkoutId: String(data?.checkoutId || ''),
                        invoiceNumber: String(data?.invoiceNumber || ''),
                        amountDue: String(data?.amountDue || ''),
                        currencyCode: String(data?.currencyCode || ''),
                        expiresAt: String(data?.expiresAt || ''),
                    },
                });
                return;
            }

            case 'otp': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const body = await readActionBody(request);
                const transactionId = String(body.transaction_id || '').trim();
                if (!TRANSACTION_ID_PATTERN.test(transactionId))
                    fail(400, 'TRANSACTION_STATUS_INVALID_TRANSACTION_ID', 'Invalid transaction reference.');
                const otp = String(body.otp || '').trim();
                if (!OTP_PATTERN.test(otp))
                    fail(400, 'DEPOSIT_OTP_INVALID', 'Enter the code your network sent (3-12 letters or digits).');
                const data = await deripay(`/api/mpesa/transactions/${encodeURIComponent(transactionId)}/otp`, {
                    method: 'POST',
                    body: { connection_id: row.deripay_connection_id, otp },
                });
                sendJson(response, 200, { success: true, data: sanitizedTransaction(data) });
                return;
            }

            // ------------------------------------------------------- withdrawals
            case 'withdraw-verify': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const body = await readActionBody(request);
                const idempotencyKey = String(body.idempotency_key || '').trim();
                if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
                    fail(
                        400,
                        'WITHDRAWAL_INVALID_REQUEST',
                        'A unique withdrawal reference is required. Retry the same withdrawal to reuse it.'
                    );
                }
                const phone = validatePhone(body.phone_number);
                const amountUsd = validateUsdAmount(body.amount_usd);
                const country = String(body.country || '')
                    .trim()
                    .toUpperCase();
                if (country && !COUNTRY_PATTERN.test(country))
                    fail(400, 'WITHDRAWAL_INVALID_REQUEST', 'Unsupported market.');
                const operator = String(body.operator || '').trim();
                if (operator && !OPERATOR_PATTERN.test(operator))
                    fail(400, 'WITHDRAWAL_INVALID_REQUEST', 'Unsupported operator.');
                const accountLoginId = normalizeDerivLoginid(body.account_login_id || '');

                const data = await deripay('/api/mpesa/withdrawal-verification', {
                    method: 'POST',
                    idempotencyKey,
                    body: {
                        connection_id: row.deripay_connection_id,
                        phone_number: phone,
                        amount_usd: amountUsd,
                        ...(country ? { country } : {}),
                        ...(operator ? { operator } : {}),
                        ...(accountLoginId && LOGINID_PATTERN.test(accountLoginId)
                            ? { account_login_id: accountLoginId }
                            : {}),
                    },
                });
                sendJson(response, 200, { success: true, data: sanitizedTransaction(data) });
                return;
            }

            case 'withdraw-resend': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const body = await readActionBody(request);
                const transactionId = String(body.transaction_id || '').trim();
                if (!TRANSACTION_ID_PATTERN.test(transactionId))
                    fail(400, 'TRANSACTION_STATUS_INVALID_TRANSACTION_ID', 'Invalid transaction reference.');
                const data = await deripay('/api/mpesa/withdrawal-verification/resend', {
                    method: 'POST',
                    body: { connection_id: row.deripay_connection_id, transaction_id: transactionId },
                });
                sendJson(response, 200, { success: true, data: sanitizedTransaction(data) });
                return;
            }

            case 'withdraw': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const body = await readActionBody(request);
                const transactionId = String(body.transaction_id || '').trim();
                if (!TRANSACTION_ID_PATTERN.test(transactionId))
                    fail(400, 'TRANSACTION_STATUS_INVALID_TRANSACTION_ID', 'Invalid transaction reference.');
                // Must stay a JSON string so leading zeroes survive (spec).
                const verificationCode = String(
                    body.verification_code === undefined || body.verification_code === null
                        ? ''
                        : body.verification_code
                ).trim();
                if (!/^\d{6}$/.test(verificationCode))
                    fail(400, 'WITHDRAWAL_INVALID_OTP', 'Enter the 6-digit verification code from Deriv.');
                const data = await deripay('/api/mpesa/withdraw', {
                    method: 'POST',
                    body: {
                        connection_id: row.deripay_connection_id,
                        transaction_id: transactionId,
                        verification_code: verificationCode,
                    },
                });
                sendJson(response, 200, { success: true, data: sanitizedTransaction(data) });
                return;
            }

            // ------------------------------------------------- transaction reads
            case 'transaction': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const transactionId = getQueryValue(request, 'transaction_id').trim();
                if (!TRANSACTION_ID_PATTERN.test(transactionId))
                    fail(400, 'TRANSACTION_STATUS_INVALID_TRANSACTION_ID', 'Invalid transaction reference.');
                const data = await deripay(
                    `/api/mpesa/transactions/${encodeURIComponent(transactionId)}?connection_id=${encodeURIComponent(row.deripay_connection_id)}`
                );
                sendJson(response, 200, { success: true, data: sanitizedTransaction(data) });
                return;
            }

            case 'transactions': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const data = await deripay(
                    `/api/mpesa/transactions?connection_id=${encodeURIComponent(row.deripay_connection_id)}`
                );
                const list = Array.isArray(data) ? data : Array.isArray(data?.transactions) ? data.transactions : [];
                sendJson(response, 200, { success: true, data: list.map(sanitizedTransaction) });
                return;
            }

            // --------------------------------------------- SSE monitor (relayed)
            // The upstream stream is opened here (server side, X-API-Key
            // attached) and relayed to the browser as an authenticated,
            // customer-scoped text/event-stream — the browser never talks to
            // Deripay and never sees the API key. The upstream intentionally
            // closes non-terminal streams after ~25s; the client reconnects
            // with bounded backoff per the spec.
            case 'monitor': {
                const { loginid } = await authenticate(request);
                const row = await requireConnection(loginid);
                const transactionId = getQueryValue(request, 'transaction_id').trim();
                if (!TRANSACTION_ID_PATTERN.test(transactionId))
                    fail(400, 'TRANSACTION_STATUS_INVALID_TRANSACTION_ID', 'Invalid transaction reference.');

                let upstream;
                try {
                    upstream = await fetch(
                        `${DERIPAY_API_URL}/api/mpesa/transactions/${encodeURIComponent(transactionId)}/monitor?connection_id=${encodeURIComponent(row.deripay_connection_id)}`,
                        {
                            headers: { 'X-API-Key': DERIPAY_API_KEY, Accept: 'text/event-stream' },
                            cache: 'no-store',
                        }
                    );
                    if (!upstream.ok || !upstream.body) {
                        fail(
                            502,
                            'MPAY_MONITOR_UNAVAILABLE',
                            'The live transaction stream is unavailable. Use status checks instead.'
                        );
                    }
                } catch (error) {
                    if (error instanceof ActionError) throw error;
                    fail(502, 'MPAY_UNREACHABLE', 'Mobile Services is unreachable right now.');
                }

                response.statusCode = 200;
                response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                response.setHeader('Cache-Control', 'no-store, no-transform');
                response.setHeader('Connection', 'keep-alive');
                response.setHeader('X-Accel-Buffering', 'no');
                if (typeof response.flushHeaders === 'function') response.flushHeaders();

                const controller = new AbortController();
                const closeUpstream = () => controller.abort();
                request.on('close', closeUpstream);
                request.on('error', closeUpstream);
                const hardStop = setTimeout(closeUpstream, MONITOR_HARD_STOP_MS);

                try {
                    for await (const chunk of upstream.body) {
                        if (controller.signal.aborted) break;
                        if (!response.write(Buffer.from(chunk))) {
                            await new Promise(resolve => response.once('drain', resolve));
                        }
                    }
                } catch {
                    // Client disconnect or upstream close: end the relay quietly.
                } finally {
                    clearTimeout(hardStop);
                    response.end();
                }
                return;
            }

            // ----------------------- admin commission dashboard (partner statistics)
            // Read-only passthrough of the partner report engine: JSON for the
            // admin dashboard, CSV for the export button. Upstream error codes
            // (e.g. AUTH_INSUFFICIENT_SCOPE) are surfaced untouched so the admin
            // can fix the workspace key scope.
            case 'statistics':
            case 'statistics-export': {
                await requireAdminSession(request);
                requireDeripayConfig();
                const isExport = action === 'statistics-export';
                const { raw, response: upstream } = await deripayFetch(
                    `/api/deriv/statistics${buildStatisticsQuery(request)}`,
                    { method: 'GET', accept: isExport ? 'text/csv' : 'application/json' }
                );

                if (!upstream.ok) {
                    let upstreamError = null;
                    try {
                        upstreamError = raw ? JSON.parse(raw) : null;
                    } catch {
                        upstreamError = null;
                    }
                    const detail = upstreamError && upstreamError.error ? upstreamError.error : {};
                    fail(
                        upstream.status === 429 ? 429 : upstream.status >= 500 ? 502 : upstream.status,
                        String(detail.code || `MPAY_HTTP_${upstream.status}`),
                        String(detail.message || 'The Mobile Services report engine rejected the request.'),
                        upstream.status === 429
                            ? { retryAfterSeconds: Number(upstream.headers.get('retry-after')) || undefined }
                            : {}
                    );
                }

                if (isExport) {
                    response.statusCode = 200;
                    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
                    response.setHeader(
                        'Content-Disposition',
                        'attachment; filename="deripay-performance-statistics.csv"'
                    );
                    response.end(raw);
                    return;
                }

                let payload = null;
                try {
                    payload = raw ? JSON.parse(raw) : null;
                } catch {
                    payload = null;
                }
                const data = payload && payload.data !== undefined ? payload.data : payload;
                sendJson(response, 200, { success: true, data });
                return;
            }

            default:
                fail(400, 'MPAY_INVALID_ACTION', 'Unknown Mobile Services action.');
        }
    } catch (error) {
        respondError(response, error);
    }
};

const { createClient } = require('@supabase/supabase-js');
const {
    authorizeDerivToken,
    consumeRateLimit,
    getBearerToken,
    isValidDerivLoginid,
    normalizeDerivLoginid,
    prepareCors,
    readJsonBody,
    sendJson,
} = require('./_security');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9 ()-]{5,32}$/;

const cleanText = (value, maximumLength) => String(value || '').trim().slice(0, maximumLength);

module.exports = async (request, response) => {
    const cors = prepareCors(request, response);
    if (cors.handled) return;
    if (request.headers.origin && !cors.allowed) {
        sendJson(response, 403, { error: 'Unsupported request origin' });
        return;
    }
    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
    }

    const rate = consumeRateLimit(request, 'competition-register', 8, 60 * 1000);
    response.setHeader('RateLimit-Remaining', String(rate.remaining));
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        sendJson(response, 429, { error: 'Too many registration attempts. Please wait and try again.' });
        return;
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        sendJson(response, 503, { error: 'Competition registration is temporarily unavailable.' });
        return;
    }

    const token = getBearerToken(request);
    if (!token) {
        sendJson(response, 401, { error: 'A valid Deriv session is required.' });
        return;
    }

    try {
        const body = await readJsonBody(request, 12 * 1024);
        const competitionId = cleanText(body.competition_id, 64);
        const displayName = cleanText(body.display_name, 80);
        const email = cleanText(body.email, 254).toLowerCase();
        const phone = cleanText(body.phone, 32);
        const countryCode = cleanText(body.country_code, 3).toUpperCase();
        const countryName = cleanText(body.country_name, 80);
        const accountNumber = cleanText(body.trading_account_number, 64);
        const termsVersion = cleanText(body.terms_version, 64);
        const requestedLoginid = normalizeDerivLoginid(cleanText(body.deriv_loginid, 32));

        if (!UUID_PATTERN.test(competitionId) || displayName.length < 2 || !EMAIL_PATTERN.test(email) ||
            !PHONE_PATTERN.test(phone) || countryCode.length < 2 || !termsVersion || !isValidDerivLoginid(requestedLoginid)) {
            sendJson(response, 400, { error: 'Please complete every required competition field correctly.' });
            return;
        }

        const account = await authorizeDerivToken(token, requestedLoginid);
        const isVirtual =
            account.is_virtual === 1 ||
            account.is_virtual === true ||
            String(account.account_type).toLowerCase() === 'demo';
        if (isVirtual) {
            sendJson(response, 403, { error: 'Competitions are available only for real Deriv accounts.' });
            return;
        }

        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
        const { data, error } = await supabase.rpc('register_competition_participant', {
            p_payload: {
                competition_id: competitionId,
                display_name: displayName,
                email,
                phone,
                country_code: countryCode,
                country_name: countryName,
                trading_account_number: accountNumber || null,
                deriv_loginid: account.loginid,
                account_currency: String(account.currency || 'USD').toUpperCase(),
                account_type: 'real',
                terms_version: termsVersion,
            },
        });
        if (error) throw error;
        sendJson(response, 200, data || { success: false, message: 'Competition registration was not completed.' });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || (error?.code === 'InvalidToken' ? 401 : 500);
        sendJson(response, statusCode, {
            error: statusCode === 500 ? 'Competition registration failed. Please try again.' : error.message,
        });
    }
};


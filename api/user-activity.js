const { createClient } = require('@supabase/supabase-js');
const {
    authorizeDerivToken,
    consumeRateLimit,
    getBearerToken,
    prepareCors,
    readJsonBody,
    sendJson,
} = require('./_security');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

module.exports = async (request, response) => {
    let failureStage = 'request';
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

    const rate = consumeRateLimit(request, 'user-activity', 20, 60 * 1000);
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        sendJson(response, 429, { error: 'Too many activity requests.' });
        return;
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        sendJson(response, 503, { error: 'Activity service is temporarily unavailable.' });
        return;
    }

    const token = getBearerToken(request);
    if (!token) {
        sendJson(response, 401, { error: 'A valid Deriv session is required.' });
        return;
    }

    try {
        const body = await readJsonBody(request, 1024);
        if (typeof body.is_active !== 'boolean') {
            sendJson(response, 400, { error: 'A valid activity state is required.' });
            return;
        }

        failureStage = 'deriv-authorization';
        const account = await authorizeDerivToken(token);
        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
        const now = new Date().toISOString();
        failureStage = 'database-upsert';
        const { error } = await supabase.from('user_activity').upsert(
            {
                deriv_loginid: account.loginid,
                is_active: body.is_active,
                last_seen_at: now,
                last_active_at: body.is_active ? now : null,
            },
            { onConflict: 'deriv_loginid' }
        );
        if (error) throw error;
        sendJson(response, 200, { success: true });
    } catch (error) {
        console.error('User activity request failed', {
            stage: failureStage,
            name: String(error?.name || 'Error').slice(0, 80),
            code: String(error?.code || '').slice(0, 80),
            message: String(error?.message || 'Unknown error').slice(0, 300),
        });
        const statusCode = Number(error?.statusCode) || 500;
        sendJson(response, statusCode, {
            error: statusCode === 500 ? 'Activity could not be updated.' : error.message,
        });
    }
};

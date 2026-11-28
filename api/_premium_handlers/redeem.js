const {
    consumeRateLimit,
    getUserFromRequest,
    logSecurityEvent,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');

module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return sendJson(req, res, 405, { error: 'Method not allowed' });

    if (!consumeRateLimit('premium:redeem', 10, 60000, req)) {
        return sendJson(req, res, 429, { error: 'Too many requests' });
    }

    try {
        const user = await getUserFromRequest(req);
        if (!user) return sendJson(req, res, 401, { error: 'Authentication required' });
        if (!user.email_confirmed_at && !user.confirmed_at) {
            return sendJson(req, res, 403, { error: 'Email verification required' });
        }
        const body = await readJsonBody(req);
        const code = String(body?.code || '');
        if (!/^[A-Za-z0-9-]{6,40}$/.test(code)) {
            return sendJson(req, res, 400, { error: 'Invalid code format' });
        }
        const supabase = serviceClient();
        const { data, error } = await supabase.rpc('fn_redeem_code', {
            p_user_id: user.id,
            p_code: code,
        });
        if (error) throw error;
        if (!data?.success) {
            await logSecurityEvent(supabase, 'code_redemption_failed', 'warning', {
                user_id: user.id,
                reason: data?.error || 'unknown',
            });
            return sendJson(req, res, 400, { error: data?.error || 'Redemption failed' });
        }
        // Redemption consumes the code but does NOT grant access on its own.
        return sendJson(req, res, 200, {
            success: true,
            purpose: data.purpose,
            message:
                'Code redeemed. Your account is queued for administrator review — access is granted only after approval.',
        });
    } catch (error) {
        return sendJson(req, res, 500, { error: error.message || 'Internal error' });
    }
};

const {
    consumeRateLimit,
    getUserFromRequest,
    logSecurityEvent,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');

const ALLOWED_METHODS = new Set([
    'mobile_money', 'bank_transfer', 'manual', 'cash', 'other',
]);

module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });

    const { allowed } = consumeRateLimit(req, 'premium:claim', 5, 60000);
        if (!allowed) {
            return sendJson(res, 429, { error: 'Too many requests' });
    }

    try {
        const user = await getUserFromRequest(req);
        if (!user) return sendJson(res, 401, { error: 'Authentication required' });
        if (!user.email_confirmed_at && !user.confirmed_at) {
            return sendJson(res, 403, { error: 'Email verification required' });
        }
        const body = await readJsonBody(req);
        const method = String(body?.method || 'manual').toLowerCase();
        if (!ALLOWED_METHODS.has(method)) {
            return sendJson(res, 400, { error: 'Unsupported payment method' });
        }
        const reference = String(body?.reference || '').slice(0, 120);
        const note = String(body?.note || '').slice(0, 1000);

        const supabase = serviceClient();
        // A claim is a user assertion only — it never verifies a payment or
        // grants access. Admin review is the sole verification path.
        const { data, error } = await supabase
            .from('payment_claims')
            .insert({ user_id: user.id, method, reference, note, status: 'submitted' })
            .select('id,status,claimed_at')
            .single();
        if (error) {
            if (error.code === '23505') {
                return sendJson(res, 409, { error: 'You already have a claim awaiting review' });
            }
            throw error;
        }
        await logSecurityEvent(supabase, 'payment_claim_submitted', 'info', {
            user_id: user.id,
            claim_id: data.id,
            method,
        });
        return sendJson(res, 200, { claim: data, message: 'Claim submitted for admin review' });
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

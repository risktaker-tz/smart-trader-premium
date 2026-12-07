'use strict';

// Trusted callers provide their server-owned session/owner, never request
// values. One primary DB read covers member access, expiry, purchase mode
// flags and (for bot sessions) the generation/permission fence.
const authorizePurchase = async (client, { userId, engine, sessionId = null, generation = null, loginid = null }) => {
    const lookup = client.rpc('fn_premium_purchase_authorization_linked', {
        p_user_id: userId, p_engine: engine, p_session_id: sessionId, p_expected_generation: generation, p_loginid: loginid,
    });
    const { data, error } = await lookup.abortSignal(AbortSignal.timeout(2500));
    if (error || !data) return { reason: 'unavailable' };
    const expiry = Date.parse(data.expires_at ?? '');
    if (Number.isFinite(expiry)) return { expiresAt: expiry };
    const allowedReasons = ['expired', 'denied', 'purchase_paused'];
    return { reason: allowedReasons.includes(data.reason) ? data.reason : 'unavailable' };
};

module.exports = { authorizePurchase };

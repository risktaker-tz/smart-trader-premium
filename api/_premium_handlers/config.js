const { serviceClient, getAppSettings, consumeRateLimit, prepareCors, sendJson } = require('./_prem');
const { DEMO_RANGE_MIN_SECONDS, LIVE_RANGE_MIN_SECONDS } = require('../_range_core/types');

// Public runtime configuration for the Premium client (no secrets).
module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
    const { allowed } = consumeRateLimit(req, 'premium:config', 120, 60000);
        if (!allowed) {
            return sendJson(res, 429, { error: 'Too many requests' });
    }
    try {
        const supabase = serviceClient();
        const settings = await getAppSettings(supabase);
        return sendJson(res, 200, {
            app_id: settings.app_id || process.env.APP_ID || '3558zVCzEQFe4ptsXiUHR',
            app_name: settings.app_name || 'Smart Traders Premium',
            theme_selector_enabled: settings.theme_selector_enabled !== 'false',
            community_modal_enabled: settings.community_modal_enabled !== 'false',
            min_autonomous_seconds: Number(settings.premium_min_autonomous_seconds || LIVE_RANGE_MIN_SECONDS),
            min_demo_autonomous_seconds: DEMO_RANGE_MIN_SECONDS,
            server_time: new Date().toISOString(),
        });
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

const { getAppSettings, consumeRateLimit, prepareCors, sendJson } = require('./_prem');

// Public runtime configuration for the Premium client (no secrets).
module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'GET') return sendJson(req, res, 405, { error: 'Method not allowed' });
    if (!consumeRateLimit('premium:config', 120, 60000, req)) {
        return sendJson(req, res, 429, { error: 'Too many requests' });
    }
    try {
        const supabase = serviceClient();
        const settings = await getAppSettings(supabase);
        return sendJson(req, res, 200, {
            app_id: settings.app_id || process.env.APP_ID || '3558zVCzEQFe4ptsXiUHR',
            app_name: settings.app_name || 'Smart Traders Premium',
            theme_selector_enabled: settings.theme_selector_enabled !== 'false',
            community_modal_enabled: settings.community_modal_enabled !== 'false',
            min_autonomous_seconds: Number(settings.premium_min_autonomous_seconds || 900),
            server_time: new Date().toISOString(),
        });
    } catch (error) {
        return sendJson(req, res, 500, { error: error.message || 'Internal error' });
    }
};

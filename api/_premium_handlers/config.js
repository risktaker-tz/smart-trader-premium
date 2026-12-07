const { normalizeDerivAffiliateUrl } = require("../../src/lib/deriv-affiliate");
const {
  GOLD_MIN_SETTING,
  goldMinimum,
} = require("../../src/lib/range-trader/gold-rise-fall");
const { resolveMinAutonomousSeconds } = require("./_autonomous_duration");
const { getStrategyPosts, readStrategySettings } = require("./_strategy_posts");
const {
  serviceClient,
  getAppSettings,
  getUserFromRequest,
  consumeRateLimit,
  prepareCors,
  sendJson,
} = require("./_prem");

// Public runtime configuration for the Premium client (no secrets).
module.exports = async (req, res) => {
  prepareCors(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "GET")
    return sendJson(res, 405, { error: "Method not allowed" });
  const { allowed } = consumeRateLimit(req, "premium:config", 120, 60000);
  if (!allowed) {
    return sendJson(res, 429, { error: "Too many requests" });
  }
  if (req.query?.view === "affiliate") {
    try {
      // Read only this deliberately public signup destination. The
      // general settings cache must not delay a newly saved link.
      const { data, error } = await serviceClient()
        .from("app_settings")
        .select("value")
        .eq("key", "affiliate_link")
        .maybeSingle();
      if (error) return sendJson(res, 503, { affiliate_link: null });
      return sendJson(res, 200, {
        affiliate_link: normalizeDerivAffiliateUrl(data?.value),
      });
    } catch {
      return sendJson(res, 503, { affiliate_link: null });
    }
  }
  if (req.query?.view === "risk-disclaimer") {
    // Keep this Admin-managed copy behind the existing Premium member guard.
    try {
      const user = await getUserFromRequest(req);
      if (!user)
        return sendJson(res, 401, { error: "Authentication required" });
      if (user.premiumMembershipStatus !== "approved") {
        return sendJson(res, 403, { error: "Approved membership required" });
      }
      // Read a single key directly so newly saved copy never waits for the settings cache.
      const { data, error } = await serviceClient()
        .from("app_settings")
        .select("value")
        .eq("key", "risk_disclaimer")
        .maybeSingle();
      if (error)
        return sendJson(res, 503, { error: "Risk disclaimer unavailable" });
      return sendJson(res, 200, {
        risk_disclaimer: typeof data?.value === "string" ? data.value : null,
      });
    } catch {
      return sendJson(res, 503, { error: "Risk disclaimer unavailable" });
    }
  }
  try {
    const supabase = serviceClient();
    if (req.query?.view === "strategies") {
      const { posts } = await readStrategySettings(supabase);
      return sendJson(res, 200, { strategies: getStrategyPosts(posts) });
    }
    const settings = await getAppSettings(supabase);
    return sendJson(res, 200, {
      app_id: settings.app_id || process.env.APP_ID || "3558zVCzEQFe4ptsXiUHR",
      app_name: settings.app_name || "Smart Traders Premium",
      theme_selector_enabled: settings.theme_selector_enabled !== "false",
      community_modal_enabled: settings.community_modal_enabled !== "false",
      gold_min_autonomous_seconds: goldMinimum(settings[GOLD_MIN_SETTING]),
      min_autonomous_seconds: resolveMinAutonomousSeconds(
        settings.premium_min_autonomous_seconds,
      ),
      server_time: new Date().toISOString(),
    });
  } catch (error) {
    return sendJson(res, 500, { error: error.message || "Internal error" });
  }
};

/**
 * Smart Traders Premium — shared serverless helpers.
 *
 * Security model:
 * - User endpoints accept a Supabase Auth JWT (verified via auth.getUser) and
 *   resolve identity server-side; profiles.id == auth.users.id.
 * - Premium access is re-derived from the database on every protected request
 *   (fn_has_active_subscription) — never trusted from the client.
 * - Admin endpoints accept the existing admin session token (validated by the
 *   is_admin_session_valid RPC).
 * - Deriv API tokens are stored AES-256-GCM encrypted and never returned.
 */
const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');
const { resolveMinAutonomousSeconds } = require('./_autonomous_duration');
const {
    consumeRateLimit,
    getBearerToken,
    isOriginAllowed,
    prepareCors,
    readJsonBody,
    sendJson,
} = require('../_security');

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://udbvdzrjufeiftyzngea.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '';

const serviceClient = () => {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        throw new Error('Premium backend is not configured (missing Supabase service credentials).');
    }
    return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
    });
};

const getUserFromRequest = async (req, { allowInactiveMembership = false } = {}) => {
    const token = getBearerToken(req);
    if (!token) return null;
    const supabase = serviceClient();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return null;
    const user = data.user;
    const email = user.email?.trim().toLowerCase();
    const [profile, banLookup] = await Promise.all([
        getProfile(supabase, user.id),
        email && (user.email_confirmed_at || user.confirmed_at)
            ? supabase.from('premium_email_bans').select('normalized_email').eq('normalized_email', email).maybeSingle()
            : null,
    ]);
    if (banLookup?.error) throw banLookup.error;
    if (!profile) return null;
    const status = banLookup?.data ? 'banned' : profile.status;
    if (['removed', 'banned'].includes(status) && !allowInactiveMembership) return null;
    return { ...user, premiumMembershipStatus: status };
};

const getProfile = async (supabase, userId) => {
    const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();
    if (error) throw error;
    return data;
};

const isAdminSession = async (supabase, req) => {
    const token = getBearerToken(req);
    if (!token) return false;
    const { data, error } = await supabase.rpc('is_admin_session_valid', { p_session_token: token });
    return !error && data === true;
};

const audit = async (supabase, actor, action, targetType, targetId, oldState, newState, reason, requestId) => {
    await supabase.from('admin_audit_events').insert({
        actor,
        action,
        target_type: targetType,
        target_id: targetId,
        old_state: oldState,
        new_state: newState,
        reason,
        request_id: requestId,
    });
};

const logSecurityEvent = async (supabase, type, severity, context) => {
    await supabase.from('security_events').insert({ type, severity: severity || 'info', context });
};

const logIncident = async (supabase, type, severity, message, context) => {
    await supabase.from('system_incidents').insert({ type, severity, message, context: context || {} });
};

// ---------------------------------------------------------------------
// App settings (cached briefly to avoid per-request round trips)
// ---------------------------------------------------------------------
let settingsCache = { at: 0, data: {} };
const getAppSettings = async supabase => {
    if (Date.now() - settingsCache.at < 15000) return settingsCache.data;
    const { data } = await supabase.from('app_settings').select('key,value');
    const map = {};
    for (const row of data || []) map[row.key] = row.value;
    settingsCache = { at: Date.now(), data: map };
    return map;
};

const getEntitlement = async supabase => {
    const settings = await getAppSettings(supabase);
    return {
        globalNewBuysEnabled: settings.premium_global_new_buys_enabled === 'true',
        autonomousEnabled: settings.premium_autonomous_enabled !== 'false',
        minAutonomousSeconds: resolveMinAutonomousSeconds(settings.premium_min_autonomous_seconds),
        maxRecoveryRounds: Number(settings.premium_max_recovery_rounds || 8),
        maxTradesPerSession: Number(settings.premium_max_trades_per_session || 500),
    };
};

// ---------------------------------------------------------------------
// AES-256-GCM encryption for Deriv tokens at rest
// ---------------------------------------------------------------------
const parseEncryptionKey = raw => {
    if (typeof raw !== 'string') return null;
    if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
    if (/^[A-Za-z0-9+/]{43}=?$/.test(raw)) {
        const key = Buffer.from(raw, 'base64');
        if (key.length === 32) return key;
    }
    return null;
};

const getEncryptionKey = () => {
    const key = parseEncryptionKey(process.env.PREMIUM_ENCRYPTION_KEY);
    if (key) return key;
    throw Object.assign(new Error('Premium broker credential encryption is not configured correctly.'), {
        code: 'BROKER_KEY_CONFIGURATION', statusCode: 503,
    });
};

const encryptSecret = plaintext => {
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
        encrypted: encrypted.toString('base64'),
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
    };
};

const decryptSecret = (encrypted, iv, tag) => {
    const current = getEncryptionKey();
    const open = key => {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), { authTagLength: 16 });
        decipher.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8');
    };
    try {
        return open(current);
    } catch {
        // Read compatibility for existing rows written by the former fallback policy.
        // All new and re-linked rows are sealed exclusively with the Premium key.
        const legacyKeys = [parseEncryptionKey(process.env.COPY_TRADING_ENCRYPTION_KEY)];
        if (SUPABASE_SERVICE_ROLE_KEY) {
            legacyKeys.push(crypto.createHash('sha256').update(`premium:${SUPABASE_SERVICE_ROLE_KEY}`).digest());
        }
        for (const key of legacyKeys) {
            if (!key || key.equals(current)) continue;
            try { return open(key); } catch { /* Try the next historical format. */ }
        }
        throw Object.assign(new Error('The saved broker connection could not be read.'), {
            code: 'BROKER_CREDENTIAL_UNREADABLE',
        });
    }
};

const isDerivLoginid = value => /^[A-Za-z0-9]{6,20}$/.test(String(value || ''));

module.exports = {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    serviceClient,
    getUserFromRequest,
    getProfile,
    isAdminSession,
    audit,
    logSecurityEvent,
    logIncident,
    getAppSettings,
    getEntitlement,
    encryptSecret,
    decryptSecret,
    isDerivLoginid,
    // Re-exported security helpers for consistent headers/rate limits.
    consumeRateLimit,
    getBearerToken,
    isOriginAllowed,
    prepareCors,
    readJsonBody,
    sendJson,
};

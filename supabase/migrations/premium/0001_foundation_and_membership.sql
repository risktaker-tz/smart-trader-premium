-- =====================================================================
-- SMART TRADERS PREMIUM — migration 0001: foundation + membership core
-- Dedicated Premium Supabase project (udbvdzrjufeiftyzngea).
-- Never executed against the original Smart Traders project.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ---------------------------------------------------------------------
-- 1. Shared admin/auth foundation (mirrors source 000/003/005/007)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    wrong_credentials_count INTEGER NOT NULL DEFAULT 0,
    login_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.admin ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin TO service_role;
DROP POLICY IF EXISTS "Deny direct admin reads" ON public.admin;
DROP POLICY IF EXISTS "Deny direct admin writes" ON public.admin;
CREATE POLICY "Deny direct admin reads" ON public.admin FOR SELECT USING (false);
CREATE POLICY "Deny direct admin writes" ON public.admin FOR ALL USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.admin_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
);
ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_sessions TO service_role;
DROP POLICY IF EXISTS "Deny direct admin session reads" ON public.admin_sessions;
DROP POLICY IF EXISTS "Deny direct admin session writes" ON public.admin_sessions;
CREATE POLICY "Deny direct admin session reads" ON public.admin_sessions FOR SELECT USING (false);
CREATE POLICY "Deny direct admin session writes" ON public.admin_sessions FOR ALL USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.is_password_match(p_stored TEXT, p_password TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    IF p_stored IS NULL OR p_password IS NULL THEN RETURN false; END IF;
    IF p_stored LIKE '$2%' THEN RETURN p_stored = crypt(p_password, p_stored); END IF;
    RETURN p_stored = p_password;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.is_admin_session_valid(p_session_token TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    IF p_session_token IS NULL OR length(trim(p_session_token)) < 30 THEN RETURN false; END IF;
    DELETE FROM public.admin_sessions WHERE expires_at < now() - interval '1 day';
    RETURN EXISTS (
        SELECT 1 FROM public.admin_sessions
        WHERE token_hash = encode(extensions.digest(p_session_token, 'sha256'), 'hex')
          AND revoked_at IS NULL AND expires_at > now()
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.require_admin_session(p_session_token TEXT)
RETURNS VOID AS $$
BEGIN
    IF public.is_admin_session_valid(p_session_token) IS NOT TRUE THEN
        RAISE EXCEPTION 'Invalid or expired admin session';
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.admin_login(p_username TEXT, p_password TEXT)
RETURNS JSON AS $$
DECLARE
    v_admin RECORD; v_token TEXT; v_expires_at TIMESTAMPTZ; v_remaining INT;
BEGIN
    SELECT * INTO v_admin FROM public.admin WHERE username = p_username;
    IF v_admin.username IS NULL THEN
        RETURN json_build_object('success', false, 'remainingAttempts', 0);
    END IF;
    IF v_admin.login_active IS FALSE THEN
        RETURN json_build_object('success', false, 'rateLimited', true, 'remainingAttempts', 0);
    END IF;
    IF public.is_password_match(v_admin.password, p_password) THEN
        v_token := encode(extensions.gen_random_bytes(32), 'hex');
        v_expires_at := now() + interval '12 hours';
        UPDATE public.admin
        SET password = CASE WHEN password LIKE '$2%' THEN password
                            ELSE extensions.crypt(p_password, extensions.gen_salt('bf', 12)) END,
            wrong_credentials_count = 0, login_active = true, updated_at = now()
        WHERE username = p_username;
        INSERT INTO public.admin_sessions (username, token_hash, expires_at)
        VALUES (p_username, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_expires_at);
        RETURN json_build_object('success', true, 'username', p_username,
            'session_token', v_token, 'expires_at', v_expires_at);
    END IF;
    UPDATE public.admin
    SET wrong_credentials_count = COALESCE(wrong_credentials_count, 0) + 1,
        login_active = CASE WHEN COALESCE(wrong_credentials_count, 0) + 1 >= 3 THEN false ELSE true END,
        updated_at = now()
    WHERE username = p_username
    RETURNING GREATEST(0, 3 - wrong_credentials_count) INTO v_remaining;
    RETURN json_build_object('success', false, 'rateLimited', v_remaining = 0, 'remainingAttempts', v_remaining);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.check_admin_login_active(p_username TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (SELECT 1 FROM public.admin WHERE username = p_username AND login_active = true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.fn_update_admin_password(p_username TEXT, p_old_password TEXT, p_new_password TEXT)
RETURNS JSON AS $$
DECLARE v_stored TEXT;
BEGIN
    SELECT password INTO v_stored FROM public.admin WHERE username = p_username;
    IF v_stored IS NULL THEN RETURN json_build_object('success', false, 'error', 'Admin not found'); END IF;
    IF public.is_password_match(v_stored, p_old_password) IS NOT TRUE THEN
        RETURN json_build_object('success', false, 'error', 'Incorrect current password');
    END IF;
    UPDATE public.admin SET password = extensions.crypt(p_new_password, extensions.gen_salt('bf', 12)), updated_at = now()
    WHERE username = p_username;
    RETURN json_build_object('success', true, 'message', 'Password updated successfully');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.fn_update_admin_username(p_current_username TEXT, p_new_username TEXT, p_password TEXT)
RETURNS JSON AS $$
DECLARE v_stored TEXT; v_existing TEXT;
BEGIN
    SELECT password INTO v_stored FROM public.admin WHERE username = p_current_username;
    IF v_stored IS NULL THEN RETURN json_build_object('success', false, 'error', 'Admin not found'); END IF;
    IF public.is_password_match(v_stored, p_password) IS NOT TRUE THEN
        RETURN json_build_object('success', false, 'error', 'Incorrect password');
    END IF;
    SELECT username INTO v_existing FROM public.admin WHERE username = p_new_username;
    IF v_existing IS NOT NULL THEN RETURN json_build_object('success', false, 'error', 'Username already exists'); END IF;
    UPDATE public.admin SET username = p_new_username, updated_at = now() WHERE username = p_current_username;
    RETURN json_build_object('success', true, 'message', 'Username updated successfully');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

-- Bootstrap admin row: random placeholder password, login disabled until the
-- protected provisioning step sets a real hash and activates the account.
INSERT INTO public.admin (username, password, wrong_credentials_count, login_active)
VALUES ('admin', encode(extensions.gen_random_bytes(32), 'hex'), 0, false)
ON CONFLICT (username) DO NOTHING;

REVOKE ALL ON FUNCTION public.admin_login(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_admin_session_valid(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.require_admin_session(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_password_match(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_admin_login_active(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_update_admin_password(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_update_admin_username(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_login(TEXT, TEXT), public.is_admin_session_valid(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.require_admin_session(TEXT), public.check_admin_login_active(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_update_admin_password(TEXT, TEXT, TEXT), public.fn_update_admin_username(TEXT, TEXT, TEXT) TO service_role;

-- ---------------------------------------------------------------------
-- 2. App settings + community links + bot catalog (shared client reads)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    description TEXT,
    updated_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_settings TO service_role;
DROP POLICY IF EXISTS "Allow public read access" ON public.app_settings;
CREATE POLICY "Deny direct client reads" ON public.app_settings FOR SELECT USING (false);
CREATE POLICY "Deny direct client writes" ON public.app_settings FOR ALL USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.community_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    platform TEXT NOT NULL,
    url TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    display_order INTEGER NOT NULL DEFAULT 0,
    link_type TEXT NOT NULL DEFAULT 'social',
    label TEXT,
    icon_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.community_links ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.community_links TO anon, authenticated;
GRANT ALL ON TABLE public.community_links TO service_role;
DROP POLICY IF EXISTS "Allow public read community" ON public.community_links;
CREATE POLICY "Allow public read community" ON public.community_links FOR SELECT USING (is_active = true);

CREATE TABLE IF NOT EXISTS public.bots_data (
    uuid UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bot_id TEXT NOT NULL UNIQUE,
    bot_name TEXT NOT NULL,
    bot_file_url TEXT,
    bot_description TEXT,
    bot_category TEXT DEFAULT 'uncategorized',
    is_featured BOOLEAN NOT NULL DEFAULT false,
    is_premium BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_archived BOOLEAN NOT NULL DEFAULT false
);
ALTER TABLE public.bots_data ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bots_data TO service_role;
GRANT SELECT ON TABLE public.bots_data TO anon, authenticated;
DROP POLICY IF EXISTS "Allow public read bots" ON public.bots_data;
CREATE POLICY "Allow public read bots" ON public.bots_data FOR SELECT USING (is_archived = false);

CREATE TABLE IF NOT EXISTS public.bot_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    display_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.bot_categories ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.bot_categories TO anon, authenticated;
GRANT ALL ON TABLE public.bot_categories TO service_role;
DROP POLICY IF EXISTS "Allow public read categories" ON public.bot_categories;
CREATE POLICY "Allow public read categories" ON public.bot_categories FOR SELECT USING (true);

CREATE TABLE IF NOT EXISTS public.user_activity (
    deriv_loginid TEXT PRIMARY KEY,
    is_active BOOLEAN NOT NULL DEFAULT true,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_active_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.user_activity ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.user_activity TO service_role;

INSERT INTO public.app_settings (key, value, description) VALUES
    ('app_id', '3558zVCzEQFe4ptsXiUHR', 'Deriv OAuth client id (owner-supplied Premium app)'),
    ('app_name', 'Smart Traders Premium', 'Brand name'),
    ('default_theme_preset', 'default-light', 'Default theme preset'),
    ('featured_theme_presets', '[]', 'Featured theme presets'),
    ('community_modal_enabled', 'true', 'Community modal flag'),
    ('theme_selector_enabled', 'true', 'Theme selector flag'),
    ('trading_lab_histogram_over_under', '', 'Trading Lab histogram config'),
    ('trading_lab_histogram_even_odd', '', 'Trading Lab histogram config'),
    ('trading_lab_histogram_matches', '', 'Trading Lab histogram config'),
    ('trading_lab_histogram_rise_fall', '', 'Trading Lab histogram config'),
    ('premium_autonomous_enabled', 'true', 'Master switch: autonomous (offline) trading allowed'),
    ('premium_max_recovery_rounds', '8', 'Server-side ceiling for recovery rounds'),
    ('premium_max_trades_per_session', '500', 'Server-side ceiling for trades per session'),
    ('premium_global_new_buys_enabled', 'false', 'Emergency global stop for NEW purchases (live gate)'),
    ('premium_min_autonomous_seconds', '900', 'Minimum contract seconds for autonomous eligibility (>=15 min)')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------
-- 3. Premium membership: profiles, payment claims, codes, subscriptions,
--    trading permissions
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    display_name TEXT,
    status TEXT NOT NULL DEFAULT 'pending_approval'
        CHECK (status IN ('pending_approval','approved','rejected','suspended')),
    rejection_reason TEXT,
    approved_at TIMESTAMPTZ,
    approved_by TEXT,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;
DROP POLICY IF EXISTS "Own profile select" ON public.profiles;
DROP POLICY IF EXISTS "Own profile update" ON public.profiles;
CREATE POLICY "Own profile select" ON public.profiles FOR SELECT USING (auth.uid() = id);
CREATE POLICY "Own profile update" ON public.profiles FOR UPDATE
    USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- Auto-create a pending profile on signup (email verification handled by Supabase Auth).
CREATE OR REPLACE FUNCTION public.fn_handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, email, status)
    VALUES (NEW.id, NEW.email, 'pending_approval')
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_on_auth_user_created ON auth.users;
CREATE TRIGGER trg_on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.fn_handle_new_user();

CREATE TABLE IF NOT EXISTS public.payment_claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    method TEXT NOT NULL DEFAULT 'manual',
    reference TEXT,
    note TEXT,
    evidence_url TEXT,
    status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','verified','rejected')),
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at TIMESTAMPTZ,
    reviewed_by TEXT,
    reject_reason TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.payment_claims ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.payment_claims TO authenticated;
GRANT ALL ON TABLE public.payment_claims TO service_role;
DROP POLICY IF EXISTS "Own claim select" ON public.payment_claims;
DROP POLICY IF EXISTS "Own claim insert" ON public.payment_claims;
CREATE POLICY "Own claim select" ON public.payment_claims FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Own claim insert" ON public.payment_claims FOR INSERT
    WITH CHECK (auth.uid() = user_id AND status = 'submitted');
-- Only one open claim per user at a time
CREATE UNIQUE INDEX IF NOT EXISTS uq_open_claim_per_user ON public.payment_claims (user_id) WHERE status = 'submitted';

CREATE TABLE IF NOT EXISTS public.access_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code_hash TEXT NOT NULL UNIQUE,
    code_hint TEXT,
    purpose TEXT NOT NULL DEFAULT 'premium_access',
    intended_email TEXT,
    issued_by TEXT,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    redeemed_at TIMESTAMPTZ,
    redeemed_by UUID,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','redeemed','revoked','expired'))
);
ALTER TABLE public.access_codes ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.access_codes TO service_role;
CREATE POLICY "Deny client code reads" ON public.access_codes FOR SELECT USING (false);
CREATE POLICY "Deny client code writes" ON public.access_codes FOR ALL USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.code_redemptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code_id UUID NOT NULL UNIQUE REFERENCES public.access_codes(id),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    context JSONB
);
ALTER TABLE public.code_redemptions ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.code_redemptions TO service_role;
CREATE POLICY "Deny client redemption reads" ON public.code_redemptions FOR SELECT USING (false);

CREATE TABLE IF NOT EXISTS public.subscription_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    unit TEXT NOT NULL CHECK (unit IN ('week','month','year')),
    count INTEGER NOT NULL CHECK (count > 0),
    price NUMERIC(12,2),
    currency TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.subscription_plans TO authenticated;
GRANT ALL ON TABLE public.subscription_plans TO service_role;
DROP POLICY IF EXISTS "Plans readable" ON public.subscription_plans;
CREATE POLICY "Plans readable" ON public.subscription_plans FOR SELECT USING (is_active = true);

INSERT INTO public.subscription_plans (name, unit, count, price, currency) VALUES
    ('1 Week', 'week', 1, NULL, NULL),
    ('1 Month', 'month', 1, NULL, NULL),
    ('3 Months', 'month', 3, NULL, NULL),
    ('1 Year', 'year', 1, NULL, NULL)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    plan_id UUID REFERENCES public.subscription_plans(id),
    plan_name TEXT,
    starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','revoked','suspended','pending_start')),
    source TEXT NOT NULL DEFAULT 'approval' CHECK (source IN ('approval','extension','renewal','admin_grant')),
    granted_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.subscriptions TO authenticated;
GRANT ALL ON TABLE public.subscriptions TO service_role;
DROP POLICY IF EXISTS "Own subscription select" ON public.subscriptions;
CREATE POLICY "Own subscription select" ON public.subscriptions FOR SELECT USING (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON public.subscriptions (user_id, status, expires_at);

CREATE TABLE IF NOT EXISTS public.trading_permissions (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT false,
    updated_by TEXT,
    reason TEXT,
    revocation_epoch BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.trading_permissions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.trading_permissions TO authenticated;
GRANT ALL ON TABLE public.trading_permissions TO service_role;
DROP POLICY IF EXISTS "Own trading permission select" ON public.trading_permissions;
CREATE POLICY "Own trading permission select" ON public.trading_permissions FOR SELECT USING (auth.uid() = user_id);

INSERT INTO public.trading_permissions (user_id, enabled)
SELECT id, false FROM public.profiles
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.fn_sync_trading_permission_row()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.trading_permissions (user_id, enabled) VALUES (NEW.id, false)
    ON CONFLICT (user_id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
DROP TRIGGER IF EXISTS trg_sync_trading_permission ON public.profiles;
CREATE TRIGGER trg_sync_trading_permission AFTER INSERT ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.fn_sync_trading_permission_row();

-- ---------------------------------------------------------------------
-- 4. Audit + incidents
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_audit_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    old_state JSONB,
    new_state JSONB,
    reason TEXT,
    request_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_audit_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.admin_audit_events TO service_role;
CREATE POLICY "Deny client audit reads" ON public.admin_audit_events FOR SELECT USING (false);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.admin_audit_events (created_at DESC);

CREATE TABLE IF NOT EXISTS public.security_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info',
    context JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.security_events TO service_role;
CREATE POLICY "Deny client security reads" ON public.security_events FOR SELECT USING (false);

CREATE TABLE IF NOT EXISTS public.system_incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','resolved')),
    message TEXT NOT NULL,
    context JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.system_incidents ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.system_incidents TO service_role;
CREATE POLICY "Deny client incident reads" ON public.system_incidents FOR SELECT USING (false);

-- =====================================================================
-- SMART TRADERS PREMIUM — migration 0002: trading automation core
-- Offline/autonomous sessions, intents, contracts, settlements, ledger,
-- journal, scheduler checkpoints, reconciliation queue, admin RPCs.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Deriv connections (encrypted credentials, never client-readable)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.deriv_connections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    loginid TEXT NOT NULL,
    is_virtual BOOLEAN NOT NULL DEFAULT true,
    currency TEXT,
    encrypted_token TEXT NOT NULL,
    token_iv TEXT,
    token_tag TEXT,
    auth_method TEXT NOT NULL DEFAULT 'api_token',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, loginid)
);
ALTER TABLE public.deriv_connections ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.deriv_connections TO service_role;
CREATE POLICY "Deny client connection reads" ON public.deriv_connections FOR SELECT USING (false);

-- Safe column subset for user-facing reads (encToken columns excluded by design).
-- Implemented as a SECURITY DEFINER function because Postgres does not support
-- RLS policies on views; called server-side with the authenticated user id.
CREATE OR REPLACE FUNCTION public.fn_list_my_connections(p_user_id UUID)
RETURNS TABLE (id UUID, loginid TEXT, is_virtual BOOLEAN, currency TEXT,
               auth_method TEXT, status TEXT, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ) AS $$
BEGIN
    RETURN QUERY
    SELECT c.id, c.loginid, c.is_virtual, c.currency, c.auth_method, c.status, c.created_at, c.updated_at
    FROM public.deriv_connections c
    WHERE c.user_id = p_user_id
    ORDER BY c.created_at DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION public.fn_list_my_connections(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_list_my_connections(UUID) TO service_role;

-- ---------------------------------------------------------------------
-- 2. Bot sessions
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bot_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    deriv_connection_id UUID REFERENCES public.deriv_connections(id),
    loginid TEXT NOT NULL,
    is_virtual BOOLEAN NOT NULL DEFAULT true,
    mode TEXT NOT NULL DEFAULT 'supervised' CHECK (mode IN ('supervised','autonomous')),
    strategy_key TEXT NOT NULL DEFAULT 'continuation',
    strategy_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    symbol TEXT NOT NULL,
    contract_type TEXT NOT NULL,
    currency TEXT,
    base_stake NUMERIC(20,2) NOT NULL DEFAULT 0,
    current_stake NUMERIC(20,2) NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    duration_label TEXT,
    status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','scheduled','running','waiting_contract','stop_requested','stopped','completed','suspended','error')),
    generation BIGINT NOT NULL DEFAULT 0,
    permission_epoch BIGINT NOT NULL DEFAULT 0,
    trade_count INTEGER NOT NULL DEFAULT 0,
    win_count INTEGER NOT NULL DEFAULT 0,
    loss_count INTEGER NOT NULL DEFAULT 0,
    cumulative_pl NUMERIC(20,2) NOT NULL DEFAULT 0,
    recovery_level INTEGER NOT NULL DEFAULT 0,
    take_profit NUMERIC(20,2),
    stop_loss NUMERIC(20,2),
    max_trades INTEGER NOT NULL DEFAULT 50,
    max_recovery_rounds INTEGER NOT NULL DEFAULT 8,
    scheduled_entry TIMESTAMPTZ,
    session_end TIMESTAMPTZ,
    next_check_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    stop_reason TEXT,
    last_error TEXT,
    started_at TIMESTAMPTZ,
    stopped_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.bot_sessions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.bot_sessions TO authenticated;
GRANT ALL ON TABLE public.bot_sessions TO service_role;
DROP POLICY IF EXISTS "Own session select" ON public.bot_sessions;
DROP POLICY IF EXISTS "Own session insert" ON public.bot_sessions;
CREATE POLICY "Own session select" ON public.bot_sessions FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Own session insert" ON public.bot_sessions FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_due ON public.bot_sessions (status, next_check_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON public.bot_sessions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.session_commands (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.bot_sessions(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    command TEXT NOT NULL CHECK (command IN ('start','stop','pause','resume','config_update','admin_stop','admin_suspend')),
    actor TEXT NOT NULL,
    payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    applied_at TIMESTAMPTZ
);
ALTER TABLE public.session_commands ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.session_commands TO authenticated;
GRANT ALL ON TABLE public.session_commands TO service_role;
DROP POLICY IF EXISTS "Own command select" ON public.session_commands;
DROP POLICY IF EXISTS "Own command insert" ON public.session_commands;
CREATE POLICY "Own command select" ON public.session_commands FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Own command insert" ON public.session_commands FOR INSERT
    WITH CHECK (auth.uid() = user_id AND command IN ('start','stop'));

-- ---------------------------------------------------------------------
-- 3. Trade intents (durable, fenced, one active per session)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trade_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.bot_sessions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    loginid TEXT NOT NULL,
    generation BIGINT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_flight','unknown','confirmed','rejected','cancelled','expired')),
    symbol TEXT NOT NULL,
    contract_type TEXT NOT NULL,
    stake NUMERIC(20,2) NOT NULL,
    duration_seconds INTEGER,
    params JSONB,
    req_id TEXT,
    broker_contract_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);
ALTER TABLE public.trade_intents ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.trade_intents TO authenticated;
GRANT ALL ON TABLE public.trade_intents TO service_role;
DROP POLICY IF EXISTS "Own intent select" ON public.trade_intents;
CREATE POLICY "Own intent select" ON public.trade_intents FOR SELECT USING (auth.uid() = user_id);
-- At most one active intent per session at any time (duplicate-purchase guard)
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_intent_per_session
    ON public.trade_intents (session_id) WHERE status IN ('pending','in_flight','unknown');
CREATE INDEX IF NOT EXISTS idx_intents_session ON public.trade_intents (session_id, created_at DESC);

-- ---------------------------------------------------------------------
-- 4. Broker contracts, settlements, ledger
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.broker_contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    session_id UUID REFERENCES public.bot_sessions(id) ON DELETE SET NULL,
    intent_id UUID REFERENCES public.trade_intents(id) ON DELETE SET NULL,
    loginid TEXT NOT NULL,
    broker_contract_id TEXT NOT NULL,
    symbol TEXT,
    contract_type TEXT,
    stake NUMERIC(20,2),
    payout NUMERIC(20,2),
    purchase_time TIMESTAMPTZ,
    expiry_time TIMESTAMPTZ,
    is_sold BOOLEAN NOT NULL DEFAULT false,
    sell_time TIMESTAMPTZ,
    sell_price NUMERIC(20,2),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled','sold')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (loginid, broker_contract_id)
);
ALTER TABLE public.broker_contracts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.broker_contracts TO authenticated;
GRANT ALL ON TABLE public.broker_contracts TO service_role;
DROP POLICY IF EXISTS "Own contract select" ON public.broker_contracts;
CREATE POLICY "Own contract select" ON public.broker_contracts FOR SELECT USING (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS idx_contracts_user ON public.broker_contracts (user_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_open ON public.broker_contracts (status, expiry_time);

CREATE TABLE IF NOT EXISTS public.trade_settlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    loginid TEXT NOT NULL,
    broker_contract_id TEXT NOT NULL,
    contract_id_uuid UUID REFERENCES public.broker_contracts(id),
    profit NUMERIC(20,2) NOT NULL,
    settled_at TIMESTAMPTZ NOT NULL,
    session_id UUID,
    user_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (loginid, broker_contract_id)
);
ALTER TABLE public.trade_settlements ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.trade_settlements TO service_role;
CREATE POLICY "Deny client settlement reads" ON public.trade_settlements FOR SELECT USING (false);

CREATE TABLE IF NOT EXISTS public.ledger_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id UUID,
    session_id UUID,
    origin TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    amount NUMERIC(20,2) NOT NULL,
    currency TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.ledger_events ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.ledger_events TO service_role;
CREATE POLICY "Deny client ledger reads" ON public.ledger_events FOR SELECT USING (false);

-- ---------------------------------------------------------------------
-- 5. Trading journal (user-owned; soft delete)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.journal_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    session_id UUID,
    loginid TEXT,
    broker_contract_id TEXT,
    symbol TEXT,
    contract_type TEXT,
    duration_label TEXT,
    prediction TEXT,
    stake NUMERIC(20,2),
    payout NUMERIC(20,2),
    profit NUMERIC(20,2),
    currency TEXT,
    mode TEXT DEFAULT 'supervised',
    purchased_at TIMESTAMPTZ,
    settled_at TIMESTAMPTZ,
    notes TEXT DEFAULT '',
    is_deleted BOOLEAN NOT NULL DEFAULT false,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.journal_entries TO authenticated;
GRANT ALL ON TABLE public.journal_entries TO service_role;
DROP POLICY IF EXISTS "Own journal all" ON public.journal_entries;
CREATE POLICY "Own journal all" ON public.journal_entries FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS idx_journal_user ON public.journal_entries (user_id, purchased_at DESC);

-- ---------------------------------------------------------------------
-- 6. Scheduler checkpoints + reconciliation queue
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.scheduler_checkpoints (
    session_id UUID PRIMARY KEY REFERENCES public.bot_sessions(id) ON DELETE CASCADE,
    next_alarm_at TIMESTAMPTZ,
    last_attempt_at TIMESTAMPTZ,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.scheduler_checkpoints ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.scheduler_checkpoints TO service_role;
CREATE POLICY "Deny client checkpoint reads" ON public.scheduler_checkpoints FOR SELECT USING (false);

CREATE TABLE IF NOT EXISTS public.reconciliation_tasks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    task_key TEXT NOT NULL UNIQUE,
    session_id UUID,
    due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    priority INTEGER NOT NULL DEFAULT 5,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 6,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','claimed','done','failed','abandoned')),
    payload JSONB,
    last_error TEXT,
    claimed_by TEXT,
    claimed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.reconciliation_tasks ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.reconciliation_tasks TO service_role;
CREATE POLICY "Deny client task reads" ON public.reconciliation_tasks FOR SELECT USING (false);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON public.reconciliation_tasks (status, due_at);

-- ---------------------------------------------------------------------
-- 7. Entitlement helpers + atomic admin/user functions
-- ---------------------------------------------------------------------
-- True when the user has premium access right now (DB clock authoritative).
CREATE OR REPLACE FUNCTION public.fn_has_active_subscription(p_user_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.subscriptions s
        JOIN public.profiles p ON p.id = s.user_id
        WHERE s.user_id = p_user_id
          AND s.status = 'active'
          AND s.starts_at <= now()
          AND s.expires_at > now()
          AND p.status = 'approved'
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- True when trading is explicitly enabled AND a subscription is active.
CREATE OR REPLACE FUNCTION public.fn_is_trading_enabled(p_user_id UUID)
RETURNS BOOLEAN AS $$
DECLARE v_epoch BIGINT; v_enabled BOOLEAN;
BEGIN
    SELECT tp.enabled, tp.revocation_epoch INTO v_enabled, v_epoch
    FROM public.trading_permissions tp WHERE tp.user_id = p_user_id;
    IF v_enabled IS NOT TRUE THEN RETURN false; END IF;
    RETURN public.fn_has_active_subscription(p_user_id);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- Issue a one-time access code. Returns the plaintext code exactly once.
CREATE OR REPLACE FUNCTION public.fn_issue_access_code(
    p_actor TEXT, p_expires_hours INT DEFAULT 48,
    p_intended_email TEXT DEFAULT NULL, p_purpose TEXT DEFAULT 'premium_access'
)
RETURNS JSON AS $$
DECLARE
    v_code TEXT; v_id UUID; v_alphabet TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    v_i INT; v_bytes BYTEA;
BEGIN
    v_bytes := extensions.gen_random_bytes(12);
    v_code := 'STP-';
    FOR v_i IN 0..11 LOOP
        v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, v_i) % 32) + 1, 1);
        IF v_i IN (3, 7) THEN v_code := v_code || '-'; END IF;
    END LOOP;
    INSERT INTO public.access_codes (code_hash, code_hint, purpose, intended_email, issued_by, expires_at)
    VALUES (encode(extensions.digest(v_code, 'sha256'), 'hex'), right(v_code, 4), p_purpose, p_intended_email, p_actor,
            now() + make_interval(hours => p_expires_hours))
    RETURNING id INTO v_id;
    RETURN json_build_object('code', v_code, 'id', v_id, 'expires_at', now() + make_interval(hours => p_expires_hours));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_issue_access_code(TEXT, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_issue_access_code(TEXT, INT, TEXT, TEXT) TO service_role;

-- Atomic code redemption (attempt limits, expiry, one-time). Callable by the
-- authenticated user through the serverless API only.
CREATE OR REPLACE FUNCTION public.fn_redeem_code(p_user_id UUID, p_code TEXT)
RETURNS JSON AS $$
DECLARE
    v_hash TEXT := encode(extensions.digest(upper(trim(p_code)), 'sha256'), 'hex');
    v_code public.access_codes%ROWTYPE;
    v_already_has BOOLEAN;
BEGIN
    SELECT * INTO v_code FROM public.access_codes WHERE code_hash = v_hash FOR UPDATE;
    IF v_code.id IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Code not found');
    END IF;
    SELECT EXISTS (SELECT 1 FROM public.code_redemptions r WHERE r.user_id = p_user_id
                   AND EXISTS (SELECT 1 FROM public.access_codes c2 WHERE c2.id = r.code_id AND c2.purpose = v_code.purpose))
    INTO v_already_has;
    IF v_already_has THEN
        RETURN json_build_object('success', false, 'error', 'A code was already redeemed for this account');
    END IF;
    IF v_code.status = 'revoked' THEN RETURN json_build_object('success', false, 'error', 'Code has been revoked'); END IF;
    IF v_code.status = 'redeemed' THEN RETURN json_build_object('success', false, 'error', 'Code already used'); END IF;
    IF v_code.expires_at < now() THEN
        UPDATE public.access_codes SET status = 'expired' WHERE id = v_code.id;
        RETURN json_build_object('success', false, 'error', 'Code has expired');
    END IF;
    IF v_code.attempts >= v_code.max_attempts THEN
        UPDATE public.access_codes SET status = 'revoked' WHERE id = v_code.id;
        RETURN json_build_object('success', false, 'error', 'Too many attempts — code locked');
    END IF;
    IF v_code.intended_email IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND lower(email) = lower(v_code.intended_email)) THEN
            UPDATE public.access_codes SET attempts = attempts + 1 WHERE id = v_code.id;
            RETURN json_build_object('success', false, 'error', 'This code is bound to a different email');
        END IF;
    END IF;

    UPDATE public.access_codes SET status = 'redeemed', redeemed_at = now(), redeemed_by = p_user_id
    WHERE id = v_code.id;
    INSERT INTO public.code_redemptions (code_id, user_id, context)
    VALUES (v_code.id, p_user_id, json_build_object('via', 'api'));

    INSERT INTO public.security_events (type, severity, context)
    VALUES ('code_redeemed', 'info', json_build_object('user_id', p_user_id, 'code_id', v_code.id));

    RETURN json_build_object('success', true, 'purpose', v_code.purpose);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_redeem_code(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_redeem_code(UUID, TEXT) TO service_role;

-- Approve a user: profiles.status + active subscription with calendar expiry.
CREATE OR REPLACE FUNCTION public.fn_approve_user(
    p_user_id UUID, p_actor TEXT, p_plan_id UUID DEFAULT NULL,
    p_start_mode TEXT DEFAULT 'now', p_start_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE v_plan RECORD; v_start TIMESTAMPTZ; v_expires TIMESTAMPTZ; v_sub_id UUID;
BEGIN
    SELECT * INTO v_plan FROM public.subscription_plans
    WHERE id = COALESCE(p_plan_id, (SELECT id FROM public.subscription_plans WHERE name = '1 Month' LIMIT 1));
    IF v_plan.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Plan not found'); END IF;

    v_start := CASE WHEN p_start_mode = 'scheduled' AND p_start_at IS NOT NULL THEN p_start_at ELSE now() END;
    v_expires := CASE v_plan.unit
        WHEN 'week'  THEN v_start + (v_plan.count * interval '1 week')
        WHEN 'month' THEN v_start + make_interval(months => v_plan.count)
        WHEN 'year'  THEN v_start + make_interval(years => v_plan.count)
    END;

    UPDATE public.profiles
    SET status = 'approved', approved_at = now(), approved_by = p_actor,
        rejection_reason = NULL, updated_at = now()
    WHERE id = p_user_id;

    -- Revoke any still-active subscriptions before granting (non-overlapping)
    UPDATE public.subscriptions SET status = 'revoked', updated_at = now()
    WHERE user_id = p_user_id AND status = 'active';

    INSERT INTO public.subscriptions (user_id, plan_id, plan_name, starts_at, expires_at,
        status, source, granted_by)
    VALUES (p_user_id, v_plan.id, v_plan.name, v_start, v_expires,
        CASE WHEN v_start > now() THEN 'pending_start' ELSE 'active' END, 'approval', p_actor)
    RETURNING id INTO v_sub_id;

    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason)
    VALUES (p_actor, 'approve_user', 'profile', p_user_id::text, NULL,
            json_build_object('plan', v_plan.name, 'starts_at', v_start, 'expires_at', v_expires, 'subscription_id', v_sub_id),
            'membership approval');

    RETURN json_build_object('success', true, 'subscription_id', v_sub_id,
        'starts_at', v_start, 'expires_at', v_expires, 'plan', v_plan.name);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_approve_user(UUID, TEXT, UUID, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_approve_user(UUID, TEXT, UUID, TEXT, TIMESTAMPTZ) TO service_role;

-- Extend / renew a subscription (calendar-aware), audited + idempotent via p_request_id.
CREATE OR REPLACE FUNCTION public.fn_extend_subscription(
    p_subscription_id UUID, p_unit TEXT, p_count INT, p_actor TEXT, p_reason TEXT DEFAULT NULL,
    p_request_id TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE v_sub RECORD; v_new_expires TIMESTAMPTZ; v_base TIMESTAMPTZ;
BEGIN
    IF p_request_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.admin_audit_events
                   WHERE action = 'extend_subscription' AND request_id = p_request_id) THEN
            RETURN json_build_object('success', true, 'idempotent', true);
        END IF;
    END IF;
    SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id;
    IF v_sub.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Subscription not found'); END IF;
    v_base := GREATEST(v_sub.expires_at, now());
    v_new_expires := CASE p_unit
        WHEN 'week'  THEN v_base + (p_count * interval '1 week')
        WHEN 'month' THEN v_base + make_interval(months => p_count)
        WHEN 'year'  THEN v_base + make_interval(years => p_count)
        ELSE NULL END;
    IF v_new_expires IS NULL THEN RETURN json_build_object('success', false, 'error', 'Invalid unit'); END IF;

    UPDATE public.subscriptions
    SET expires_at = v_new_expires,
        status = CASE WHEN status IN ('active','expired') THEN 'active' ELSE status END,
        source = 'extension', updated_at = now()
    WHERE id = p_subscription_id;

    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason, request_id)
    VALUES (p_actor, 'extend_subscription', 'subscription', p_subscription_id::text,
            json_build_object('expires_at', v_sub.expires_at), json_build_object('expires_at', v_new_expires),
            p_reason, p_request_id);
    RETURN json_build_object('success', true, 'expires_at', v_new_expires);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_extend_subscription(UUID, TEXT, INT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_extend_subscription(UUID, TEXT, INT, TEXT, TEXT, TEXT) TO service_role;

-- Independent trading permission toggle (epoch bumped on every change; disable bumps epoch).
CREATE OR REPLACE FUNCTION public.fn_set_trading_permission(
    p_user_id UUID, p_enabled BOOLEAN, p_actor TEXT, p_reason TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE v_old BOOLEAN;
BEGIN
    SELECT enabled INTO v_old FROM public.trading_permissions WHERE user_id = p_user_id;
    INSERT INTO public.trading_permissions (user_id, enabled, updated_by, reason, revocation_epoch, updated_at)
    VALUES (p_user_id, p_enabled, p_actor, p_reason,
            CASE WHEN p_enabled THEN 0 ELSE COALESCE((SELECT revocation_epoch FROM public.trading_permissions WHERE user_id = p_user_id), 0) + 1 END,
            now())
    ON CONFLICT (user_id) DO UPDATE
    SET enabled = p_enabled, updated_by = p_actor, reason = p_reason,
        revocation_epoch = CASE WHEN p_enabled THEN trading_permissions.revocation_epoch
                                ELSE trading_permissions.revocation_epoch + 1 END,
        updated_at = now();

    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason)
    VALUES (p_actor, 'set_trading_permission', 'profile', p_user_id::text,
            json_build_object('enabled', v_old), json_build_object('enabled', p_enabled), p_reason);
    RETURN json_build_object('success', true, 'enabled', p_enabled);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_set_trading_permission(UUID, BOOLEAN, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_set_trading_permission(UUID, BOOLEAN, TEXT, TEXT) TO service_role;

-- Membership lifecycle transitions (reject/suspend/revoke/verify payment).
CREATE OR REPLACE FUNCTION public.fn_set_profile_status(
    p_user_id UUID, p_status TEXT, p_actor TEXT, p_reason TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE v_old TEXT;
BEGIN
    IF p_status NOT IN ('pending_approval','approved','rejected','suspended') THEN
        RETURN json_build_object('success', false, 'error', 'Invalid status');
    END IF;
    SELECT status INTO v_old FROM public.profiles WHERE id = p_user_id;
    IF v_old IS NULL THEN RETURN json_build_object('success', false, 'error', 'Profile not found'); END IF;
    UPDATE public.profiles SET status = p_status, rejection_reason = p_reason, updated_at = now()
    WHERE id = p_user_id;
    IF p_status IN ('rejected','suspended') THEN
        UPDATE public.subscriptions SET status = 'revoked', updated_at = now()
        WHERE user_id = p_user_id AND status = 'active';
    END IF;
    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason)
    VALUES (p_actor, 'set_profile_status', 'profile', p_user_id::text,
            json_build_object('status', v_old), json_build_object('status', p_status), p_reason);
    RETURN json_build_object('success', true, 'status', p_status);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_set_profile_status(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_set_profile_status(UUID, TEXT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_review_payment_claim(
    p_claim_id UUID, p_outcome TEXT, p_actor TEXT, p_reason TEXT DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE v_claim RECORD;
BEGIN
    SELECT * INTO v_claim FROM public.payment_claims WHERE id = p_claim_id;
    IF v_claim.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Claim not found'); END IF;
    IF p_outcome NOT IN ('verified','rejected') THEN RETURN json_build_object('success', false, 'error', 'Invalid outcome'); END IF;
    UPDATE public.payment_claims
    SET status = p_outcome, reviewed_at = now(), reviewed_by = p_actor, reject_reason = p_reason, updated_at = now()
    WHERE id = p_claim_id;
    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason)
    VALUES (p_actor, 'review_payment_claim', 'payment_claim', p_claim_id::text,
            json_build_object('status', v_claim.status), json_build_object('status', p_outcome), p_reason);
    RETURN json_build_object('success', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_review_payment_claim(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_review_payment_claim(UUID, TEXT, TEXT, TEXT) TO service_role;

-- Expiry sweep (maintenance; protected operations re-check anyway).
CREATE OR REPLACE FUNCTION public.fn_expire_subscriptions()
RETURNS INTEGER AS $$
DECLARE v_count INT;
BEGIN
    UPDATE public.subscriptions SET status = 'expired', updated_at = now()
    WHERE status = 'active' AND expires_at <= now();
    GET DIAGNOSTICS v_count = ROW_COUNT;
    UPDATE public.access_codes SET status = 'expired'
    WHERE status = 'active' AND expires_at < now();
    RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION public.fn_expire_subscriptions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_expire_subscriptions() TO service_role;

-- Stop a session with fencing (user or admin). Cancels unsubmitted intents.
CREATE OR REPLACE FUNCTION public.fn_request_stop(
    p_session_id UUID, p_actor TEXT, p_reason TEXT DEFAULT 'manual_stop', p_fencing_user UUID DEFAULT NULL
)
RETURNS JSON AS $$
DECLARE v_session RECORD;
BEGIN
    SELECT * INTO v_session FROM public.bot_sessions WHERE id = p_session_id FOR UPDATE;
    IF v_session.id IS NULL THEN RETURN json_build_object('success', false, 'error', 'Session not found'); END IF;
    IF p_fencing_user IS NOT NULL AND v_session.user_id <> p_fencing_user THEN
        RETURN json_build_object('success', false, 'error', 'Not your session');
    END IF;
    IF v_session.status IN ('stopped','completed') THEN
        RETURN json_build_object('success', true, 'already_stopped', true);
    END IF;
    UPDATE public.bot_sessions
    SET status = 'stopped', generation = generation + 1, stopped_at = now(),
        stop_reason = p_reason, next_check_at = now(), updated_at = now()
    WHERE id = p_session_id;
    UPDATE public.trade_intents
    SET status = 'cancelled', resolved_at = now()
    WHERE session_id = p_session_id AND status = 'pending';
    INSERT INTO public.session_commands (session_id, user_id, command, actor, payload)
    VALUES (p_session_id, v_session.user_id, 'stop', p_actor, json_build_object('reason', p_reason));
    RETURN json_build_object('success', true, 'generation', v_session.generation + 1);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_request_stop(UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_request_stop(UUID, TEXT, TEXT, UUID) TO service_role;
-- User-facing stop (authenticated via RLS-safe wrapper used by the API).
CREATE OR REPLACE FUNCTION public.fn_user_request_stop(p_session_id UUID, p_user_id UUID)
RETURNS JSON AS $$
BEGIN
    RETURN public.fn_request_stop(p_session_id, 'user:' || p_user_id::text, 'manual_stop', p_user_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION public.fn_user_request_stop(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_user_request_stop(UUID, UUID) TO service_role;

-- Idempotently post a settlement ledger event. Returns true when first insert.
CREATE OR REPLACE FUNCTION public.fn_post_settlement_once(
    p_loginid TEXT, p_broker_contract_id TEXT, p_user_id UUID, p_session_id UUID,
    p_profit NUMERIC, p_contract_uuid UUID DEFAULT NULL, p_settled_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS BOOLEAN AS $$
DECLARE v_origin TEXT := 'settlement:' || p_loginid || ':' || p_broker_contract_id;
        v_inserted BOOLEAN := false;
BEGIN
    INSERT INTO public.trade_settlements (loginid, broker_contract_id, contract_id_uuid, profit, settled_at, session_id, user_id)
    VALUES (p_loginid, p_broker_contract_id, p_contract_uuid, p_profit,
            COALESCE(p_settled_at, now()), p_session_id, p_user_id)
    ON CONFLICT (loginid, broker_contract_id) DO NOTHING;
    IF FOUND THEN v_inserted := true; END IF;
    INSERT INTO public.ledger_events (user_id, session_id, origin, event_type, amount, currency)
    VALUES (p_user_id, p_session_id, v_origin, 'settlement', p_profit, NULL)
    ON CONFLICT (origin) DO NOTHING;
    RETURN v_inserted;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;
REVOKE ALL ON FUNCTION public.fn_post_settlement_once(TEXT, TEXT, UUID, UUID, NUMERIC, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_post_settlement_once(TEXT, TEXT, UUID, UUID, NUMERIC, UUID, TIMESTAMPTZ) TO service_role;

-- Atomic claim of due reconciliation work for a sweep worker.
CREATE OR REPLACE FUNCTION public.fn_claim_reconciliation_tasks(p_limit INT, p_worker TEXT)
RETURNS TABLE (id BIGINT, task_key TEXT, session_id UUID, payload JSONB, attempts INT) AS $$
DECLARE v_now TIMESTAMPTZ := now();
BEGIN
    RETURN QUERY
    WITH claimed AS (
        SELECT t.id FROM public.reconciliation_tasks t
        WHERE t.status = 'pending' AND t.due_at <= v_now
        ORDER BY t.priority ASC, t.due_at ASC
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.reconciliation_tasks r
    SET status = 'claimed', claimed_by = p_worker, claimed_at = v_now,
        attempts = r.attempts + 1, updated_at = v_now
    FROM claimed c
    WHERE r.id = c.id
    RETURNING r.id, r.task_key, r.session_id, r.payload, r.attempts;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION public.fn_claim_reconciliation_tasks(INT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_reconciliation_tasks(INT, TEXT) TO service_role;

-- Sessions currently due for a monitor pass (skip locked for concurrency).
CREATE OR REPLACE FUNCTION public.fn_claim_due_sessions(p_limit INT, p_worker TEXT)
RETURNS TABLE (id UUID, user_id UUID, loginid TEXT, is_virtual BOOLEAN, mode TEXT,
               strategy_key TEXT, strategy_config JSONB, symbol TEXT, contract_type TEXT,
               currency TEXT, base_stake NUMERIC, current_stake NUMERIC, duration_seconds INT,
               status TEXT, generation BIGINT, permission_epoch BIGINT, trade_count INT,
               win_count INT, loss_count INT, cumulative_pl NUMERIC, recovery_level INT,
               take_profit NUMERIC, stop_loss NUMERIC, max_trades INT, max_recovery_rounds INT,
               session_end TIMESTAMPTZ) AS $$
BEGIN
    RETURN QUERY
    WITH due AS (
        SELECT s.id FROM public.bot_sessions s
        WHERE s.status IN ('running','waiting_contract','scheduled')
          AND s.next_check_at <= now()
          AND (s.session_end IS NULL OR s.session_end > now())
          AND EXISTS (SELECT 1 FROM public.deriv_connections dc
                      WHERE dc.id = s.deriv_connection_id AND dc.status = 'active')
        ORDER BY s.next_check_at ASC
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.bot_sessions b SET updated_at = now()
    FROM due d WHERE b.id = d.id
    RETURNING b.id, b.user_id, b.loginid, b.is_virtual, b.mode, b.strategy_key, b.strategy_config,
              b.symbol, b.contract_type, b.currency, b.base_stake, b.current_stake, b.duration_seconds,
              b.status, b.generation, b.permission_epoch, b.trade_count, b.win_count, b.loss_count,
              b.cumulative_pl, b.recovery_level, b.take_profit, b.stop_loss, b.max_trades,
              b.max_recovery_rounds, b.session_end;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION public.fn_claim_due_sessions(INT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_due_sessions(INT, TEXT) TO service_role;

-- Admin pause/revocation is an overlay, not a cancellation of paid time or a broker sale.
BEGIN;

CREATE TABLE public.premium_client_access_controls (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    trading_paused_at timestamptz,
    access_revoked_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.premium_client_access_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_client_access_controls FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.premium_client_access_controls TO service_role;

CREATE OR REPLACE FUNCTION public.fn_has_active_subscription(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.subscriptions s JOIN public.profiles p ON p.id = s.user_id
        WHERE s.user_id = p_user_id AND s.status = 'active' AND s.starts_at <= now() AND s.expires_at > now()
          AND p.status = 'approved'
          AND NOT EXISTS (SELECT 1 FROM public.premium_client_access_controls c
                           WHERE c.user_id = p_user_id AND c.access_revoked_at IS NOT NULL)
    );
$$;

CREATE OR REPLACE FUNCTION public.fn_is_trading_enabled(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT public.fn_has_active_subscription(p_user_id)
        AND NOT EXISTS (SELECT 1 FROM public.premium_client_access_controls c
                         WHERE c.user_id = p_user_id AND c.trading_paused_at IS NOT NULL);
$$;

-- Acquire this lock before any session row lock; the admin transition locks the
-- same profile FOR UPDATE. The dispatch check also fences an old epoch after resume.
CREATE FUNCTION public.fn_premium_lock_purchase_access(p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR SHARE;
    RETURN FOUND AND public.fn_is_trading_enabled(p_user_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_lock_purchase_access(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_lock_purchase_access(uuid) TO service_role;

CREATE FUNCTION public.fn_premium_existing_dispatch_allowed(p_user_id uuid, p_epoch bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT public.fn_is_trading_enabled(p_user_id)
        AND p_epoch = COALESCE((SELECT t.revocation_epoch FROM public.trading_permissions t WHERE t.user_id = p_user_id), 0);
$$;
REVOKE ALL ON FUNCTION public.fn_premium_existing_dispatch_allowed(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_existing_dispatch_allowed(uuid, bigint) TO service_role;

-- Pre-dispatch recheck replaces the existing session fetch, so the access fence
-- adds no separate membership round trip to the offline fast path.
CREATE FUNCTION public.fn_premium_existing_bot_dispatch_allowed(
    p_session_id uuid, p_expected_generation bigint, p_signal_lab boolean
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.bot_sessions s
        WHERE s.id = p_session_id AND s.generation = p_expected_generation
          AND s.status IN ('ready','running','waiting_contract')
          AND public.fn_premium_existing_dispatch_allowed(s.user_id, s.permission_epoch)
          AND (
              (NOT p_signal_lab AND s.strategy_key = 'rise_fall_settlement')
              OR (p_signal_lab AND s.strategy_key = 'signal_lab_rise_fall' AND EXISTS (
                  SELECT 1 FROM public.premium_signal_lab_layers l
                  JOIN public.premium_signal_lab_groups g ON g.id = l.group_id
                  WHERE l.session_id = s.id AND l.user_id = s.user_id AND g.stop_reason IS NULL
              ))
          )
    );
$$;
REVOKE ALL ON FUNCTION public.fn_premium_existing_bot_dispatch_allowed(uuid, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_existing_bot_dispatch_allowed(uuid, bigint, boolean) TO service_role;

CREATE FUNCTION public.fn_premium_change_client_access(
    p_user_id uuid, p_action text, p_reason text DEFAULT NULL, p_request_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    v_status text;
    v_state public.premium_client_access_controls%ROWTYPE;
    v_before jsonb;
    v_after jsonb;
    v_range_id uuid;
BEGIN
    IF p_action IS NULL OR p_action NOT IN ('pause', 'resume', 'revoke', 'reapprove') THEN
        RETURN jsonb_build_object('error', 'Invalid client access action', 'status', 400);
    END IF;
    SELECT status INTO v_status FROM public.profiles WHERE id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'Client not found', 'status', 404); END IF;
    IF v_status <> 'approved' THEN
        RETURN jsonb_build_object('error', 'This action requires an approved client profile', 'status', 409);
    END IF;
    SELECT * INTO v_state FROM public.premium_client_access_controls WHERE user_id = p_user_id;
    v_before := jsonb_build_object('trading_paused_at', v_state.trading_paused_at, 'access_revoked_at', v_state.access_revoked_at);

    IF p_action IN ('pause','resume') AND v_state.access_revoked_at IS NOT NULL THEN
        RETURN jsonb_build_object('error', 'Reapprove Premium access before editing trading permission', 'status', 409);
    END IF;
    CASE p_action
        WHEN 'pause' THEN v_state.trading_paused_at := COALESCE(v_state.trading_paused_at, now());
        WHEN 'resume' THEN v_state.trading_paused_at := NULL;
        WHEN 'revoke' THEN v_state.access_revoked_at := COALESCE(v_state.access_revoked_at, now());
        WHEN 'reapprove' THEN v_state.access_revoked_at := NULL;
    END CASE;
    v_after := jsonb_build_object('trading_paused_at', v_state.trading_paused_at, 'access_revoked_at', v_state.access_revoked_at);
    IF v_before IS DISTINCT FROM v_after THEN
        INSERT INTO public.premium_client_access_controls (user_id, trading_paused_at, access_revoked_at)
            VALUES (p_user_id, v_state.trading_paused_at, v_state.access_revoked_at)
        ON CONFLICT (user_id) DO UPDATE SET trading_paused_at = EXCLUDED.trading_paused_at,
            access_revoked_at = EXCLUDED.access_revoked_at, updated_at = now();
        IF p_action IN ('pause','revoke') THEN
            -- Do not touch open positions, existing reconciliation, broker credentials or paid subscription dates.
            -- Invalidate pre-transition sessions so a quick pause/resume cannot re-arm them.
            INSERT INTO public.trading_permissions (user_id, enabled, revocation_epoch, updated_by, reason, updated_at)
                VALUES (p_user_id, false, 1, 'admin', 'client ' || p_action, now())
            ON CONFLICT (user_id) DO UPDATE SET revocation_epoch = trading_permissions.revocation_epoch + 1,
                updated_by = 'admin', reason = 'client ' || p_action, updated_at = now();

            -- Fence queued work promptly, without changing in-flight intents or open positions.
            -- Workers reconcile those first and cannot reopen this generation.
            UPDATE public.bot_sessions
                SET status = CASE WHEN strategy_key IN ('rise_fall_settlement','signal_lab_rise_fall')
                                  THEN 'stopped' ELSE 'stop_requested' END,
                    stopped_at = CASE WHEN strategy_key IN ('rise_fall_settlement','signal_lab_rise_fall')
                                  THEN now() ELSE stopped_at END,
                    generation = generation + 1, stop_reason = 'client_access_' || p_action,
                    next_check_at = now(), updated_at = now()
                WHERE user_id = p_user_id AND status IN ('ready','scheduled','running','waiting_contract');

            FOR v_range_id IN
                SELECT id FROM public.range_sessions WHERE user_id = p_user_id
                  AND status NOT IN ('stop_requested','stopped','completed','suspended','error_requires_review','manually_sold')
                ORDER BY id FOR UPDATE
            LOOP
                UPDATE public.range_sessions SET status = 'stop_requested', generation = generation + 1,
                    stop_reason = 'client_access_' || p_action, updated_at = now() WHERE id = v_range_id;
                UPDATE public.range_events SET status = 'cancelled', updated_at = now()
                    WHERE session_id = v_range_id AND status = 'pending' AND kind IN ('entry_due','prepare_entry','bridge_due');
                PERFORM public.fn_range_finalize_requested_stop(v_range_id);
            END LOOP;
        END IF;
        INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason, request_id)
            VALUES ('admin', 'client_access_' || p_action, 'profile', p_user_id::text, v_before, v_after,
                NULLIF(left(btrim(p_reason), 500), ''), NULLIF(left(btrim(p_request_id), 128), ''));
    END IF;

    RETURN jsonb_build_object('success', true, 'access_controls', v_after,
        'premium_access_active', public.fn_has_active_subscription(p_user_id),
        'trading_enabled', public.fn_is_trading_enabled(p_user_id));
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_change_client_access(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_change_client_access(uuid, text, text, text) TO service_role;

-- Capture the profile epoch atomically at creation for Range sessions. Legacy
-- Range rows recorded zero; the claim only compares epochs for members whose
-- access overlay has been explicitly changed.
CREATE FUNCTION public.fn_premium_range_start_access()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        -- Server snapshots cannot reset the insertion-time epoch.
        NEW.permission_epoch := OLD.permission_epoch;
        RETURN NEW;
    END IF;
    -- saveSession can fall back to an ignore-duplicates upsert for an old generation.
    IF EXISTS (SELECT 1 FROM public.range_sessions WHERE id = NEW.id) THEN RETURN NEW; END IF;
    IF NOT public.fn_premium_lock_purchase_access(NEW.user_id) THEN
        RAISE EXCEPTION 'Active Premium trading permission is required' USING ERRCODE = '42501';
    END IF;
    NEW.permission_epoch := COALESCE((SELECT t.revocation_epoch FROM public.trading_permissions t WHERE t.user_id = NEW.user_id), 0);
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_range_start_access() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER premium_range_start_access BEFORE INSERT OR UPDATE OF permission_epoch ON public.range_sessions
    FOR EACH ROW EXECUTE FUNCTION public.fn_premium_range_start_access();

CREATE OR REPLACE FUNCTION public.fn_start_premium_rise_fall(
    p_user_id UUID,
    p_request_id UUID,
    p_connection_id UUID,
    p_loginid TEXT,
    p_is_virtual BOOLEAN,
    p_symbol TEXT,
    p_contract_type TEXT,
    p_duration_seconds INTEGER,
    p_base_stake NUMERIC,
    p_strategy_config JSONB,
    p_take_profit NUMERIC,
    p_stop_loss NUMERIC,
    p_max_trades INTEGER,
    p_session_end TIMESTAMPTZ
)
RETURNS public.bot_sessions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_session public.bot_sessions%ROWTYPE;
    v_connection public.deriv_connections%ROWTYPE;
    v_switch_revision TIMESTAMPTZ;
    v_permission_epoch BIGINT;
BEGIN
    IF p_user_id IS NULL OR p_request_id IS NULL OR p_connection_id IS NULL
       OR p_loginid IS NULL OR p_is_virtual IS NULL THEN
        RAISE EXCEPTION 'A selected Deriv account and Start request are required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_session
    FROM public.bot_sessions
    WHERE user_id = p_user_id AND rise_fall_start_request_id = p_request_id;

    IF NOT FOUND THEN
        IF p_symbol IS NULL OR p_symbol !~ '^[A-Za-z0-9_]+$'
           OR p_contract_type IS NULL OR p_contract_type NOT IN ('CALL', 'PUT')
           OR p_duration_seconds IS NULL OR p_duration_seconds < 1800
           OR p_base_stake IS NULL OR p_base_stake <= 0
           OR p_base_stake::TEXT IN ('NaN', 'Infinity', '-Infinity')
           OR jsonb_typeof(p_strategy_config) IS DISTINCT FROM 'object'
           OR p_max_trades IS NULL OR p_max_trades < 0
           OR (p_session_end IS NOT NULL AND p_session_end <= now())
           OR (p_take_profit IS NOT NULL AND
               (p_take_profit <= 0 OR p_take_profit::TEXT IN ('NaN', 'Infinity', '-Infinity')))
           OR (p_stop_loss IS NOT NULL AND
               (p_stop_loss <= 0 OR p_stop_loss::TEXT IN ('NaN', 'Infinity', '-Infinity'))) THEN
            RAISE EXCEPTION 'Invalid Rise/Fall session settings' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_connection
        FROM public.deriv_connections
        WHERE id = p_connection_id AND user_id = p_user_id
          AND status = 'active' AND loginid = p_loginid AND is_virtual = p_is_virtual
          AND NULLIF(btrim(currency), '') IS NOT NULL;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Selected Deriv connection is unavailable or does not match' USING ERRCODE = '22023';
        END IF;

        IF public.fn_premium_lock_purchase_access(p_user_id) IS DISTINCT FROM TRUE THEN
            RAISE EXCEPTION 'Active Premium trading permission is required' USING ERRCODE = '42501';
        END IF;

        SELECT updated_at INTO v_switch_revision
        FROM public.app_settings
        WHERE key = 'premium_rise_fall_server_enabled' AND value = 'true';
        IF v_switch_revision IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.app_settings WHERE key = 'premium_global_new_buys_enabled' AND value = 'true'
        ) OR EXISTS (
            SELECT 1 FROM public.app_settings WHERE key = 'premium_autonomous_enabled' AND value = 'false'
        ) THEN
            RAISE EXCEPTION 'New Premium Rise/Fall sessions are paused' USING ERRCODE = '55000';
        END IF;

        SELECT revocation_epoch INTO v_permission_epoch
        FROM public.trading_permissions
        WHERE user_id = p_user_id;

        INSERT INTO public.bot_sessions (
            user_id, deriv_connection_id, loginid, is_virtual, currency,
            mode, strategy_key, strategy_config, symbol, contract_type,
            base_stake, current_stake, duration_seconds, status, permission_epoch,
            take_profit, stop_loss, max_trades, session_end, rise_fall_start_request_id
        ) VALUES (
            p_user_id, v_connection.id, v_connection.loginid, v_connection.is_virtual, v_connection.currency,
            'autonomous', 'rise_fall_settlement',
            p_strategy_config || jsonb_build_object('purchase_control_revision', v_switch_revision),
            p_symbol, p_contract_type, p_base_stake, p_base_stake, p_duration_seconds, 'ready',
            COALESCE(v_permission_epoch, 0), p_take_profit, p_stop_loss, p_max_trades,
            p_session_end, p_request_id
        )
        ON CONFLICT (user_id, rise_fall_start_request_id) WHERE rise_fall_start_request_id IS NOT NULL
        DO NOTHING
        RETURNING * INTO v_session;

        IF NOT FOUND THEN
            SELECT * INTO STRICT v_session
            FROM public.bot_sessions
            WHERE user_id = p_user_id AND rise_fall_start_request_id = p_request_id;
        END IF;
    END IF;

    IF v_session.deriv_connection_id IS DISTINCT FROM p_connection_id
       OR v_session.loginid IS DISTINCT FROM p_loginid OR v_session.is_virtual IS DISTINCT FROM p_is_virtual THEN
        RAISE EXCEPTION 'Start request already belongs to another Deriv account' USING ERRCODE = '22023';
    END IF;

    RETURN v_session;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_enroll_premium_signal_lab(
    p_user_id UUID, p_signal_id UUID, p_signal_revision INTEGER, p_request_id UUID, p_connection_id UUID,
    p_direction TEXT, p_mode TEXT, p_add_layer BOOLEAN, p_settings JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_now TIMESTAMPTZ;
    v_signal public.premium_signal_lab_signals%ROWTYPE;
    v_connection public.deriv_connections%ROWTYPE;
    v_group public.premium_signal_lab_groups%ROWTYPE;
    v_layer public.premium_signal_lab_layers%ROWTYPE;
    v_session public.bot_sessions%ROWTYPE;
    v_trade_limit INTEGER;
    v_tp NUMERIC(20,2);
    v_sl NUMERIC(20,2);
    v_stake NUMERIC(20,2);
    v_entry TIMESTAMPTZ;
    v_epoch BIGINT;
    v_control_revision TIMESTAMPTZ;
    v_min_seconds NUMERIC := 900;
    v_min_setting TEXT;
    v_enrollment JSONB;
BEGIN
    IF p_user_id IS NULL OR p_signal_id IS NULL OR p_request_id IS NULL OR p_connection_id IS NULL
       OR p_signal_revision IS NULL OR p_signal_revision < 1 OR p_direction IS NULL OR p_direction NOT IN ('CALL','PUT')
       OR p_mode IS NULL OR p_mode NOT IN ('synchronized','force_sync') OR p_add_layer IS NULL
       OR jsonb_typeof(p_settings) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid Signal Lab enrollment' USING ERRCODE = '22023';
    END IF;
    v_enrollment := jsonb_build_object('signal', p_signal_id, 'revision', p_signal_revision,
        'connection', p_connection_id, 'direction', p_direction, 'mode', p_mode, 'add_layer', p_add_layer, 'settings', p_settings);
    -- Lock request globally per member before any row-level lock; even
    -- accidentally reusing a request across two different markets is fenced.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'signal_lab_member:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0));
    SELECT * INTO v_layer FROM public.premium_signal_lab_layers WHERE user_id = p_user_id AND request_id = p_request_id;
    IF FOUND THEN
        IF v_layer.enrollment IS DISTINCT FROM v_enrollment THEN
            RAISE EXCEPTION 'This Start request belongs to a different enrollment' USING ERRCODE = '22023';
        END IF;
        RETURN jsonb_build_object('id', v_layer.session_id, 'group_id', v_layer.group_id, 'replay', true);
    END IF;

    SELECT * INTO v_signal FROM public.premium_signal_lab_signals WHERE id = p_signal_id FOR SHARE;
    IF NOT FOUND OR v_signal.revision <> p_signal_revision THEN
        RAISE EXCEPTION 'Signal changed before Start' USING ERRCODE = '40001';
    END IF;

    SELECT btrim(value) INTO v_min_setting
    FROM public.app_settings WHERE key = 'premium_min_autonomous_seconds';
    IF v_min_setting ~ '^[0-9]{1,16}$' THEN
        IF v_min_setting::NUMERIC BETWEEN 1 AND 9007199254740991 THEN
            v_min_seconds := v_min_setting::NUMERIC;
        END IF;
    END IF;
    IF v_signal.duration_seconds < v_min_seconds THEN
        RAISE EXCEPTION 'Signal duration is below the Premium autonomous minimum' USING ERRCODE = '22023';
    END IF;

    IF public.fn_premium_lock_purchase_access(p_user_id) IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Active Premium trading permission is required' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_connection FROM public.deriv_connections
        WHERE id = p_connection_id AND user_id = p_user_id AND status = 'active'
          AND revoked_at IS NULL AND NULLIF(btrim(currency), '') IS NOT NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Select an active Deriv connection' USING ERRCODE = '22023';
    END IF;
    SELECT updated_at INTO v_control_revision FROM public.app_settings
        WHERE key = 'premium_rise_fall_server_enabled' AND value = 'true';
    IF v_control_revision IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.app_settings WHERE key = 'premium_global_new_buys_enabled' AND value = 'true'
    ) OR EXISTS (
        SELECT 1 FROM public.app_settings WHERE key = 'premium_autonomous_enabled' AND value = 'false'
    ) THEN
        RAISE EXCEPTION 'New Signal Lab entries are paused' USING ERRCODE = '55000';
    END IF;

    v_trade_limit := (p_settings->>'tradeLimit')::INTEGER;
    v_tp := NULLIF((p_settings->>'takeProfit')::NUMERIC, 0);
    v_sl := NULLIF((p_settings->>'stopLoss')::NUMERIC, 0);
    v_stake := (p_settings->>'baseStake')::NUMERIC;
    IF v_trade_limit IS NULL OR v_trade_limit < 0 OR v_stake IS NULL OR v_stake < 0.01 OR v_stake > 1e10
       OR v_tp < 0 OR v_tp > 1e10 OR v_sl < 0 OR v_sl > 1e10
       OR v_stake::TEXT IN ('NaN','Infinity','-Infinity')
       OR v_tp::TEXT IN ('NaN','Infinity','-Infinity') OR v_sl::TEXT IN ('NaN','Infinity','-Infinity') THEN
        RAISE EXCEPTION 'Invalid Signal Lab limits' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'signal_lab_group:' || p_signal_id::TEXT || ':' || p_user_id::TEXT, 0));
    SELECT * INTO v_group FROM public.premium_signal_lab_groups
        WHERE user_id = p_user_id AND signal_id = p_signal_id FOR UPDATE;
    -- Recheck the enrollment deadline after waiting on both locks.
    v_now := clock_timestamp();
    IF v_now >= v_signal.closes_at THEN
        RAISE EXCEPTION 'Signal enrollment is closed' USING ERRCODE = '55000';
    END IF;
    IF v_group.id IS NULL THEN
        IF p_add_layer THEN RAISE EXCEPTION 'Start this signal before adding a layer' USING ERRCODE = '55000'; END IF;
        INSERT INTO public.premium_signal_lab_groups (signal_id,user_id,connection_id,trade_limit,take_profit,stop_loss)
            VALUES (p_signal_id,p_user_id,p_connection_id,v_trade_limit,v_tp,v_sl) RETURNING * INTO v_group;
    ELSE
        IF NOT p_add_layer THEN
            RAISE EXCEPTION 'Signal already started; use Add layer explicitly' USING ERRCODE = '55000';
        END IF;
        IF v_group.connection_id <> p_connection_id OR v_group.stop_reason IS NOT NULL
           OR v_group.trade_limit <> v_trade_limit OR v_group.take_profit IS DISTINCT FROM v_tp
           OR v_group.stop_loss IS DISTINCT FROM v_sl THEN
            RAISE EXCEPTION 'A new layer must use the same active account and shared limits' USING ERRCODE = '55000';
        END IF;
    END IF;

    IF p_mode = 'force_sync' THEN
        v_entry := greatest(v_signal.entry_at, v_now);
    ELSE
        v_entry := greatest(v_signal.entry_at,
            to_timestamp((floor(extract(epoch FROM v_now) / v_signal.duration_seconds) + 1) * v_signal.duration_seconds));
    END IF;
    SELECT revocation_epoch INTO v_epoch FROM public.trading_permissions WHERE user_id = p_user_id;
    INSERT INTO public.bot_sessions (
        user_id, deriv_connection_id, loginid, is_virtual, currency, mode, strategy_key, strategy_config, symbol,
        contract_type, base_stake, current_stake, duration_seconds, status, permission_epoch,
        take_profit, stop_loss, max_trades, scheduled_entry, next_check_at
    ) VALUES (
        p_user_id, v_connection.id, v_connection.loginid, v_connection.is_virtual, v_connection.currency,
        'autonomous', 'signal_lab_rise_fall',
        p_settings || jsonb_build_object('duration', v_signal.duration_value, 'unit', v_signal.duration_unit,
            'forceSync', p_mode = 'force_sync', 'purchase_control_revision', v_control_revision),
        v_signal.market_symbol, p_direction, v_stake, v_stake, v_signal.duration_seconds, 'ready',
        coalesce(v_epoch, 0), v_tp, v_sl, v_trade_limit, v_entry, v_entry
    )
    RETURNING * INTO v_session;
    INSERT INTO public.premium_signal_lab_layers (session_id,group_id,request_id,user_id,signal_revision,enrollment)
        VALUES (v_session.id,v_group.id,p_request_id,p_user_id,p_signal_revision,v_enrollment);
    RETURN jsonb_build_object('id', v_session.id, 'group_id', v_group.id, 'replay', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_claim_premium_rise_fall_purchase(
    p_session_id UUID,
    p_expected_generation BIGINT,
    p_expected_trade_count INTEGER,
    p_stake NUMERIC,
    p_proposal_id TEXT
)
RETURNS public.trade_intents
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_session public.bot_sessions%ROWTYPE;
    v_intent public.trade_intents%ROWTYPE;
BEGIN
    IF p_session_id IS NULL OR p_expected_generation IS NULL
       OR p_expected_trade_count IS NULL OR p_expected_trade_count < 0
       OR p_stake IS NULL OR p_stake <= 0 OR p_stake <> round(p_stake, 2)
       OR p_stake::TEXT IN ('NaN', 'Infinity', '-Infinity')
       OR NULLIF(btrim(p_proposal_id), '') IS NULL THEN
        RAISE EXCEPTION 'A valid Rise/Fall purchase decision and quote are required' USING ERRCODE = '22023';
    END IF;

    SELECT user_id INTO v_user_id FROM public.bot_sessions WHERE id = p_session_id;
    IF NOT public.fn_premium_lock_purchase_access(v_user_id) THEN RETURN NULL; END IF;

    SELECT * INTO v_session
    FROM public.bot_sessions
    WHERE id = p_session_id
      AND mode = 'autonomous' AND strategy_key = 'rise_fall_settlement'
      AND contract_type IN ('CALL', 'PUT')
    FOR UPDATE;

    IF NOT FOUND OR v_session.status NOT IN ('ready', 'running', 'waiting_contract')
       OR v_session.generation <> p_expected_generation
       OR v_session.trade_count <> p_expected_trade_count
       OR (v_session.session_end IS NOT NULL AND v_session.session_end <= now())
       OR (v_session.max_trades > 0 AND v_session.trade_count >= v_session.max_trades)
       OR (v_session.take_profit IS NOT NULL AND v_session.cumulative_pl >= v_session.take_profit)
       OR (v_session.stop_loss IS NOT NULL AND v_session.cumulative_pl <= -v_session.stop_loss) THEN
        RETURN NULL;
    END IF;

    IF public.fn_is_trading_enabled(v_session.user_id) IS DISTINCT FROM TRUE
       OR NOT EXISTS (
           SELECT 1 FROM public.deriv_connections c
           WHERE c.id = v_session.deriv_connection_id AND c.user_id = v_session.user_id
             AND c.status = 'active' AND c.loginid = v_session.loginid
             AND c.is_virtual = v_session.is_virtual AND c.currency = v_session.currency
       )
       OR v_session.permission_epoch <> COALESCE((
           SELECT p.revocation_epoch FROM public.trading_permissions p WHERE p.user_id = v_session.user_id
       ), 0)
       OR NOT EXISTS (
           SELECT 1 FROM public.app_settings
           WHERE key = 'premium_rise_fall_server_enabled' AND value = 'true'
             AND updated_at = (v_session.strategy_config->>'purchase_control_revision')::TIMESTAMPTZ
       )
       OR NOT EXISTS (
           SELECT 1 FROM public.app_settings WHERE key = 'premium_global_new_buys_enabled' AND value = 'true'
       )
       OR EXISTS (
           SELECT 1 FROM public.app_settings WHERE key = 'premium_autonomous_enabled' AND value = 'false'
       ) THEN
        RETURN NULL;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.broker_contracts
        WHERE session_id = v_session.id AND status = 'open'
    ) OR EXISTS (
        SELECT 1 FROM public.trade_intents
        WHERE session_id = v_session.id
          AND (status IN ('pending', 'in_flight', 'unknown')
               OR (status = 'confirmed' AND params->>'settlement_count' = p_expected_trade_count::TEXT))
    ) THEN
        RETURN NULL;
    END IF;

    INSERT INTO public.trade_intents (
        session_id, user_id, loginid, generation, status, symbol, contract_type, stake, duration_seconds, params
    ) VALUES (
        v_session.id, v_session.user_id, v_session.loginid, v_session.generation,
        'in_flight', v_session.symbol, v_session.contract_type, p_stake, v_session.duration_seconds,
        jsonb_build_object('proposal_id', p_proposal_id, 'settlement_count', p_expected_trade_count)
    )
    RETURNING * INTO v_intent;

    UPDATE public.bot_sessions
    SET status = 'waiting_contract',
        started_at = COALESCE(started_at, now()), updated_at = now()
    WHERE id = v_session.id;

    RETURN v_intent;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_claim_premium_signal_lab_purchase(
    p_session_id UUID,
    p_expected_generation BIGINT,
    p_expected_trade_count INTEGER,
    p_stake NUMERIC,
    p_proposal_id TEXT
)
RETURNS public.trade_intents
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_session public.bot_sessions%ROWTYPE;
    v_group public.premium_signal_lab_groups%ROWTYPE;
    v_count BIGINT;
    v_intent public.trade_intents%ROWTYPE;
BEGIN
    IF p_session_id IS NULL OR p_expected_generation IS NULL
       OR p_expected_trade_count IS NULL OR p_expected_trade_count < 0
       OR p_stake IS NULL OR p_stake <= 0 OR p_stake <> round(p_stake, 2)
       OR p_stake::TEXT IN ('NaN', 'Infinity', '-Infinity')
       OR NULLIF(btrim(p_proposal_id), '') IS NULL THEN
        RAISE EXCEPTION 'A valid Signal Lab purchase decision and quote are required' USING ERRCODE = '22023';
    END IF;

    SELECT user_id INTO v_user_id FROM public.bot_sessions WHERE id = p_session_id;
    IF NOT public.fn_premium_lock_purchase_access(v_user_id) THEN RETURN NULL; END IF;

    SELECT g.* INTO v_group
    FROM public.premium_signal_lab_groups g
    JOIN public.premium_signal_lab_layers l ON l.group_id = g.id AND l.user_id = g.user_id
    WHERE l.session_id = p_session_id
    FOR UPDATE OF g;
    IF NOT FOUND OR v_group.stop_reason IS NOT NULL THEN RETURN NULL; END IF;

    SELECT * INTO v_session
    FROM public.bot_sessions
    WHERE id = p_session_id
      AND mode = 'autonomous' AND strategy_key = 'signal_lab_rise_fall'
      AND contract_type IN ('CALL', 'PUT')
    FOR UPDATE;

    IF NOT FOUND OR v_session.user_id <> v_group.user_id
       OR v_session.deriv_connection_id IS DISTINCT FROM v_group.connection_id
       OR v_session.scheduled_entry IS NULL OR v_session.scheduled_entry > clock_timestamp()
       OR clock_timestamp() >= v_session.scheduled_entry + interval '60 seconds'
       OR v_session.status NOT IN ('ready', 'running', 'waiting_contract')
       OR v_session.generation <> p_expected_generation
       OR v_session.trade_count <> p_expected_trade_count
       OR (v_session.session_end IS NOT NULL AND v_session.session_end <= now())
       OR (v_session.max_trades > 0 AND v_session.trade_count >= v_session.max_trades)
       OR (v_session.take_profit IS NOT NULL AND v_session.cumulative_pl >= v_session.take_profit)
       OR (v_session.stop_loss IS NOT NULL AND v_session.cumulative_pl <= -v_session.stop_loss) THEN
        RETURN NULL;
    END IF;

    IF public.fn_is_trading_enabled(v_session.user_id) IS DISTINCT FROM TRUE
       OR NOT EXISTS (
           SELECT 1 FROM public.deriv_connections c
           WHERE c.id = v_session.deriv_connection_id AND c.user_id = v_session.user_id
             AND c.status = 'active' AND c.revoked_at IS NULL AND c.loginid = v_session.loginid
             AND c.is_virtual = v_session.is_virtual AND c.currency = v_session.currency
       )
       OR v_session.permission_epoch <> COALESCE((
           SELECT p.revocation_epoch FROM public.trading_permissions p WHERE p.user_id = v_session.user_id
       ), 0)
       OR NOT EXISTS (
           SELECT 1 FROM public.app_settings
           WHERE key = 'premium_rise_fall_server_enabled' AND value = 'true'
             AND updated_at = (v_session.strategy_config->>'purchase_control_revision')::TIMESTAMPTZ
       )
       OR NOT EXISTS (
           SELECT 1 FROM public.app_settings WHERE key = 'premium_global_new_buys_enabled' AND value = 'true'
       )
       OR EXISTS (
           SELECT 1 FROM public.app_settings WHERE key = 'premium_autonomous_enabled' AND value = 'false'
       ) THEN
        RETURN NULL;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.broker_contracts
        WHERE session_id = v_session.id AND status = 'open'
    ) OR EXISTS (
        SELECT 1 FROM public.trade_intents
        WHERE session_id = v_session.id
          AND (status IN ('pending', 'in_flight', 'unknown')
               OR (status = 'confirmed' AND params->>'settlement_count' = p_expected_trade_count::TEXT))
    ) THEN
        RETURN NULL;
    END IF;

    SELECT count(*) INTO v_count
    FROM public.premium_signal_lab_layers l
    JOIN public.trade_intents i ON i.session_id = l.session_id AND i.user_id = v_group.user_id
    WHERE l.group_id = v_group.id AND i.status IN ('pending', 'in_flight', 'unknown', 'confirmed');
    IF v_group.trade_limit > 0 AND v_count >= v_group.trade_limit THEN RETURN NULL; END IF;

    INSERT INTO public.trade_intents (
        session_id, user_id, loginid, generation, status, symbol, contract_type, stake, duration_seconds, params
    ) VALUES (
        v_session.id, v_session.user_id, v_session.loginid, v_session.generation,
        'in_flight', v_session.symbol, v_session.contract_type, p_stake, v_session.duration_seconds,
        jsonb_build_object('proposal_id', p_proposal_id, 'settlement_count', p_expected_trade_count)
    )
    RETURNING * INTO v_intent;

    UPDATE public.bot_sessions
    SET status = 'waiting_contract',
        started_at = COALESCE(started_at, now()), updated_at = now()
    WHERE id = v_session.id;

    RETURN v_intent;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_range_claim_submission(
    p_session_id UUID, p_intent_id UUID, p_generation BIGINT, p_submitted_utc TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_epoch bigint;
BEGIN
    SELECT user_id INTO v_user_id FROM public.range_sessions WHERE id = p_session_id;
    IF NOT public.fn_premium_lock_purchase_access(v_user_id) THEN RETURN FALSE; END IF;
    SELECT permission_epoch INTO v_epoch FROM public.range_sessions
     WHERE id = p_session_id AND generation = p_generation
       AND status NOT IN ('stop_requested', 'stopped', 'completed', 'suspended',
                          'error_requires_review', 'manually_sold', 'buy_outcome_unknown')
     FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    IF EXISTS (SELECT 1 FROM public.premium_client_access_controls WHERE user_id = v_user_id)
       AND NOT public.fn_premium_existing_dispatch_allowed(v_user_id, v_epoch) THEN RETURN FALSE; END IF;

    UPDATE public.range_trade_intents
       SET status = 'submitted', submitted_utc = p_submitted_utc, updated_at = now()
     WHERE id = p_intent_id AND session_id = p_session_id AND status = 'proposal_ok';
    RETURN FOUND;
END;
$$;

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
        WHERE (
            (s.status IN ('running','waiting_contract','scheduled') AND (s.session_end IS NULL OR s.session_end > now()))
            OR (s.status = 'stop_requested' AND s.stop_reason IN ('client_access_pause','client_access_revoke'))
          )
          AND s.strategy_key NOT IN ('rise_fall_settlement','signal_lab_rise_fall')
          AND s.next_check_at <= now()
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
REVOKE ALL ON FUNCTION public.fn_claim_due_sessions(integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_due_sessions(integer, text) TO service_role;

COMMIT;

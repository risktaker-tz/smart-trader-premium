-- Each new explicit Add layer has its own group, so the existing atomic
-- purchase and settlement functions use the layer's own limits without
-- changes to timing, account ownership, or pre-existing shared groups.
ALTER TABLE public.premium_signal_lab_groups
    ADD COLUMN independent_limits boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX premium_signal_lab_groups_one_base_signal_user
    ON public.premium_signal_lab_groups (signal_id, user_id)
    WHERE NOT independent_limits;
ALTER TABLE public.premium_signal_lab_groups
    DROP CONSTRAINT premium_signal_lab_groups_signal_id_user_id_key;

CREATE OR REPLACE FUNCTION public.fn_enroll_premium_signal_lab(p_user_id uuid, p_signal_id uuid, p_signal_revision integer, p_request_id uuid, p_connection_id uuid, p_direction text, p_mode text, p_add_layer boolean, p_settings jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
        WHERE user_id = p_user_id AND signal_id = p_signal_id AND NOT independent_limits FOR UPDATE;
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
$function$;

CREATE OR REPLACE FUNCTION public.fn_enroll_premium_signal_lab(p_user_id uuid, p_signal_id uuid, p_signal_revision integer, p_request_id uuid, p_connection_id uuid, p_direction text, p_mode text, p_add_layer boolean, p_settings jsonb, p_duration_value integer, p_duration_unit text, p_account_loginid text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
    v_now TIMESTAMPTZ;
    v_signal public.premium_signal_lab_signals%ROWTYPE;
    v_connection public.deriv_connections%ROWTYPE;
    v_group public.premium_signal_lab_groups%ROWTYPE;
    v_independent boolean := p_mode IN ('synchronized_independent_layer','force_sync_independent_layer');
    v_fast_layer boolean := p_mode IN ('force_sync_layer_v2','force_sync_independent_layer');
    v_layer public.premium_signal_lab_layers%ROWTYPE;
    v_session public.bot_sessions%ROWTYPE;
    v_trade_limit INTEGER;
    v_tp NUMERIC(20,2);
    v_sl NUMERIC(20,2);
    v_stake NUMERIC(20,2);
    v_entry TIMESTAMPTZ;
    v_force_boundary BIGINT;
    v_force_first_expiry BIGINT;
    v_epoch BIGINT;
    v_control_revision TIMESTAMPTZ;
    v_purchase_value INTEGER;
    v_purchase_unit TEXT;
    v_purchase_seconds BIGINT;
    v_enrollment JSONB;
BEGIN
    IF p_user_id IS NULL OR p_signal_id IS NULL OR p_request_id IS NULL OR p_connection_id IS NULL
       OR p_signal_revision IS NULL OR p_signal_revision < 1 OR p_direction IS NULL OR p_direction NOT IN ('CALL','PUT')
       OR p_mode IS NULL OR p_mode NOT IN ('synchronized','force_sync','force_sync_layer_v2','synchronized_independent_layer','force_sync_independent_layer')
       OR p_add_layer IS NULL OR ((v_independent OR v_fast_layer) AND NOT p_add_layer)
       OR jsonb_typeof(p_settings) IS DISTINCT FROM 'object'
       OR ((p_duration_value IS NULL) <> (p_duration_unit IS NULL))
       OR (p_account_loginid IS NOT NULL AND p_account_loginid !~ '^[A-Za-z0-9]{6,20}$') THEN
        RAISE EXCEPTION 'Invalid Signal Lab enrollment' USING ERRCODE = '22023';
    END IF;
    v_enrollment := jsonb_build_object('signal', p_signal_id, 'revision', p_signal_revision,
        'connection', p_connection_id, 'direction', p_direction, 'mode', p_mode, 'add_layer', p_add_layer, 'settings', p_settings)
        || jsonb_strip_nulls(jsonb_build_object('purchase_duration', p_duration_value,
            'purchase_unit', p_duration_unit, 'account_loginid', p_account_loginid));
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

    v_purchase_value := COALESCE(p_duration_value, v_signal.duration_value);
    v_purchase_unit := COALESCE(p_duration_unit, v_signal.duration_unit);
    v_purchase_seconds := v_purchase_value::bigint * CASE v_purchase_unit
        WHEN 's' THEN 1 WHEN 'm' THEN 60 WHEN 'h' THEN 3600 WHEN 'd' THEN 86400 ELSE NULL END;
    IF v_purchase_seconds IS NULL OR v_purchase_seconds NOT BETWEEN 300 AND 31536000 THEN
        RAISE EXCEPTION 'Signal Lab purchase duration must be between 5 minutes and 365 days' USING ERRCODE = '22023';
    END IF;

    IF public.fn_premium_lock_purchase_access(p_user_id) IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Active Premium trading permission is required' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_connection FROM public.deriv_connections
        WHERE id = p_connection_id AND user_id = p_user_id AND status = 'active'
          AND revoked_at IS NULL AND NULLIF(btrim(currency), '') IS NOT NULL
          AND (p_account_loginid IS NULL OR loginid = p_account_loginid);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected Deriv account is not linked to this membership' USING ERRCODE = '22023';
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
        WHERE user_id = p_user_id AND signal_id = p_signal_id AND NOT independent_limits FOR UPDATE;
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
        IF v_group.connection_id <> p_connection_id THEN
            RAISE EXCEPTION 'Add layer must use the same linked account' USING ERRCODE = '55000';
        END IF;
        IF v_independent THEN
            INSERT INTO public.premium_signal_lab_groups
                (signal_id,user_id,connection_id,trade_limit,take_profit,stop_loss,independent_limits)
            VALUES (p_signal_id,p_user_id,p_connection_id,v_trade_limit,v_tp,v_sl,true)
            RETURNING * INTO v_group;
        ELSIF v_group.stop_reason IS NOT NULL OR v_group.trade_limit <> v_trade_limit
           OR v_group.take_profit IS DISTINCT FROM v_tp OR v_group.stop_loss IS DISTINCT FROM v_sl THEN
            RAISE EXCEPTION 'A legacy layer must use the original shared limits' USING ERRCODE = '55000';
        END IF;
    END IF;

    IF v_fast_layer THEN
        v_force_boundary := (floor(extract(epoch FROM v_now) / v_purchase_seconds)::bigint + 1) * v_purchase_seconds;
        -- Use the same five-minute floor and five-second safety margin as the worker.
        IF to_timestamp(v_force_boundary) >= v_now + interval '305 seconds' THEN
            v_entry := v_now;
            v_force_first_expiry := v_force_boundary;
        ELSE
            v_entry := to_timestamp(v_force_boundary);
        END IF;
    ELSIF p_mode = 'force_sync' THEN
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
        p_settings || jsonb_build_object('duration', v_purchase_value, 'unit', v_purchase_unit,
            'forceSync', (p_mode = 'force_sync' OR v_fast_layer), 'purchase_control_revision', v_control_revision,
            'signal_schedule_seconds', v_signal.duration_seconds,
            'signal_duration_override', v_purchase_seconds <> v_signal.duration_seconds)
            || CASE WHEN v_fast_layer THEN jsonb_build_object(
                'signal_force_layer_v2', true, 'signal_force_first_expiry', v_force_first_expiry)
                ELSE '{}'::jsonb END,
        v_signal.market_symbol, p_direction, v_stake, v_stake, v_purchase_seconds, 'ready',
        coalesce(v_epoch, 0), v_tp, v_sl, v_trade_limit, v_entry, v_entry
    )
    RETURNING * INTO v_session;
    INSERT INTO public.premium_signal_lab_layers (session_id,group_id,request_id,user_id,signal_revision,enrollment)
        VALUES (v_session.id,v_group.id,p_request_id,p_user_id,p_signal_revision,v_enrollment);
    RETURN jsonb_build_object('id', v_session.id, 'group_id', v_group.id, 'replay', false);
END;
$function$;

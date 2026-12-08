-- Only explicitly opted-in new Force Sync add-layer requests take the new route.
-- Preserve signatures, grants, request receipts, and shared purchase limits.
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
       OR p_mode IS NULL OR p_mode NOT IN ('synchronized','force_sync','force_sync_layer_v2') OR p_add_layer IS NULL
       OR (p_mode = 'force_sync_layer_v2' AND NOT p_add_layer)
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

    IF p_mode = 'force_sync_layer_v2' THEN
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
            'forceSync', p_mode IN ('force_sync', 'force_sync_layer_v2'), 'purchase_control_revision', v_control_revision,
            'signal_schedule_seconds', v_signal.duration_seconds,
            'signal_duration_override', v_purchase_seconds <> v_signal.duration_seconds)
            || CASE WHEN p_mode = 'force_sync_layer_v2' THEN jsonb_build_object(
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

CREATE OR REPLACE FUNCTION public.fn_settle_premium_signal_lab(p_session_id uuid, p_loginid text, p_broker_contract_id text, p_profit numeric, p_settled_at timestamp with time zone, p_payout numeric, p_sold boolean, p_sell_price numeric)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
    v_session public.bot_sessions%ROWTYPE;
    v_group public.premium_signal_lab_groups%ROWTYPE;
    v_group_pnl NUMERIC;
    v_group_count BIGINT;
    v_contract public.broker_contracts%ROWTYPE;
    v_profit public.trade_settlements.profit%TYPE;
    v_cadence_seconds integer;
    v_next_entry timestamptz;
BEGIN
    IF p_profit IS NULL OR p_profit::TEXT IN ('NaN', 'Infinity', '-Infinity')
       OR p_settled_at IS NULL OR p_sold IS NULL THEN
        RAISE EXCEPTION 'A confirmed settlement outcome is required' USING ERRCODE = '22023';
    END IF;
    v_profit := p_profit;

    SELECT g.* INTO v_group
    FROM public.premium_signal_lab_groups g
    JOIN public.premium_signal_lab_layers l ON l.group_id = g.id AND l.user_id = g.user_id
    WHERE l.session_id = p_session_id
    FOR UPDATE OF g;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No server-owned Signal Lab enrollment' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_session
    FROM public.bot_sessions
    WHERE id = p_session_id AND loginid = p_loginid
      AND mode = 'autonomous' AND strategy_key = 'signal_lab_rise_fall'
      AND contract_type IN ('CALL', 'PUT')
    FOR UPDATE;

    IF NOT FOUND OR v_session.user_id <> v_group.user_id OR v_session.deriv_connection_id IS DISTINCT FROM v_group.connection_id THEN
        RAISE EXCEPTION 'Signal Lab session does not match the broker account' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_contract
    FROM public.broker_contracts
    WHERE session_id = v_session.id AND user_id = v_session.user_id
      AND loginid = p_loginid AND broker_contract_id = p_broker_contract_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Contract does not belong to this Signal Lab session' USING ERRCODE = '22023';
    END IF;

    IF v_contract.status <> 'open' THEN
        RETURN FALSE;
    END IF;

    IF NOT public.fn_post_settlement_once(
        p_loginid, p_broker_contract_id, v_session.user_id, v_session.id,
        v_profit, v_contract.id, p_settled_at
    ) THEN
        RAISE EXCEPTION 'Settlement exists for a contract still marked open' USING ERRCODE = '55000';
    END IF;

    UPDATE public.broker_contracts
    SET status = CASE WHEN p_sold THEN 'sold' ELSE 'settled' END,
        payout = p_payout,
        is_sold = p_sold,
        sell_price = CASE WHEN p_sold THEN p_sell_price END,
        sell_time = CASE WHEN p_sold THEN p_settled_at END,
        updated_at = now()
    WHERE id = v_contract.id;

    INSERT INTO public.journal_entries (
        user_id, session_id, loginid, broker_contract_id, symbol, contract_type,
        duration_label, stake, payout, profit, currency, mode, purchased_at, settled_at
    ) VALUES (
        v_session.user_id, v_session.id, p_loginid, p_broker_contract_id,
        v_contract.symbol, v_contract.contract_type, v_session.duration_label,
        v_contract.stake, p_payout, v_profit, v_session.currency, v_session.mode,
        v_contract.purchase_time, p_settled_at
    );

    -- Existing sessions predate the cadence snapshot and keep their prior behavior.
    v_cadence_seconds := COALESCE(NULLIF(v_session.strategy_config->>'signal_schedule_seconds', '')::integer, v_session.duration_seconds);
    v_next_entry := CASE WHEN v_session.strategy_config->'signal_force_layer_v2' = 'true'::jsonb
        THEN greatest(clock_timestamp(), p_settled_at)
        ELSE to_timestamp((floor(extract(epoch FROM greatest(clock_timestamp(), p_settled_at)) / v_cadence_seconds) + 1) * v_cadence_seconds)
    END;
    UPDATE public.bot_sessions
    SET trade_count = trade_count + 1,
        win_count = win_count + (v_profit > 0)::INTEGER,
        loss_count = loss_count + (v_profit < 0)::INTEGER,
        cumulative_pl = cumulative_pl + v_profit,
        scheduled_entry = v_next_entry,
        next_check_at = v_next_entry,
        updated_at = now()
    WHERE id = v_session.id;

    SELECT coalesce(sum(s.cumulative_pl), 0), coalesce(sum(s.trade_count), 0) INTO v_group_pnl, v_group_count
    FROM public.premium_signal_lab_layers l
    JOIN public.bot_sessions s ON s.id = l.session_id AND s.user_id = v_group.user_id
    WHERE l.group_id = v_group.id;
    UPDATE public.premium_signal_lab_groups
    SET stop_reason = CASE
        WHEN v_group.take_profit IS NOT NULL AND v_group_pnl >= v_group.take_profit THEN 'take_profit'
        WHEN v_group.stop_loss IS NOT NULL AND v_group_pnl <= -v_group.stop_loss THEN 'stop_loss'
        WHEN v_group.trade_limit > 0 AND v_group_count >= v_group.trade_limit THEN 'trade_limit'
    END
    WHERE id = v_group.id AND stop_reason IS NULL AND (
        (v_group.take_profit IS NOT NULL AND v_group_pnl >= v_group.take_profit)
        OR (v_group.stop_loss IS NOT NULL AND v_group_pnl <= -v_group.stop_loss)
        OR (v_group.trade_limit > 0 AND v_group_count >= v_group.trade_limit)
    );

    IF p_sold THEN
        PERFORM public.fn_request_stop(v_session.id, 'deriv:confirmed_sale', 'manual_sale', v_session.user_id);
    END IF;

    RETURN TRUE;
END;
$function$;

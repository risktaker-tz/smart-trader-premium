-- Apply the administrative server-duration floor to opted-in new Force Sync starts.
-- Existing session rows, scheduled entry and purchase claims remain unchanged.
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
    v_scheduled_entry TIMESTAMPTZ;
    v_min_setting TEXT;
    v_min_seconds BIGINT := 1800;
    v_is_scheduled BOOLEAN := COALESCE(p_strategy_config->'scheduledEntryV1' = 'true'::jsonb
        AND p_strategy_config->'forceSync' = 'false'::jsonb, FALSE);
    v_exact_force_sync BOOLEAN := COALESCE(p_strategy_config->'forceSync' = 'true'::jsonb
        AND p_strategy_config->'exactForceSyncV2' = 'true'::jsonb, FALSE);
    v_gold BOOLEAN := COALESCE(p_strategy_config->'goldRiseFall' = 'true'::jsonb, FALSE);
BEGIN
    IF p_user_id IS NULL OR p_request_id IS NULL OR p_connection_id IS NULL
       OR p_loginid IS NULL OR p_is_virtual IS NULL THEN
        RAISE EXCEPTION 'A selected Deriv account and Start request are required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_session
    FROM public.bot_sessions
    WHERE user_id = p_user_id AND rise_fall_start_request_id = p_request_id;

    IF NOT FOUND THEN
        IF v_gold THEN
            v_min_seconds := public.fn_premium_gold_min_autonomous_seconds();
        ELSIF v_is_scheduled OR v_exact_force_sync THEN
            v_min_seconds := 900;
            SELECT ltrim(btrim(value, E' \t\n\r'), '0') INTO v_min_setting
            FROM public.app_settings WHERE key = 'premium_min_autonomous_seconds';
            IF v_min_setting ~ '^[0-9]{1,16}$' THEN
                IF v_min_setting::NUMERIC BETWEEN 1 AND 9007199254740991 THEN
                    v_min_seconds := v_min_setting::BIGINT;
                END IF;
            END IF;
        END IF;

        IF p_symbol IS NULL OR p_symbol !~ '^[A-Za-z0-9_]+$'
           OR p_contract_type IS NULL OR p_contract_type NOT IN ('CALL', 'PUT')
           OR (v_gold AND p_symbol IS DISTINCT FROM 'frxXAUUSD')
           OR p_duration_seconds IS NULL OR p_duration_seconds < v_min_seconds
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

        IF public.fn_has_active_subscription(p_user_id) IS DISTINCT FROM TRUE THEN
            RAISE EXCEPTION 'Active Premium membership is required' USING ERRCODE = '42501';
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

        -- Compatibility fence: the new worker explicitly opts in. Old
        -- workers and already-created sessions are not rescheduled.
        IF v_is_scheduled THEN
            v_scheduled_entry := to_timestamp(
                (floor(extract(epoch FROM clock_timestamp()) / p_duration_seconds) + 1) * p_duration_seconds
            );
        END IF;

        INSERT INTO public.bot_sessions (
            user_id, deriv_connection_id, loginid, is_virtual, currency,
            mode, strategy_key, strategy_config, symbol, contract_type,
            base_stake, current_stake, duration_seconds, status, permission_epoch,
            take_profit, stop_loss, max_trades, session_end, rise_fall_start_request_id,
            scheduled_entry, next_check_at
        ) VALUES (
            p_user_id, v_connection.id, v_connection.loginid, v_connection.is_virtual, v_connection.currency,
            'autonomous', 'rise_fall_settlement',
            p_strategy_config || jsonb_build_object('purchase_control_revision', v_switch_revision),
            p_symbol, p_contract_type, p_base_stake, p_base_stake, p_duration_seconds, 'ready',
            COALESCE(v_permission_epoch, 0), p_take_profit, p_stop_loss, p_max_trades,
            p_session_end, p_request_id, v_scheduled_entry, COALESCE(v_scheduled_entry, now())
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

    IF (v_gold OR COALESCE(v_session.strategy_config->'goldRiseFall' = 'true'::jsonb, FALSE))
       AND (NOT v_gold OR v_session.strategy_config->'goldRiseFall' IS DISTINCT FROM 'true'::jsonb
           OR v_session.symbol IS DISTINCT FROM p_symbol OR v_session.contract_type IS DISTINCT FROM p_contract_type
           OR v_session.duration_seconds IS DISTINCT FROM p_duration_seconds) THEN
        RAISE EXCEPTION 'Start request already belongs to different Rise/Fall Gold settings' USING ERRCODE = '22023';
    END IF;

    RETURN v_session;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_start_premium_rise_fall(
    UUID, UUID, UUID, TEXT, BOOLEAN, TEXT, TEXT, INTEGER, NUMERIC, JSONB, NUMERIC, NUMERIC, INTEGER, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_start_premium_rise_fall(
    UUID, UUID, UUID, TEXT, BOOLEAN, TEXT, TEXT, INTEGER, NUMERIC, JSONB, NUMERIC, NUMERIC, INTEGER, TIMESTAMPTZ
) TO service_role;

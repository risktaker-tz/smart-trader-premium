BEGIN;

-- Save the first candle boundary atomically with a new manual Rise/Fall Start.
-- Fence the first purchase in the same locked claim used by stop and settlement.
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
        ELSIF v_is_scheduled THEN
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

-- Serialize purchase intent claims with Stop, sale and settlement on the session row.
CREATE OR REPLACE FUNCTION public.fn_claim_premium_rise_fall_purchase(
    p_session_id UUID,
    p_expected_generation BIGINT,
    p_expected_trade_count INTEGER,
    p_stake NUMERIC,
    p_proposal_id TEXT,
    p_scheduled_fallback BOOLEAN
)
RETURNS public.trade_intents
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_session public.bot_sessions%ROWTYPE;
    v_intent public.trade_intents%ROWTYPE;
    v_now TIMESTAMPTZ;
    v_scheduled_first BOOLEAN;
BEGIN
    IF p_session_id IS NULL OR p_expected_generation IS NULL
       OR p_expected_trade_count IS NULL OR p_expected_trade_count < 0
       OR p_stake IS NULL OR p_stake <= 0 OR p_stake <> round(p_stake, 2)
       OR p_stake::TEXT IN ('NaN', 'Infinity', '-Infinity')
       OR NULLIF(btrim(p_proposal_id), '') IS NULL THEN
        RAISE EXCEPTION 'A valid Rise/Fall purchase decision and quote are required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_session
    FROM public.bot_sessions
    WHERE id = p_session_id
      AND mode = 'autonomous' AND strategy_key = 'rise_fall_settlement'
      AND contract_type IN ('CALL', 'PUT')
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    v_now := clock_timestamp();
    v_scheduled_first := v_session.trade_count = 0
        AND v_session.strategy_config->'scheduledEntryV1' = 'true'::jsonb
        AND v_session.strategy_config->'forceSync' = 'false'::jsonb;

    IF v_session.status NOT IN ('ready', 'running', 'waiting_contract')
       OR v_session.generation <> p_expected_generation
       OR v_session.trade_count <> p_expected_trade_count
       OR (p_scheduled_fallback IS TRUE AND v_scheduled_first IS NOT TRUE)
       OR (v_scheduled_first AND (v_session.scheduled_entry IS NULL OR
           CASE WHEN p_scheduled_fallback IS TRUE THEN
               v_session.duration_seconds < 900
               OR v_now < v_session.scheduled_entry + interval '60 seconds'
               OR v_now >= v_session.scheduled_entry + make_interval(secs => v_session.duration_seconds)
           ELSE
               v_now < v_session.scheduled_entry
               OR v_now >= v_session.scheduled_entry + interval '60 seconds'
           END))
       OR (v_session.strategy_config->'goldRiseFall' = 'true'::jsonb AND
           (v_session.symbol IS DISTINCT FROM 'frxXAUUSD' OR v_session.duration_seconds < public.fn_premium_gold_min_autonomous_seconds()))
       OR (v_session.session_end IS NOT NULL AND v_session.session_end <= now())
       OR (v_session.max_trades > 0 AND v_session.trade_count >= v_session.max_trades)
       OR (v_session.take_profit IS NOT NULL AND v_session.cumulative_pl >= v_session.take_profit)
       OR (v_session.stop_loss IS NOT NULL AND v_session.cumulative_pl <= -v_session.stop_loss) THEN
        RETURN NULL;
    END IF;

    IF public.fn_has_active_subscription(v_session.user_id) IS DISTINCT FROM TRUE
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
            || CASE WHEN p_scheduled_fallback IS TRUE THEN '{"scheduled_fallback":true}'::jsonb ELSE '{}'::jsonb END
    )
    RETURNING * INTO v_intent;

    UPDATE public.bot_sessions
    SET status = 'waiting_contract',
        started_at = COALESCE(started_at, now()), updated_at = now()
    WHERE id = v_session.id;

    RETURN v_intent;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_claim_premium_rise_fall_purchase(
    UUID, BIGINT, INTEGER, NUMERIC, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_premium_rise_fall_purchase(
    UUID, BIGINT, INTEGER, NUMERIC, TEXT, BOOLEAN
) TO service_role;

-- Existing deployed workers and settlement calls retain the original signature.
CREATE OR REPLACE FUNCTION public.fn_claim_premium_rise_fall_purchase(
    p_session_id UUID, p_expected_generation BIGINT, p_expected_trade_count INTEGER,
    p_stake NUMERIC, p_proposal_id TEXT
)
RETURNS public.trade_intents
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
    SELECT public.fn_claim_premium_rise_fall_purchase(
        p_session_id, p_expected_generation, p_expected_trade_count, p_stake, p_proposal_id, false
    );
$$;

REVOKE ALL ON FUNCTION public.fn_claim_premium_rise_fall_purchase(
    UUID, BIGINT, INTEGER, NUMERIC, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_premium_rise_fall_purchase(
    UUID, BIGINT, INTEGER, NUMERIC, TEXT
) TO service_role;

COMMIT;

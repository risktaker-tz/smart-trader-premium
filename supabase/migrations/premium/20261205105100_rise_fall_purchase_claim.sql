-- Serialize purchase intent claims with Stop, sale and settlement on the session row.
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
    UUID, BIGINT, INTEGER, NUMERIC, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_premium_rise_fall_purchase(
    UUID, BIGINT, INTEGER, NUMERIC, TEXT
) TO service_role;

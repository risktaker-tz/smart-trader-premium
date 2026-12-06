-- Each transaction locks the member/signal group before its layer.
-- Unknown and in-flight intents consume capacity until reconciled.
-- Serialize purchase intent claims with Stop, sale and settlement on the session row.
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

    IF public.fn_has_active_subscription(v_session.user_id) IS DISTINCT FROM TRUE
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

REVOKE ALL ON FUNCTION public.fn_claim_premium_signal_lab_purchase(
    UUID, BIGINT, INTEGER, NUMERIC, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_premium_signal_lab_purchase(
    UUID, BIGINT, INTEGER, NUMERIC, TEXT
) TO service_role;

-- End the specific Signal Lab session when Deriv confirms an early sale.
-- This service-role function is for the settlement-driven executor only.
CREATE OR REPLACE FUNCTION public.fn_settle_premium_signal_lab(
    p_session_id UUID,
    p_loginid TEXT,
    p_broker_contract_id TEXT,
    p_profit NUMERIC,
    p_settled_at TIMESTAMPTZ,
    p_payout NUMERIC,
    p_sold BOOLEAN,
    p_sell_price NUMERIC
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_session public.bot_sessions%ROWTYPE;
    v_group public.premium_signal_lab_groups%ROWTYPE;
    v_group_pnl NUMERIC;
    v_group_count BIGINT;
    v_contract public.broker_contracts%ROWTYPE;
    v_profit public.trade_settlements.profit%TYPE;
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

    UPDATE public.bot_sessions
    SET trade_count = trade_count + 1,
        win_count = win_count + (v_profit > 0)::INTEGER,
        loss_count = loss_count + (v_profit < 0)::INTEGER,
        cumulative_pl = cumulative_pl + v_profit,
        scheduled_entry = to_timestamp((floor(extract(epoch FROM greatest(clock_timestamp(), p_settled_at)) / duration_seconds) + 1) * duration_seconds),
        next_check_at = to_timestamp((floor(extract(epoch FROM greatest(clock_timestamp(), p_settled_at)) / duration_seconds) + 1) * duration_seconds),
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
$$;

REVOKE ALL ON FUNCTION public.fn_settle_premium_signal_lab(
    UUID, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, NUMERIC, BOOLEAN, NUMERIC
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_settle_premium_signal_lab(
    UUID, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, NUMERIC, BOOLEAN, NUMERIC
) TO service_role;

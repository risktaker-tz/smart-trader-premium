-- End the specific Rise/Fall session when Deriv confirms an early sale.
-- This service-role function is for the settlement-driven executor only.
CREATE OR REPLACE FUNCTION public.fn_settle_premium_rise_fall(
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
    v_contract public.broker_contracts%ROWTYPE;
    v_profit public.trade_settlements.profit%TYPE;
BEGIN
    IF p_profit IS NULL OR p_profit::TEXT IN ('NaN', 'Infinity', '-Infinity')
       OR p_settled_at IS NULL OR p_sold IS NULL THEN
        RAISE EXCEPTION 'A confirmed settlement outcome is required' USING ERRCODE = '22023';
    END IF;
    v_profit := p_profit;

    SELECT * INTO v_session
    FROM public.bot_sessions
    WHERE id = p_session_id AND loginid = p_loginid
      AND mode = 'autonomous' AND strategy_key = 'rise_fall_settlement'
      AND contract_type IN ('CALL', 'PUT')
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Rise/Fall session does not match the broker account' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_contract
    FROM public.broker_contracts
    WHERE session_id = v_session.id AND user_id = v_session.user_id
      AND loginid = p_loginid AND broker_contract_id = p_broker_contract_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Contract does not belong to this Rise/Fall session' USING ERRCODE = '22023';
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
        updated_at = now()
    WHERE id = v_session.id;

    IF p_sold THEN
        PERFORM public.fn_request_stop(v_session.id, 'deriv:confirmed_sale', 'manual_sale', v_session.user_id);
    END IF;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_settle_premium_rise_fall(
    UUID, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, NUMERIC, BOOLEAN, NUMERIC
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_settle_premium_rise_fall(
    UUID, TEXT, TEXT, NUMERIC, TIMESTAMPTZ, NUMERIC, BOOLEAN, NUMERIC
) TO service_role;

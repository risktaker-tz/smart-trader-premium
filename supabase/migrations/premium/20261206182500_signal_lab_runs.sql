-- Server-owned enrollment ledger. A bot_sessions row by itself is not
-- sufficient authority to dispatch a Signal Lab order.
CREATE TABLE IF NOT EXISTS public.premium_signal_lab_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id UUID NOT NULL REFERENCES public.premium_signal_lab_signals(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    connection_id UUID NOT NULL REFERENCES public.deriv_connections(id),
    trade_limit INTEGER NOT NULL CHECK (trade_limit >= 0),
    take_profit NUMERIC(20,2) CHECK (take_profit > 0),
    stop_loss NUMERIC(20,2) CHECK (stop_loss > 0),
    stop_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (signal_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.premium_signal_lab_layers (
    session_id UUID PRIMARY KEY REFERENCES public.bot_sessions(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES public.premium_signal_lab_groups(id) ON DELETE CASCADE,
    request_id UUID NOT NULL,
    user_id UUID NOT NULL,
    signal_revision INTEGER NOT NULL CHECK (signal_revision > 0),
    enrollment JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    armed_at TIMESTAMPTZ,
    UNIQUE (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS ix_signal_lab_layers_group ON public.premium_signal_lab_layers(group_id);
ALTER TABLE public.premium_signal_lab_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premium_signal_lab_layers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_signal_lab_groups, public.premium_signal_lab_layers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.premium_signal_lab_groups TO service_role;
GRANT SELECT, INSERT ON public.premium_signal_lab_layers TO service_role;
GRANT UPDATE (armed_at) ON public.premium_signal_lab_layers TO service_role;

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

    IF public.fn_has_active_subscription(p_user_id) IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Active Premium membership is required' USING ERRCODE = '42501';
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

REVOKE ALL ON FUNCTION public.fn_enroll_premium_signal_lab(UUID, UUID, INTEGER, UUID, UUID, TEXT, TEXT, BOOLEAN, JSONB)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_enroll_premium_signal_lab(UUID, UUID, INTEGER, UUID, UUID, TEXT, TEXT, BOOLEAN, JSONB)
    TO service_role;

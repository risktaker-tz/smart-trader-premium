-- Final, service-only pre-dispatch fence. Additive: older deployments can
-- keep using their original authorization and claim RPCs.
CREATE OR REPLACE FUNCTION public.fn_premium_purchase_authorization(
    p_user_id uuid,
    p_engine text,
    p_session_id uuid,
    p_expected_generation bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
    v_now timestamptz := clock_timestamp();
    v_expires_at timestamptz;
BEGIN
    IF p_user_id IS NULL OR p_engine IS NULL OR p_engine NOT IN ('rise_fall', 'signal_lab', 'legacy', 'range') THEN
        RETURN jsonb_build_object('reason', 'denied');
    END IF;

    -- A paid renewal can overlap an existing subscription. Use the last
    -- expiry among subscriptions that have already started, never a future
    -- renewal to bridge a membership gap.
    SELECT max(s.expires_at) INTO v_expires_at
    FROM public.subscriptions s
    WHERE s.user_id = p_user_id AND s.status = 'active'
      AND s.starts_at <= v_now AND s.expires_at > v_now;
    IF v_expires_at IS NULL THEN
        RETURN jsonb_build_object('reason', 'expired');
    END IF;

    IF p_engine IN ('rise_fall', 'signal_lab') THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.bot_sessions s
            WHERE s.id = p_session_id AND s.user_id = p_user_id
        ) OR public.fn_premium_existing_bot_dispatch_allowed(
            p_session_id, p_expected_generation, p_engine = 'signal_lab'
        ) IS DISTINCT FROM TRUE THEN
            RETURN jsonb_build_object('reason', 'denied');
        END IF;
    ELSIF p_engine = 'legacy' THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.bot_sessions s
            WHERE s.id = p_session_id AND s.user_id = p_user_id
              AND s.generation = p_expected_generation
              AND s.strategy_key NOT IN ('rise_fall_settlement', 'signal_lab_rise_fall')
              AND s.status IN ('running', 'scheduled', 'waiting_contract')
              AND (s.session_end IS NULL OR s.session_end > clock_timestamp())
              AND public.fn_premium_existing_dispatch_allowed(s.user_id, s.permission_epoch)
        ) THEN
            RETURN jsonb_build_object('reason', 'denied');
        END IF;
    ELSIF public.fn_is_trading_enabled(p_user_id) IS DISTINCT FROM TRUE THEN
        -- Dormant Range Trader adapter. Its own transaction verifies the
        -- range session/layer; this fence rechecks member authority at send.
        RETURN jsonb_build_object('reason', 'denied');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.app_settings WHERE key = 'premium_global_new_buys_enabled' AND value = 'true'
    ) OR EXISTS (
        SELECT 1 FROM public.app_settings WHERE key = 'premium_autonomous_enabled' AND value = 'false'
    ) THEN
        RETURN jsonb_build_object('reason', 'purchase_paused');
    END IF;

    IF clock_timestamp() >= v_expires_at THEN
        RETURN jsonb_build_object('reason', 'expired');
    END IF;
    RETURN jsonb_build_object('expires_at', v_expires_at);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_premium_purchase_authorization(uuid, text, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_purchase_authorization(uuid, text, uuid, bigint) TO service_role;

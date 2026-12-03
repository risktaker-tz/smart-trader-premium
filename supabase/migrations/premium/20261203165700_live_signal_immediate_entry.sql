BEGIN;

CREATE OR REPLACE FUNCTION public.fn_premium_take_signal(
    p_user_id uuid, p_signal_id uuid, p_connection_id uuid, p_version integer, p_plan jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    s public.signals%ROWTYPE;
    c public.deriv_connections%ROWTYPE;
    take public.signal_takes%ROWTYPE;
    session_id uuid;
    layer_id uuid;
    first_entry timestamptz := (p_plan->>'first_entry_utc')::timestamptz;
    member_cutoff timestamptz := (p_plan->>'member_expires_at')::timestamptz;
    deadline timestamptz := (p_plan->'strategy'->>'trading_deadline_utc')::timestamptz;
    boundary_ms bigint;
    immediate_entry boolean := coalesce(p_plan->>'range_editor' = 'true' AND p_plan->>'entry_mode' = 'now', false);
    current_time_utc timestamptz;
    grid_seconds integer;
    candle_entries boolean;
    account_kind text;
BEGIN
    PERFORM 1 FROM public.profiles WHERE id = p_user_id AND status = 'approved' FOR UPDATE;
    IF NOT FOUND OR NOT public.fn_is_trading_enabled(p_user_id) THEN
        RETURN jsonb_build_object('status', 403, 'error', 'Trading requires active Premium membership.');
    END IF;

    SELECT * INTO s FROM public.signals WHERE id = p_signal_id FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status', 404, 'error', 'Signal not found.'); END IF;
    SELECT * INTO take FROM public.signal_takes WHERE user_id = p_user_id AND signal_id = p_signal_id;
    IF FOUND THEN RETURN jsonb_build_object('session_id', take.session_id, 'already_taken', true); END IF;

    current_time_utc := clock_timestamp();
    IF s.deleted_at IS NOT NULL OR s.version <> p_version OR s.signal_expires_at <= current_time_utc OR NOT (
        s.status = 'live' OR (s.status = 'scheduled' AND s.publish_at <= current_time_utc)
    ) THEN
        RETURN jsonb_build_object('status', 409, 'error', 'The signal changed or is no longer live.');
    END IF;
    IF NOT immediate_entry AND s.participation_minutes IS NOT NULL AND
        (s.published_at IS NULL OR current_time_utc >= s.published_at + make_interval(mins => s.participation_minutes)) THEN
        RETURN jsonb_build_object('status', 409, 'error', 'The participation window has closed.');
    END IF;
    IF p_plan->>'range_editor' = 'true' THEN
        candle_entries := true;
        grid_seconds := (p_plan->'strategy'->>'grid_seconds')::integer;
        IF grid_seconds IS NULL OR grid_seconds NOT BETWEEN 300 AND 31536000 OR
            s.publish_at > current_time_utc OR s.entry_window_start > current_time_utc THEN
            RETURN jsonb_build_object('status', 409, 'error', 'No valid candle entry is available.');
        END IF;
    ELSE
        candle_entries := s.category = 'long_term' AND s.candle_seconds IS NOT NULL;
        grid_seconds := CASE WHEN candle_entries THEN s.candle_seconds ELSE 300 END;
    END IF;
    IF immediate_entry THEN
        first_entry := current_time_utc;
    END IF;
    boundary_ms := extract(epoch FROM date_trunc('milliseconds', first_entry)) * 1000;
    IF (p_plan->'strategy'->>'grid_seconds')::integer IS DISTINCT FROM grid_seconds OR
        coalesce((p_plan->'strategy'->>'signal_candle_entries')::boolean, false) IS DISTINCT FROM candle_entries OR
        (NOT immediate_entry AND (first_entry <= current_time_utc OR
            (candle_entries AND boundary_ms % (grid_seconds::bigint * 1000) <> 0))) OR
        first_entry IS NULL OR member_cutoff IS NULL OR deadline IS NULL OR
        first_entry < s.entry_window_start OR first_entry >= deadline OR
        deadline <> (CASE WHEN immediate_entry THEN least(member_cutoff, s.signal_expires_at)
            ELSE least(member_cutoff, s.signal_expires_at, s.entry_window_end) END) OR
        member_cutoff > s.signal_expires_at THEN
        RETURN jsonb_build_object('status', 409, 'error', 'No valid entry remains before the cutoff.');
    END IF;

    SELECT * INTO c FROM public.deriv_connections
        WHERE id = p_connection_id AND user_id = p_user_id AND status = 'active' AND revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('status', 400, 'error', 'No active Deriv connection for this account.'); END IF;
    account_kind := CASE WHEN c.is_virtual THEN 'practice' ELSE 'live' END;

    INSERT INTO public.range_sessions (user_id, name, status, strategy, account_kind, deriv_connection_id, loginid, currency,
        session_start_utc, session_end_utc)
        VALUES (p_user_id, left('Signal: ' || s.title, 80), 'waiting_boundary', (p_plan->'strategy') || jsonb_build_object('signal_source_id', p_signal_id), account_kind,
        c.id, c.loginid, coalesce(c.currency, 'USD'), current_time_utc, deadline)
        RETURNING id INTO session_id;
    INSERT INTO public.range_layers (session_id, seq, label, config, status, boundary_seconds, next_boundary_utc)
        VALUES (session_id, 1, 'L1', p_plan->'layer' || jsonb_build_object(
        'account_kind', account_kind, 'deriv_connection_id', c.id, 'loginid', c.loginid, 'currency', coalesce(c.currency, 'USD')),
        'waiting_boundary', grid_seconds, first_entry)
        RETURNING id INTO layer_id;

    INSERT INTO public.signal_takes (user_id, signal_id, signal_version, session_id, member_expires_at)
        VALUES (p_user_id, s.id, s.version, session_id, member_cutoff);
    INSERT INTO public.range_events (session_id, layer_id, kind, due_utc, dedupe_key, payload)
        VALUES (session_id, layer_id, 'entry_due', first_entry, layer_id::text || ':entry_due:' || boundary_ms::text,
        jsonb_build_object('boundary_ms', boundary_ms, 'grid_seconds', grid_seconds,
            'immediate_signal_entry', immediate_entry));
    RETURN jsonb_build_object('session_id', session_id, 'first_entry_utc', first_entry, 'already_taken', false);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_premium_take_signal(uuid, uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_take_signal(uuid, uuid, uuid, integer, jsonb) TO service_role;

COMMIT;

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
    boundary_ms bigint := extract(epoch FROM first_entry) * 1000;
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
    IF s.participation_minutes IS NOT NULL AND
        (s.published_at IS NULL OR current_time_utc >= s.published_at + make_interval(mins => s.participation_minutes)) THEN
        RETURN jsonb_build_object('status', 409, 'error', 'The participation window has closed.');
    END IF;
    IF p_plan->>'range_editor' = 'true' THEN
        candle_entries := true;
        grid_seconds := (p_plan->'strategy'->>'grid_seconds')::integer;
        IF grid_seconds IS NULL OR grid_seconds NOT BETWEEN 300 AND 31536000 OR s.entry_window_start > current_time_utc THEN
            RETURN jsonb_build_object('status', 409, 'error', 'No valid candle entry is available.');
        END IF;
    ELSE
        candle_entries := s.category = 'long_term' AND s.candle_seconds IS NOT NULL;
        grid_seconds := CASE WHEN candle_entries THEN s.candle_seconds ELSE 300 END;
    END IF;
    IF (p_plan->'strategy'->>'grid_seconds')::integer IS DISTINCT FROM grid_seconds OR
        coalesce((p_plan->'strategy'->>'signal_candle_entries')::boolean, false) IS DISTINCT FROM candle_entries OR
        (candle_entries AND boundary_ms % (grid_seconds::bigint * 1000) <> 0) OR first_entry IS NULL OR member_cutoff IS NULL OR deadline IS NULL OR
        first_entry <= current_time_utc OR first_entry < s.entry_window_start OR first_entry >= deadline OR
        deadline <> least(member_cutoff, s.signal_expires_at, s.entry_window_end) OR member_cutoff > s.signal_expires_at THEN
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
        jsonb_build_object('boundary_ms', boundary_ms, 'grid_seconds', grid_seconds));
    RETURN jsonb_build_object('session_id', session_id, 'first_entry_utc', first_entry, 'already_taken', false);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_premium_take_signal(uuid, uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_take_signal(uuid, uuid, uuid, integer, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_premium_signal_feed(
    p_user_id uuid, p_tab text, p_now timestamptz, p_offset bigint, p_count integer
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $feed$
    WITH classified AS (
        SELECT s.*, CASE
            WHEN s.status IN ('revoked', 'archived', 'expired_pending_settlement') THEN s.status
            WHEN s.signal_expires_at <= p_now THEN 'expired_pending_settlement'
            WHEN s.status = 'paused' THEN 'paused'
            WHEN s.publish_at > p_now OR s.entry_window_start > p_now THEN 'scheduled'
            WHEN s.status = 'scheduled' AND s.publish_at IS NULL THEN 'scheduled'
            WHEN s.preferred_entry_at > p_now AND NOT COALESCE(
                s.participation_minutes IS NULL AND s.publish_at = s.entry_window_start AND
                s.entry_window_end = s.signal_expires_at AND s.candle_seconds =
                    s.duration_value * CASE s.duration_unit WHEN 's' THEN 1 WHEN 'm' THEN 60 WHEN 'h' THEN 3600 WHEN 'd' THEN 86400 END,
                false
            ) THEN 'scheduled'
            ELSE 'live'
        END AS feed_state
        FROM public.signals s
        WHERE s.deleted_at IS NULL AND s.status <> 'draft'
    ),
    items AS (
        SELECT c.* FROM classified c
        WHERE CASE p_tab
            WHEN 'upcoming' THEN c.feed_state = 'scheduled'
            WHEN 'paused' THEN c.feed_state = 'paused'
            WHEN 'mine' THEN EXISTS (SELECT 1 FROM public.signal_follows f WHERE f.signal_id = c.id AND f.user_id = p_user_id)
            ELSE c.feed_state = 'live'
        END
        ORDER BY c.published_at DESC NULLS LAST, c.created_at DESC, c.id DESC
        OFFSET greatest(0, p_offset) LIMIT greatest(1, least(p_count, 41))
    )
    SELECT jsonb_build_object(
        'signals', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.published_at DESC NULLS LAST, i.created_at DESC, i.id DESC) FROM items i), '[]'::jsonb),
        'next_transition_at', (SELECT min(t.at) FROM classified c
            CROSS JOIN LATERAL (VALUES (c.publish_at), (c.entry_window_start), (c.preferred_entry_at), (c.signal_expires_at)) t(at)
            WHERE c.feed_state IN ('live', 'scheduled', 'paused') AND t.at > p_now AND t.at <= c.signal_expires_at)
    );
$feed$;

REVOKE ALL ON FUNCTION public.fn_premium_signal_feed(uuid, text, timestamptz, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_signal_feed(uuid, text, timestamptz, bigint, integer) TO service_role;

COMMIT;

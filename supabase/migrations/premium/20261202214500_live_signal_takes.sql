BEGIN;

CREATE TABLE public.signal_takes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    signal_id uuid REFERENCES public.signals(id) ON DELETE SET NULL,
    signal_version integer NOT NULL,
    session_id uuid NOT NULL UNIQUE REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    member_expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, signal_id)
);
ALTER TABLE public.signal_takes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.signal_takes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.signal_takes TO service_role;

CREATE FUNCTION public.fn_premium_take_signal(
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
    IF first_entry IS NULL OR member_cutoff IS NULL OR deadline IS NULL OR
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
        VALUES (p_user_id, left('Signal: ' || s.title, 80), 'waiting_boundary', p_plan->'strategy', account_kind,
        c.id, c.loginid, coalesce(c.currency, 'USD'), current_time_utc, deadline)
        RETURNING id INTO session_id;
    INSERT INTO public.range_layers (session_id, seq, label, config, status, boundary_seconds, next_boundary_utc)
        VALUES (session_id, 1, 'L1', p_plan->'layer' || jsonb_build_object(
        'account_kind', account_kind, 'deriv_connection_id', c.id, 'loginid', c.loginid, 'currency', coalesce(c.currency, 'USD')),
        'waiting_boundary', 300, first_entry)
        RETURNING id INTO layer_id;

    INSERT INTO public.signal_takes (user_id, signal_id, signal_version, session_id, member_expires_at)
        VALUES (p_user_id, s.id, s.version, session_id, member_cutoff);
    INSERT INTO public.range_events (session_id, layer_id, kind, due_utc, dedupe_key, payload)
        VALUES (session_id, layer_id, 'entry_due', first_entry, layer_id::text || ':entry_due:' || boundary_ms::text,
        jsonb_build_object('boundary_ms', boundary_ms, 'grid_seconds', 300));
    RETURN jsonb_build_object('session_id', session_id, 'first_entry_utc', first_entry, 'already_taken', false);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_take_signal(uuid, uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_take_signal(uuid, uuid, uuid, integer, jsonb) TO service_role;

-- Use the existing atomic Range purchase claim as the final signal check.
-- Updating no row makes the scheduler's claim return false.
CREATE FUNCTION public.fn_premium_guard_signal_purchase() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    take public.signal_takes%ROWTYPE;
    s public.signals%ROWTYPE;
    current_time_utc timestamptz := clock_timestamp();
BEGIN
    IF NEW.status <> 'submitted' OR OLD.status = 'submitted' THEN RETURN NEW; END IF;
    SELECT * INTO take FROM public.signal_takes WHERE session_id = NEW.session_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    SELECT * INTO s FROM public.signals WHERE id = take.signal_id FOR SHARE;
    IF NOT FOUND OR s.deleted_at IS NOT NULL OR s.version <> take.signal_version OR
        s.signal_expires_at <= current_time_utc OR take.member_expires_at <= current_time_utc OR
        s.entry_window_end <= current_time_utc OR s.entry_window_start > current_time_utc OR NOT (
            s.status = 'live' OR (s.status = 'scheduled' AND s.publish_at <= current_time_utc)
        ) THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER premium_guard_signal_purchase BEFORE UPDATE OF status ON public.range_trade_intents
    FOR EACH ROW EXECUTE FUNCTION public.fn_premium_guard_signal_purchase();

COMMIT;

ALTER TABLE public.deriv_connections
    ADD COLUMN IF NOT EXISTS range_cooldown_until TIMESTAMPTZ;

-- The existing owner Stop RPC fences purchases and cancels new entries.
-- Finalization can run without Deriv and must wait for any in-flight buy.
CREATE OR REPLACE FUNCTION public.fn_range_finalize_requested_stop(p_session_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_reason TEXT;
    v_now TIMESTAMPTZ := now();
BEGIN
    UPDATE public.range_sessions AS s
       SET status = 'stopped', updated_at = v_now
     WHERE s.id = p_session_id AND s.status = 'stop_requested'
       AND NOT EXISTS (
           SELECT 1 FROM public.range_events AS e
            WHERE e.session_id = s.id AND e.status = 'running'
       )
       AND NOT EXISTS (
           SELECT 1 FROM public.range_trade_intents AS i
            WHERE i.session_id = s.id AND (
                i.status IN ('submitted', 'outcome_unknown') OR (
                    i.status = 'confirmed' AND NOT EXISTS (
                        SELECT 1 FROM public.range_contracts AS c WHERE c.intent_id = i.id
                    )
                )
            )
       )
       AND NOT EXISTS (
           SELECT 1 FROM public.range_contracts AS c
            WHERE c.session_id = s.id AND c.status IN ('open', 'unknown')
       )
     RETURNING s.stop_reason INTO v_reason;

    IF NOT FOUND THEN RETURN FALSE; END IF;

    UPDATE public.range_layers
       SET status = 'stopped', suppress_auto_replace = TRUE, next_boundary_utc = NULL, updated_at = v_now
     WHERE session_id = p_session_id AND status NOT IN ('stopped', 'manually_sold', 'completed');

    UPDATE public.range_events SET status = 'cancelled', updated_at = v_now
     WHERE session_id = p_session_id AND status = 'pending';

    INSERT INTO public.range_journal_entries (session_id, kind, at_utc, detail)
    VALUES (p_session_id, 'stopped', v_now, jsonb_build_object('reason', v_reason));
    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_range_finalize_requested_stop(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_range_finalize_requested_stop(UUID) TO service_role;

-- Serialize the durable submission point with the owner Stop update.
CREATE OR REPLACE FUNCTION public.fn_range_claim_submission(
    p_session_id UUID, p_intent_id UUID, p_generation BIGINT, p_submitted_utc TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    PERFORM 1 FROM public.range_sessions
     WHERE id = p_session_id AND generation = p_generation
       AND status NOT IN ('stop_requested', 'stopped', 'completed', 'suspended',
                          'error_requires_review', 'manually_sold', 'buy_outcome_unknown')
     FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;

    UPDATE public.range_trade_intents
       SET status = 'submitted', submitted_utc = p_submitted_utc, updated_at = now()
     WHERE id = p_intent_id AND session_id = p_session_id AND status = 'proposal_ok';
    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_range_claim_submission(UUID, UUID, BIGINT, TIMESTAMPTZ)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_range_claim_submission(UUID, UUID, BIGINT, TIMESTAMPTZ)
    TO service_role;

CREATE OR REPLACE FUNCTION public.fn_range_user_request_stop(p_session_id UUID, p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF p_user_id IS NULL OR (
        auth.role() IS DISTINCT FROM 'service_role' AND auth.uid() IS DISTINCT FROM p_user_id
    ) THEN
        RAISE EXCEPTION 'Not authorized to stop this range session' USING ERRCODE = '42501';
    END IF;

    UPDATE public.range_sessions
       SET status = 'stop_requested', stop_reason = COALESCE(stop_reason, 'owner stop requested'),
           generation = generation + 1, updated_at = now()
     WHERE id = p_session_id AND user_id = p_user_id
       AND status NOT IN ('stop_requested','stopped','completed','suspended','error_requires_review','manually_sold');
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 THEN
        RETURN jsonb_build_object('stopped', false, 'reason', 'not active or not owner');
    END IF;

    UPDATE public.range_events
       SET status = 'cancelled', updated_at = now()
     WHERE session_id = p_session_id AND status = 'pending'
       AND kind IN ('entry_due','prepare_entry','bridge_due','pre_expiry');
    INSERT INTO public.range_command_audit (session_id, actor, command, payload)
    VALUES (p_session_id, 'user:' || p_user_id::text, 'stop', jsonb_build_object('reason', 'owner stop requested'));

    PERFORM public.fn_range_finalize_requested_stop(p_session_id);
    RETURN jsonb_build_object('stopped', true, 'generation_changed', true);
END;
$$;

-- Complete any previously fenced Stop whose broker work has already drained.
DO $$
DECLARE
    v_session_id UUID;
BEGIN
    FOR v_session_id IN SELECT id FROM public.range_sessions WHERE status = 'stop_requested'
    LOOP
        PERFORM public.fn_range_finalize_requested_stop(v_session_id);
    END LOOP;
END;
$$;

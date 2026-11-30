-- Atomic, server-only stop for the Cloudflare Demo coordinator.
CREATE OR REPLACE FUNCTION public.fn_range_worker_request_stop(p_session_id UUID, p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.range_sessions
       SET status = 'stop_requested',
           stop_reason = COALESCE(stop_reason, 'owner stop requested'),
           generation = generation + 1,
           updated_at = now()
     WHERE id = p_session_id AND user_id = p_user_id AND account_kind = 'practice'
       AND status NOT IN ('stop_requested', 'stopped', 'completed', 'suspended', 'error_requires_review', 'manually_sold');
    IF NOT FOUND THEN
        RETURN jsonb_build_object('stopped', false, 'reason', 'not active or not owner');
    END IF;

    UPDATE public.range_events
       SET status = 'cancelled', updated_at = now()
     WHERE session_id = p_session_id AND status = 'pending'
       AND kind IN ('entry_due', 'prepare_entry', 'bridge_due', 'pre_expiry');
    RETURN jsonb_build_object('stopped', true, 'generation_changed', true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_range_worker_request_stop(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_range_worker_request_stop(UUID, UUID) TO service_role;

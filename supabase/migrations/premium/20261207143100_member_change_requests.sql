BEGIN;

CREATE TABLE public.premium_member_change_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    kind text NOT NULL CHECK (kind IN ('email', 'deriv')),
    state text NOT NULL DEFAULT 'awaiting_proof'
        CHECK (state IN ('awaiting_proof','ready_for_review','approved','rejected','completed','expired','canceled')),
    initiated_by text NOT NULL CHECK (initiated_by IN ('member','admin')),
    requested_email text CHECK (requested_email = lower(btrim(requested_email)) AND char_length(requested_email) <= 254),
    verified_deriv_ids text[] CHECK (cardinality(verified_deriv_ids) BETWEEN 1 AND 100),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    proved_at timestamptz,
    reviewed_at timestamptz,
    reviewed_by text,
    review_reason text CHECK (char_length(review_reason) BETWEEN 1 AND 500),
    completed_at timestamptz,
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days'),
    CHECK ((kind = 'email' AND requested_email IS NOT NULL AND verified_deriv_ids IS NULL) OR
           (kind = 'deriv' AND requested_email IS NULL)),
    CHECK (state NOT IN ('ready_for_review','approved','completed') OR
           ((kind = 'email' AND (state <> 'completed' OR proved_at IS NOT NULL)) OR
            (kind = 'deriv' AND proved_at IS NOT NULL AND verified_deriv_ids IS NOT NULL))),
    CHECK (state NOT IN ('approved','rejected','completed') OR
           (reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND review_reason IS NOT NULL)),
    CHECK ((state = 'completed') = (completed_at IS NOT NULL))
);

CREATE UNIQUE INDEX premium_member_change_single_active
ON public.premium_member_change_requests (user_id, kind)
WHERE state IN ('awaiting_proof','ready_for_review','approved');
CREATE INDEX premium_member_change_review_idx ON public.premium_member_change_requests (state, created_at);
ALTER TABLE public.premium_member_change_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_member_change_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.premium_member_change_requests TO service_role;

CREATE TABLE public.premium_member_change_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES public.premium_member_change_requests(id) ON DELETE RESTRICT,
    event_type text NOT NULL CHECK (event_type IN ('requested','proved','approved','rejected','completed','expired','canceled')),
    actor_kind text NOT NULL CHECK (actor_kind IN ('member','admin','system')),
    actor_id text NOT NULL CHECK (char_length(actor_id) BETWEEN 1 AND 200),
    reason text CHECK (char_length(reason) BETWEEN 1 AND 500),
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.premium_member_change_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_member_change_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.premium_member_change_events TO service_role;

CREATE FUNCTION public.fn_premium_review_member_change(p_request_id uuid, p_decision text, p_actor_id text, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    v_changed uuid;
BEGIN
    IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected')
       OR p_actor_id IS NULL OR char_length(btrim(p_actor_id)) NOT BETWEEN 1 AND 200
       OR p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN
        RETURN false;
    END IF;

    UPDATE public.premium_member_change_requests AS r
    SET state = p_decision, reviewed_at = now(), reviewed_by = btrim(p_actor_id), review_reason = btrim(p_reason)
    WHERE r.id = p_request_id AND r.expires_at > now()
      AND ((p_decision = 'approved' AND r.state = 'ready_for_review' AND (r.kind='email' OR r.proved_at IS NOT NULL)
            AND public.fn_has_active_subscription(r.user_id))
        OR (p_decision = 'rejected' AND r.state IN ('awaiting_proof','ready_for_review')))
    RETURNING r.id INTO v_changed;

    IF v_changed IS NULL THEN RETURN false; END IF;
    INSERT INTO public.premium_member_change_events (request_id, event_type, actor_kind, actor_id, reason)
    VALUES (v_changed, p_decision, 'admin', btrim(p_actor_id), btrim(p_reason));
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_review_member_change(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_review_member_change(uuid,text,text,text) TO service_role;

COMMIT;

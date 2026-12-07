BEGIN;

CREATE TABLE public.premium_member_deriv_challenges (
    request_id uuid PRIMARY KEY REFERENCES public.premium_member_change_requests(id) ON DELETE RESTRICT,
    state_digest text NOT NULL UNIQUE CHECK (state_digest ~ '^[0-9a-f]{64}$'),
    verifier_digest text NOT NULL CHECK (verifier_digest ~ '^[0-9a-f]{64}$'),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz
);
ALTER TABLE public.premium_member_deriv_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_member_deriv_challenges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.premium_member_deriv_challenges TO service_role;

CREATE FUNCTION public.fn_premium_start_deriv_change(p_user_id uuid, p_state_digest text, p_verifier_digest text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_request uuid;
BEGIN
    PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
    IF NOT public.fn_has_active_subscription(p_user_id) OR NOT EXISTS (
        SELECT 1 FROM public.premium_deriv_identity WHERE user_id=p_user_id AND suspended_at IS NULL
    ) THEN RETURN NULL; END IF;
    WITH expired AS (
        UPDATE public.premium_member_change_requests SET state='expired'
        WHERE user_id=p_user_id AND kind='deriv' AND state IN ('awaiting_proof','ready_for_review','approved')
          AND expires_at <= now() RETURNING id
    )
    INSERT INTO public.premium_member_change_events(request_id,event_type,actor_kind,actor_id)
    SELECT id,'expired','system','request-expiry' FROM expired;
    SELECT id INTO v_request FROM public.premium_member_change_requests
      WHERE user_id=p_user_id AND kind='deriv' AND state='awaiting_proof';
    IF v_request IS NULL THEN
        INSERT INTO public.premium_member_change_requests(user_id,kind,initiated_by,expires_at)
        VALUES(p_user_id,'deriv','member',now()+interval '2 days')
        ON CONFLICT(user_id,kind) WHERE state IN ('awaiting_proof','ready_for_review','approved') DO NOTHING
        RETURNING id INTO v_request;
        IF v_request IS NULL THEN RETURN NULL; END IF;
        INSERT INTO public.premium_member_change_events(request_id,event_type,actor_kind,actor_id)
        VALUES(v_request,'requested','member',p_user_id::text);
    END IF;
    INSERT INTO public.premium_member_deriv_challenges(request_id,state_digest,verifier_digest,expires_at)
    VALUES(v_request,p_state_digest,p_verifier_digest,now()+interval '15 minutes')
    ON CONFLICT(request_id) DO UPDATE SET state_digest=excluded.state_digest,
        verifier_digest=excluded.verifier_digest,expires_at=excluded.expires_at,consumed_at=NULL;
    RETURN v_request;
END;
$$;

CREATE FUNCTION public.fn_premium_prove_deriv_change(p_user_id uuid, p_state_digest text, p_verifier_digest text, p_ids text[])
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_id uuid; v_ids text[];
BEGIN
    IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 64
       OR EXISTS (SELECT 1 FROM unnest(p_ids) x(id) WHERE id IS NULL OR id !~ '^[A-Z0-9]{6,20}$') THEN
       RETURN false;
    END IF;
    SELECT array_agg(DISTINCT id ORDER BY id) INTO v_ids FROM unnest(p_ids) x(id);
    PERFORM 1 FROM public.profiles WHERE id=p_user_id FOR UPDATE;
    IF NOT public.fn_has_active_subscription(p_user_id) OR NOT EXISTS (
        SELECT 1 FROM public.premium_deriv_identity WHERE user_id=p_user_id AND suspended_at IS NULL
    ) OR EXISTS (SELECT 1 FROM public.premium_deriv_identity_accounts WHERE account_id=ANY(v_ids)) THEN
        RETURN false;
    END IF;
    UPDATE public.premium_member_deriv_challenges c SET consumed_at=now()
      FROM public.premium_member_change_requests r
      WHERE c.request_id=r.id AND r.user_id=p_user_id AND r.kind='deriv'
        AND r.state='awaiting_proof' AND r.expires_at>now()
        AND c.state_digest=p_state_digest AND c.verifier_digest=p_verifier_digest
        AND c.expires_at>now() AND c.consumed_at IS NULL
      RETURNING r.id INTO v_id;
    IF v_id IS NULL THEN RETURN false; END IF;
    UPDATE public.premium_member_change_requests
      SET state='ready_for_review',verified_deriv_ids=v_ids,proved_at=now() WHERE id=v_id;
    INSERT INTO public.premium_member_change_events(request_id,event_type,actor_kind,actor_id)
    VALUES(v_id,'proved','member',p_user_id::text);
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_premium_start_deriv_change(uuid,text,text), public.fn_premium_prove_deriv_change(uuid,text,text,text[])
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_start_deriv_change(uuid,text,text), public.fn_premium_prove_deriv_change(uuid,text,text,text[])
TO service_role;

COMMIT;

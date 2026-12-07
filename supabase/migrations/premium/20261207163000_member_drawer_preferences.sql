BEGIN;

CREATE TABLE public.premium_member_settings_policy (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    daily_email_change_limit smallint NOT NULL DEFAULT 1 CHECK (daily_email_change_limit BETWEEN 1 AND 10),
    updated_by text,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.premium_member_settings_policy DEFAULT VALUES;
ALTER TABLE public.premium_member_settings_policy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_member_settings_policy FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.premium_member_settings_policy TO service_role;

CREATE TABLE public.premium_member_avatars (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    jpeg_data text NOT NULL CHECK (char_length(jpeg_data) <= 10947 AND jpeg_data ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$'),
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.premium_member_avatars ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_member_avatars FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.premium_member_avatars TO service_role;

CREATE FUNCTION public.fn_premium_set_member_email_limit(p_limit integer, p_admin_username text)
RETURNS smallint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE applied smallint; previous smallint;
BEGIN
    IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 OR p_admin_username IS NULL
        OR char_length(btrim(p_admin_username)) NOT BETWEEN 1 AND 200 THEN RETURN NULL; END IF;
    SELECT daily_email_change_limit INTO STRICT previous FROM public.premium_member_settings_policy WHERE singleton FOR UPDATE;
    IF previous=p_limit THEN RETURN previous; END IF;
    UPDATE public.premium_member_settings_policy SET daily_email_change_limit=p_limit,
        updated_by=btrim(p_admin_username), updated_at=now() WHERE singleton RETURNING daily_email_change_limit INTO applied;
    INSERT INTO public.admin_audit_events(actor,action,target_type,target_id,old_state,new_state)
    VALUES(btrim(p_admin_username),'member_email_policy_set','premium_member_settings_policy','singleton',
           jsonb_build_object('daily_email_change_limit',previous),jsonb_build_object('daily_email_change_limit',applied));
    RETURN applied;
END;
$$;

CREATE FUNCTION public.fn_premium_set_member_avatar(p_user_id uuid, p_jpeg_data text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.profiles AS p WHERE p.id=p_user_id AND p.status='approved' FOR UPDATE;
    IF NOT FOUND OR NOT public.fn_has_active_subscription(p_user_id)
        OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_user_id AND u.email_confirmed_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM public.premium_deriv_identity d WHERE d.user_id=p_user_id AND d.suspended_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM public.profiles p JOIN public.premium_email_bans b ON b.normalized_email=lower(btrim(p.email)) WHERE p.id=p_user_id)
    THEN RETURN false; END IF;
    IF p_jpeg_data IS NULL THEN
        DELETE FROM public.premium_member_avatars WHERE user_id=p_user_id;
    ELSE
        INSERT INTO public.premium_member_avatars(user_id,jpeg_data) VALUES(p_user_id,p_jpeg_data)
        ON CONFLICT(user_id) DO UPDATE SET jpeg_data=EXCLUDED.jpeg_data,updated_at=now();
    END IF;
    RETURN true;
END;
$$;

CREATE FUNCTION public.fn_premium_enforce_member_email_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE day_start timestamptz; daily_limit smallint; used_count integer;
BEGIN
    IF NEW.kind<>'email' THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' THEN
        IF NEW.state<>'completed' OR OLD.state='completed' THEN RETURN NEW; END IF;
    END IF;
    -- The EAT day is the same for browser, Admin and direct persistence paths.
    day_start := date_trunc('day',statement_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam') AT TIME ZONE 'Africa/Dar_es_Salaam';
    SELECT daily_email_change_limit INTO STRICT daily_limit FROM public.premium_member_settings_policy WHERE singleton;
    -- Lock the same profile row as the existing request and Auth finalization flows.
    PERFORM 1 FROM public.profiles WHERE id=NEW.user_id FOR UPDATE;
    SELECT count(*) INTO used_count FROM public.premium_member_change_requests r
       WHERE r.user_id=NEW.user_id AND r.kind='email' AND r.id<>NEW.id
       AND (r.completed_at>=day_start OR (TG_OP='INSERT' AND r.created_at>=day_start));
    IF used_count>=daily_limit THEN
        RAISE EXCEPTION USING ERRCODE='PDM01', MESSAGE='Daily Premium email change limit reached';
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE public.premium_member_change_requests ADD COLUMN last_mail_attempt_at timestamptz;

CREATE FUNCTION public.fn_premium_claim_member_email_delivery(p_user_id uuid,p_request_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE day_start timestamptz; daily_limit smallint; last_attempt timestamptz;
BEGIN
    day_start := date_trunc('day',statement_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam') AT TIME ZONE 'Africa/Dar_es_Salaam';
    PERFORM 1 FROM public.profiles p WHERE p.id=p_user_id AND status='approved' FOR UPDATE;
    IF NOT FOUND OR NOT public.fn_has_active_subscription(p_user_id)
        OR EXISTS (SELECT 1 FROM public.premium_deriv_identity d WHERE d.user_id=p_user_id AND d.suspended_at IS NOT NULL)
    THEN RETURN 'not_eligible'; END IF;
    SELECT last_mail_attempt_at INTO last_attempt FROM public.premium_member_change_requests
    WHERE id=p_request_id AND user_id=p_user_id AND kind='email' AND state='approved' AND expires_at>now() FOR UPDATE;
    IF NOT FOUND THEN RETURN 'not_eligible'; END IF;
    SELECT daily_email_change_limit INTO STRICT daily_limit FROM public.premium_member_settings_policy WHERE singleton;
    IF last_attempt>=day_start OR (SELECT count(*) FROM public.premium_member_change_requests r
        WHERE r.user_id=p_user_id AND r.kind='email' AND r.last_mail_attempt_at>=day_start)>=daily_limit THEN
        RETURN 'daily_limit';
    END IF;
    UPDATE public.premium_member_change_requests SET last_mail_attempt_at=statement_timestamp() WHERE id=p_request_id;
    RETURN 'claimed';
END;
$$;

CREATE INDEX premium_member_email_daily_use
ON public.premium_member_change_requests(user_id, created_at DESC, completed_at DESC) WHERE kind='email';
CREATE TRIGGER premium_member_email_daily_limit BEFORE INSERT OR UPDATE OF state
ON public.premium_member_change_requests FOR EACH ROW EXECUTE FUNCTION public.fn_premium_enforce_member_email_limit();

REVOKE ALL ON FUNCTION public.fn_premium_set_member_email_limit(integer,text), public.fn_premium_set_member_avatar(uuid,text), public.fn_premium_claim_member_email_delivery(uuid,uuid), public.fn_premium_enforce_member_email_limit()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_set_member_email_limit(integer,text), public.fn_premium_set_member_avatar(uuid,text), public.fn_premium_claim_member_email_delivery(uuid,uuid) TO service_role;

COMMIT;

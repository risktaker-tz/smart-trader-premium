BEGIN;

-- Email approval authorizes sending a provider-managed dual-confirmation request,
-- not updating an address. Both inboxes must confirm before Auth can apply it.
CREATE FUNCTION public.fn_premium_request_email_change(p_user_id uuid, p_email text, p_admin_username text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_request uuid; v_current text;
BEGIN
    IF p_email IS NULL OR char_length(p_email) > 254
        OR p_email !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$'
        OR (p_admin_username IS NOT NULL AND char_length(btrim(p_admin_username)) NOT BETWEEN 1 AND 200)
    THEN RETURN NULL; END IF;
    SELECT lower(btrim(email)) INTO v_current FROM public.profiles WHERE id=p_user_id FOR UPDATE;
    IF NOT FOUND OR v_current=p_email OR NOT public.fn_has_active_subscription(p_user_id)
        OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_user_id AND lower(btrim(u.email))=v_current AND u.email_confirmed_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM auth.users u WHERE lower(btrim(u.email))=p_email)
        OR EXISTS (SELECT 1 FROM public.premium_email_bans WHERE normalized_email IN (v_current,p_email))
        OR EXISTS (SELECT 1 FROM public.premium_deriv_identity WHERE user_id=p_user_id AND suspended_at IS NOT NULL)
    THEN RETURN NULL; END IF;
    WITH expired AS (
        UPDATE public.premium_member_change_requests SET state='expired'
        WHERE user_id=p_user_id AND kind='email' AND state IN ('awaiting_proof','ready_for_review','approved')
          AND expires_at <= now() RETURNING id
    )
    INSERT INTO public.premium_member_change_events(request_id,event_type,actor_kind,actor_id)
    SELECT id,'expired','system','request-expiry' FROM expired;
    INSERT INTO public.premium_member_change_requests(user_id,kind,state,initiated_by,requested_email,expires_at)
    VALUES(p_user_id,'email','ready_for_review',CASE WHEN p_admin_username IS NULL THEN 'member' ELSE 'admin' END,
        p_email,now()+interval '2 days')
    ON CONFLICT(user_id,kind) WHERE state IN ('awaiting_proof','ready_for_review','approved') DO NOTHING
    RETURNING id INTO v_request;
    IF v_request IS NOT NULL THEN
        INSERT INTO public.premium_member_change_events(request_id,event_type,actor_kind,actor_id)
        VALUES(v_request,'requested', CASE WHEN p_admin_username IS NULL THEN 'member' ELSE 'admin' END,
            coalesce(p_admin_username,p_user_id::text));
    END IF;
    RETURN v_request;
END;
$$;

CREATE FUNCTION public.fn_premium_gate_auth_email_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_request uuid;
    v_old text := lower(btrim(OLD.email));
    v_new text := lower(btrim(NEW.email));
    v_pending text := nullif(lower(btrim(NEW.email_change)),'');
    v_target text;
    v_profile_email text;
BEGIN
    -- Except for an email change, do not interfere with login, password,
    -- first confirmation, recovery, or ordinary Auth token maintenance.
    IF v_old IS NOT DISTINCT FROM v_new AND
       (v_pending IS NULL OR v_pending IS NOT DISTINCT FROM nullif(lower(btrim(OLD.email_change)),'')) THEN
        RETURN NEW;
    END IF;
    SELECT lower(btrim(email)) INTO v_profile_email FROM public.profiles WHERE id=OLD.id FOR UPDATE;
    IF NOT FOUND THEN RETURN NEW; END IF;
    v_target := CASE WHEN v_old IS DISTINCT FROM v_new THEN v_new ELSE v_pending END;
    IF OLD.email_confirmed_at IS NULL OR v_profile_email IS DISTINCT FROM v_old OR v_target IS NULL
       OR NOT public.fn_has_active_subscription(OLD.id)
       OR EXISTS (SELECT 1 FROM public.premium_email_bans WHERE normalized_email IN (v_old,v_target))
       OR EXISTS (SELECT 1 FROM public.premium_deriv_identity WHERE user_id=OLD.id AND suspended_at IS NOT NULL) THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Premium email change is not authorized';
    END IF;
    SELECT id INTO v_request FROM public.premium_member_change_requests
      WHERE user_id=OLD.id AND kind='email' AND state='approved'
        AND requested_email=v_target AND expires_at>now() FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Premium email change requires admin approval';
    END IF;

    IF v_old IS DISTINCT FROM v_new THEN
        -- GoTrue persists status 1 after the first inbox confirms, and resets
        -- it to 0 while clearing email_change on the second confirmation.
        IF lower(btrim(OLD.email_change)) IS DISTINCT FROM v_new
          OR OLD.email_change_confirm_status IS DISTINCT FROM 1
          OR NEW.email_change_confirm_status IS DISTINCT FROM 0
          OR v_pending IS NOT NULL THEN
            RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Confirm the change from both email addresses';
        END IF;
        UPDATE public.profiles SET email=v_new,updated_at=now() WHERE id=OLD.id;
        UPDATE public.premium_member_change_requests SET state='completed',proved_at=now(),completed_at=now()
          WHERE id=v_request;
        INSERT INTO public.premium_member_change_events(request_id,event_type,actor_kind,actor_id)
        VALUES(v_request,'proved','system','auth-dual-email-confirmation'),
              (v_request,'completed','system','auth-dual-email-confirmation');
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER premium_gate_auth_email_change
BEFORE UPDATE OF email, email_change ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.fn_premium_gate_auth_email_change();

REVOKE ALL ON FUNCTION public.fn_premium_request_email_change(uuid,text,text), public.fn_premium_gate_auth_email_change()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_request_email_change(uuid,text,text) TO service_role;
COMMIT;

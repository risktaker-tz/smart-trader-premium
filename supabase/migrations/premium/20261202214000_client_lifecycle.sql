BEGIN;

ALTER TABLE public.profiles DROP CONSTRAINT profiles_status_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_status_check
    CHECK (status IN ('pending_approval', 'approved', 'rejected', 'suspended', 'removed', 'banned'));

CREATE TABLE public.premium_email_bans (normalized_email text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.premium_email_bans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_email_bans FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.premium_email_bans TO service_role;

CREATE FUNCTION public.fn_premium_guard_client_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
    IF OLD.status = 'banned' OR (
        (OLD.status = 'removed' OR NEW.status IN ('removed', 'banned'))
        AND (current_user IN ('anon', 'authenticated')
            OR current_setting('premium.client_lifecycle', true) IS DISTINCT FROM 'transition')
    ) THEN
        RAISE EXCEPTION 'Membership requires its dedicated lifecycle action.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER premium_guard_client_lifecycle BEFORE UPDATE OF status ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.fn_premium_guard_client_lifecycle();

CREATE FUNCTION public.fn_premium_change_client_lifecycle(p_user_id uuid, p_action text, p_verified_email text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
    v_old text;
    v_next text;
    v_email text;
    v_range_id uuid;
BEGIN
    SELECT status, lower(btrim(email)) INTO v_old, v_email FROM public.profiles WHERE id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'Client not found', 'status', 404); END IF;
    IF v_old = 'banned' AND p_action <> 'ban' THEN
        RETURN jsonb_build_object('error', 'This member is permanently banned', 'status', 403);
    END IF;
    CASE p_action
        WHEN 'remove' THEN v_next := 'removed';
        WHEN 'ban' THEN v_next := 'banned';
        WHEN 'reapply' THEN
            IF EXISTS (SELECT 1 FROM public.premium_email_bans WHERE normalized_email = v_email) THEN
                RETURN jsonb_build_object('error', 'This member is permanently banned', 'status', 403);
            END IF;
            IF v_old NOT IN ('removed', 'pending_approval') THEN
                RETURN jsonb_build_object('error', 'This membership is not eligible for reapplication', 'status', 409);
            END IF;
            v_next := 'pending_approval';
        ELSE RETURN jsonb_build_object('error', 'Invalid lifecycle action', 'status', 400);
    END CASE;

    IF v_old = v_next THEN RETURN jsonb_build_object('success', true, 'client_status', v_old); END IF;
    IF v_next = 'banned' AND nullif(btrim(p_verified_email), '') IS NOT NULL THEN
        INSERT INTO public.premium_email_bans (normalized_email) VALUES (lower(btrim(p_verified_email))) ON CONFLICT DO NOTHING;
    END IF;

    PERFORM set_config('premium.client_lifecycle', 'transition', true);
    UPDATE public.profiles SET status = v_next, approved_at = NULL, approved_by = NULL,
        rejection_reason = NULL, updated_at = now() WHERE id = p_user_id;
    PERFORM set_config('premium.client_lifecycle', '', true);

    IF p_action <> 'reapply' THEN
        UPDATE public.subscriptions SET status = 'revoked', updated_at = now()
            WHERE user_id = p_user_id AND status IN ('active', 'pending_start', 'suspended');

        UPDATE public.trading_permissions SET enabled = false, revocation_epoch = revocation_epoch + 1,
            updated_by = 'admin', updated_at = now() WHERE user_id = p_user_id;

        UPDATE public.bot_sessions SET status = 'stop_requested', stop_reason = 'membership ' || v_next,
            generation = generation + 1, next_check_at = now(), updated_at = now()
            WHERE user_id = p_user_id AND status IN ('ready', 'scheduled', 'running', 'waiting_contract');

        FOR v_range_id IN SELECT id FROM public.range_sessions
            WHERE user_id = p_user_id AND status IN ('waiting_boundary', 'open') ORDER BY id
        LOOP
            PERFORM public.fn_range_user_request_stop(v_range_id, p_user_id);
        END LOOP;
    END IF;

    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state)
        VALUES (CASE WHEN p_action = 'reapply' THEN 'user:' || p_user_id::text ELSE 'admin' END,
        'client_' || p_action, 'profile', p_user_id::text,
        json_build_object('status', v_old), json_build_object('status', v_next));

    RETURN jsonb_build_object('success', true, 'client_status', v_next);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_change_client_lifecycle(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_change_client_lifecycle(uuid, text, text) TO service_role;

COMMIT;

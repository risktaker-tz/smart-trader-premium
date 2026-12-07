BEGIN;
CREATE FUNCTION public.fn_premium_finalize_deriv_change(p_user_id uuid, p_request_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_ids text[]; v_account text;
BEGIN
    -- Serialize with broker authorization, identity changes and member/session
    -- operations. No session, intention, settlement or open position is edited.
    PERFORM 1 FROM public.profiles WHERE id=p_user_id FOR UPDATE;
    IF NOT FOUND OR NOT public.fn_has_active_subscription(p_user_id) OR NOT EXISTS (
        SELECT 1 FROM public.premium_deriv_identity WHERE user_id=p_user_id AND suspended_at IS NULL
    ) THEN RETURN 'not_eligible'; END IF;
    SELECT verified_deriv_ids INTO v_ids FROM public.premium_member_change_requests
      WHERE id=p_request_id AND user_id=p_user_id AND kind='deriv' AND state='approved'
        AND expires_at>now() AND proved_at IS NOT NULL FOR UPDATE;
    IF NOT FOUND OR v_ids IS NULL OR cardinality(v_ids) NOT BETWEEN 1 AND 64 THEN RETURN 'not_eligible'; END IF;

    IF EXISTS (SELECT 1 FROM public.bot_sessions WHERE user_id=p_user_id AND status IN
               ('scheduled','running','waiting_contract','stop_requested'))
       OR EXISTS (SELECT 1 FROM public.trade_intents WHERE user_id=p_user_id AND status IN ('pending','in_flight','unknown'))
       OR EXISTS (SELECT 1 FROM public.broker_contracts WHERE user_id=p_user_id AND status='open')
       OR EXISTS (SELECT 1 FROM public.range_sessions WHERE user_id=p_user_id AND status IN
               ('waiting_boundary','preparing_entry','buy_pending','buy_outcome_unknown','open','reconciling',
                'recovery_ready','stop_requested','settled'))
       OR EXISTS (SELECT 1 FROM public.range_sessions s JOIN public.range_trade_intents i ON i.session_id=s.id
               WHERE s.user_id=p_user_id AND i.status IN ('proposal_ok','submitted','outcome_unknown'))
       OR EXISTS (SELECT 1 FROM public.range_sessions s JOIN public.range_contracts c ON c.session_id=s.id
               WHERE s.user_id=p_user_id AND c.status IN ('open','unknown')) THEN
        RETURN 'trading_in_progress';
    END IF;

    FOR v_account IN SELECT DISTINCT id FROM unnest(v_ids) AS a(id) ORDER BY id LOOP
        IF v_account IS NULL OR v_account !~ '^[A-Z0-9]{6,20}$' THEN RETURN 'not_eligible'; END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('premium-deriv:' || v_account,0));
    END LOOP;
    IF EXISTS(SELECT 1 FROM public.premium_deriv_identity_accounts WHERE account_id=ANY(v_ids)) THEN
        RETURN 'replacement_unavailable';
    END IF;

    -- Updating account anchors, retiring the old Premium connection, recording
    -- completion and auditing are a single transaction.
    BEGIN
        UPDATE public.deriv_connections
        SET status='revoked',revoked_at=now(),updated_at=now()
        WHERE user_id=p_user_id AND status='active' AND NOT (upper(loginid)=ANY(v_ids));
        DELETE FROM public.premium_deriv_identity_accounts WHERE user_id=p_user_id;
        INSERT INTO public.premium_deriv_identity_accounts(account_id,user_id)
        SELECT DISTINCT id,p_user_id FROM unnest(v_ids) AS a(id);
        UPDATE public.premium_deriv_identity SET linked_at=now() WHERE user_id=p_user_id;
        UPDATE public.premium_member_change_requests SET state='completed',completed_at=now() WHERE id=p_request_id;
        INSERT INTO public.premium_member_change_events(request_id,event_type,actor_kind,actor_id)
        VALUES(p_request_id,'completed','member',p_user_id::text);
    EXCEPTION WHEN unique_violation THEN
        RETURN 'replacement_unavailable';
    END;
    RETURN 'completed';
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_finalize_deriv_change(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_finalize_deriv_change(uuid,uuid) TO service_role;
COMMIT;

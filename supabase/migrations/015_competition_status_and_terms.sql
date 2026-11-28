-- Competition registration/status polish.
-- Allows scheduled registration, returns participant status to the app, and records a clear depleted-account reason.

CREATE OR REPLACE FUNCTION public.competition_recalculate_participant(p_participant_id UUID)
RETURNS VOID AS $$
DECLARE
    v_starting_balance NUMERIC;
    v_current_balance NUMERIC;
    v_growth NUMERIC;
BEGIN
    SELECT starting_balance, current_balance
    INTO v_starting_balance, v_current_balance
    FROM public.competition_participants
    WHERE id = p_participant_id;

    IF v_starting_balance IS NULL OR v_starting_balance <= 0 OR v_current_balance IS NULL THEN
        RETURN;
    END IF;

    IF v_current_balance <= 0 THEN
        UPDATE public.competition_participants
        SET status = 'disqualified',
            disqualification_reason = 'Account balance depleted during the competition.',
            growth_percent = -100,
            updated_at = now()
        WHERE id = p_participant_id
          AND status <> 'disqualified';
        RETURN;
    END IF;

    v_growth := ((v_current_balance - v_starting_balance) / v_starting_balance) * 100;

    UPDATE public.competition_participants
    SET growth_percent = v_growth,
        updated_at = now()
    WHERE id = p_participant_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.register_competition_participant(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_competition public.competitions;
    v_participant public.competition_participants;
    v_participant_id UUID;
    v_account_type TEXT;
    v_loginid TEXT;
    v_status_label TEXT;
    v_message TEXT;
BEGIN
    v_loginid := upper(COALESCE(p_payload->>'deriv_loginid', ''));
    v_account_type := lower(COALESCE(p_payload->>'account_type', 'demo'));

    SELECT * INTO v_competition
    FROM public.competitions
    WHERE id = NULLIF(p_payload->>'competition_id', '')::UUID
      AND feature_enabled = true
      AND status IN ('scheduled', 'active')
      AND (ends_at IS NULL OR ends_at >= now())
      AND (status = 'scheduled' OR starts_at IS NULL OR starts_at <= now());

    IF v_competition.id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'Registration is not open for this competition.');
    END IF;

    IF v_account_type <> 'real' OR v_loginid LIKE 'VR%' THEN
        RETURN jsonb_build_object(
            'success', false,
            'message', 'This is a demo account. Competitions are only available for real Deriv accounts.'
        );
    END IF;

    IF COALESCE(p_payload->>'terms_version', '') <> v_competition.terms_version THEN
        RETURN jsonb_build_object('success', false, 'message', 'Please accept the latest competition terms before joining.');
    END IF;

    IF length(trim(COALESCE(p_payload->>'display_name', ''))) < 2
        OR length(trim(COALESCE(p_payload->>'email', ''))) < 5
        OR length(trim(COALESCE(p_payload->>'phone', ''))) < 5
        OR length(trim(COALESCE(p_payload->>'country_code', ''))) < 2 THEN
        RETURN jsonb_build_object('success', false, 'message', 'Please complete all required competition signup fields.');
    END IF;

    SELECT * INTO v_participant
    FROM public.competition_participants
    WHERE competition_id = v_competition.id
      AND deriv_loginid = v_loginid
    LIMIT 1;

    IF v_participant.id IS NOT NULL THEN
        UPDATE public.competition_participants
        SET display_name = trim(p_payload->>'display_name'),
            email = trim(p_payload->>'email'),
            phone = trim(p_payload->>'phone'),
            country_code = upper(trim(p_payload->>'country_code')),
            country_name = trim(p_payload->>'country_name'),
            trading_account_number = NULLIF(trim(COALESCE(p_payload->>'trading_account_number', '')), ''),
            updated_at = now()
        WHERE id = v_participant.id
        RETURNING * INTO v_participant;
    ELSE
        INSERT INTO public.competition_participants (
            competition_id, display_name, email, phone, country_code, country_name, trading_account_number,
            deriv_loginid, account_currency, account_type, terms_version
        )
        VALUES (
            v_competition.id,
            trim(p_payload->>'display_name'),
            trim(p_payload->>'email'),
            trim(p_payload->>'phone'),
            upper(trim(p_payload->>'country_code')),
            trim(p_payload->>'country_name'),
            NULLIF(trim(COALESCE(p_payload->>'trading_account_number', '')), ''),
            v_loginid,
            upper(COALESCE(NULLIF(p_payload->>'account_currency', ''), 'USD')),
            'real',
            v_competition.terms_version
        )
        RETURNING * INTO v_participant;
    END IF;

    v_participant_id := v_participant.id;

    INSERT INTO public.competition_audit_logs (competition_id, participant_id, actor, action, details)
    VALUES (v_competition.id, v_participant_id, 'participant', 'participant_registered', p_payload - 'email' - 'phone');

    v_status_label := CASE v_participant.status
        WHEN 'pending_start_balance' THEN 'Joined'
        WHEN 'active' THEN 'Competing'
        WHEN 'disqualified' THEN 'Disqualified'
        WHEN 'closed' THEN 'Completed'
        WHEN 'withdrawn' THEN 'Withdrawn'
        ELSE v_participant.status
    END;

    v_message := CASE v_participant.status
        WHEN 'pending_start_balance' THEN 'You have joined. Your starting balance will lock on your first qualifying real-account trade.'
        WHEN 'active' THEN 'You are competing. Your ranking is based on percentage growth from your locked starting balance.'
        WHEN 'disqualified' THEN 'You have been disqualified: ' || COALESCE(v_participant.disqualification_reason, 'Competition rules were not met.')
        WHEN 'closed' THEN 'Your competition entry is complete.'
        WHEN 'withdrawn' THEN 'Your competition entry has been withdrawn.'
        ELSE 'Competition status is available.'
    END;

    RETURN jsonb_build_object(
        'success', v_participant.status <> 'disqualified',
        'participant_id', v_participant_id,
        'already_joined', v_participant.starting_balance_locked_at IS NOT NULL OR v_participant.status <> 'pending_start_balance',
        'message', v_message,
        'participant', jsonb_build_object(
            'id', v_participant.id,
            'status', v_participant.status,
            'status_label', v_status_label,
            'message', v_message,
            'disqualification_reason', v_participant.disqualification_reason,
            'growth_percent', v_participant.growth_percent,
            'deposits_after_lock', v_participant.deposits_after_lock,
            'withdrawals_after_lock', v_participant.withdrawals_after_lock,
            'joined_at', v_participant.joined_at,
            'starting_balance_locked_at', v_participant.starting_balance_locked_at,
            'last_synced_at', v_participant.last_synced_at
        )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

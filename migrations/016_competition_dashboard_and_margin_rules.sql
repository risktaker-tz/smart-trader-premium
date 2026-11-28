-- Competition dashboard and margin-rule polish.
-- Keeps registration intact while ensuring analytics lock only after a qualifying trade.

CREATE OR REPLACE FUNCTION public.competition_recalculate_participant(p_participant_id UUID)
RETURNS VOID AS $$
DECLARE
    v_starting_balance NUMERIC;
    v_current_balance NUMERIC;
    v_locked_at TIMESTAMPTZ;
    v_growth NUMERIC;
BEGIN
    SELECT starting_balance, current_balance, starting_balance_locked_at
    INTO v_starting_balance, v_current_balance, v_locked_at
    FROM public.competition_participants
    WHERE id = p_participant_id;

    IF v_starting_balance IS NULL OR v_starting_balance <= 0 OR v_current_balance IS NULL OR v_locked_at IS NULL THEN
        RETURN;
    END IF;

    IF v_current_balance < 0.35 THEN
        UPDATE public.competition_participants
        SET status = 'disqualified',
            disqualification_reason = 'Account balance fell below the minimum tradable margin after competition analytics started.',
            growth_percent = ((v_current_balance - v_starting_balance) / v_starting_balance) * 100,
            updated_at = now()
        WHERE id = p_participant_id
          AND status <> 'disqualified';
        RETURN;
    END IF;

    v_growth := ((v_current_balance - v_starting_balance) / v_starting_balance) * 100;

    UPDATE public.competition_participants
    SET growth_percent = v_growth,
        updated_at = now()
    WHERE id = p_participant_id
      AND status <> 'disqualified';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.competition_record_trade_event(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_participant public.competition_participants;
    v_competition public.competitions;
    v_loginid TEXT;
    v_event_type TEXT;
    v_transaction_id TEXT;
    v_balance_before NUMERIC;
    v_balance_after NUMERIC;
    v_stake NUMERIC;
    v_profit NUMERIC;
    v_starting_balance NUMERIC;
    v_is_qualifying_trade BOOLEAN;
    v_should_recalculate BOOLEAN;
BEGIN
    v_loginid := upper(COALESCE(p_payload->>'deriv_loginid', ''));
    v_event_type := lower(COALESCE(p_payload->>'event_type', 'trade'));
    v_transaction_id := COALESCE(p_payload->>'transaction_id', p_payload->>'contract_id', '');
    v_balance_before := NULLIF(p_payload->>'balance_before', '')::NUMERIC;
    v_balance_after := NULLIF(p_payload->>'balance_after', '')::NUMERIC;
    v_stake := COALESCE(NULLIF(p_payload->>'stake', '')::NUMERIC, 0);
    v_profit := NULLIF(p_payload->>'profit', '')::NUMERIC;
    v_is_qualifying_trade := v_event_type IN ('buy', 'sell') AND NULLIF(v_transaction_id, '') IS NOT NULL;
    v_should_recalculate := v_event_type IN ('sell', 'balance_snapshot', 'settlement');

    SELECT p.* INTO v_participant
    FROM public.competition_participants p
    JOIN public.competitions c ON c.id = p.competition_id
    WHERE p.deriv_loginid = v_loginid
      AND c.feature_enabled = true
      AND c.status = 'active'
      AND p.status IN ('pending_start_balance', 'active')
    ORDER BY p.joined_at DESC
    LIMIT 1;

    IF v_participant.id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'No active participant found for this account.');
    END IF;

    SELECT * INTO v_competition FROM public.competitions WHERE id = v_participant.competition_id;

    IF v_competition.real_account_only IS TRUE AND (v_loginid LIKE 'VR%' OR lower(COALESCE(p_payload->>'account_type', 'real')) <> 'real') THEN
        UPDATE public.competition_participants
        SET status = 'disqualified',
            disqualification_reason = 'Demo account activity is not eligible for competitions.',
            updated_at = now()
        WHERE id = v_participant.id;

        INSERT INTO public.competition_audit_logs (competition_id, participant_id, actor, action, details)
        VALUES (v_participant.competition_id, v_participant.id, 'system', 'demo_activity_disqualified', p_payload);

        RETURN jsonb_build_object('success', false, 'message', 'Demo account activity is not eligible.');
    END IF;

    INSERT INTO public.competition_trade_events (
        participant_id, transaction_id, contract_id, event_type, stake, payout, profit, balance_after, raw_event
    )
    VALUES (
        v_participant.id,
        NULLIF(v_transaction_id, ''),
        NULLIF(p_payload->>'contract_id', ''),
        v_event_type,
        v_stake,
        NULLIF(p_payload->>'payout', '')::NUMERIC,
        v_profit,
        v_balance_after,
        p_payload
    );

    IF v_participant.starting_balance IS NULL THEN
        IF v_is_qualifying_trade THEN
            v_starting_balance := COALESCE(
                NULLIF(p_payload->>'starting_balance', '')::NUMERIC,
                v_balance_before,
                CASE WHEN v_balance_after IS NOT NULL AND v_stake > 0 THEN v_balance_after + v_stake ELSE NULL END,
                v_balance_after
            );

            IF v_starting_balance IS NOT NULL AND v_starting_balance > 0 THEN
                UPDATE public.competition_participants
                SET starting_balance = v_starting_balance,
                    starting_balance_locked_at = now(),
                    first_trade_transaction_id = NULLIF(v_transaction_id, ''),
                    current_balance = COALESCE(v_balance_after, v_starting_balance),
                    status = 'active',
                    last_synced_at = now(),
                    updated_at = now()
                WHERE id = v_participant.id;

                INSERT INTO public.competition_audit_logs (competition_id, participant_id, actor, action, details)
                VALUES (
                    v_participant.competition_id,
                    v_participant.id,
                    'system',
                    'starting_balance_locked',
                    jsonb_build_object('starting_balance', v_starting_balance, 'transaction_id', v_transaction_id)
                );
            END IF;
        ELSE
            UPDATE public.competition_participants
            SET current_balance = COALESCE(v_balance_after, current_balance),
                last_synced_at = now(),
                updated_at = now()
            WHERE id = v_participant.id;
        END IF;
    ELSE
        UPDATE public.competition_participants
        SET current_balance = CASE
                WHEN v_event_type = 'buy' THEN current_balance
                ELSE COALESCE(v_balance_after, current_balance)
            END,
            last_synced_at = now(),
            updated_at = now()
        WHERE id = v_participant.id;
    END IF;

    IF v_should_recalculate THEN
        PERFORM public.competition_recalculate_participant(v_participant.id);
    END IF;

    RETURN jsonb_build_object('success', true, 'participant_id', v_participant.id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.competition_record_cash_event(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_participant public.competition_participants;
    v_loginid TEXT;
    v_event_type TEXT;
    v_amount NUMERIC;
    v_balance_after NUMERIC;
BEGIN
    v_loginid := upper(COALESCE(p_payload->>'deriv_loginid', ''));
    v_event_type := lower(COALESCE(p_payload->>'event_type', 'adjustment'));
    v_amount := ABS(COALESCE(NULLIF(p_payload->>'amount', '')::NUMERIC, 0));
    v_balance_after := NULLIF(p_payload->>'balance_after', '')::NUMERIC;

    SELECT p.* INTO v_participant
    FROM public.competition_participants p
    JOIN public.competitions c ON c.id = p.competition_id
    WHERE p.deriv_loginid = v_loginid
      AND c.feature_enabled = true
      AND c.status = 'active'
      AND p.status IN ('pending_start_balance', 'active')
    ORDER BY p.joined_at DESC
    LIMIT 1;

    IF v_participant.id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'No active participant found for this account.');
    END IF;

    IF v_event_type NOT IN ('deposit', 'withdrawal', 'adjustment') THEN
        RETURN jsonb_build_object('success', false, 'message', 'Unsupported cash event type.');
    END IF;

    INSERT INTO public.competition_cash_events (participant_id, event_type, amount, balance_after, raw_event)
    VALUES (v_participant.id, v_event_type, v_amount, v_balance_after, p_payload);

    IF v_event_type = 'deposit' AND v_participant.starting_balance_locked_at IS NOT NULL THEN
        UPDATE public.competition_participants
        SET status = 'disqualified',
            disqualification_reason = 'Deposit detected after starting balance lock.',
            deposits_after_lock = deposits_after_lock + v_amount,
            current_balance = COALESCE(v_balance_after, current_balance),
            last_synced_at = now(),
            updated_at = now()
        WHERE id = v_participant.id;

        INSERT INTO public.competition_audit_logs (competition_id, participant_id, actor, action, details)
        VALUES (v_participant.competition_id, v_participant.id, 'system', 'deposit_disqualified', p_payload);

        RETURN jsonb_build_object('success', true, 'participant_id', v_participant.id, 'disqualified', true);
    END IF;

    UPDATE public.competition_participants
    SET withdrawals_after_lock = withdrawals_after_lock + CASE
            WHEN v_event_type = 'withdrawal' AND starting_balance_locked_at IS NOT NULL THEN v_amount
            ELSE 0
        END,
        current_balance = COALESCE(v_balance_after, current_balance),
        last_synced_at = now(),
        updated_at = now()
    WHERE id = v_participant.id;

    IF v_participant.starting_balance_locked_at IS NOT NULL THEN
        PERFORM public.competition_recalculate_participant(v_participant.id);
    END IF;

    RETURN jsonb_build_object('success', true, 'participant_id', v_participant.id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_clear_competition_records(
    p_session_token TEXT,
    p_competition_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
    v_status TEXT;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    SELECT status INTO v_status FROM public.competitions WHERE id = p_competition_id;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Competition not found';
    END IF;

    IF v_status NOT IN ('closed', 'cancelled', 'disabled') THEN
        RAISE EXCEPTION 'Only closed, cancelled, or disabled competition records can be deleted';
    END IF;

    DELETE FROM public.competition_participants WHERE competition_id = p_competition_id;

    INSERT INTO public.competition_audit_logs (competition_id, actor, action, details)
    VALUES (p_competition_id, 'admin', 'competition_records_cleared', jsonb_build_object('status', v_status));

    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.admin_clear_competition_records(TEXT, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.competition_recalculate_participant(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.competition_record_trade_event(JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.competition_record_cash_event(JSONB) TO service_role;

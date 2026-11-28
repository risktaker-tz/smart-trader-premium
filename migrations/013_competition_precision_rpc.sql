-- Migration: Competition precision RPCs
-- Purpose: Backend-owned calculation, event ingestion, admin participant review, and winner finalization.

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

    v_growth := ((v_current_balance - v_starting_balance) / v_starting_balance) * 100;

    UPDATE public.competition_participants
    SET growth_percent = v_growth,
        updated_at = now()
    WHERE id = p_participant_id;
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
BEGIN
    v_loginid := upper(COALESCE(p_payload->>'deriv_loginid', ''));
    v_event_type := lower(COALESCE(p_payload->>'event_type', 'trade'));
    v_transaction_id := COALESCE(p_payload->>'transaction_id', p_payload->>'contract_id', '');
    v_balance_before := NULLIF(p_payload->>'balance_before', '')::NUMERIC;
    v_balance_after := NULLIF(p_payload->>'balance_after', '')::NUMERIC;
    v_stake := COALESCE(NULLIF(p_payload->>'stake', '')::NUMERIC, 0);
    v_profit := NULLIF(p_payload->>'profit', '')::NUMERIC;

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

    PERFORM public.competition_recalculate_participant(v_participant.id);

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
    SET withdrawals_after_lock = withdrawals_after_lock + CASE WHEN v_event_type = 'withdrawal' THEN v_amount ELSE 0 END,
        current_balance = COALESCE(v_balance_after, current_balance),
        last_synced_at = now(),
        updated_at = now()
    WHERE id = v_participant.id;

    PERFORM public.competition_recalculate_participant(v_participant.id);

    RETURN jsonb_build_object('success', true, 'participant_id', v_participant.id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_list_competition_participants(
    p_session_token TEXT,
    p_competition_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_competition_id UUID;
    v_rows JSONB;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    v_competition_id := p_competition_id;

    IF v_competition_id IS NULL THEN
        SELECT id INTO v_competition_id
        FROM public.competitions
        ORDER BY created_at DESC
        LIMIT 1;
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', p.id,
        'competition_id', p.competition_id,
        'display_name', p.display_name,
        'email', p.email,
        'phone', p.phone,
        'country_code', p.country_code,
        'country_name', p.country_name,
        'trading_account_number', p.trading_account_number,
        'deriv_loginid', p.deriv_loginid,
        'account_currency', p.account_currency,
        'status', p.status,
        'disqualification_reason', p.disqualification_reason,
        'starting_balance', p.starting_balance,
        'current_balance', p.current_balance,
        'growth_percent', p.growth_percent,
        'deposits_after_lock', p.deposits_after_lock,
        'withdrawals_after_lock', p.withdrawals_after_lock,
        'joined_at', p.joined_at,
        'starting_balance_locked_at', p.starting_balance_locked_at,
        'last_synced_at', p.last_synced_at
    ) ORDER BY p.growth_percent DESC, p.joined_at ASC), '[]'::jsonb)
    INTO v_rows
    FROM public.competition_participants p
    WHERE p_competition_id IS NULL OR p.competition_id = v_competition_id;

    RETURN v_rows;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_set_competition_participant_status(
    p_session_token TEXT,
    p_participant_id UUID,
    p_status TEXT,
    p_reason TEXT DEFAULT NULL
)
RETURNS BOOLEAN AS $$
DECLARE
    v_competition_id UUID;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    IF p_status NOT IN ('pending_start_balance', 'active', 'disqualified', 'closed', 'withdrawn') THEN
        RAISE EXCEPTION 'Unsupported participant status';
    END IF;

    UPDATE public.competition_participants
    SET status = p_status,
        disqualification_reason = CASE WHEN p_status = 'disqualified' THEN COALESCE(p_reason, disqualification_reason) ELSE NULL END,
        updated_at = now()
    WHERE id = p_participant_id
    RETURNING competition_id INTO v_competition_id;

    INSERT INTO public.competition_audit_logs (competition_id, participant_id, actor, action, details)
    VALUES (
        v_competition_id,
        p_participant_id,
        'admin',
        'participant_status_changed',
        jsonb_build_object('status', p_status, 'reason', p_reason)
    );

    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_finalize_competition_winners(
    p_session_token TEXT,
    p_competition_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_competition public.competitions;
    v_winners JSONB;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    IF p_competition_id IS NULL THEN
        SELECT * INTO v_competition
        FROM public.competitions
        ORDER BY created_at DESC
        LIMIT 1;
    ELSE
        SELECT * INTO v_competition
        FROM public.competitions
        WHERE id = p_competition_id;
    END IF;

    IF v_competition.id IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    DELETE FROM public.competition_winners WHERE competition_id = v_competition.id;

    WITH ranked AS (
        SELECT
            p.id AS participant_id,
            dense_rank() OVER (ORDER BY p.growth_percent DESC, p.joined_at ASC) AS rank_position
        FROM public.competition_participants p
        WHERE p.competition_id = v_competition.id
          AND p.status IN ('active', 'closed')
          AND p.starting_balance IS NOT NULL
    ),
    inserted AS (
        INSERT INTO public.competition_winners (
            competition_id, participant_id, rank_position, prize_amount, prize_currency
        )
        SELECT
            v_competition.id,
            ranked.participant_id,
            ranked.rank_position,
            COALESCE(prize.prize_amount, 0),
            COALESCE(prize.prize_currency, 'USD')
        FROM ranked
        LEFT JOIN public.competition_prizes prize
          ON prize.competition_id = v_competition.id
         AND prize.rank_position = ranked.rank_position
        WHERE ranked.rank_position <= v_competition.prize_positions
        RETURNING *
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'rank_position', i.rank_position,
        'prize_amount', i.prize_amount,
        'prize_currency', i.prize_currency,
        'participant_id', i.participant_id
    ) ORDER BY i.rank_position), '[]'::jsonb)
    INTO v_winners
    FROM inserted i;

    UPDATE public.competitions
    SET status = 'closed',
        updated_at = now()
    WHERE id = v_competition.id;

    UPDATE public.competition_participants
    SET status = 'closed',
        updated_at = now()
    WHERE competition_id = v_competition.id
      AND status = 'active';

    INSERT INTO public.competition_audit_logs (competition_id, actor, action, details)
    VALUES (v_competition.id, 'admin', 'winners_finalized', v_winners);

    RETURN v_winners;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_export_competition_winners(
    p_session_token TEXT,
    p_competition_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_competition_id UUID;
    v_rows JSONB;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    v_competition_id := p_competition_id;

    IF v_competition_id IS NULL THEN
        SELECT id INTO v_competition_id
        FROM public.competitions
        ORDER BY created_at DESC
        LIMIT 1;
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'rank_position', w.rank_position,
        'prize_amount', w.prize_amount,
        'prize_currency', w.prize_currency,
        'display_name', p.display_name,
        'email', p.email,
        'phone', p.phone,
        'country_code', p.country_code,
        'country_name', p.country_name,
        'deriv_loginid', p.deriv_loginid,
        'trading_account_number', p.trading_account_number,
        'growth_percent', p.growth_percent,
        'starting_balance', p.starting_balance,
        'current_balance', p.current_balance,
        'finalized_at', w.finalized_at,
        'paid_at', w.paid_at
    ) ORDER BY w.rank_position), '[]'::jsonb)
    INTO v_rows
    FROM public.competition_winners w
    JOIN public.competition_participants p ON p.id = w.participant_id
    WHERE w.competition_id = v_competition_id;

    RETURN v_rows;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

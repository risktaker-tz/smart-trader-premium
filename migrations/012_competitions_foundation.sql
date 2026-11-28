-- Migration: Competitions foundation
-- Purpose: Isolated real-account competition module with disabled-by-default public feature flag.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.competitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL DEFAULT 'Trading Competition',
    description TEXT NOT NULL DEFAULT '',
    competition_type TEXT NOT NULL DEFAULT 'monthly',
    duration_value INTEGER NOT NULL DEFAULT 1,
    starts_at TIMESTAMPTZ,
    ends_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'disabled',
    feature_enabled BOOLEAN NOT NULL DEFAULT false,
    real_account_only BOOLEAN NOT NULL DEFAULT true,
    prize_positions INTEGER NOT NULL DEFAULT 3,
    terms_version TEXT NOT NULL DEFAULT 'v1',
    terms_text TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT competitions_type_check CHECK (competition_type IN ('hourly', 'daily', 'weekly', 'monthly')),
    CONSTRAINT competitions_status_check CHECK (status IN ('disabled', 'scheduled', 'active', 'closed', 'cancelled')),
    CONSTRAINT competitions_duration_check CHECK (duration_value > 0),
    CONSTRAINT competitions_prize_positions_check CHECK (prize_positions BETWEEN 1 AND 10)
);

CREATE TABLE IF NOT EXISTS public.competition_prizes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
    rank_position INTEGER NOT NULL,
    prize_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
    prize_currency TEXT NOT NULL DEFAULT 'USD',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT competition_prizes_rank_check CHECK (rank_position BETWEEN 1 AND 10),
    UNIQUE (competition_id, rank_position)
);

CREATE TABLE IF NOT EXISTS public.competition_participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    country_code TEXT NOT NULL,
    country_name TEXT NOT NULL,
    trading_account_number TEXT,
    deriv_loginid TEXT NOT NULL,
    account_currency TEXT NOT NULL DEFAULT 'USD',
    account_type TEXT NOT NULL DEFAULT 'real',
    status TEXT NOT NULL DEFAULT 'pending_start_balance',
    disqualification_reason TEXT,
    terms_version TEXT NOT NULL,
    terms_accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    monitoring_consent_accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    starting_balance NUMERIC(18, 8),
    starting_balance_locked_at TIMESTAMPTZ,
    first_trade_transaction_id TEXT,
    current_balance NUMERIC(18, 8),
    growth_percent NUMERIC(18, 8) NOT NULL DEFAULT 0,
    deposits_after_lock NUMERIC(18, 8) NOT NULL DEFAULT 0,
    withdrawals_after_lock NUMERIC(18, 8) NOT NULL DEFAULT 0,
    last_synced_at TIMESTAMPTZ,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT competition_participants_account_type_check CHECK (account_type IN ('real', 'demo')),
    CONSTRAINT competition_participants_status_check CHECK (
        status IN ('pending_start_balance', 'active', 'disqualified', 'closed', 'withdrawn')
    ),
    UNIQUE (competition_id, deriv_loginid)
);

CREATE TABLE IF NOT EXISTS public.competition_trade_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    participant_id UUID NOT NULL REFERENCES public.competition_participants(id) ON DELETE CASCADE,
    transaction_id TEXT,
    contract_id TEXT,
    event_type TEXT NOT NULL,
    stake NUMERIC(18, 8),
    payout NUMERIC(18, 8),
    profit NUMERIC(18, 8),
    balance_after NUMERIC(18, 8),
    raw_event JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.competition_cash_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    participant_id UUID NOT NULL REFERENCES public.competition_participants(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    amount NUMERIC(18, 8) NOT NULL,
    balance_after NUMERIC(18, 8),
    raw_event JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT competition_cash_events_type_check CHECK (event_type IN ('deposit', 'withdrawal', 'adjustment'))
);

CREATE TABLE IF NOT EXISTS public.competition_winners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
    participant_id UUID NOT NULL REFERENCES public.competition_participants(id) ON DELETE CASCADE,
    rank_position INTEGER NOT NULL,
    prize_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
    prize_currency TEXT NOT NULL DEFAULT 'USD',
    finalized_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    paid_at TIMESTAMPTZ,
    UNIQUE (competition_id, rank_position)
);

CREATE TABLE IF NOT EXISTS public.competition_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competition_id UUID REFERENCES public.competitions(id) ON DELETE CASCADE,
    participant_id UUID REFERENCES public.competition_participants(id) ON DELETE SET NULL,
    actor TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_competitions_status_time ON public.competitions(status, feature_enabled, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_competition_participants_rank ON public.competition_participants(competition_id, status, growth_percent DESC);
CREATE INDEX IF NOT EXISTS idx_competition_participants_loginid ON public.competition_participants(deriv_loginid);
CREATE INDEX IF NOT EXISTS idx_competition_trade_events_participant ON public.competition_trade_events(participant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_competition_cash_events_participant ON public.competition_cash_events(participant_id, created_at DESC);

ALTER TABLE public.competitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_prizes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_trade_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_cash_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_winners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_audit_logs ENABLE ROW LEVEL SECURITY;

-- Explicit backend grants survive fresh installs without automatic privileges.
-- Public reads remain limited by the later privileged API cutover migration.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competitions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competition_prizes TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competition_participants TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competition_trade_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competition_cash_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competition_winners TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.competition_audit_logs TO service_role;
GRANT SELECT ON TABLE public.competitions TO anon, authenticated;
GRANT SELECT ON TABLE public.competition_prizes TO anon, authenticated;

DROP POLICY IF EXISTS "Public can read launched competitions" ON public.competitions;
CREATE POLICY "Public can read launched competitions" ON public.competitions
    FOR SELECT USING (feature_enabled = true AND status IN ('scheduled', 'active', 'closed'));

DROP POLICY IF EXISTS "Public can read competition prizes" ON public.competition_prizes;
CREATE POLICY "Public can read competition prizes" ON public.competition_prizes
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.competitions c
            WHERE c.id = competition_id AND c.feature_enabled = true
        )
    );

DROP POLICY IF EXISTS "Deny participant direct reads" ON public.competition_participants;
CREATE POLICY "Deny participant direct reads" ON public.competition_participants FOR SELECT USING (false);

DROP POLICY IF EXISTS "Deny event direct access" ON public.competition_trade_events;
CREATE POLICY "Deny event direct access" ON public.competition_trade_events FOR ALL USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Deny cash event direct access" ON public.competition_cash_events;
CREATE POLICY "Deny cash event direct access" ON public.competition_cash_events FOR ALL USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Deny winner direct access" ON public.competition_winners;
CREATE POLICY "Deny winner direct access" ON public.competition_winners FOR ALL USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Deny audit direct access" ON public.competition_audit_logs;
CREATE POLICY "Deny audit direct access" ON public.competition_audit_logs FOR ALL USING (false) WITH CHECK (false);

CREATE OR REPLACE VIEW public.competition_public_leaderboard AS
SELECT
    p.competition_id,
    dense_rank() OVER (PARTITION BY p.competition_id ORDER BY p.growth_percent DESC, p.joined_at ASC) AS rank_position,
    p.display_name,
    p.country_code,
    p.country_name,
    p.growth_percent
FROM public.competition_participants p
JOIN public.competitions c ON c.id = p.competition_id
WHERE c.feature_enabled = true
  AND c.status IN ('active', 'closed')
  AND p.status IN ('active', 'closed');

GRANT SELECT ON public.competition_public_leaderboard TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.update_competitions_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS competitions_updated_at ON public.competitions;
CREATE TRIGGER competitions_updated_at
    BEFORE UPDATE ON public.competitions
    FOR EACH ROW
    EXECUTE FUNCTION public.update_competitions_updated_at();

DROP TRIGGER IF EXISTS competition_participants_updated_at ON public.competition_participants;
CREATE TRIGGER competition_participants_updated_at
    BEFORE UPDATE ON public.competition_participants
    FOR EACH ROW
    EXECUTE FUNCTION public.update_competitions_updated_at();

CREATE OR REPLACE FUNCTION public.build_competition_summary(p_competition_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_competition RECORD;
    v_prizes JSONB;
BEGIN
    SELECT * INTO v_competition FROM public.competitions WHERE id = p_competition_id;

    IF v_competition.id IS NULL THEN
        RETURN jsonb_build_object('feature_enabled', false, 'status', 'disabled', 'title', 'Trading Competition', 'description', 'Competitions are currently closed.', 'prizes', '[]'::jsonb);
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'rank_position', rank_position,
        'prize_amount', prize_amount,
        'prize_currency', prize_currency
    ) ORDER BY rank_position), '[]'::jsonb)
    INTO v_prizes
    FROM public.competition_prizes
    WHERE competition_id = p_competition_id;

    RETURN jsonb_build_object(
        'id', v_competition.id,
        'feature_enabled', v_competition.feature_enabled,
        'status', v_competition.status,
        'title', v_competition.title,
        'description', v_competition.description,
        'competition_type', v_competition.competition_type,
        'duration_value', v_competition.duration_value,
        'starts_at', v_competition.starts_at,
        'ends_at', v_competition.ends_at,
        'prize_positions', v_competition.prize_positions,
        'prizes', v_prizes,
        'terms_version', v_competition.terms_version
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_get_competition_config(p_session_token TEXT)
RETURNS JSONB AS $$
DECLARE
    v_competition_id UUID;
    v_summary JSONB;
    v_terms_text TEXT;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    SELECT id, terms_text INTO v_competition_id, v_terms_text
    FROM public.competitions
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_competition_id IS NULL THEN
        RETURN jsonb_build_object(
            'feature_enabled', false,
            'status', 'disabled',
            'title', 'Trading Competition',
            'description', 'Competitions are currently closed.',
            'competition_type', 'monthly',
            'duration_value', 1,
            'prize_positions', 3,
            'prizes', jsonb_build_array(
                jsonb_build_object('rank_position', 1, 'prize_amount', 0, 'prize_currency', 'USD'),
                jsonb_build_object('rank_position', 2, 'prize_amount', 0, 'prize_currency', 'USD'),
                jsonb_build_object('rank_position', 3, 'prize_amount', 0, 'prize_currency', 'USD')
            ),
            'terms_version', 'v1',
            'terms_text', ''
        );
    END IF;

    v_summary := public.build_competition_summary(v_competition_id);
    RETURN v_summary || jsonb_build_object('terms_text', COALESCE(v_terms_text, ''));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_save_competition_config(p_session_token TEXT, p_config JSONB)
RETURNS BOOLEAN AS $$
DECLARE
    v_competition_id UUID;
    v_prize JSONB;
    v_summary JSONB;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    v_competition_id := NULLIF(p_config->>'id', '')::UUID;

    IF v_competition_id IS NULL THEN
        INSERT INTO public.competitions (
            title, description, competition_type, duration_value, starts_at, ends_at, status,
            feature_enabled, prize_positions, terms_version, terms_text
        )
        VALUES (
            COALESCE(NULLIF(p_config->>'title', ''), 'Trading Competition'),
            COALESCE(p_config->>'description', ''),
            COALESCE(NULLIF(p_config->>'competition_type', ''), 'monthly'),
            GREATEST(COALESCE((p_config->>'duration_value')::INTEGER, 1), 1),
            NULLIF(p_config->>'starts_at', '')::TIMESTAMPTZ,
            NULLIF(p_config->>'ends_at', '')::TIMESTAMPTZ,
            COALESCE(NULLIF(p_config->>'status', ''), 'disabled'),
            COALESCE((p_config->>'feature_enabled')::BOOLEAN, false),
            LEAST(GREATEST(COALESCE((p_config->>'prize_positions')::INTEGER, 3), 1), 10),
            COALESCE(NULLIF(p_config->>'terms_version', ''), 'v1'),
            COALESCE(p_config->>'terms_text', '')
        )
        RETURNING id INTO v_competition_id;
    ELSE
        UPDATE public.competitions
        SET
            title = COALESCE(NULLIF(p_config->>'title', ''), title),
            description = COALESCE(p_config->>'description', description),
            competition_type = COALESCE(NULLIF(p_config->>'competition_type', ''), competition_type),
            duration_value = GREATEST(COALESCE((p_config->>'duration_value')::INTEGER, duration_value), 1),
            starts_at = NULLIF(p_config->>'starts_at', '')::TIMESTAMPTZ,
            ends_at = NULLIF(p_config->>'ends_at', '')::TIMESTAMPTZ,
            status = COALESCE(NULLIF(p_config->>'status', ''), status),
            feature_enabled = COALESCE((p_config->>'feature_enabled')::BOOLEAN, feature_enabled),
            prize_positions = LEAST(GREATEST(COALESCE((p_config->>'prize_positions')::INTEGER, prize_positions), 1), 10),
            terms_version = COALESCE(NULLIF(p_config->>'terms_version', ''), terms_version),
            terms_text = COALESCE(p_config->>'terms_text', terms_text),
            updated_at = now()
        WHERE id = v_competition_id;
    END IF;

    DELETE FROM public.competition_prizes WHERE competition_id = v_competition_id;

    FOR v_prize IN SELECT * FROM jsonb_array_elements(COALESCE(p_config->'prizes', '[]'::jsonb))
    LOOP
        INSERT INTO public.competition_prizes (competition_id, rank_position, prize_amount, prize_currency)
        VALUES (
            v_competition_id,
            LEAST(GREATEST(COALESCE((v_prize->>'rank_position')::INTEGER, 1), 1), 10),
            GREATEST(COALESCE((v_prize->>'prize_amount')::NUMERIC, 0), 0),
            COALESCE(NULLIF(v_prize->>'prize_currency', ''), 'USD')
        )
        ON CONFLICT (competition_id, rank_position) DO UPDATE
        SET prize_amount = EXCLUDED.prize_amount,
            prize_currency = EXCLUDED.prize_currency;
    END LOOP;

    v_summary := public.build_competition_summary(v_competition_id);

    INSERT INTO public.app_settings (key, value, description)
    VALUES
        ('competition_feature_enabled', CASE WHEN COALESCE((p_config->>'feature_enabled')::BOOLEAN, false) THEN 'true' ELSE 'false' END, 'Public competition feature flag. Disabled by default.'),
        ('competition_public_summary', v_summary::TEXT, 'Lightweight public competition summary for Home and Competition pages.')
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        description = EXCLUDED.description,
        updated_at = now();

    INSERT INTO public.competition_audit_logs (competition_id, actor, action, details)
    VALUES (v_competition_id, 'admin', 'competition_config_saved', p_config);

    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.register_competition_participant(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_competition public.competitions;
    v_participant_id UUID;
    v_account_type TEXT;
    v_loginid TEXT;
BEGIN
    v_loginid := upper(COALESCE(p_payload->>'deriv_loginid', ''));
    v_account_type := lower(COALESCE(p_payload->>'account_type', 'demo'));

    SELECT * INTO v_competition
    FROM public.competitions
    WHERE id = NULLIF(p_payload->>'competition_id', '')::UUID
      AND feature_enabled = true
      AND status = 'active'
      AND (starts_at IS NULL OR starts_at <= now())
      AND (ends_at IS NULL OR ends_at >= now());

    IF v_competition.id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'message', 'No active competition is open for registration.');
    END IF;

    IF v_account_type <> 'real' OR v_loginid LIKE 'VR%' THEN
        RETURN jsonb_build_object('success', false, 'message', 'Competitions are strictly for real Deriv accounts. Demo accounts are not eligible.');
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
    ON CONFLICT (competition_id, deriv_loginid) DO UPDATE
    SET display_name = EXCLUDED.display_name,
        email = EXCLUDED.email,
        phone = EXCLUDED.phone,
        country_code = EXCLUDED.country_code,
        country_name = EXCLUDED.country_name,
        trading_account_number = EXCLUDED.trading_account_number,
        updated_at = now()
    RETURNING id INTO v_participant_id;

    INSERT INTO public.competition_audit_logs (competition_id, participant_id, actor, action, details)
    VALUES (v_competition.id, v_participant_id, 'participant', 'participant_registered', p_payload - 'email' - 'phone');

    RETURN jsonb_build_object('success', true, 'participant_id', v_participant_id, 'message', 'You have joined the competition. Your starting balance will lock on your first qualifying real-account trade.');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

INSERT INTO public.app_settings (key, value, description)
VALUES
    ('competition_feature_enabled', 'false', 'Public competition feature flag. Disabled by default.'),
    ('competition_public_summary', '{"feature_enabled":false,"status":"disabled","title":"Trading Competition","description":"Competitions are currently closed.","prizes":[]}', 'Lightweight public competition summary for Home and Competition pages.')
ON CONFLICT (key) DO NOTHING;

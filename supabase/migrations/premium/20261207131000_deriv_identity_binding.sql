BEGIN;

-- One Premium membership owns one broker-verified identity (represented by its
-- account anchors). Separate Real and Demo IDs can belong to that identity.
CREATE TABLE public.premium_deriv_identity (
    user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    linked_at timestamptz NOT NULL DEFAULT now(),
    consecutive_mismatches integer NOT NULL DEFAULT 0 CHECK (consecutive_mismatches BETWEEN 0 AND 4),
    suspended_at timestamptz
);
CREATE TABLE public.premium_deriv_identity_accounts (
    account_id text PRIMARY KEY CHECK (account_id ~ '^[A-Z0-9]{6,20}$'),
    user_id uuid NOT NULL REFERENCES public.premium_deriv_identity(user_id) ON DELETE CASCADE,
    verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX premium_deriv_identity_accounts_user_idx ON public.premium_deriv_identity_accounts(user_id);
CREATE TABLE public.premium_deriv_identity_attempts (
    user_id uuid NOT NULL REFERENCES public.premium_deriv_identity(user_id) ON DELETE CASCADE,
    attempt_digest text NOT NULL CHECK (attempt_digest ~ '^[a-f0-9]{64}$'),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, attempt_digest)
);

ALTER TABLE public.premium_deriv_identity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premium_deriv_identity_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premium_deriv_identity_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_deriv_identity, public.premium_deriv_identity_accounts,
    public.premium_deriv_identity_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.premium_deriv_identity, public.premium_deriv_identity_accounts,
    public.premium_deriv_identity_attempts TO service_role;

CREATE FUNCTION public.fn_premium_check_deriv_identity(
    p_user_id uuid, p_account_ids text[], p_attempt_digest text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    v_ids text[];
    v_account text;
    v_count integer;
    v_suspended timestamptz;
    v_profile text;
    v_linked boolean;
    v_overlap boolean;
    v_conflict boolean;
    v_changed jsonb;
    v_written integer;
BEGIN
    IF p_account_ids IS NULL OR cardinality(p_account_ids) = 0 OR cardinality(p_account_ids) > 64
        OR EXISTS (SELECT 1 FROM unnest(p_account_ids) AS a(id) WHERE id IS NULL OR id !~ '^[A-Z0-9]{6,20}$')
        OR (p_attempt_digest IS NOT NULL AND p_attempt_digest !~ '^[a-f0-9]{64}$') THEN
        RETURN jsonb_build_object('code', 'DERIV_IDENTITY_UNVERIFIED');
    END IF;
    SELECT array_agg(DISTINCT id ORDER BY id) INTO v_ids FROM unnest(p_account_ids) AS a(id);

    -- Share the lock with reapprove/revoke/renewal. A replay or duplicate
    -- authorization cannot consume multiple strikes or turn a deny into a grant.
    SELECT status INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
    IF NOT FOUND OR v_profile IS DISTINCT FROM 'approved' THEN
        RETURN jsonb_build_object('code', 'PREMIUM_ACCESS_REQUIRED');
    END IF;
    SELECT consecutive_mismatches, suspended_at INTO v_count, v_suspended
        FROM public.premium_deriv_identity WHERE user_id = p_user_id;
    v_linked := FOUND;
    IF v_suspended IS NOT NULL THEN
        RETURN jsonb_build_object('code', 'DERIV_IDENTITY_SUSPENDED', 'attempts', 4);
    END IF;
    IF public.fn_has_active_subscription(p_user_id) IS DISTINCT FROM TRUE THEN
        RETURN jsonb_build_object('code', 'PREMIUM_ACCESS_REQUIRED');
    END IF;

    IF p_attempt_digest IS NOT NULL THEN
        -- Stable order across different membership rows prevents races when the
        -- same broker identity is offered to multiple memberships concurrently.
        FOREACH v_account IN ARRAY v_ids LOOP
            PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('premium-deriv:' || v_account, 0));
        END LOOP;
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.premium_deriv_identity_accounts
        WHERE user_id = p_user_id AND account_id = ANY(v_ids)) INTO v_overlap;
    SELECT EXISTS (SELECT 1 FROM public.premium_deriv_identity_accounts
        WHERE user_id <> p_user_id AND account_id = ANY(v_ids)) INTO v_conflict;

    IF NOT v_linked THEN
        IF p_attempt_digest IS NULL THEN
            RETURN jsonb_build_object('code', 'DERIV_IDENTITY_LINK_REQUIRED');
        END IF;
        IF v_conflict THEN
            RETURN jsonb_build_object('code', 'DERIV_IDENTITY_IN_USE');
        END IF;
        INSERT INTO public.premium_deriv_identity(user_id) VALUES (p_user_id);
    END IF;

    IF p_attempt_digest IS NOT NULL THEN
        -- Retain only recent dedupe records. OAuth codes expire in minutes.
        DELETE FROM public.premium_deriv_identity_attempts WHERE user_id = p_user_id
            AND recorded_at < now() - interval '24 hours';
        INSERT INTO public.premium_deriv_identity_attempts(user_id, attempt_digest) VALUES (p_user_id, p_attempt_digest)
            ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS v_written = ROW_COUNT;
        IF v_written = 0 THEN
            RETURN jsonb_build_object('code', 'DERIV_IDENTITY_REPLAY');
        END IF;
    END IF;

    IF (NOT v_linked OR v_overlap) AND NOT v_conflict THEN
        IF p_attempt_digest IS NOT NULL THEN
            INSERT INTO public.premium_deriv_identity_accounts(account_id, user_id)
                SELECT id, p_user_id FROM unnest(v_ids) AS a(id) ON CONFLICT (account_id) DO NOTHING;
            UPDATE public.premium_deriv_identity SET consecutive_mismatches = 0 WHERE user_id = p_user_id;
        END IF;
        RETURN jsonb_build_object('code', 'DERIV_IDENTITY_MATCHED', 'account_ids', (
            SELECT jsonb_agg(account_id ORDER BY account_id) FROM public.premium_deriv_identity_accounts
                WHERE user_id = p_user_id AND account_id = ANY(v_ids)
        ));
    END IF;

    -- Restoring a browser session or registering a PAT is not an OAuth
    -- login attempt. Deny disjoint credentials without counting a strike.
    IF p_attempt_digest IS NULL THEN
        RETURN jsonb_build_object('code', 'DERIV_IDENTITY_MISMATCH');
    END IF;

    v_count := least(coalesce(v_count, 0) + 1, 4);
    IF v_count = 4 THEN
        v_changed := public.fn_premium_change_client_access(
            p_user_id, 'revoke', 'Automatic suspension: four consecutive verified Deriv login mismatches', NULL);
        IF v_changed->>'success' IS DISTINCT FROM 'true' THEN
            RAISE EXCEPTION 'Premium suspension could not be recorded';
        END IF;
        UPDATE public.premium_deriv_identity SET consecutive_mismatches = 4, suspended_at = now()
            WHERE user_id = p_user_id;
        RETURN jsonb_build_object('code', 'DERIV_IDENTITY_SUSPENDED', 'attempts', 4);
    END IF;

    UPDATE public.premium_deriv_identity SET consecutive_mismatches = v_count WHERE user_id = p_user_id;
    RETURN jsonb_build_object('code', 'DERIV_IDENTITY_MISMATCH', 'attempts', v_count);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_check_deriv_identity(uuid, text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_check_deriv_identity(uuid, text[], text) TO service_role;

-- Admin Reapprove resets the strikes and suspension but never replaces the
-- linked Deriv identity, and does not auto-resume previously stopped runs.
CREATE FUNCTION public.fn_premium_clear_deriv_identity_suspension()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    UPDATE public.premium_deriv_identity SET consecutive_mismatches = 0, suspended_at = NULL
        WHERE user_id = NEW.user_id AND suspended_at IS NOT NULL;
    RETURN NEW;
END;
$$;
CREATE TRIGGER premium_clear_deriv_identity_suspension
    AFTER UPDATE OF access_revoked_at ON public.premium_client_access_controls
    FOR EACH ROW WHEN (OLD.access_revoked_at IS NOT NULL AND NEW.access_revoked_at IS NULL)
    EXECUTE FUNCTION public.fn_premium_clear_deriv_identity_suspension();
REVOKE ALL ON FUNCTION public.fn_premium_clear_deriv_identity_suspension() FROM PUBLIC, anon, authenticated;
-- Read the membership's anchor state without exposing linked account IDs.
CREATE FUNCTION public.fn_premium_deriv_account_allowed(
    p_user_id uuid, p_loginid text, p_allow_unlinked boolean DEFAULT false
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT coalesce((
        SELECT i.suspended_at IS NULL AND EXISTS (
            SELECT 1 FROM public.premium_deriv_identity_accounts a
            WHERE a.user_id = i.user_id AND a.account_id = upper(p_loginid)
        ) FROM public.premium_deriv_identity i WHERE i.user_id = p_user_id
    ), p_allow_unlinked, false);
$$;
REVOKE ALL ON FUNCTION public.fn_premium_deriv_account_allowed(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_deriv_account_allowed(uuid, text, boolean) TO service_role;

-- Already-running jobs that predate the rollout may continue without guessing a
-- broker link. Newly created sessions require a verified linked account.
INSERT INTO public.app_settings(key, value, description)
VALUES ('internal_premium_deriv_identity_cutover', clock_timestamp()::text, 'Internal: first Premium identity enforcement cutover')
ON CONFLICT (key) DO NOTHING;

CREATE FUNCTION public.fn_premium_purchase_authorization_linked(
    p_user_id uuid, p_engine text, p_session_id uuid, p_expected_generation bigint, p_loginid text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
    v_loginid text := p_loginid;
    v_legacy_run boolean := false;
BEGIN
    -- Serialize this read with the identity-binding and revocation mutations.
    PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('reason', 'denied'); END IF;
    IF p_engine = 'range' THEN
        SELECT s.created_at < (
                   SELECT value::timestamptz FROM public.app_settings WHERE key = 'internal_premium_deriv_identity_cutover'
               ) AND s.status NOT IN ('draft', 'ready', 'stopped', 'completed', 'stop_requested',
                                      'suspended', 'error_requires_review', 'manually_sold')
          INTO v_legacy_run FROM public.range_sessions s
          WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.generation = p_expected_generation
              AND upper(s.loginid) = upper(p_loginid);
        IF NOT FOUND THEN RETURN jsonb_build_object('reason', 'denied'); END IF;
    ELSE
        SELECT s.loginid, s.created_at < (
                   SELECT value::timestamptz FROM public.app_settings WHERE key = 'internal_premium_deriv_identity_cutover'
               )
               AND s.status IN ('running', 'scheduled', 'waiting_contract')
          INTO v_loginid, v_legacy_run
          FROM public.bot_sessions s WHERE s.id = p_session_id AND s.user_id = p_user_id;
    END IF;
    IF public.fn_premium_deriv_account_allowed(p_user_id, v_loginid, v_legacy_run)
            IS DISTINCT FROM TRUE THEN
        RETURN jsonb_build_object('reason', 'denied');
    END IF;
    RETURN public.fn_premium_purchase_authorization(p_user_id, p_engine, p_session_id, p_expected_generation);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_purchase_authorization_linked(uuid, text, uuid, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_purchase_authorization_linked(uuid, text, uuid, bigint, text) TO service_role;
COMMIT;

BEGIN;

-- A renewal is a new paid term, never an edit to a historical term. The
-- profile lock serializes concurrent renewal and removal/reapplication.
CREATE FUNCTION public.fn_premium_renew_paid_membership(p_user_id uuid, p_claim_id uuid, p_plan_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$
DECLARE
    v_profile public.profiles%ROWTYPE;
    v_previous public.subscriptions%ROWTYPE;
    v_claim public.payment_claims%ROWTYPE;
    v_plan public.subscription_plans%ROWTYPE;
    v_now timestamptz := now();
    v_expires timestamptz;
    v_new_id uuid;
    v_previous_result jsonb;
    v_receipt_key text;
    v_receipt_ref text;
    v_request_id text := 'renewal:' || p_claim_id::text;
BEGIN
    SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
    IF NOT FOUND OR v_profile.status <> 'approved' THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'Only an approved member can be renewed.');
    END IF;
    IF EXISTS (SELECT 1 FROM public.premium_client_access_controls
               WHERE user_id = p_user_id AND access_revoked_at IS NOT NULL) THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'Reapprove Premium access separately before renewing.');
    END IF;

    SELECT * INTO v_claim FROM public.payment_claims WHERE id = p_claim_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND OR v_claim.status <> 'verified' OR v_claim.reviewed_at IS NULL THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'Select a verified payment claim for this member.');
    END IF;

    SELECT new_state INTO v_previous_result FROM public.admin_audit_events
    WHERE action = 'renew_membership' AND request_id = v_request_id AND target_id = p_user_id::text;
    IF FOUND THEN
        IF v_previous_result->>'plan_id' = p_plan_id::text THEN
            RETURN (v_previous_result - 'receipt_fingerprint') || jsonb_build_object('success', true, 'idempotent', true);
        END IF;
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'This payment claim was already used for renewal.');
    END IF;

    v_receipt_ref := regexp_replace(lower(btrim(coalesce(v_claim.reference, ''))), '[[:space:]]+', '', 'g');
    IF v_receipt_ref = '' THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'A verified payment receipt reference is required.');
    END IF;
    -- Serialize the same receipt globally, even when it is submitted under a
    -- new claim or a different membership. Keep only its fingerprint in audit.
    v_receipt_key := encode(sha256(convert_to(lower(btrim(v_claim.method)) || ':' || v_receipt_ref, 'UTF8')), 'hex');
    PERFORM pg_advisory_xact_lock(hashtextextended(v_receipt_key, 0));
    IF EXISTS (SELECT 1 FROM public.admin_audit_events
        WHERE action = 'renew_membership' AND new_state->>'receipt_fingerprint' = v_receipt_key)
       OR EXISTS (SELECT 1 FROM public.payment_claims pc
            WHERE pc.id <> p_claim_id AND pc.status = 'verified'
                AND lower(btrim(pc.method)) = lower(btrim(v_claim.method))
                AND regexp_replace(lower(btrim(coalesce(pc.reference, ''))), '[[:space:]]+', '', 'g') = v_receipt_ref
                AND (pc.reviewed_at, pc.id) < (v_claim.reviewed_at, v_claim.id)) THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'This payment receipt was already verified on another claim.');
    END IF;

    IF EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id = p_user_id
            AND status IN ('active', 'pending_start') AND expires_at > v_now) THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'This member already has active or scheduled time.');
    END IF;
    SELECT * INTO v_previous FROM public.subscriptions WHERE user_id = p_user_id
        AND status IN ('active', 'expired') AND expires_at <= v_now
        ORDER BY expires_at DESC, created_at DESC, id DESC LIMIT 1;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'No expired subscription is available to renew.');
    END IF;
    IF v_claim.claimed_at <= v_previous.created_at OR v_claim.reviewed_at <= v_previous.created_at THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'Use a verified payment claim submitted after the previous term was granted.');
    END IF;
    SELECT * INTO v_plan FROM public.subscription_plans WHERE id = p_plan_id AND is_active = true FOR SHARE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'Select an active subscription plan.');
    END IF;
    v_expires := CASE v_plan.unit
        WHEN 'week' THEN v_now + make_interval(weeks => v_plan.count)
        WHEN 'month' THEN v_now + make_interval(months => v_plan.count)
        WHEN 'year' THEN v_now + make_interval(years => v_plan.count)
    END;
    IF v_expires IS NULL OR v_expires <= v_now THEN
        RETURN jsonb_build_object('success', false, 'status', 409, 'error', 'The selected plan does not have a valid paid term.');
    END IF;

    INSERT INTO public.subscriptions (user_id, plan_id, plan_name, starts_at, expires_at, status, source, granted_by)
    VALUES (p_user_id, v_plan.id, v_plan.name, v_now, v_expires, 'active', 'renewal', 'admin')
    RETURNING id INTO v_new_id;
    v_previous_result := jsonb_build_object('subscription_id', v_new_id, 'plan_id', v_plan.id,
        'plan', v_plan.name, 'starts_at', v_now, 'expires_at', v_expires, 'claim_id', p_claim_id);

    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason, request_id)
    VALUES ('admin', 'renew_membership', 'profile', p_user_id::text,
        jsonb_build_object('subscription_id', v_previous.id, 'expires_at', v_previous.expires_at),
        v_previous_result || jsonb_build_object('receipt_fingerprint', v_receipt_key),
        'Verified payment claim for the selected term', v_request_id);
    RETURN v_previous_result || jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_premium_renew_paid_membership(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_renew_paid_membership(uuid, uuid, uuid) TO service_role;

-- The legacy manual extension remains available for the current active term.
-- It must not grant a new paid term to an expired/removed/revoked client.
CREATE OR REPLACE FUNCTION public.fn_extend_subscription(
    p_subscription_id uuid, p_unit text, p_count int, p_actor text,
    p_reason text DEFAULT NULL, p_request_id text DEFAULT NULL
)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_sub public.subscriptions%ROWTYPE;
    v_profile public.profiles%ROWTYPE;
    v_new_expiry timestamptz;
BEGIN
    SELECT user_id INTO v_user_id FROM public.subscriptions WHERE id = p_subscription_id;
    IF NOT FOUND THEN RETURN json_build_object('success', false, 'error', 'Subscription not found'); END IF;
    SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id FOR UPDATE;
    IF NOT FOUND OR v_profile.status <> 'approved' OR EXISTS (
        SELECT 1 FROM public.premium_client_access_controls WHERE user_id = v_user_id AND access_revoked_at IS NOT NULL
    ) THEN
        RETURN json_build_object('success', false, 'error', 'Active approved membership is required.');
    END IF;
    IF p_request_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.admin_audit_events WHERE action = 'extend_subscription'
            AND target_id = p_subscription_id::text AND request_id = p_request_id
    ) THEN RETURN json_build_object('success', true, 'idempotent', true); END IF;

    SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
    IF NOT FOUND OR v_sub.status <> 'active' OR v_sub.starts_at > now() OR v_sub.expires_at <= now() THEN
        RETURN json_build_object('success', false, 'error', 'Expired memberships require a verified paid renewal.');
    END IF;
    IF p_count IS NULL OR p_count < 1 OR p_count > 120 THEN
        RETURN json_build_object('success', false, 'error', 'Invalid extension duration.');
    END IF;
    v_new_expiry := CASE p_unit
        WHEN 'week' THEN v_sub.expires_at + make_interval(weeks => p_count)
        WHEN 'month' THEN v_sub.expires_at + make_interval(months => p_count)
        WHEN 'year' THEN v_sub.expires_at + make_interval(years => p_count)
    END;
    IF v_new_expiry IS NULL THEN RETURN json_build_object('success', false, 'error', 'Invalid unit'); END IF;
    UPDATE public.subscriptions SET expires_at = v_new_expiry, updated_at = now() WHERE id = p_subscription_id;
    INSERT INTO public.admin_audit_events (actor, action, target_type, target_id, old_state, new_state, reason, request_id)
    VALUES (p_actor, 'extend_subscription', 'subscription', p_subscription_id::text,
        jsonb_build_object('expires_at', v_sub.expires_at), jsonb_build_object('expires_at', v_new_expiry),
        p_reason, p_request_id);
    RETURN json_build_object('success', true, 'expires_at', v_new_expiry);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_extend_subscription(uuid, text, int, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_extend_subscription(uuid, text, int, text, text, text) TO service_role;

COMMIT;

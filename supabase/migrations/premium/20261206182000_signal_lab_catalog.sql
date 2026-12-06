-- Signal Lab is isolated from the pre-existing Live Signals catalog.
-- Only the server API (which enforces Premium membership/admin identity)
-- may read or write this catalog; no direct browser database access.
CREATE TABLE IF NOT EXISTS public.premium_signal_lab_signals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    market_symbol TEXT NOT NULL CHECK (market_symbol ~ '^[A-Za-z0-9_]{2,40}$'),
    contract_family TEXT NOT NULL CHECK (contract_family IN ('rise_fall', 'rise_fall_boom_crash')),
    direction TEXT NOT NULL CHECK (direction IN ('CALL', 'PUT')),
    duration_value INTEGER NOT NULL CHECK (duration_value > 0),
    duration_unit TEXT NOT NULL CHECK (duration_unit IN ('s', 'm', 'h', 'd')),
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 1 AND 31536000),
    entry_at TIMESTAMPTZ NOT NULL,
    closes_at TIMESTAMPTZ NOT NULL CHECK (closes_at > entry_at),
    suggested_settings JSONB NOT NULL CHECK (jsonb_typeof(suggested_settings) = 'object'),
    created_by UUID NOT NULL,
    updated_by UUID NOT NULL,
    published_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    CHECK (duration_seconds = duration_value::BIGINT *
        CASE duration_unit WHEN 's' THEN 1 WHEN 'm' THEN 60 WHEN 'h' THEN 3600 WHEN 'd' THEN 86400 END),
    CHECK (mod(extract(epoch FROM entry_at), duration_seconds) = 0)
);
CREATE INDEX IF NOT EXISTS ix_premium_signal_lab_feed
    ON public.premium_signal_lab_signals (closes_at, entry_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_premium_signal_lab_signal_window
    ON public.premium_signal_lab_signals (lower(market_symbol), contract_family, direction, entry_at, closes_at, duration_seconds);

-- Keep a receipt per explicit Publish, separately from the editable row:
-- repeating the same request after an edit returns the same signal ID.
CREATE TABLE IF NOT EXISTS public.premium_signal_lab_publish_receipts (
    admin_id UUID NOT NULL,
    request_id UUID NOT NULL,
    signal_id UUID NOT NULL REFERENCES public.premium_signal_lab_signals(id) ON DELETE RESTRICT,
    payload JSONB NOT NULL,
    PRIMARY KEY (admin_id, request_id)
);

ALTER TABLE public.premium_signal_lab_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.premium_signal_lab_publish_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_signal_lab_signals, public.premium_signal_lab_publish_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.premium_signal_lab_signals TO service_role;
GRANT SELECT, INSERT ON public.premium_signal_lab_publish_receipts TO service_role;

CREATE OR REPLACE FUNCTION public.fn_publish_premium_signal_lab(
    p_admin_id UUID, p_request_id UUID, p_payload JSONB
)
RETURNS public.premium_signal_lab_signals
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_receipt public.premium_signal_lab_publish_receipts%ROWTYPE;
    v_signal public.premium_signal_lab_signals%ROWTYPE;
BEGIN
    IF p_admin_id IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Admin, request ID, and signal fields are required' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'premium_signal_lab_publish:' || p_admin_id::TEXT || ':' || p_request_id::TEXT, 0));
    SELECT * INTO v_receipt FROM public.premium_signal_lab_publish_receipts
        WHERE admin_id = p_admin_id AND request_id = p_request_id;
    IF FOUND THEN
        IF v_receipt.payload IS DISTINCT FROM p_payload THEN
            RAISE EXCEPTION 'This publish request ID belongs to a different draft' USING ERRCODE = '22023';
        END IF;
        SELECT * INTO STRICT v_signal FROM public.premium_signal_lab_signals WHERE id = v_receipt.signal_id;
        RETURN v_signal;
    END IF;

    IF (p_payload->>'entry_at')::TIMESTAMPTZ <= clock_timestamp() THEN
        RAISE EXCEPTION 'First entry must still be in the future' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.premium_signal_lab_signals (
        market_symbol, contract_family, direction, duration_value, duration_unit, duration_seconds,
        entry_at, closes_at, suggested_settings, created_by, updated_by
    ) VALUES (
        p_payload->>'market_symbol', p_payload->>'contract_family', p_payload->>'direction',
        (p_payload->>'duration_value')::INTEGER, p_payload->>'duration_unit',
        (p_payload->>'duration_seconds')::INTEGER, (p_payload->>'entry_at')::TIMESTAMPTZ,
        (p_payload->>'closes_at')::TIMESTAMPTZ, p_payload->'suggested_settings', p_admin_id, p_admin_id
    ) RETURNING * INTO v_signal;
    INSERT INTO public.premium_signal_lab_publish_receipts (admin_id, request_id, signal_id, payload)
        VALUES (p_admin_id, p_request_id, v_signal.id, p_payload);
    RETURN v_signal;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_edit_premium_signal_lab(
    p_admin_id UUID, p_signal_id UUID, p_expected_revision INTEGER, p_payload JSONB
)
RETURNS public.premium_signal_lab_signals
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_signal public.premium_signal_lab_signals%ROWTYPE;
    v_entry_at TIMESTAMPTZ;
    v_closes_at TIMESTAMPTZ;
BEGIN
    IF p_admin_id IS NULL OR p_signal_id IS NULL OR p_expected_revision IS NULL
       OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Admin, signal, and expected revision are required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_signal FROM public.premium_signal_lab_signals WHERE id = p_signal_id FOR UPDATE;
    IF NOT FOUND OR v_signal.revision <> p_expected_revision OR v_signal.closes_at <= clock_timestamp() THEN
        RETURN NULL;
    END IF;
    v_entry_at := (p_payload->>'entry_at')::TIMESTAMPTZ;
    v_closes_at := (p_payload->>'closes_at')::TIMESTAMPTZ;
    IF (v_entry_at IS DISTINCT FROM v_signal.entry_at AND v_entry_at <= clock_timestamp())
       OR v_closes_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'Edited timing cannot move into the past' USING ERRCODE = '22023';
    END IF;

    UPDATE public.premium_signal_lab_signals SET
        revision = revision + 1, updated_by = p_admin_id, updated_at = clock_timestamp(),
        direction = p_payload->>'direction',
        duration_value = (p_payload->>'duration_value')::INTEGER,
        duration_unit = p_payload->>'duration_unit',
        duration_seconds = (p_payload->>'duration_seconds')::INTEGER,
        entry_at = v_entry_at, closes_at = v_closes_at,
        suggested_settings = p_payload->'suggested_settings'
    WHERE id = p_signal_id RETURNING * INTO v_signal;
    RETURN v_signal;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_publish_premium_signal_lab(UUID, UUID, JSONB),
    public.fn_edit_premium_signal_lab(UUID, UUID, INTEGER, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_publish_premium_signal_lab(UUID, UUID, JSONB),
    public.fn_edit_premium_signal_lab(UUID, UUID, INTEGER, JSONB) TO service_role;

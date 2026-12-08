BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Keep only identity, not editable content, where run history and publish
-- idempotency need an ID after the catalog row is permanently deleted.
CREATE TABLE public.premium_signal_lab_signal_ids (id uuid PRIMARY KEY);
ALTER TABLE public.premium_signal_lab_signal_ids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_signal_lab_signal_ids FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.premium_signal_lab_signal_ids TO service_role;

LOCK TABLE public.premium_signal_lab_signals IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO public.premium_signal_lab_signal_ids (id)
    SELECT id FROM public.premium_signal_lab_signals;

CREATE FUNCTION public.fn_register_premium_signal_lab_id()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    INSERT INTO public.premium_signal_lab_signal_ids (id) VALUES (NEW.id);
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_register_premium_signal_lab_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_register_premium_signal_lab_id() TO service_role;
CREATE TRIGGER register_premium_signal_lab_id
    BEFORE INSERT ON public.premium_signal_lab_signals
    FOR EACH ROW EXECUTE FUNCTION public.fn_register_premium_signal_lab_id();

ALTER TABLE public.premium_signal_lab_groups
    DROP CONSTRAINT premium_signal_lab_groups_signal_id_fkey,
    ADD CONSTRAINT premium_signal_lab_groups_signal_id_fkey
        FOREIGN KEY (signal_id) REFERENCES public.premium_signal_lab_signal_ids(id) ON DELETE RESTRICT;
ALTER TABLE public.premium_signal_lab_publish_receipts
    DROP CONSTRAINT premium_signal_lab_publish_receipts_signal_id_fkey,
    ADD CONSTRAINT premium_signal_lab_publish_receipts_signal_id_fkey
        FOREIGN KEY (signal_id) REFERENCES public.premium_signal_lab_signal_ids(id) ON DELETE RESTRICT;

CREATE INDEX ix_premium_signal_lab_receipt_signal_id
    ON public.premium_signal_lab_publish_receipts (signal_id);
GRANT DELETE ON public.premium_signal_lab_signals TO service_role;
GRANT UPDATE (payload) ON public.premium_signal_lab_publish_receipts TO service_role;

CREATE FUNCTION public.fn_delete_expired_premium_signal_lab(p_signal_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    v_closes_at timestamptz;
BEGIN
    SELECT closes_at INTO v_closes_at FROM public.premium_signal_lab_signals
        WHERE id = p_signal_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'not_found';
    END IF;
    IF v_closes_at > pg_catalog.clock_timestamp() THEN
        RETURN 'not_expired';
    END IF;

    -- Retain the receipt key, but never the deleted signal's payload:
    -- the publish function rejects a replay against this null sentinel.
    UPDATE public.premium_signal_lab_publish_receipts SET payload = 'null'::jsonb
        WHERE signal_id = p_signal_id;
    DELETE FROM public.premium_signal_lab_signals WHERE id = p_signal_id;
    RETURN 'deleted';
END;
$$;
REVOKE ALL ON FUNCTION public.fn_delete_expired_premium_signal_lab(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_delete_expired_premium_signal_lab(uuid) TO service_role;
COMMIT;

-- Lightweight, member-only invalidation. It publishes no signal content and
-- never wakes a trading worker. The client reuses the authenticated feed API.
CREATE TABLE IF NOT EXISTS public.premium_signal_lab_feed_revision (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    revision BIGINT NOT NULL DEFAULT 0
);
INSERT INTO public.premium_signal_lab_feed_revision (id) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE public.premium_signal_lab_feed_revision ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_signal_lab_feed_revision FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.premium_signal_lab_feed_revision TO authenticated;
GRANT SELECT, UPDATE ON public.premium_signal_lab_feed_revision TO service_role;

DROP POLICY IF EXISTS premium_signal_lab_feed_members ON public.premium_signal_lab_feed_revision;
CREATE POLICY premium_signal_lab_feed_members ON public.premium_signal_lab_feed_revision
    FOR SELECT TO authenticated USING (public.fn_has_active_subscription(auth.uid()));

CREATE OR REPLACE FUNCTION public.fn_bump_signal_lab_feed_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.premium_signal_lab_feed_revision SET revision = revision + 1 WHERE id = 1;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_bump_signal_lab_feed_revision() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_bump_signal_lab_feed_revision() TO service_role;
DROP TRIGGER IF EXISTS premium_signal_lab_notify_feed ON public.premium_signal_lab_signals;
CREATE TRIGGER premium_signal_lab_notify_feed
    AFTER INSERT OR UPDATE ON public.premium_signal_lab_signals
    FOR EACH STATEMENT EXECUTE FUNCTION public.fn_bump_signal_lab_feed_revision();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime' AND NOT puballtables)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'premium_signal_lab_feed_revision') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.premium_signal_lab_feed_revision;
    END IF;
END;
$$;

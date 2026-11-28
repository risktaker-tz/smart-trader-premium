-- Baseline schema that existed in the original Supabase project before the
-- later tracked migrations were added.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.admin (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    wrong_credentials_count INTEGER NOT NULL DEFAULT 0,
    login_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.admin ENABLE ROW LEVEL SECURITY;
-- Backend access must not depend on Supabase's automatic table grants.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin TO service_role;

DROP POLICY IF EXISTS "Deny direct admin reads" ON public.admin;
DROP POLICY IF EXISTS "Deny direct admin writes" ON public.admin;

CREATE POLICY "Deny direct admin reads"
    ON public.admin FOR SELECT
    USING (false);

CREATE POLICY "Deny direct admin writes"
    ON public.admin FOR ALL
    USING (false)
    WITH CHECK (false);

-- Admin credentials are provisioned through the protected server-side setup
-- flow. Never commit a usable bootstrap credential to migration history.
INSERT INTO public.admin (username, password, wrong_credentials_count, login_active)
VALUES ('admin', encode(extensions.gen_random_bytes(32), 'hex'), 0, false)
ON CONFLICT (username) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.bots_data (
    uuid UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bot_id TEXT NOT NULL UNIQUE,
    bot_name TEXT NOT NULL,
    bot_file_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_archived BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.bots_data ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bots_data TO service_role;
GRANT SELECT ON TABLE public.bots_data TO anon, authenticated;

DROP POLICY IF EXISTS "Allow public read bots" ON public.bots_data;
DROP POLICY IF EXISTS "Allow public insert bots" ON public.bots_data;
DROP POLICY IF EXISTS "Allow public update bots" ON public.bots_data;
DROP POLICY IF EXISTS "Allow public delete bots" ON public.bots_data;

CREATE POLICY "Allow public read bots"
    ON public.bots_data FOR SELECT
    USING (true);

CREATE POLICY "Allow public insert bots"
    ON public.bots_data FOR INSERT
    WITH CHECK (true);

CREATE POLICY "Allow public update bots"
    ON public.bots_data FOR UPDATE
    USING (true)
    WITH CHECK (true);

CREATE POLICY "Allow public delete bots"
    ON public.bots_data FOR DELETE
    USING (true);

CREATE OR REPLACE FUNCTION public.update_bots_data_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_bots_data_updated_at ON public.bots_data;
CREATE TRIGGER update_bots_data_updated_at
    BEFORE UPDATE ON public.bots_data
    FOR EACH ROW
    EXECUTE FUNCTION public.update_bots_data_updated_at();

CREATE OR REPLACE FUNCTION public.delete_bot_cascade(p_bot_id TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    DELETE FROM public.bots_data
    WHERE bot_id = p_bot_id;

    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.check_admin_login_active(p_username TEXT)
RETURNS JSON AS $$
DECLARE
    v_admin RECORD;
BEGIN
    SELECT username, login_active, wrong_credentials_count
    INTO v_admin
    FROM public.admin
    WHERE username = p_username;

    IF v_admin.username IS NULL THEN
        RETURN json_build_object('active', false, 'count', 0);
    END IF;

    RETURN json_build_object(
        'active', COALESCE(v_admin.login_active, true),
        'count', COALESCE(v_admin.wrong_credentials_count, 0)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('bots', 'bots', true, 10485760, ARRAY['text/xml', 'application/xml'])
ON CONFLICT (id) DO UPDATE
SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

GRANT SELECT ON public.admin TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bots_data TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_bot_cascade(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_admin_login_active(TEXT) TO anon, authenticated;

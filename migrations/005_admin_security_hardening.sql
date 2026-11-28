-- Migration: Admin security hardening
-- Purpose:
-- 1. Move admin writes behind short-lived admin session RPCs.
-- 2. Remove public insert/update/delete access from app settings, bots, and community links.
-- 3. Hash legacy plaintext admin passwords on first successful login.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.admin_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
);

ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_sessions TO service_role;

DROP POLICY IF EXISTS "Deny direct admin session reads" ON public.admin_sessions;
DROP POLICY IF EXISTS "Deny direct admin session writes" ON public.admin_sessions;
CREATE POLICY "Deny direct admin session reads" ON public.admin_sessions FOR SELECT USING (false);
CREATE POLICY "Deny direct admin session writes" ON public.admin_sessions FOR ALL USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.is_password_match(p_stored TEXT, p_password TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    IF p_stored IS NULL OR p_password IS NULL THEN
        RETURN false;
    END IF;

    IF p_stored LIKE '$2%' THEN
        RETURN p_stored = crypt(p_password, p_stored);
    END IF;

    RETURN p_stored = p_password;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_admin_session_valid(p_session_token TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    IF p_session_token IS NULL OR length(trim(p_session_token)) < 30 THEN
        RETURN false;
    END IF;

    DELETE FROM public.admin_sessions WHERE expires_at < now() - interval '1 day';

    RETURN EXISTS (
        SELECT 1
        FROM public.admin_sessions
        WHERE token_hash = encode(digest(p_session_token, 'sha256'), 'hex')
          AND revoked_at IS NULL
          AND expires_at > now()
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.require_admin_session(p_session_token TEXT)
RETURNS VOID AS $$
BEGIN
    IF public.is_admin_session_valid(p_session_token) IS NOT TRUE THEN
        RAISE EXCEPTION 'Invalid or expired admin session';
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_login(p_username TEXT, p_password TEXT)
RETURNS JSON AS $$
DECLARE
    v_admin RECORD;
    v_token TEXT;
    v_expires_at TIMESTAMPTZ;
    v_remaining INT;
BEGIN
    SELECT * INTO v_admin
    FROM public.admin
    WHERE username = p_username;

    IF v_admin.username IS NULL THEN
        RETURN json_build_object('success', false, 'remainingAttempts', 0);
    END IF;

    IF v_admin.login_active IS FALSE THEN
        RETURN json_build_object('success', false, 'rateLimited', true, 'remainingAttempts', 0);
    END IF;

    IF public.is_password_match(v_admin.password, p_password) THEN
        v_token := encode(gen_random_bytes(32), 'hex');
        v_expires_at := now() + interval '12 hours';

        UPDATE public.admin
        SET
            password = CASE
                WHEN password LIKE '$2%' THEN password
                ELSE crypt(p_password, gen_salt('bf', 12))
            END,
            wrong_credentials_count = 0,
            login_active = true,
            updated_at = now()
        WHERE username = p_username;

        INSERT INTO public.admin_sessions (username, token_hash, expires_at)
        VALUES (p_username, encode(digest(v_token, 'sha256'), 'hex'), v_expires_at);

        RETURN json_build_object(
            'success', true,
            'username', p_username,
            'session_token', v_token,
            'expires_at', v_expires_at
        );
    END IF;

    UPDATE public.admin
    SET
        wrong_credentials_count = COALESCE(wrong_credentials_count, 0) + 1,
        login_active = CASE WHEN COALESCE(wrong_credentials_count, 0) + 1 >= 3 THEN false ELSE true END,
        updated_at = now()
    WHERE username = p_username
    RETURNING GREATEST(0, 3 - wrong_credentials_count) INTO v_remaining;

    RETURN json_build_object(
        'success', false,
        'rateLimited', v_remaining = 0,
        'remainingAttempts', v_remaining
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP FUNCTION IF EXISTS public.fn_update_admin_password(TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.fn_update_admin_password(
    p_session_token TEXT,
    p_username TEXT,
    p_old_password TEXT,
    p_new_password TEXT
)
RETURNS JSON AS $$
DECLARE
    v_stored_password TEXT;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    SELECT password INTO v_stored_password
    FROM public.admin
    WHERE username = p_username;

    IF v_stored_password IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Admin not found');
    END IF;

    IF public.is_password_match(v_stored_password, p_old_password) IS NOT TRUE THEN
        RETURN json_build_object('success', false, 'error', 'Incorrect current password');
    END IF;

    UPDATE public.admin
    SET
        password = crypt(p_new_password, gen_salt('bf', 12)),
        wrong_credentials_count = 0,
        login_active = true,
        updated_at = now()
    WHERE username = p_username;

    UPDATE public.admin_sessions
    SET revoked_at = now()
    WHERE username = p_username
      AND token_hash <> encode(digest(p_session_token, 'sha256'), 'hex')
      AND revoked_at IS NULL;

    RETURN json_build_object('success', true, 'message', 'Password updated successfully');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP FUNCTION IF EXISTS public.fn_update_admin_username(TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.fn_update_admin_username(
    p_session_token TEXT,
    p_current_username TEXT,
    p_new_username TEXT,
    p_password TEXT
)
RETURNS JSON AS $$
DECLARE
    v_stored_password TEXT;
    v_existing_user TEXT;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    SELECT password INTO v_stored_password
    FROM public.admin
    WHERE username = p_current_username;

    IF v_stored_password IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Admin not found');
    END IF;

    IF public.is_password_match(v_stored_password, p_password) IS NOT TRUE THEN
        RETURN json_build_object('success', false, 'error', 'Incorrect password');
    END IF;

    SELECT username INTO v_existing_user
    FROM public.admin
    WHERE username = p_new_username;

    IF v_existing_user IS NOT NULL THEN
        RETURN json_build_object('success', false, 'error', 'Username already exists');
    END IF;

    UPDATE public.admin
    SET username = p_new_username, updated_at = now()
    WHERE username = p_current_username;

    UPDATE public.admin_sessions
    SET username = p_new_username
    WHERE username = p_current_username
      AND revoked_at IS NULL;

    RETURN json_build_object('success', true, 'message', 'Username updated successfully');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_upsert_app_setting(
    p_session_token TEXT,
    p_key TEXT,
    p_value TEXT,
    p_description TEXT DEFAULT NULL
)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    INSERT INTO public.app_settings (key, value, description)
    VALUES (p_key, p_value, p_description)
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        description = COALESCE(EXCLUDED.description, public.app_settings.description),
        updated_at = now();

    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_create_bot(p_session_token TEXT, p_bot JSONB)
RETURNS public.bots_data AS $$
DECLARE
    v_bot public.bots_data;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    INSERT INTO public.bots_data (bot_id, bot_name, bot_file_url, is_archived)
    VALUES (
        p_bot->>'bot_id',
        p_bot->>'bot_name',
        p_bot->>'bot_file_url',
        COALESCE((p_bot->>'is_archived')::BOOLEAN, false)
    )
    RETURNING * INTO v_bot;

    RETURN v_bot;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_update_bot(p_session_token TEXT, p_bot_id TEXT, p_updates JSONB)
RETURNS public.bots_data AS $$
DECLARE
    v_bot public.bots_data;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    UPDATE public.bots_data
    SET
        bot_name = COALESCE(p_updates->>'bot_name', bot_name),
        bot_file_url = COALESCE(p_updates->>'bot_file_url', bot_file_url),
        is_archived = COALESCE((p_updates->>'is_archived')::BOOLEAN, is_archived)
    WHERE bot_id = p_bot_id
    RETURNING * INTO v_bot;

    RETURN v_bot;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_archive_bot(
    p_session_token TEXT,
    p_bot_id TEXT,
    p_is_archived BOOLEAN
)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    UPDATE public.bots_data
    SET is_archived = p_is_archived
    WHERE bot_id = p_bot_id;

    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_delete_bot_cascade(p_session_token TEXT, p_bot_id TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    RETURN public.delete_bot_cascade(p_bot_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_add_community_link(p_session_token TEXT, p_link JSONB)
RETURNS public.community_links AS $$
DECLARE
    v_link public.community_links;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    INSERT INTO public.community_links (platform, url, display_order, is_active)
    VALUES (
        p_link->>'platform',
        p_link->>'url',
        COALESCE((p_link->>'display_order')::INT, 0),
        COALESCE((p_link->>'is_active')::BOOLEAN, true)
    )
    RETURNING * INTO v_link;

    RETURN v_link;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_update_community_link(
    p_session_token TEXT,
    p_id UUID,
    p_updates JSONB
)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    UPDATE public.community_links
    SET
        platform = COALESCE(p_updates->>'platform', platform),
        url = COALESCE(p_updates->>'url', url),
        display_order = COALESCE((p_updates->>'display_order')::INT, display_order),
        is_active = COALESCE((p_updates->>'is_active')::BOOLEAN, is_active),
        updated_at = now()
    WHERE id = p_id;

    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_delete_community_link(p_session_token TEXT, p_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    DELETE FROM public.community_links
    WHERE id = p_id;

    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_reorder_community_links(p_session_token TEXT, p_ordered_ids UUID[])
RETURNS BOOLEAN AS $$
DECLARE
    v_id UUID;
    v_index INT := 0;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    FOREACH v_id IN ARRAY p_ordered_ids LOOP
        UPDATE public.community_links
        SET display_order = v_index, updated_at = now()
        WHERE id = v_id;
        v_index := v_index + 1;
    END LOOP;

    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP POLICY IF EXISTS "Allow authenticated update" ON public.app_settings;
DROP POLICY IF EXISTS "Allow authenticated insert" ON public.app_settings;
DROP POLICY IF EXISTS "Allow public update" ON public.app_settings;
DROP POLICY IF EXISTS "Allow public insert" ON public.app_settings;

DROP POLICY IF EXISTS "Allow authenticated insert" ON public.community_links;
DROP POLICY IF EXISTS "Allow authenticated update" ON public.community_links;
DROP POLICY IF EXISTS "Allow authenticated delete" ON public.community_links;
DROP POLICY IF EXISTS "Allow public insert" ON public.community_links;
DROP POLICY IF EXISTS "Allow public update" ON public.community_links;
DROP POLICY IF EXISTS "Allow public delete" ON public.community_links;

DROP POLICY IF EXISTS "Allow public insert bots" ON public.bots_data;
DROP POLICY IF EXISTS "Allow public update bots" ON public.bots_data;
DROP POLICY IF EXISTS "Allow public delete bots" ON public.bots_data;

DROP POLICY IF EXISTS "Public insert bots bucket" ON storage.objects;
DROP POLICY IF EXISTS "Public update bots bucket" ON storage.objects;
DROP POLICY IF EXISTS "Public delete bots bucket" ON storage.objects;

CREATE POLICY "Public insert bot XML objects" ON storage.objects
    FOR INSERT
    WITH CHECK (
        bucket_id = 'bots'
        AND lower(name) LIKE '%.xml'
    );

REVOKE INSERT, UPDATE, DELETE ON public.app_settings FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.community_links FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.bots_data FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.delete_bot_cascade(TEXT) FROM anon, authenticated;

GRANT SELECT ON public.app_settings TO anon, authenticated;
GRANT SELECT ON public.community_links TO anon, authenticated;
GRANT SELECT ON public.bots_data TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_login(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_session_valid(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_upsert_app_setting(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_bot(TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_bot(TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_archive_bot(TEXT, TEXT, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_bot_cascade(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_add_community_link(TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_community_link(TEXT, UUID, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_community_link(TEXT, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reorder_community_links(TEXT, UUID[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_update_admin_password(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_update_admin_username(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

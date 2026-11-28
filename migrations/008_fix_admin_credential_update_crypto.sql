-- Migration: Fix admin credential update crypto lookup
-- Purpose:
-- Admin password and username updates must use the same Supabase pgcrypto
-- schema search path as the hardened login/session RPCs. Without this,
-- password updates can fail with: function gen_salt(unknown, integer) does not exist.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Remove the original unsecured legacy overloads. The app now calls the
-- session-protected four-argument RPCs below.
DROP FUNCTION IF EXISTS public.fn_update_admin_password(TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.fn_update_admin_username(TEXT, TEXT, TEXT);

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

    IF p_username IS NULL OR length(trim(p_username)) < 1 THEN
        RETURN json_build_object('success', false, 'error', 'Admin username is required');
    END IF;

    IF p_new_password IS NULL OR length(p_new_password) < 8 THEN
        RETURN json_build_object('success', false, 'error', 'New password must be at least 8 characters');
    END IF;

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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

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

    p_new_username := trim(p_new_username);

    IF p_new_username IS NULL OR length(p_new_username) < 3 THEN
        RETURN json_build_object('success', false, 'error', 'New username must be at least 3 characters');
    END IF;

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
    WHERE lower(username) = lower(p_new_username)
      AND username <> p_current_username;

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

    RETURN json_build_object('success', true, 'message', 'Username updated successfully', 'username', p_new_username);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

GRANT EXECUTE ON FUNCTION public.fn_update_admin_password(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_update_admin_username(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- Migration: Fix admin session crypto function lookup
-- Purpose:
-- Supabase installs pgcrypto helpers in the extensions schema. The hardened
-- admin RPCs must include that schema in their function search path so admin
-- sessions can be created and validated.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.require_admin_session(p_session_token TEXT)
RETURNS VOID AS $$
BEGIN
    IF public.is_admin_session_valid(p_session_token) IS NOT TRUE THEN
        RAISE EXCEPTION 'Invalid or expired admin session';
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

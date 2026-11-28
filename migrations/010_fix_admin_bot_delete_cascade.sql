-- Migration: Fix admin bot delete cascade
-- Purpose:
-- Admin bot deletion was calling public.delete_bot_cascade(), but that helper was
-- not defined in the repo migrations. Define it and keep the admin RPC as the
-- public session-checked entry point used by the admin panel.

CREATE OR REPLACE FUNCTION public.delete_bot_cascade(p_bot_id TEXT)
RETURNS BOOLEAN AS $$
DECLARE
    v_bot_file_url TEXT;
    v_storage_object_name TEXT;
BEGIN
    SELECT bot_file_url
    INTO v_bot_file_url
    FROM public.bots_data
    WHERE bot_id = p_bot_id
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    IF v_bot_file_url IS NOT NULL AND v_bot_file_url <> '' THEN
        IF position('/storage/v1/object/public/bots/' IN v_bot_file_url) > 0 THEN
            v_storage_object_name := split_part(v_bot_file_url, '/storage/v1/object/public/bots/', 2);
        ELSIF position('/bots/' IN v_bot_file_url) > 0 THEN
            v_storage_object_name := split_part(v_bot_file_url, '/bots/', 2);
        END IF;

        IF v_storage_object_name IS NOT NULL AND v_storage_object_name <> '' THEN
            v_storage_object_name := split_part(split_part(v_storage_object_name, '?', 1), '#', 1);

            IF v_storage_object_name <> '' THEN
                DELETE FROM storage.objects
                WHERE bucket_id = 'bots'
                    AND name = v_storage_object_name;
            END IF;
        END IF;
    END IF;

    DELETE FROM public.bots_data
    WHERE bot_id = p_bot_id;

    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, storage;

CREATE OR REPLACE FUNCTION public.admin_delete_bot_cascade(p_session_token TEXT, p_bot_id TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    RETURN public.delete_bot_cascade(p_bot_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, storage;

REVOKE EXECUTE ON FUNCTION public.delete_bot_cascade(TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_bot_cascade(TEXT, TEXT) TO anon, authenticated;

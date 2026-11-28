-- Migration: Keep admin bot deletion compatible with Supabase Storage safety rules
-- Supabase blocks direct DELETE statements against storage.objects from SQL
-- functions. The admin delete RPC should remove the bot database row; storage
-- cleanup can be handled separately through the Storage API when available.

CREATE OR REPLACE FUNCTION public.delete_bot_cascade(p_bot_id TEXT)
RETURNS BOOLEAN AS $$
BEGIN
    DELETE FROM public.bots_data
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

REVOKE EXECUTE ON FUNCTION public.delete_bot_cascade(TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_bot_cascade(TEXT, TEXT) TO anon, authenticated;

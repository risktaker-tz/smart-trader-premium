-- =====================================================================
-- SMART TRADERS PREMIUM — migration 0003: shared admin functionality
-- Aligns bot catalog schema with the source's final shape and recreates
-- the shared admin RPCs used by Bots Management / Settings / Statistics.
-- Executed only by the server-side service key (privileged cutover model).
-- =====================================================================

-- 1. Bot catalog schema alignment (source migrations 008 final shape)
DROP TABLE IF EXISTS public.bot_categories CASCADE;
CREATE TABLE public.bot_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_name TEXT NOT NULL UNIQUE,
    display_order INT NOT NULL DEFAULT 0,
    is_archived BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.bot_categories ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bot_categories TO service_role;
GRANT SELECT ON TABLE public.bot_categories TO anon, authenticated;
CREATE POLICY "Allow public read bot categories" ON public.bot_categories FOR SELECT USING (true);

ALTER TABLE public.bots_data
    ADD COLUMN IF NOT EXISTS bot_description TEXT DEFAULT '',
    ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.bot_categories(id) ON DELETE SET NULL;
ALTER TABLE public.bots_data DROP COLUMN IF EXISTS bot_category;

INSERT INTO public.bot_categories (category_name, display_order, is_archived) VALUES
    ('DIGITS TRADING BOTS', 10, false),
    ('UP AND DOWN BOTS', 20, false),
    ('TOUCH/NO TOUCH BOTS', 30, false),
    ('IN/OUT BOTS', 40, false),
    ('ASIANS BOTS', 50, false),
    ('RESET CALL/RESET PUT BOTS', 60, false),
    ('HIGH/LOW TICKS BOTS', 70, false),
    ('ONLY UPS & ONLY DOWNS BOTS', 80, false),
    ('MULTIPLIERS BOTS', 90, false),
    ('ACCUMULATORS BOTS', 100, false)
ON CONFLICT (category_name) DO NOTHING;

-- 2. Settings RPCs
CREATE OR REPLACE FUNCTION public.admin_get_app_settings(p_session_token TEXT)
RETURNS JSONB AS $$
DECLARE result JSONB;
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    SELECT coalesce(jsonb_agg(to_jsonb(setting_row) ORDER BY setting_row.key), '[]'::jsonb)
      INTO result
      FROM public.app_settings AS setting_row;
    RETURN result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions;

CREATE OR REPLACE FUNCTION public.admin_upsert_app_setting(
    p_session_token TEXT, p_key TEXT, p_value TEXT, p_description TEXT DEFAULT NULL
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

-- 3. Bot management RPCs (source 008/010 final versions)
CREATE OR REPLACE FUNCTION public.admin_create_bot(p_session_token TEXT, p_bot JSONB)
RETURNS public.bots_data AS $$
DECLARE
    v_bot public.bots_data;
    v_bot_id TEXT;
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    v_bot_id := NULLIF(trim(COALESCE(p_bot->>'bot_id', '')), '');
    IF v_bot_id IS NULL THEN
        SELECT COALESCE(MAX(NULLIF(regexp_replace(bot_id, '\D', '', 'g'), '')::INT) + 1, 1)::TEXT
        INTO v_bot_id FROM public.bots_data;
    END IF;
    INSERT INTO public.bots_data (bot_id, bot_name, bot_description, category_id, bot_file_url, is_archived)
    VALUES (
        v_bot_id,
        p_bot->>'bot_name',
        COALESCE(p_bot->>'bot_description', ''),
        NULLIF(p_bot->>'category_id', '')::UUID,
        p_bot->>'bot_file_url',
        COALESCE((p_bot->>'is_archived')::BOOLEAN, false)
    )
    RETURNING * INTO v_bot;
    RETURN v_bot;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_update_bot(p_session_token TEXT, p_bot_id TEXT, p_updates JSONB)
RETURNS public.bots_data AS $$
DECLARE v_bot public.bots_data;
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    UPDATE public.bots_data
    SET bot_name = COALESCE(p_updates->>'bot_name', bot_name),
        bot_description = COALESCE(p_updates->>'bot_description', bot_description),
        category_id = COALESCE(NULLIF(p_updates->>'category_id', '')::UUID, category_id),
        bot_file_url = COALESCE(p_updates->>'bot_file_url', bot_file_url),
        is_archived = COALESCE((p_updates->>'is_archived')::BOOLEAN, is_archived),
        updated_at = now()
    WHERE bot_id = p_bot_id
    RETURNING * INTO v_bot;
    RETURN v_bot;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.delete_bot_cascade(p_bot_id TEXT)
RETURNS BOOLEAN AS $$
DECLARE
    v_bot_file_url TEXT;
    v_storage_object_name TEXT;
BEGIN
    SELECT bot_file_url INTO v_bot_file_url FROM public.bots_data WHERE bot_id = p_bot_id LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    IF v_bot_file_url IS NOT NULL AND v_bot_file_url <> '' THEN
        IF position('/storage/v1/object/public/bots/' IN v_bot_file_url) > 0 THEN
            v_storage_object_name := split_part(v_bot_file_url, '/storage/v1/object/public/bots/', 2);
        ELSIF position('/bots/' IN v_bot_file_url) > 0 THEN
            v_storage_object_name := split_part(v_bot_file_url, '/bots/', 2);
        END IF;
        IF v_storage_object_name IS NOT NULL AND v_storage_object_name <> '' THEN
            v_storage_object_name := split_part(split_part(v_storage_object_name, '?', 1), '#', 1);
            IF v_storage_object_name <> '' THEN
                DELETE FROM storage.objects WHERE bucket_id = 'bots' AND name = v_storage_object_name;
            END IF;
        END IF;
    END IF;
    DELETE FROM public.bots_data WHERE bot_id = p_bot_id;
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

CREATE OR REPLACE FUNCTION public.admin_archive_bot(p_session_token TEXT, p_bot_id TEXT, p_is_archived BOOLEAN)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    UPDATE public.bots_data SET is_archived = p_is_archived, updated_at = now() WHERE bot_id = p_bot_id;
    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_create_bot_category(p_session_token TEXT, p_category_name TEXT)
RETURNS public.bot_categories AS $$
DECLARE
    v_category public.bot_categories;
    v_display_order INT;
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    SELECT COALESCE(MAX(display_order), 0) + 10 INTO v_display_order FROM public.bot_categories;
    INSERT INTO public.bot_categories (category_name, display_order, is_archived)
    VALUES (upper(trim(p_category_name)), v_display_order, false)
    ON CONFLICT (category_name) DO UPDATE
    SET is_archived = false, updated_at = now()
    RETURNING * INTO v_category;
    RETURN v_category;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_archive_bot_category(p_session_token TEXT, p_category_id UUID, p_is_archived BOOLEAN)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    UPDATE public.bot_categories SET is_archived = p_is_archived, updated_at = now() WHERE id = p_category_id;
    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_delete_bot_category(p_session_token TEXT, p_category_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    UPDATE public.bots_data SET category_id = NULL, updated_at = now() WHERE category_id = p_category_id;
    DELETE FROM public.bot_categories WHERE id = p_category_id;
    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4. Community links admin RPCs (source 005)
CREATE OR REPLACE FUNCTION public.admin_add_community_link(p_session_token TEXT, p_link JSONB)
RETURNS public.community_links AS $$
DECLARE v_link public.community_links;
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    INSERT INTO public.community_links (platform, url, display_order, is_active, link_type, label)
    VALUES (
        p_link->>'platform',
        p_link->>'url',
        COALESCE((p_link->>'display_order')::INT, 0),
        COALESCE((p_link->>'is_active')::BOOLEAN, true),
        COALESCE(p_link->>'link_type', 'social'),
        p_link->>'label'
    )
    RETURNING * INTO v_link;
    RETURN v_link;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_update_community_link(p_session_token TEXT, p_id UUID, p_updates JSONB)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    UPDATE public.community_links
    SET platform = COALESCE(p_updates->>'platform', platform),
        url = COALESCE(p_updates->>'url', url),
        display_order = COALESCE((p_updates->>'display_order')::INT, display_order),
        is_active = COALESCE((p_updates->>'is_active')::BOOLEAN, is_active),
        link_type = COALESCE(p_updates->>'link_type', link_type),
        label = COALESCE(p_updates->>'label', label),
        updated_at = now()
    WHERE id = p_id;
    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_delete_community_link(p_session_token TEXT, p_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);
    DELETE FROM public.community_links WHERE id = p_id;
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
        UPDATE public.community_links SET display_order = v_index, updated_at = now() WHERE id = v_id;
        v_index := v_index + 1;
    END LOOP;
    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 5. User statistics RPC (source 021)
CREATE OR REPLACE FUNCTION public.admin_get_user_statistics(p_session_token TEXT)
RETURNS JSONB AS $$
DECLARE
    total_count BIGINT;
    active_count BIGINT;
BEGIN
    IF NOT public.is_admin_session_valid(p_session_token) THEN
        RAISE EXCEPTION 'Invalid or expired admin session' USING errcode = '42501';
    END IF;
    UPDATE public.user_activity SET is_active = false
    WHERE is_active = true AND last_seen_at < now() - interval '30 minutes';
    SELECT count(*), count(*) FILTER (WHERE is_active = true)
    INTO total_count, active_count FROM public.user_activity;
    RETURN jsonb_build_object(
        'id', 1,
        'total_users', total_count,
        'active_users', active_count,
        'inactive_users', total_count - active_count,
        'updated_at', now()
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- 6. Privileged execution model: service role only (mirrors source 020 cutover)
REVOKE ALL ON FUNCTION public.admin_get_app_settings(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_upsert_app_setting(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_create_bot(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_update_bot(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_archive_bot(TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_bot_cascade(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_delete_bot_cascade(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_create_bot_category(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_archive_bot_category(TEXT, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_delete_bot_category(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_add_community_link(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_update_community_link(TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_delete_community_link(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_reorder_community_links(TEXT, UUID[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_user_statistics(TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_get_app_settings(TEXT), public.admin_upsert_app_setting(TEXT, TEXT, TEXT, TEXT),
    public.admin_create_bot(TEXT, JSONB), public.admin_update_bot(TEXT, TEXT, JSONB),
    public.admin_archive_bot(TEXT, TEXT, BOOLEAN), public.admin_delete_bot_cascade(TEXT, TEXT),
    public.admin_create_bot_category(TEXT, TEXT), public.admin_archive_bot_category(TEXT, UUID, BOOLEAN),
    public.admin_delete_bot_category(TEXT, UUID), public.admin_add_community_link(TEXT, JSONB),
    public.admin_update_community_link(TEXT, UUID, JSONB), public.admin_delete_community_link(TEXT, UUID),
    public.admin_reorder_community_links(TEXT, UUID[]), public.admin_get_user_statistics(TEXT)
TO service_role;

-- 7. Bots storage bucket (public read, XML uploads through signed URLs only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('bots', 'bots', true, 5242880, ARRAY['application/xml', 'text/xml', 'text/plain'])
ON CONFLICT (id) DO NOTHING;

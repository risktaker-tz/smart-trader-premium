-- Migration: Bot categories and public bot descriptions
-- Purpose:
-- 1. Add public descriptions to bot cards.
-- 2. Add admin-managed bot categories.
-- 3. Keep old bots compatible while allowing new categorized uploads.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.bot_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_name TEXT NOT NULL UNIQUE,
    display_order INT NOT NULL DEFAULT 0,
    is_archived BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.bot_categories ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bot_categories TO service_role;

DROP POLICY IF EXISTS "Allow public read bot categories" ON public.bot_categories;
CREATE POLICY "Allow public read bot categories"
    ON public.bot_categories
    FOR SELECT
    USING (true);

ALTER TABLE public.bots_data
    ADD COLUMN IF NOT EXISTS bot_description TEXT DEFAULT '',
    ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.bot_categories(id) ON DELETE SET NULL;

INSERT INTO public.bot_categories (category_name, display_order, is_archived)
VALUES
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
ON CONFLICT (category_name) DO UPDATE
SET display_order = EXCLUDED.display_order,
    is_archived = false,
    updated_at = now();

UPDATE public.bots_data
SET category_id = (
    SELECT id FROM public.bot_categories WHERE category_name = 'DIGITS TRADING BOTS' LIMIT 1
)
WHERE category_id IS NULL;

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
        INTO v_bot_id
        FROM public.bots_data;
    END IF;

    INSERT INTO public.bots_data (
        bot_id,
        bot_name,
        bot_description,
        category_id,
        bot_file_url,
        is_archived
    )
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
DECLARE
    v_bot public.bots_data;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    UPDATE public.bots_data
    SET
        bot_name = COALESCE(p_updates->>'bot_name', bot_name),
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

CREATE OR REPLACE FUNCTION public.admin_create_bot_category(
    p_session_token TEXT,
    p_category_name TEXT
)
RETURNS public.bot_categories AS $$
DECLARE
    v_category public.bot_categories;
    v_display_order INT;
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    SELECT COALESCE(MAX(display_order), 0) + 10
    INTO v_display_order
    FROM public.bot_categories;

    INSERT INTO public.bot_categories (category_name, display_order, is_archived)
    VALUES (upper(trim(p_category_name)), v_display_order, false)
    ON CONFLICT (category_name) DO UPDATE
    SET is_archived = false,
        updated_at = now()
    RETURNING * INTO v_category;

    RETURN v_category;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_archive_bot_category(
    p_session_token TEXT,
    p_category_id UUID,
    p_is_archived BOOLEAN
)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    UPDATE public.bot_categories
    SET is_archived = p_is_archived,
        updated_at = now()
    WHERE id = p_category_id;

    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.admin_delete_bot_category(
    p_session_token TEXT,
    p_category_id UUID
)
RETURNS BOOLEAN AS $$
BEGIN
    PERFORM public.require_admin_session(p_session_token);

    UPDATE public.bots_data
    SET category_id = NULL,
        updated_at = now()
    WHERE category_id = p_category_id;

    DELETE FROM public.bot_categories
    WHERE id = p_category_id;

    RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT SELECT ON public.bot_categories TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_bot_category(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_archive_bot_category(TEXT, UUID, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_bot_category(TEXT, UUID) TO anon, authenticated;

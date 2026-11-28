ALTER TABLE public.bots_data
    ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS featured_order INTEGER,
    ADD COLUMN IF NOT EXISTS featured_at TIMESTAMPTZ;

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
        is_featured = CASE
            WHEN p_updates ? 'is_featured' THEN COALESCE((p_updates->>'is_featured')::BOOLEAN, false)
            ELSE is_featured
        END,
        featured_order = CASE
            WHEN p_updates ? 'featured_order' THEN NULLIF(p_updates->>'featured_order', '')::INTEGER
            ELSE featured_order
        END,
        featured_at = CASE
            WHEN p_updates ? 'is_featured' AND COALESCE((p_updates->>'is_featured')::BOOLEAN, false) = true THEN COALESCE(featured_at, now())
            WHEN p_updates ? 'is_featured' AND COALESCE((p_updates->>'is_featured')::BOOLEAN, false) = false THEN NULL
            ELSE featured_at
        END,
        updated_at = now()
    WHERE bot_id = p_bot_id
    RETURNING * INTO v_bot;

    RETURN v_bot;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

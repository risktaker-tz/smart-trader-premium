BEGIN;

-- The Premium UI reads profiles but all writes go through scoped server paths.
-- Remove the legacy broad self-update grant before adding approval workflows.
REVOKE UPDATE ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Own profile update" ON public.profiles;

CREATE FUNCTION public.fn_premium_edit_display_name(p_user_id uuid, p_display_name text)
RETURNS TABLE(display_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    UPDATE public.profiles AS p
    SET display_name = p_display_name, updated_at = now()
    WHERE p.id = p_user_id AND p.status = 'approved'
      AND char_length(p_display_name) BETWEEN 1 AND 40
      AND p_display_name = btrim(p_display_name)
      AND p_display_name !~ '[[:cntrl:]]'
      AND public.fn_has_active_subscription(p.id)
      AND EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = p.id AND u.email_confirmed_at IS NOT NULL
                   AND lower(btrim(u.email)) = lower(btrim(p.email)))
      AND NOT EXISTS (SELECT 1 FROM public.premium_email_bans AS b
                       WHERE b.normalized_email = lower(btrim(p.email)))
      AND NOT EXISTS (SELECT 1 FROM public.premium_deriv_identity AS d
                       WHERE d.user_id = p.id AND d.suspended_at IS NOT NULL)
    RETURNING p.display_name;
$$;

REVOKE ALL ON FUNCTION public.fn_premium_edit_display_name(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_edit_display_name(uuid, text) TO service_role;

COMMIT;

-- Optional, small public icon override. Existing channels require no backfill.
-- The table's existing service-role API and direct-client RLS remain unchanged.
ALTER TABLE public.premium_public_contact_methods
    ADD COLUMN IF NOT EXISTS icon_image text
    CHECK (
        icon_image IS NULL OR (
            octet_length(icon_image) <= 12000
            AND icon_image ~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$'
        )
    );

COMMENT ON COLUMN public.premium_public_contact_methods.icon_image IS
    'Optional Admin-uploaded channel icon, re-encoded as a bounded PNG.';

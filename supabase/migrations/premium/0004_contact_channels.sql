-- =====================================================================
-- SMART TRADERS PREMIUM — migration 0004: admin-managed public contact
-- channels. Reversible; touches no unrelated table. RLS denies all client
-- access — reads/writes go exclusively through the server-side API using
-- the service key, which projects a safe public DTO (no private notes,
-- no creator ids, no validation internals).
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.premium_public_contact_methods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_type TEXT NOT NULL CHECK (channel_type IN
        ('whatsapp','telegram','phone','email','facebook','instagram','youtube','tiktok','x','website','custom')),
    display_label TEXT NOT NULL CHECK (length(display_label) BETWEEN 1 AND 80),
    description TEXT CHECK (description IS NULL OR length(description) <= 240),
    destination TEXT NOT NULL CHECK (length(destination) BETWEEN 4 AND 600),
    icon_name TEXT CHECK (icon_name IS NULL OR length(icon_name) <= 40),
    is_published BOOLEAN NOT NULL DEFAULT false,
    is_enabled BOOLEAN NOT NULL DEFAULT false,
    is_featured BOOLEAN NOT NULL DEFAULT false,
    sort_order INTEGER NOT NULL DEFAULT 100,
    validation_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (validation_status IN ('pending','approved','rejected')),
    private_admin_note TEXT CHECK (private_admin_note IS NULL OR length(private_admin_note) <= 1000),
    created_by TEXT,
    updated_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ
);

ALTER TABLE public.premium_public_contact_methods ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.premium_public_contact_methods TO service_role;

DROP POLICY IF EXISTS "Deny direct client contact reads" ON public.premium_public_contact_methods;
DROP POLICY IF EXISTS "Deny direct client contact writes" ON public.premium_public_contact_methods;
CREATE POLICY "Deny direct client contact reads"
    ON public.premium_public_contact_methods FOR SELECT USING (false);
CREATE POLICY "Deny direct client contact writes"
    ON public.premium_public_contact_methods FOR ALL USING (false) WITH CHECK (false);

CREATE INDEX IF NOT EXISTS idx_contact_public_order
    ON public.premium_public_contact_methods (sort_order ASC, id ASC)
    WHERE is_published = true AND is_enabled = true AND validation_status = 'approved';

-- Rollback:
-- DROP TABLE IF EXISTS public.premium_public_contact_methods;

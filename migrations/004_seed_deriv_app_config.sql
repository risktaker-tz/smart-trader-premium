-- Migration: Seed current Deriv app configuration
-- Description: Idempotently updates Supabase app_settings for the registered Deriv app.
-- Created: 2026-05-28

INSERT INTO public.app_settings (key, value, description)
VALUES
    ('app_id', '33Iv4avyjrjcCHpv0zWZi', 'Deriv OAuth App ID'),
    ('legacy_app_id', '122642', 'Previous Deriv OAuth App ID used for migrated users'),
    ('redirect_url', 'https://dsmarttraders.com/callback', 'Deriv OAuth redirect URL registered for this App ID'),
    ('public_domain', 'dsmarttraders.com', 'Public website domain without protocol')
ON CONFLICT (key) DO UPDATE
SET
    value = EXCLUDED.value,
    description = EXCLUDED.description,
    updated_at = now();

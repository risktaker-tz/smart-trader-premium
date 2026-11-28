-- Migration: Create app_settings table
-- Description: Stores key-value configuration pairs (app_id, legacy_app_id, redirect_url, affiliate_link)
-- Created: 2026-01-25

-- Create the app_settings table
CREATE TABLE IF NOT EXISTS public.app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    description TEXT,
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Enable Row Level Security
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
-- Backend access must also work when automatic grants are disabled.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_settings TO service_role;
GRANT SELECT ON TABLE public.app_settings TO anon, authenticated;

-- Create policy for public read access (app needs to read settings)
CREATE POLICY "Allow public read access" ON public.app_settings
    FOR SELECT
    USING (true);

-- Create policy for authenticated update (admin only in practice)
CREATE POLICY "Allow authenticated update" ON public.app_settings
    FOR UPDATE
    USING (true)
    WITH CHECK (true);

-- Create policy for authenticated insert
CREATE POLICY "Allow authenticated insert" ON public.app_settings
    FOR INSERT
    WITH CHECK (true);

-- Insert initial data
INSERT INTO public.app_settings (key, value, description) VALUES 
    ('app_id', '33Iv4avyjrjcCHpv0zWZi', 'Deriv OAuth App ID'),
    ('legacy_app_id', '122642', 'Previous Deriv OAuth App ID used for migrated users'),
    ('redirect_url', 'https://dsmarttraders.com/callback', 'Deriv OAuth redirect URL registered for this App ID'),
    ('public_domain', 'dsmarttraders.com', 'Public website domain without protocol'),
    ('affiliate_link', 'https://track.deriv.com/_lrL8kwhR7KH1hit6RV3zsGNd7ZgqdRLk/1/', 'Affiliate signup redirect URL')
ON CONFLICT (key) DO NOTHING;

-- Create function to update the updated_at timestamp
CREATE OR REPLACE FUNCTION public.update_app_settings_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger to auto-update updated_at
DROP TRIGGER IF EXISTS app_settings_updated_at ON public.app_settings;
CREATE TRIGGER app_settings_updated_at
    BEFORE UPDATE ON public.app_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.update_app_settings_updated_at();

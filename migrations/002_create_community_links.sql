-- Migration: Create community_links table
-- Description: Stores social media links with predefined platform types
-- Created: 2026-01-25

-- Create the community_links table
CREATE TABLE IF NOT EXISTS public.community_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    platform TEXT NOT NULL CHECK (platform IN (
        'whatsapp', 'telegram', 'tiktok', 'facebook', 
        'youtube', 'twitter', 'instagram', 'website', 'email', 'phone'
    )),
    url TEXT NOT NULL,
    display_order INTEGER DEFAULT 0,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Enable Row Level Security
ALTER TABLE public.community_links ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.community_links TO service_role;
GRANT SELECT ON TABLE public.community_links TO anon, authenticated;

-- Create policy for public read access (app needs to read links)
CREATE POLICY "Allow public read access" ON public.community_links
    FOR SELECT
    USING (true);

-- Create policy for authenticated operations
CREATE POLICY "Allow authenticated insert" ON public.community_links
    FOR INSERT
    WITH CHECK (true);

CREATE POLICY "Allow authenticated update" ON public.community_links
    FOR UPDATE
    USING (true)
    WITH CHECK (true);

CREATE POLICY "Allow authenticated delete" ON public.community_links
    FOR DELETE
    USING (true);

-- Insert initial WhatsApp link (currently hardcoded in the app)
INSERT INTO public.community_links (platform, url, display_order, is_active) VALUES 
    ('whatsapp', 'https://chat.whatsapp.com/K8hf56D3cHXK17BlyxUJaI', 1, true)
ON CONFLICT DO NOTHING;

-- Create function to update the updated_at timestamp
CREATE OR REPLACE FUNCTION public.update_community_links_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger to auto-update updated_at
DROP TRIGGER IF EXISTS community_links_updated_at ON public.community_links;
CREATE TRIGGER community_links_updated_at
    BEFORE UPDATE ON public.community_links
    FOR EACH ROW
    EXECUTE FUNCTION public.update_community_links_updated_at();

-- Create index for faster queries
CREATE INDEX IF NOT EXISTS idx_community_links_active ON public.community_links (is_active, display_order);

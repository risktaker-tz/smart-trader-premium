CREATE TABLE public.premium_posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 8000),
    post_type TEXT NOT NULL CHECK (post_type IN ('guide', 'notification')),
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'important', 'urgent')),
    is_published BOOLEAN NOT NULL DEFAULT false,
    is_welcome BOOLEAN NOT NULL DEFAULT false CHECK (NOT is_welcome OR post_type = 'notification'),
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0)
);

ALTER TABLE public.premium_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.premium_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.premium_posts TO service_role;

CREATE INDEX premium_posts_published_idx
    ON public.premium_posts (post_type, is_welcome DESC, created_at DESC, id DESC) WHERE is_published;

CREATE UNIQUE INDEX premium_posts_one_welcome_idx
    ON public.premium_posts (is_welcome) WHERE is_welcome;

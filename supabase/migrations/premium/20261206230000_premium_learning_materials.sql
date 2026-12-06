begin;
create table public.premium_learning_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
create table public.premium_learning_topics (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 64),
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 700),
  published boolean not null default false,
  position integer not null default 0 check (position between 0 and 10000),
  cards jsonb not null default '[]' check (jsonb_typeof(cards) = 'array' and jsonb_array_length(cards) <= 24),
  reader_pages jsonb not null default '[]' check (jsonb_typeof(reader_pages) = 'array' and jsonb_array_length(reader_pages) <= 60),
  reader_approved boolean not null default false,
  version integer not null default 1 check (version > 0)
);
alter table public.premium_learning_settings enable row level security;
alter table public.premium_learning_topics enable row level security;
revoke all on public.premium_learning_settings, public.premium_learning_topics from public, anon, authenticated;
grant select, insert, update, delete on public.premium_learning_settings, public.premium_learning_topics to service_role;
insert into public.premium_learning_settings (singleton, enabled) values (true, false);
insert into public.premium_learning_topics (slug, title, description, position, cards) values
('advanced-price-action', 'Advanced Price Action', 'Six illustrated structures for reading invalidations, structure retests, and break and retest.', 0,
'["Normal Invalidation","New Invalidation","Hidden Invalidation","Invalidation X","Structure Retest","Break and Retest"]');
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('premium-learning-private','premium-learning-private',false,1536000,array['image/webp']);
-- Restrictive policies override any existing permissive catch-all client
-- policies. The service role streams vetted objects through the member API.
create policy premium_learning_private_client_fence on storage.objects
as restrictive for all to anon, authenticated
using (bucket_id <> 'premium-learning-private') with check (bucket_id <> 'premium-learning-private');
commit;

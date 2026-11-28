-- Migration 029 — Copy Trading TRADER execution token
--
-- The official Deriv bulk-purchase endpoint authorizes EVERY accounts[] entry
-- (the trader's own leg included) with its own per-account trade-scoped
-- Personal Access Token — OAuth access tokens are NOT accepted there
-- (developers.deriv.com/llms/bulk-purchase.md: "per-account PAT; never
-- Bearer"). Unified same-request execution therefore needs ONE stored,
-- trade-scoped token for the TRADER's own account so their contract can be
-- purchased inside the SAME official request as their copiers. This reduces
-- separate-request timing drift; the broker does not guarantee identical
-- entry/exit ticks or atomic success for every account.
--
-- One row per trader profile (unique), encrypted with the same server-side
-- AES-256-GCM machinery as copier credentials. Token material never leaves
-- the server; no API ever returns it.
--
-- Idempotent: safe to run multiple times. Apply in the Supabase SQL Editor.

create table if not exists public.copy_trading_trader_credentials (
    id uuid primary key default gen_random_uuid(),
    trader_profile_id uuid not null references public.copy_trading_profiles(id) on delete cascade,
    loginid text not null check (loginid ~ '^[A-Z0-9]{2,32}$'),
    account_type text not null check (account_type in ('demo', 'real')),
    currency text not null check (currency ~ '^[A-Z0-9]{2,16}$'),
    encrypted_token text not null,
    token_iv text not null,
    token_tag text not null,
    is_enabled boolean not null default true,
    last_validated_at timestamptz not null default now(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (trader_profile_id)
);

alter table public.copy_trading_trader_credentials enable row level security;

revoke all on table public.copy_trading_trader_credentials from public, anon, authenticated;
grant all on table public.copy_trading_trader_credentials to service_role;

-- The unified purchase path reads the credential by (profile, loginid) with
-- is_enabled — one tiny indexed lookup inside the latency-critical window.
create index if not exists copy_trading_trader_credentials_profile_idx
    on public.copy_trading_trader_credentials (trader_profile_id, is_enabled, updated_at desc);

-- Migration 028's copier-side journal index is re-asserted here so this file
-- is self-contained for environments where 028 has not been applied yet.
create index if not exists copy_trading_journal_copier_created_idx
    on public.copy_trading_journal (copier_loginid, created_at desc);

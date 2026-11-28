create table if not exists public.copy_trading_profiles (
    id uuid primary key default gen_random_uuid(),
    trader_loginid text not null unique check (trader_loginid ~ '^[A-Z0-9]{2,32}$'),
    public_code text not null unique check (public_code ~ '^[A-Z0-9]{8,16}$'),
    display_name text not null default '',
    is_enabled boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.copy_trading_subscriptions (
    id uuid primary key default gen_random_uuid(),
    trader_profile_id uuid not null references public.copy_trading_profiles(id) on delete cascade,
    copier_loginid text not null check (copier_loginid ~ '^[A-Z0-9]{2,32}$'),
    copier_account_type text not null check (copier_account_type in ('demo', 'real')),
    copier_currency text not null check (copier_currency ~ '^[A-Z0-9]{2,16}$'),
    encrypted_token text not null,
    token_iv text not null,
    token_tag text not null,
    max_stake numeric(20,8) not null check (max_stake > 0),
    status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'revoked')),
    is_enabled boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (trader_profile_id, copier_loginid)
);

create table if not exists public.copy_trading_executions (
    id uuid primary key default gen_random_uuid(),
    trader_profile_id uuid not null references public.copy_trading_profiles(id) on delete cascade,
    master_loginid text not null,
    source_transaction_id text not null,
    contract_parameters jsonb not null,
    status text not null check (status in ('processing', 'completed', 'partial', 'failed', 'skipped')),
    result_summary jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    completed_at timestamptz,
    unique (trader_profile_id, source_transaction_id)
);

create index if not exists copy_trading_subscriptions_profile_status_idx
    on public.copy_trading_subscriptions (trader_profile_id, status, is_enabled);
create index if not exists copy_trading_subscriptions_copier_idx
    on public.copy_trading_subscriptions (copier_loginid, updated_at desc);
create index if not exists copy_trading_executions_profile_created_idx
    on public.copy_trading_executions (trader_profile_id, created_at desc);

alter table public.copy_trading_profiles enable row level security;
alter table public.copy_trading_subscriptions enable row level security;
alter table public.copy_trading_executions enable row level security;

revoke all on table public.copy_trading_profiles from public, anon, authenticated;
revoke all on table public.copy_trading_subscriptions from public, anon, authenticated;
revoke all on table public.copy_trading_executions from public, anon, authenticated;

grant all on table public.copy_trading_profiles to service_role;
grant all on table public.copy_trading_subscriptions to service_role;
grant all on table public.copy_trading_executions to service_role;

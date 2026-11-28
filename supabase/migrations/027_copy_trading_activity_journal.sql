-- Copy Trading activity journal — one row per replicated trade per copy
-- account (copied or failed), with settlement outcome reconciliation columns.
-- Tokens/credentials are NEVER stored here; rows carry safe trade metadata only.

create table if not exists public.copy_trading_journal (
    id uuid primary key default gen_random_uuid(),
    execution_id uuid references public.copy_trading_executions(id) on delete set null,
    trader_profile_id uuid not null references public.copy_trading_profiles(id) on delete cascade,
    copier_loginid text not null check (copier_loginid ~ '^[A-Z0-9]{2,32}$'),
    copier_account_type text not null check (copier_account_type in ('demo', 'real')),
    copier_currency text not null check (copier_currency ~ '^[A-Z0-9]{2,16}$'),
    source_transaction_id text not null default '',
    contract_type text not null default '',
    symbol text not null default '',
    stake numeric(20,8),
    buy_price numeric(20,8),
    currency text not null default '',
    status text not null check (status in ('copied', 'failed')),
    outcome text not null default 'open' check (outcome in ('open', 'won', 'lost')),
    profit numeric(20,8),
    payout numeric(20,8),
    contract_id text not null default '',
    transaction_id text not null default '',
    error_code text not null default '',
    error_message text not null default '',
    settled_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists copy_trading_journal_profile_created_idx
    on public.copy_trading_journal (trader_profile_id, created_at desc);
create index if not exists copy_trading_journal_profile_account_idx
    on public.copy_trading_journal (trader_profile_id, copier_loginid, created_at desc);
-- Reconciliation scan: unsettled copied trades per account, oldest first.
create index if not exists copy_trading_journal_open_idx
    on public.copy_trading_journal (trader_profile_id, copier_loginid, created_at)
    where status = 'copied' and outcome = 'open';

alter table public.copy_trading_journal enable row level security;

revoke all on table public.copy_trading_journal from public, anon, authenticated;
grant all on table public.copy_trading_journal to service_role;

-- Cooldown marker for the on-demand settlement reconciliation pass so journal
-- viewing stays lightweight (no polling loops against Deriv or the database).
alter table public.copy_trading_profiles
    add column if not exists journal_synced_at timestamptz;

-- Copier-side optional, freely editable display label for the trader being
-- copied. Isolated from the trader code, credentials, and authorization.
alter table public.copy_trading_subscriptions
    add column if not exists copier_trader_name text not null default '';

-- Aggregated journal performance in ONE round trip: Postgres GROUP BY keeps
-- reporting lightweight for very large journals (no derived state to keep in
-- sync, so journal deletion stays trivially consistent).
create or replace function public.copy_trading_journal_summary(p_trader_profile_id uuid, p_days integer default 90)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    with scoped as (
        select copier_loginid,
               copier_account_type,
               copier_currency,
               contract_type,
               status,
               outcome,
               profit
        from public.copy_trading_journal
        where trader_profile_id = p_trader_profile_id
          and created_at >= now() - make_interval(days => greatest(coalesce(p_days, 90), 1))
    ),
    overall as (
        select copier_currency as currency,
               copier_account_type as account_type,
               count(*) filter (where status = 'copied')::bigint as copied,
               count(*) filter (where status = 'failed')::bigint as failed,
               count(*) filter (where status = 'copied' and outcome = 'won')::bigint as won,
               count(*) filter (where status = 'copied' and outcome = 'lost')::bigint as lost,
               coalesce(sum(profit) filter (where status = 'copied'), 0)::numeric as profit
        from scoped
        group by 1, 2
    ),
    by_account as (
        select copier_loginid,
               copier_account_type as account_type,
               copier_currency as currency,
               count(*) filter (where status = 'copied')::bigint as copied,
               count(*) filter (where status = 'failed')::bigint as failed,
               count(*) filter (where status = 'copied' and outcome = 'won')::bigint as won,
               count(*) filter (where status = 'copied' and outcome = 'lost')::bigint as lost,
               coalesce(sum(profit) filter (where status = 'copied'), 0)::numeric as profit
        from scoped
        group by 1, 2, 3
    ),
    by_contract_type as (
        select copier_loginid,
               contract_type,
               copier_currency as currency,
               copier_account_type as account_type,
               count(*) filter (where status = 'copied')::bigint as copied,
               count(*) filter (where status = 'failed')::bigint as failed,
               count(*) filter (where status = 'copied' and outcome = 'won')::bigint as won,
               count(*) filter (where status = 'copied' and outcome = 'lost')::bigint as lost,
               coalesce(sum(profit) filter (where status = 'copied'), 0)::numeric as profit
        from scoped
        group by 1, 2, 3, 4
    )
    select jsonb_build_object(
        'overall', coalesce((select jsonb_agg(to_jsonb(o)) from overall o), '[]'::jsonb),
        'by_account', coalesce((select jsonb_agg(to_jsonb(a)) from by_account a), '[]'::jsonb),
        'by_contract_type', coalesce((select jsonb_agg(to_jsonb(t)) from by_contract_type t), '[]'::jsonb)
    );
$$;

revoke all on function public.copy_trading_journal_summary(uuid, integer) from public, anon, authenticated;
grant execute on function public.copy_trading_journal_summary(uuid, integer) to service_role;

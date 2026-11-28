create table if not exists public.copy_trading_copier_credentials (
    id uuid primary key default gen_random_uuid(),
    trader_profile_id uuid not null references public.copy_trading_profiles(id) on delete cascade,
    copier_loginid text not null check (copier_loginid ~ '^[A-Z0-9]{2,32}$'),
    copier_account_type text not null check (copier_account_type in ('demo', 'real')),
    copier_currency text not null check (copier_currency ~ '^[A-Z0-9]{2,16}$'),
    encrypted_token text not null,
    token_iv text not null,
    token_tag text not null,
    is_enabled boolean not null default true,
    last_validated_at timestamptz not null default now(),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (trader_profile_id, copier_loginid)
);

alter table public.copy_trading_copier_credentials enable row level security;

revoke all on table public.copy_trading_copier_credentials from public, anon, authenticated;
grant all on table public.copy_trading_copier_credentials to service_role;

alter table public.copy_trading_subscriptions
    add column if not exists credential_id uuid;

alter table public.copy_trading_subscriptions
    alter column encrypted_token drop not null,
    alter column encrypted_token set default '',
    alter column token_iv drop not null,
    alter column token_iv set default '',
    alter column token_tag drop not null,
    alter column token_tag set default '';

insert into public.copy_trading_copier_credentials (
    trader_profile_id,
    copier_loginid,
    copier_account_type,
    copier_currency,
    encrypted_token,
    token_iv,
    token_tag,
    is_enabled,
    last_validated_at,
    created_at,
    updated_at
)
select
    trader_profile_id,
    copier_loginid,
    copier_account_type,
    copier_currency,
    encrypted_token,
    token_iv,
    token_tag,
    status <> 'revoked',
    updated_at,
    created_at,
    updated_at
from public.copy_trading_subscriptions
where encrypted_token <> ''
  and token_iv <> ''
  and token_tag <> ''
on conflict (trader_profile_id, copier_loginid) do update
set copier_account_type = excluded.copier_account_type,
    copier_currency = excluded.copier_currency,
    encrypted_token = excluded.encrypted_token,
    token_iv = excluded.token_iv,
    token_tag = excluded.token_tag,
    is_enabled = excluded.is_enabled,
    last_validated_at = excluded.last_validated_at,
    updated_at = excluded.updated_at;

update public.copy_trading_subscriptions as subscription
set credential_id = credential.id
from public.copy_trading_copier_credentials as credential
where credential.trader_profile_id = subscription.trader_profile_id
  and credential.copier_loginid = subscription.copier_loginid
  and subscription.credential_id is null;

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conname = 'copy_trading_subscriptions_credential_id_fkey'
          and conrelid = 'public.copy_trading_subscriptions'::regclass
    ) then
        alter table public.copy_trading_subscriptions
            add constraint copy_trading_subscriptions_credential_id_fkey
            foreign key (credential_id)
            references public.copy_trading_copier_credentials(id)
            on delete set null;
    end if;
end
$$;

create index if not exists copy_trading_credentials_profile_enabled_idx
    on public.copy_trading_copier_credentials (trader_profile_id, is_enabled, updated_at desc);

create index if not exists copy_trading_subscriptions_credential_idx
    on public.copy_trading_subscriptions (credential_id)
    where credential_id is not null;

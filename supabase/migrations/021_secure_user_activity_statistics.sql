-- Secure, server-validated user activity tracking for the admin statistics page.
create table if not exists public.user_activity (
    deriv_loginid text primary key,
    is_active boolean not null default true,
    first_seen_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    last_active_at timestamptz
);

alter table public.user_activity enable row level security;
revoke all on table public.user_activity from public, anon, authenticated;
grant select, insert, update, delete on table public.user_activity to service_role;

create index if not exists idx_user_activity_active_seen
    on public.user_activity (is_active, last_seen_at desc);

create or replace function public.admin_get_user_statistics(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    total_count bigint;
    active_count bigint;
begin
    if not public.is_admin_session_valid(p_session_token) then
        raise exception 'Invalid or expired admin session'
            using errcode = '42501';
    end if;

    update public.user_activity
    set is_active = false
    where is_active = true
      and last_seen_at < now() - interval '30 minutes';

    select
        count(*),
        count(*) filter (where is_active = true)
    into total_count, active_count
    from public.user_activity;

    return jsonb_build_object(
        'id', 1,
        'total_users', total_count,
        'active_users', active_count,
        'inactive_users', total_count - active_count,
        'updated_at', now()
    );
end;
$$;

revoke all on function public.admin_get_user_statistics(text) from public, anon, authenticated;
grant execute on function public.admin_get_user_statistics(text) to service_role;


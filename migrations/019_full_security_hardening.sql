-- Prepare the protected server-side admin settings read before the privilege
-- cutover in migration 020.
create or replace function public.admin_get_app_settings(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    result jsonb;
begin
    perform public.require_admin_session(p_session_token);
    select coalesce(jsonb_agg(to_jsonb(setting_row) order by setting_row.key), '[]'::jsonb)
      into result
      from public.app_settings as setting_row;
    return result;
end;
$$;

revoke all on function public.admin_get_app_settings(text) from public, anon, authenticated;
grant execute on function public.admin_get_app_settings(text) to service_role;

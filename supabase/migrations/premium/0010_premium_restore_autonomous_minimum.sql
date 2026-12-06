-- Restore the default without overwriting an admin override.
insert into public.app_settings (key, value, description)
values ('premium_min_autonomous_seconds', '900', 'Minimum contract duration in seconds for autonomous eligibility (default: 900 seconds / 15 minutes).')
on conflict (key) do update
set value = excluded.value,
    description = excluded.description,
    updated_at = now()
where app_settings.value = '300'
  and app_settings.description = 'Minimum contract duration in seconds for autonomous eligibility (default: 300 seconds / 5 minutes).'
  and not exists (
    select 1
    from public.admin_audit_events
    where target_type = 'app_setting'
      and target_id = 'premium_min_autonomous_seconds'
      and action = 'admin_set_setting'
      and created_at >= app_settings.updated_at
  );

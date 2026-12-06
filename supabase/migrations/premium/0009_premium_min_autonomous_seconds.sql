-- Preserve a custom setting, including a deliberate admin choice of 900.
insert into public.app_settings (key, value, description)
values ('premium_min_autonomous_seconds', '300', 'Minimum contract duration in seconds for autonomous eligibility (default: 300 seconds / 5 minutes).')
on conflict (key) do update
set value = excluded.value,
    description = excluded.description,
    updated_at = now()
where app_settings.value = '900'
  and app_settings.updated_at = '2026-11-28 01:35:56.081364+00'::timestamptz
  and app_settings.description = 'Minimum contract seconds for autonomous eligibility (>=15 min)'
  and not exists (
    select 1
    from public.admin_audit_events
    where target_type = 'app_setting'
      and target_id = 'premium_min_autonomous_seconds'
      and action = 'admin_set_setting'
  );

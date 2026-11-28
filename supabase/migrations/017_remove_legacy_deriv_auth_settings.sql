-- Remove the retired Deriv legacy auth settings. The app now supports only the
-- current Deriv OAuth API flow.
delete from public.app_settings
where key in ('legacy_app_id', 'legacy_auth_enabled');

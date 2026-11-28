-- Non-sensitive platform settings used by the admin Platform Settings panel.
-- Do not store service-role keys, database credentials, Vercel tokens, or private API secrets here.

INSERT INTO public.app_settings (key, value, description) VALUES
('oauth_scopes', 'trade account_manage', 'Space-separated Deriv OAuth scopes requested during login'),
('legacy_auth_enabled', 'true', 'Allows the legacy App ID path while migration is still needed'),
('support_contact', '', 'Public support email, phone, WhatsApp, or support channel'),
('public_site_url', 'https://dsmarttraders.com', 'Main customer-facing website URL'),
('risk_disclaimer', 'Trading involves risk. Use bots responsibly and only trade with funds you can afford to lose.', 'Short public risk warning controlled by the owner'),
('signup_cta_text', 'Create Deriv account', 'Text shown on signup buttons'),
('signup_new_tab', 'true', 'Open signup links in a new browser tab'),
('free_bots_enabled', 'true', 'Controls whether free bot surfaces should be available'),
('ai_bot_enabled', 'true', 'Controls AI bot launch surfaces'),
('community_modal_enabled', 'true', 'Controls the public community link modal'),
('apk_download_prompt_enabled', 'true', 'Controls app install/download prompts'),
('theme_selector_enabled', 'true', 'Controls whether users can open Color Modes & Themes'),
('default_theme_preset', 'default-light', 'Default theme preset for new users'),
('featured_theme_presets', 'default-light,default-dark,clean-deriv-red,black-red-elite', 'Comma-separated preset IDs promoted in future theme UI surfaces'),
('admin_session_timeout_minutes', '720', 'Admin session timeout in minutes'),
('maintenance_mode', 'false', 'Owner-controlled public maintenance flag'),
('readonly_mode', 'false', 'Owner-controlled emergency read-only flag')
ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    description = EXCLUDED.description,
    updated_at = NOW();

-- Migration: Mobile Services master switch
-- Description: Admin-controlled availability flag for the Mobile Services
--              (D-Cash) deposit & withdraw surface. Turning it off from the
--              admin panel hides the option completely from site users and
--              makes the customer-facing proxy reject every user action with
--              a generic maintenance message (the admin statistics dashboard
--              stays readable for maintenance). The row is seeded ON so the
--              feature behaves exactly as today until an admin turns it off.
--              The key joins the explicitly public read list so the public
--              payments page can react to it; writes remain service-role
--              only through the admin API.

INSERT INTO public.app_settings (key, value, description)
VALUES (
    'mobile_services_enabled',
    'true',
    'Master switch for the Mobile Services option in Deposit and Withdraw. Set to false during maintenance to remove it completely from site users.'
)
ON CONFLICT (key) DO NOTHING;

-- Refresh the explicit public read policy so the payments page can read the
-- new flag. Writes were never granted publicly and stay that way.
DROP POLICY IF EXISTS "Allow explicit public settings" ON public.app_settings;
CREATE POLICY "Allow explicit public settings"
ON public.app_settings
FOR SELECT
TO anon, authenticated
USING (
    key = any (array[
        'admin_guides_json',
        'affiliate_link',
        'ai_bot_enabled',
        'apk_download_prompt_enabled',
        'app_id',
        'community_modal_enabled',
        'community_whatsapp_link',
        'competition_feature_enabled',
        'competition_public_summary',
        'default_theme_preset',
        'featured_theme_presets',
        'free_bots_enabled',
        'maintenance_mode',
        'mobile_services_enabled',
        'oauth_scopes',
        'payment_agents_enabled',
        'public_domain',
        'public_site_url',
        'readonly_mode',
        'redirect_url',
        'risk_disclaimer',
        'signup_cta_text',
        'signup_new_tab',
        'support_contact',
        'theme_selector_enabled'
    ]::text[])
);

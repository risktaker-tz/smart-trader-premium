# Supabase Setup Baby-Step Guide

This guide wires Supabase for SMART TRADERS and stores the new Deriv App ID:

- Primary App ID: `33Iv4avyjrjcCHpv0zWZi`
- Legacy App ID: `122642`
- Redirect URL: `https://dsmarttraders.com`
- Public domain: `dsmarttraders.com`

## 1. Open Supabase

1. Go to your Supabase project dashboard.
2. Open **SQL Editor**.
3. Create a **New query**.
4. Run the migrations below in order.

## 2. Run Existing Migrations

Run these files from the repo, in this exact order:

1. [001_create_app_settings.sql](../migrations/001_create_app_settings.sql)
2. [002_create_community_links.sql](../migrations/002_create_community_links.sql)
3. [003_admin_update_functions.sql](../migrations/003_admin_update_functions.sql)
4. [004_seed_deriv_app_config.sql](../migrations/004_seed_deriv_app_config.sql)

The important final migration is `004_seed_deriv_app_config.sql`. It updates:

```sql
app_id        = 33Iv4avyjrjcCHpv0zWZi
legacy_app_id = 122642
redirect_url  = https://dsmarttraders.com
public_domain = dsmarttraders.com
```

## 3. Quick Copy-Paste App Settings SQL

If you only want to update the Deriv app settings in an existing Supabase project, run this:

```sql
INSERT INTO public.app_settings (key, value, description)
VALUES
    ('app_id', '33Iv4avyjrjcCHpv0zWZi', 'Deriv OAuth App ID'),
    ('legacy_app_id', '122642', 'Previous Deriv OAuth App ID used for migrated users'),
    ('redirect_url', 'https://dsmarttraders.com', 'Deriv OAuth redirect URL registered for this App ID'),
    ('public_domain', 'dsmarttraders.com', 'Public website domain without protocol')
ON CONFLICT (key) DO UPDATE
SET
    value = EXCLUDED.value,
    description = EXCLUDED.description,
    updated_at = now();
```

## 4. Confirm App Settings

After running the SQL, go to **Table Editor** and open `app_settings`.

Confirm you see these rows:

| key | value |
| --- | --- |
| `app_id` | `33Iv4avyjrjcCHpv0zWZi` |
| `legacy_app_id` | `122642` |
| `redirect_url` | `https://dsmarttraders.com` |
| `public_domain` | `dsmarttraders.com` |

The app reads `app_id` and `legacy_app_id` on startup and stores them in browser localStorage as `config.app_id` and `config.legacy_app_id`.

## 5. Create Storage Bucket for Bots

1. In Supabase, open **Storage**.
2. Click **New bucket**.
3. Bucket name: `bots`
4. Public bucket: enable public read if free bot XML files should be downloadable by users.
5. Save.

The app uploads bot XML files through `src/utils/supabase/storage.ts`.

## 6. Confirm Bot Tables

The app expects Supabase functions/tables for bot management.

At minimum, make sure your database has:

- `app_settings`
- `community_links`
- `admin`
- `bots`
- `statistics`
- RPC `check_admin_login_active`
- RPC `verify_admin`
- RPC `fn_update_admin_password`
- RPC `fn_update_admin_username`
- RPC `fn_refresh_statistics`
- RPC `fn_upsert_user_activity`

If any table or RPC is missing, admin features may load but fail when saving.

## 7. Admin Login Warning

The current frontend stores admin login state in `sessionStorage`:

```text
admin_logged_in=true
admin_username=<username>
```

That is only a UI gate. Supabase must protect real admin operations with RLS and RPC security. Do not rely on frontend session storage alone for security.

## 8. Environment Variables

For local build/deployment, set:

```env
APP_ID=33Iv4avyjrjcCHpv0zWZi
LEGACY_APP_ID=122642
DERIV_REST_BASE_URL=https://api.derivws.com
DERIV_PUBLIC_WS_URL=wss://api.derivws.com/trading/v1/options/ws/public
USE_DERIV_V1_API=true
SUPABASE_URL=https://dlqubqbeemtjrqdbrvag.supabase.co
SUPABASE_ANON_KEY=sb_publishable_qKkDwTrabziDM_IMvLrOdw_9peepAGP
```

The code can also load `app_id` from Supabase, which is preferred for this app because the admin Settings page can update it.

## 9. Deriv Developer Portal Checklist

In the Deriv developer portal, confirm the app has:

- Primary App ID: `33Iv4avyjrjcCHpv0zWZi`
- Legacy App ID fallback: `122642`
- Redirect URL: `https://dsmarttraders.com`
- Correct scopes/permissions for the trading features you need.

The new Deriv API authenticated trading flow needs:

1. Deriv OAuth/PAT bearer token.
2. Deriv App ID.
   - The app tries the primary App ID first.
   - If authorization/account/OTP fails, it tries `legacy_app_id` for existing migrated users.
3. Options account lookup.
4. OTP websocket URL request.
5. Authenticated websocket connection.

This repo’s new compatibility client handles that flow in:

[deriv-api-compat.js](../src/external/bot-skeleton/services/api/deriv-api-compat.js)

## 10. Test After Setup

After Supabase and Deriv settings are complete:

1. Build the app:

```sh
npm.cmd run build
```

2. Start the app:

```sh
npm.cmd start
```

3. Visit:

```text
https://localhost:8443/
```

4. Confirm:

- Public landing page loads.
- Admin page opens at `/admin_tz`.
- Admin Settings shows App ID `33Iv4avyjrjcCHpv0zWZi`.
- Admin Settings shows Legacy App ID `122642`.
- Login with Deriv redirects back to `https://dsmarttraders.com` in production.
- Bot dashboard does not show an App ID missing error.

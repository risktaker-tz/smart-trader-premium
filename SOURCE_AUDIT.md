# SOURCE AUDIT — SMART-TRADERS-COM @ 2f803fc872ec6b6c7db1c61800f6464cd6f99a4c

Evidence-based inventory of the read-only source (file:line references from the import snapshot).

## 1. Stack

- React 18 SPA, **rsbuild** (Rspack) build, output `dist/`; no Next.js.
- State: mobx stores (`src/stores`), react-router-dom 6 (`createBrowserRouter`, basename absent — `src/app/App.tsx:27`).
- UI: `@deriv-com/quill-ui`, `@deriv-com/ui`, lucide-react; charts: `@deriv-com/smartcharts-champion` (copied to `/js/smartcharts` by rsbuild), TradingView embed.
- Deriv integration: `@deriv/deriv-api` WebSocket + REST `https://api.derivws.com` (new v1 Options API); OAuth PKCE via `https://auth.deriv.com/oauth2/auth` (`src/utils/deriv-oauth.ts:158-185`), token exchange proxied by serverless `api/deriv-token.js`.
- Supabase: `@supabase/supabase-js`, project `dlqubqbeemtjrqdbrvag` (hardcoded fallback + anon key, `src/utils/supabase/client.ts:5-8`).
- Serverless: Vercel Node functions in `api/*.js` (13 files), shared security helper `api/_security.js` (origin check, rate limits, Deriv token authorization via REST accounts endpoint).
- Tests: jest + babel-jest, 169 test files; CI `.github/workflows/ci.yml` = `npm ci → tsc --noEmit → jest → rsbuild build`.
- PWA: `public/service-worker.js` (scope `/`), `manifest.json` (`start_url: "/"`), `admin-manifest.json` (`/admin_tz`).

## 2. Routing model

Real routes (`src/app/App.tsx:49-60`): `/`→`/home`, `/home`, `/tutorials`, `/endpoint`, `/callback`, `/admin_tz` (+ `bots_management`, `statics`).
Everything else is a **hash tab on `/home`** rendered by `src/pages/main/main.tsx` (`RENDERED_TAB_ORDER`, `src/pages/main/navigation-tabs.ts:3-18`; hash↔tab mapping `main.tsx:230-237`; navigation `main.tsx:388-400`).

## 3. Navigation inventory (exact labels)

Tabs (`main.tsx:493-763`): Home; Dashboard; Bot Builder; Smart Trader Pro; Charts (`id-charts`); Analysis Tool; **Trading Lab** (`id-digit-trading-lab`, keep-alive portal `main.tsx:126-157,768-788`); Trading View; Copy Trading; Free Bots (flag `free_bots_enabled`); Auto Pattern Detector; Analysis; Competition; Payments (flag `payment_agents_enabled`).

Header: logo, `MenuItems` → single item **Reports** → external Deriv reports (`header-config.tsx:74-81`), account switcher, Log in/Sign up (`header.tsx:219-249`).
Drawer (`use-mobile-menu-config.tsx:60-128`): Home; Community (flag `community_modal_enabled`); Tutorials; Color modes & themes (flag `theme_selector_enabled`); Bubble Lab toggle; mobile-only Reports submenu + Log out.
Footer: FullScreen, ChangeTheme, ServerTime, NetworkStatus, Endpoint link.
Dead code: `more-dropdown.tsx` defined but never rendered.

**Chats vs Charts:** no chat feature exists anywhere (only external WhatsApp/Telegram links in Community). The audited label is **Charts** (tab 4) plus **Trading View** (tab 7). Blueprint decision D04 resolved by source evidence: keep Charts + Trading View; no Chats.

## 4. Home cards (`src/pages/home/home.tsx:138-198`)

Dashboard; Bot Builder; Trading Lab; Auto Pattern Detector; Smart Pro; Free Bots; Analysis Tool; Deposit & Withdraw (flag); Competition (live summary from Supabase); Guides.

## 5. Trading Lab tool registry

`TRADING_LAB_CONTRACT_TYPE_OPTIONS` — `src/pages/digit-trading-lab/matches-tool-engine.ts:55-112`, rendered by the market-selection card (`digit-trading-lab.tsx:16129-16153`). **26 tools**, one keep-alive page, no per-tool routes.

**Six owner-approved tools (source mapping):**

| Approved tool | Registry value | Key components |
|---|---|---|
| Over / Under | `over_under` | inline cards (`digit-trading-lab.tsx:16158`), engine `digit-trading-engine.ts`, Over/Under Automation card |
| Even / Odd | `even_odd` | inline cards (`:16592`), `digit-trading-engine.ts` |
| Rise / Fall | `rise_fall` | inline cards (`:17788`), `rise-fall-trend-identifier.ts` |
| Rise/Fall Boom & Crash | `rise_fall_boom_crash` | `rise-fall-boom-crash.tsx`, `rise-fall-boom-crash-engine.ts` (`:17909`) |
| High / Low Tick | `high_low_tick` | inline cards (`:18160`) |
| Digits Trading Automation V2 | `digit_trading_automation_v2` | `digit-trading-automation-v2-card.tsx`, `-controller.ts`, `-engine.ts`, `-reset.ts` (`:17250`) |

Excluded (20): `advanced_over_under_pro`, `over_under_automation`, `signal_seeker`, `matches_differs`, `matches_tool`, `differs_tool`, `rise_fall_tool`, `only_ups_downs`, `in_out_contracts`, `between_contracts`, `touch_no_touch`, `reset_call_put`, `accumulators`, `multipliers`, `turbo_options`, `asian_options`, `vanilla_options`, `hybrid_automation`, `digit_trading_automation` (V1), `strategy_builder`.

Shared dependencies retained (used by approved tools): auto-market-monitor cards/engines, distribution-histogram cards, live digit-distribution cards, floating start/stop, card-reorder, deriv-contract-catalog, strategy-execution/market-analysis helpers consumed by approved engines, Trading Lab histogram admin config.

## 6. Admin panel (`/admin_tz`)

Auth: `admin` table + `admin_login` RPC (bcrypt, 3-strike lockout) → session token (sha256-hashed in `admin_sessions`, 12 h) via serverless `/api/admin`; sessionStorage-held token; every privileged RPC re-validates (`api/admin.js:91-133`).
Tabs: Bots Management (bot CRUD + uploads + admin posts); Trading Lab histogram config; Statistics (user/app); Settings (platform settings CRUD, community links, **admin username/password change** — no forced first-login change); Competitions management; Strategies (recommended strategies, app_settings-backed); Mobile Payments (Deripay partner dashboard).

## 7. Existing membership/subscription

None. No `access_code`, no user-facing subscription, no `trading_enabled` entitlement. Closest: copy-trading consent records (trader/copier), competition participants, Deripay mobile-money connections. A full Premium membership system must be built (see PLAN.md).

## 8. Deriv identity & accounts

- OAuth PKCE login; `client_id` = localStorage `config.app_id` → Supabase `app_settings.app_id` → fallback `33Iv4avyjrjcCHpv0zWZi`; redirect URI sanitized to same-origin `/callback`.
- After callback, accounts fetched from REST `GET /trading/v1/options/accounts` with `Deriv-App-ID` header; token map persisted in localStorage; account switching via ClientStore.
- Server-side Deriv access pattern (reusable for Premium automation): REST `GET /accounts/{loginid}/otp` with bearer token → one-time authenticated WebSocket URL (`api/competition-sync.js:37-74`); buy/quote/proposal flows available on that socket.
- PAT-based server trading already proven by copy-trading bulk-purchase REST flow with AES-256-GCM-encrypted tokens (`copy_trading_*_credentials`, `COPY_TRADING_ENCRYPTION_KEY`).

## 9. Environment variables (build-time, `rsbuild.config.ts:27-44`)

`APP_ENV, APP_ID, LEGACY_APP_ID, DERIV_REST_BASE_URL, DERIV_PUBLIC_WS_URL, USE_DERIV_V1_API, SUPABASE_URL, SUPABASE_ANON_KEY, R2_PROJECT_NAME, CROWDIN_BRANCH_NAME` (+ server-only: `SUPABASE_SERVICE_ROLE_KEY, COPY_TRADING_ENCRYPTION_KEY, DERIPAY_API_URL, DERIPAY_API_KEY`).

## 10. Sub-path readiness gaps (for serving under `/premium`)

`rsbuild.config.ts` sets no `assetPrefix`; `index.html` uses absolute `/custom-logos/…`, `/manifest.json`, `/preboot.js`; service worker scope `/`; manifests `start_url/scope: "/"`; router has no basename; all fetches use `/api/…`; `public/_redirects` `/* → /index.html`; `vercel.json` rewrite `/(.*) → /index.html`. All must be parameterized by a base path for `/premium` serving (see PLAN.md Phase B).

## 11. Cron/scheduled work

None in source (`vercel.json` has no `crons`). Premium adds a monitor sweep (PLAN.md Phase D).

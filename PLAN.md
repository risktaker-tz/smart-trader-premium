# PLAN — Smart Traders Premium implementation

Source snapshot: SMART-TRADERS-COM @ `2f803fc872ec6b6c7db1c61800f6464cd6f99a4c`. All work happens in this repository only.

## Phase B — Premium scope & brand (UI)

1. Rebrand: `Smart Traders Premium` in `brand.config.json`, `src/utils/site-config.ts`, `index.html` title/OG, Home brand line, PWA manifests, TrackJS app id. Deriv OAuth client id → owner-supplied Premium App ID (`3558zVCzEQFe4ptsXiUHR`) via `APP_ID` env + Supabase app_settings seed.
2. Navigation prune per `NAV_AND_ADMIN_PRUNE_MATRIX.md` (tab filter, hash guard, home cards, drawer cleanup).
3. Trading Lab registry prune to six approved tools; fail-closed fallback; persisted-state sanitization.
4. Remove excluded serverless routes from the bundle call sites; delete dead code (`more-dropdown`).
5. Base-path support: `PREMIUM_BASE_PATH` env → rsbuild `assetPrefix`, router `basename`, SW/manifest scoping, API prefix helper; premium `vercel.json` rewrites so the app natively lives at `/premium/*`.

## Phase C — Membership + Premium Admin

1. New dedicated Supabase project (`udbvdzrjufeiftyzngea`, "Smart Traders Premium"): migration set with `profiles`, `payment_claims`, `payment_verifications`, `access_codes`, `code_redemptions`, `subscription_plans`, `subscriptions`, `trading_permissions`, `deriv_connections`, `bot_sessions`, `session_commands`, `trade_intents`, `broker_contracts`, `trade_settlements`, `ledger_events`, `journal_entries`, `scheduler_checkpoints`, `reconciliation_tasks`, `admin_audit_events`, `security_events`, `system_incidents`. RLS deny-by-default; service-role-only writes; user-scoped SELECT on own rows; `admin` bootstrap row for the existing RPC auth (username `admin`, out-of-band password, `login_active=true`).
2. Serverless `api/premium/*.js`: membership lifecycle (signup status, payment claim, one-time code redeem — CSPRNG, SHA-256 hash-at-rest, expiry, attempt limits, atomic redemption), entitlement resolver (active subscription AND `trading_enabled` AND not expired, checked per request), premium admin actions (approve/reject/extend/suspend/revoke/trading toggle/code issue) with audit rows and role checks, trading session APIs (start/stop/status, positions, sell quote/sell, journal).
3. Client: premium access gate + account/status UI (pending → claim → redeem → approved), Trading Journal page, Active Trades page with early sell, admin Premium pages under `/admin_tz` (and `/adminTZ` alias route per owner path `/premium/adminTZ`).

## Phase D — Trading automation (offline monitor)

1. `api/premium/monitor.js` — cron/external-scheduler sweep endpoint (secret-protected): loads due `bot_sessions`, revalidates entitlements + stop fencing (`generation`, `permission_epoch`), reconciles open contracts to broker-confirmed settlement (exactly-once ledger via unique settlement key), evaluates TP/SL/max trades/max recovery/stop-loss/take-profit/session window/subscription expiry, records intent → proposal → buy for eligible next trade, handles `BUY_OUTCOME_UNKNOWN` (query broker statement/portfolio, suspend when unresolved). Deriv access server-side via REST OTP → authenticated WebSocket (source-proven pattern, `api/competition-sync.js`).
2. Autonomous eligibility: contract duration **≥ 15 minutes** only; strategies requiring continuous live ticks are marked ineligible for offline continuation (honest classification). `< 15 min` keeps the supervised browser flow (existing engines untouched).
3. Server-side Deriv credentials: user supplies a Deriv API token for the chosen account; stored AES-256-GCM encrypted (`PREMIUM_ENCRYPTION_KEY`), never returned to the client; demo/live account ID explicitly bound per connection.
4. Immediate continuation after confirmed settlement (no artificial cooldown), best-effort timing documented; duplicate-purchase prevention via unique active-intent constraint + intent-before-buy + fencing.

## Phase E — Tests, verification, deployment

1. Unit/integration tests: code hashing/redemption/attempt limits, subscription UTC math (weeks/months/years), entitlement resolver, monitor state machine against a mocked broker adapter, prune guards.
2. `npm ci → tsc → jest (targeted) → build` green.
3. Vercel: new project `smart-trader-premium` linked to this repo, auto-deploy on `main`, env vars set securely (no secrets in git), deployment verified via API + HTTP smoke tests.
4. Domain: prepare (not apply) the `/premium` path-routing change — requires owner approval + valid Cloudflare API token (provided token invalid) or an owner-approved root-project rewrite alternative; see APPROVAL_REQUESTS.md.
5. Real-money trading stays OFF (`PRODUCTION_TRADING_ENABLED=false`); demo-only until separately approved.

# AUTHORIZATION_AND_SECURITY_AUDIT

**Scope:** the two-layer access model, the independent trading permission, Range Trader server enforcement, secret handling. Evidence gathered this run against the live systems.

## Layer 1 — Premium membership (verified in code + live)

- Email signup → payment claim (`claim.js`) → admin-issued one-time code (`redeem.js`) → admin approval → subscription window. Codes are single-use, hashed, attempt-limited (0001/0003 migrations + `redeem.js`).
- `fn_has_active_subscription(p_user_id)` is re-evaluated **server-side on every protected request** — never from the client. Verified: the Range API returns `403 Premium access required` without it (test S17 covers expiry-while-offline).
- Expired/invalid accounts are rejected even with a valid JWT (RPC gate precedes all operations).

## Layer 2 — Deriv OAuth (verified pattern)

- Separate Premium Deriv app id (`APP_ID` env); OAuth callback path `/premium/callback` (final domain per the brief; current redirect registered for the bootstrap host).
- Broker login ≠ membership; membership ≠ broker login — enforced by requiring BOTH gates plus a per-user `deriv_connections` row (`status='active'`, ownership `.eq('user_id')`).
- Deriv tokens at rest: AES-256-GCM (`_prem.encryptSecret`/`decryptSecret`; worker twin `worker/src/crypto.ts`). Tokens never returned to clients; never logged.
- No refresh tokens (Deriv third-party OAuth): when a token dies, `deriv_token_valid=false` → risk gate `DERIV_TOKEN` blocks buys; reconciliation of already-accepted contracts continues (S14/S17).

## Independent trading permission

- `fn_is_trading_enabled` (admin-toggled, separate from subscription) checked on every buy/recovery request and relevant sell operations; `trading_permissions.revocation_epoch` fences sessions.
- Admin kill switch bumps generation — in-flight orders re-check generation immediately before dispatch (STALE_GENERATION gate).
- Live accounts: **fail closed** — Range API requires `PRODUCTION_TRADING_ENABLED=true` (owner approval flag, unset in production) before any live-account start. Practice runs freely.

## Range Trader server enforcement (new)

- Every purchase: `evaluateRisk` over server-derived snapshots — MEMBERSHIP, TRADING_DISABLED, GLOBAL_PAUSE, DERIV_TOKEN, AUTONOMOUS_OFF, MIN/MAX/LAYER_STAKE, MAX_EXPOSURE (aggregate across open contracts on the account), INSUFFICIENT_FUNDS, MAX_DAILY_LOSS, MAX_TRADES, TAKE_PROFIT, STOP_LOSS, SESSION/TRADING_DEADLINE, ACCOUNT_MISMATCH, STALE_GENERATION. Fail-closed: any unknown blocks.
- Exactly-once: intent unique `(session, layer, boundary, slot)`; settlement unique `(broker_contract, loginid)`; partial-unique pending event dedupe.
- RLS: `range_*` tables owned per user via `range_sessions.user_id`; journal DELETE is the only user mutation granted besides SELECT.

## Secrets handling (this run)

- No secrets printed or committed. Working files (`work/supabase_keys.json`, `vercel_secrets.json`) live outside the repo. Repository grep for token-like literals in the new code: clean — worker secrets are referenced by name only (`wrangler secret put`).
- GitHub/Vercel/Supabase credentials used via env/file reads; Cloudflare: **no token present in the workspace** — nothing was assumed or invented.

## Known gaps to close before paid public launch

1. Rate limiting on the worker path (DO/KV counter) once all actions port.
2. CSRF posture for cookie-based admin sessions on the worker path (same as current Vercel implementation).
3. Cloudflare WAF/Bot rules review at zone activation (protects both origins).
4. Vercel reverse-proxy guidance for the root behind Cloudflare (Verified Proxy Lite compatibility check) — listed in the rollback runbook.

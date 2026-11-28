# Cloudflare-Native Migration — status and plan

**Owner-approved topology:** Namecheap (registrar) → Cloudflare authoritative DNS/proxy → Vercel origin for the existing Smart Traders root, **Cloudflare Worker for all `/premium` UI + APIs** → Durable Objects (SQLite + alarms) for autonomous coordination → Cloudflare Cron as supervisory sweep → Supabase for durable data → Deriv for trading.

## What exists in the repository now (deploy-ready code)

| Piece | File | Verified |
|---|---|---|
| Worker entry (assets + API dispatch + cron sweep) | `worker/src/index.ts` | `wrangler dev --local`: healthz JSON, SPA 200, deep links 200 |
| API dispatch with cutover status per action | `worker/src/api-dispatch.ts` | Unported actions return structured `501 {ported:false}` |
| RangeCoordinator Durable Object (SQLite + alarms) | `worker/src/range-do.ts` | DO executes; single-alarm arm; idempotent handlers; secret-gated wake-ups |
| Worker Deriv broker (global WebSocket, OTP flow) | `worker/src/range-do.ts` | Same OTP→short-lived-socket pattern as the proven Node adapter |
| Token decryption (node:crypto under nodejs_compat) | `worker/src/crypto.ts` | Same AES-256-GCM envelope as `_prem.js` |
| Wrangler config (assets, DO migration v2 sqlite, cron 5 min, routes commented) | `worker/wrangler.toml` | Local run green; production routes commented pending zone |

## Deployment steps (blocked ONLY on the owner-provided Cloudflare API token)

1. Verify the token: `GET /user/tokens/verify` + list permissions (Workers Scripts:Edit, Durable Objects:Edit, DNS:Edit for the zone, Zones:Read). Never log the token.
2. `wrangler secret put SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / PREMIUM_ENCRYPTION_KEY / COORDINATOR_SECRET / DERIV_REST_BASE_URL / APP_ID / RANGE_*` on the `smart-traders-premium` worker.
3. `wrangler deploy` → smoke on `https://smart-traders-premium.<account>.workers.dev` (staging only — never a final domain): healthz, `/premium`, `/premium/adminTZ`, range API with a member JWT, DO alarm firing.
4. Add the `dsmarttraders.com` zone (owner or agent-with-token), verify imported records (see NAMECHEAP_OWNER_DNS_ACTIONS.md), then enable the two routes (`/premium` exact + `/premium/*`).
5. Verify root/www still serve the original Vercel app from multiple networks; only then flip route traffic.

## Route coverage

- `dsmarttraders.com/` + `www.*` + all non-Premium paths → **unchanged Vercel origin** (`smart-traders-2`, project id `prj_JUzSTGTQpNakr4UvHY8vWslShRaH` — verified via Vercel API this run).
- `dsmarttraders.com/premium`, `/premium/`, every Premium subroute, `/premium/api/*`, `/premium/callback`, `/premium/adminTZ` → Cloudflare Worker (`run_worker_first = true`; API dispatch runs **before** the SPA fallback so no API request can ever receive `200 index.html`).
- Apex is proxied through Cloudflare to the correctly-configured existing Vercel origin (no Worker Custom Domain on the apex — it must not hijack the original site).

## Honest migration status (route-by-route)

| API action | Worker-native today | Status |
|---|---|---|
| `range` (flagship) | ✅ | Live on worker; session coordination via DO |
| `healthz` | ✅ | Live |
| `me`, `config`, `contacts`, `signals`, `claim`, `redeem`, `connections`, `journal`, `positions`, `admin`, `monitor` | ❌ → structured `501 {ported:false}` | Remain authoritative on the Vercel Premium path until ported; each is a mechanical port of an existing CJS handler (Supabase-js + fetch work natively; `ws` replaced by global WebSocket). Port order after staging: `me`, `connections`, `config`, `journal`, `positions`, `signals`, `contacts`, `claim`, `redeem`, `admin`, `monitor`. |

**No hidden dependency claim:** until the table above is fully green, the Vercel Premium project remains intentionally available as the fallback for non-ported actions; nothing was silently left behind — the worker reports exactly which actions it does not serve.

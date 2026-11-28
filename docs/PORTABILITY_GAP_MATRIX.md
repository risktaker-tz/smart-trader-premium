# PORTABILITY_GAP_MATRIX — Vercel Premium → Cloudflare Workers

**Baseline inventory (verified this run):** single serverless dispatcher `api/premium/[action].js` → 12 CJS handlers under `api/_premium_handlers/` + shared helpers `_prem.js`/`_security.js`/`_deriv.js`; one cron (`/api/premium/monitor`, daily 06:00 UTC) plus the client-pump path; static SPA under `dist/` with `/premium` rewrites (vercel.json).

## GAP matrix

| Capability | Vercel implementation | Worker equivalent | Gap | Plan |
|---|---|---|---|---|
| Static SPA serving | `dist/` + vercel.json rewrites | `[assets]` binding, `run_worker_first=true`, SPA fallback | ✅ closed (verified locally) | — |
| API dispatch | `api/premium/[action].js` | `worker/src/api-dispatch.ts` | ✅ contract mirrored | — |
| Range Trader (flagship) | `range.js` + compiled `api/_range_core/*` | DO coordinator + native dispatch | ✅ closed (same pure engine) | — |
| Auth/JWT → identity | `_prem.getUserFromRequest` (supabase-js `auth.getUser`) | supabase-js works on Workers (fetch-based) | ✅ compatible | port with each action |
| Token decrypt | `_prem.decryptSecret` (node:crypto AES-256-GCM) | `worker/src/crypto.ts` (nodejs_compat) | ✅ closed | — |
| Deriv transport | `_deriv.js` using `ws` (Node TCP) | global WebSocket + OTP REST | ✅ pattern proven | used by DO broker |
| `me`, `connections`, `config` | CJS handlers | — | ⏳ open | mechanical port, no runtime blockers |
| `journal`, `positions` | CJS handlers | — | ⏳ open | same |
| `signals`, `contacts` | CJS handlers | — | ⏳ open | same |
| `claim`, `redeem` | CJS handlers | — | ⏳ open | same |
| `admin` | CJS handler (RPC whitelist) | — | ⏳ open | same |
| `monitor` cron | Vercel cron → `/api/premium/monitor` | Worker Cron Trigger (*/5 supervisory) + DO alarms | ✅ architecture replaced | verify post-deploy |
| Session-owned wakeups | client-pump + daily cron (imprecise) | **DO alarms (single armed alarm, earliest event)** | ✅ closed — this is the core upgrade | — |
| Secrets | Vercel env vars | `wrangler secret put` | ⏳ run at deploy | documented in migration doc |
| Rate limiting | `_security.consumeRateLimit` (in-memory per lambda) | DO- or KV-backed counter | ⏳ open | port with actions; DO storage keyed per session |
| Headers (nosniff, no-store) | vercel.json headers | set per-response in dispatch | ✅ closed | — |
| OAuth callback `/premium/callback` | SPA route + API | SPA fallback serves; token exchange via `me/connections` | ⏳ verify on staging | after deploy |

## Inherited runtime constraints (measured/quoted, not invented)

- Workers Free: 100k requests/day, 10 ms CPU per invocation (bundlers pin actual CPU at deploy), DO Free: 100k requests/day + 13k GB-s/day + storage limits. SQLite-backed DOs are supported on Free. The app's design (event queue + single alarm + short-lived sockets) is built for these limits, but sustained multi-user live trading on Free is NOT guaranteed — see CAPACITY_AND_COST_MODEL.md.
- Node APIs used by handlers (`ws`, `Buffer`, `crypto`) are covered by `nodejs_compat` + the global-WebSocket swap; no Vercel-specific env (e.g. `VERCEL_URL`) is referenced anywhere in the premium handler chain (grep-verified).

## Conversion plan for remaining actions

One action per PR-sized commit: copy handler, replace `ws` usage (none outside `_deriv.js`), keep `_prem.js` helpers (already portable: supabase-js + fetch + node:crypto), add route to dispatch, flip `ported: true`, run the authenticated smoke on staging, then cutover. No framework rewrite is required anywhere — the codebase is already a portable CJS+pure-TS architecture.

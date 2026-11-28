# FINAL_PRODUCTION_ACCEPTANCE

**Run date:** 2026-11-28 · **Repo:** `risktaker-tz/smart-trader-premium` @ `d7b8b82` (Range Trader) / `dd73394` baseline · **Deploys:** `dpl_8x2D77xUhP19LG6Z4iUthgL48EAT`, `dpl_E2UeATwxMxZCEN6sHbz9b7WZgYNv` (both production-READY on the current Premium host)

## Delivered this run (verified, not claimed)

| Item | Evidence |
|---|---|
| Premium Range Trader (flagship): engine + API + UI + migration | 36/36 matrix tests; `dpl_8x2D77x…` live; authenticated API smoke with a real member JWT |
| Exact 6-card layout, nav after Trading Lab, Home shortcut | `src/pages/range-trader/index.tsx`, `navigation-tabs.ts`, `home.tsx` (build green) |
| Force Sync policy exactly per brief | planner tests: 4m40s→40s→4m; 2h07m25s→25s→127m; skip-below-1-unit; latency refusal |
| Layering, unified manager, sells, STOP semantics | S7/S11/S12/S13/S14 green |
| Journal persistence + explicit deletion only | S19 + `journal_delete` op + RLS |
| Cloudflare-native worker + DO coordinator | `wrangler dev --local`: healthz, SPA, deep links, DO run, secret gate — all verified locally |
| Cloudflare deploy + DNS cutover | **BLOCKED — see owner actions** |
| dsmarttraders.com/premium serving | **BLOCKED on the same owner actions** |

## Owner actions required (the only genuine stop points)

1. **Cloudflare API token** — none was found in the workspace or uploads; the previous brief's "new token" was never attached. Provide a token with: Workers Scripts Edit, Durable Objects Edit, Zone Edit (for dsmarttraders.com), Zones Read. I verify via `/user/tokens/verify` (never printed), deploy the worker to `*.workers.dev` staging, then prepare the zone.
2. **Apply `supabase/migrations/premium/0006_range_trader.sql`** in the Premium Supabase SQL editor (same process as 0001–0005; documented in SUPABASE_SETUP_BABY_STEPS.md style). Until applied, the Range API answers with the exact instruction (`503 … run 0006_range_trader.sql`).
3. **Namecheap delegation** — after the zone exists, per NAMECHEAP_OWNER_DNS_ACTIONS.md (real nameservers to be filled from Cloudflare's response).
4. **Live-money authorization** — practice trading is fully wired; live accounts fail closed (`PRODUCTION_TRADING_ENABLED` unset). Any live test requires your explicit, capped approval.

## Launch checklist status (MASTER BRIEF §21)

- [x] Range Trader nav entry + Home shortcut; Guides & Journal shortcuts (pre-existing, preserved)
- [x] Card sequence: settings penultimate, journal last
- [x] All 27 presets; dynamic Deriv qualification (server-side gate; UI reflects)
- [x] Boundary-due-now executes immediately; 3-min watcher never forces delay (S1/S3)
- [x] Force Sync exact policy incl. skip/refuse paths (S4–S6)
- [x] Independent layers + aggregate risk (S7/S10)
- [x] Sell One/Selected/All + no auto-replacement (S11–S13)
- [x] Stop Bot blocks buys; open contracts traceable (S14/S16)
- [x] Watchers event-driven, idle when done (S16)
- [x] Journal durable, deletion explicit (S19)
- [x] Practice+Live separation; no live money spent (S20 + PRODUCTION_TRADING_ENABLED gate)
- [x] Two-layer access + trading permission server-enforced (re-derived per request)
- [x] Live Signals (17/17 admin + 14/14 member previously verified) untouched; contacts/marketing/admin intact
- [ ] Full Premium frontend+API on Cloudflare — **code ready, deploy blocked on token** (route-by-route status in PORTABILITY_GAP_MATRIX.md)
- [ ] `dsmarttraders.com/premium` live — **blocked on zone + delegation**
- [ ] 37 inherited over-under engine-spec failures — classified, separate work stream (TEST_AND_FAILURE_MATRIX.md)

## Honest limitations

1. Scheduling precision is an SLO, not a guarantee: tolerances are configurable defaults until Practice measurements tune them (RANGE_TRADER_TIMING_EVIDENCE.md).
2. Vercel-hosted Premium remains the fallback origin for non-ported actions until the worker port completes — no hidden dependency; the worker reports its unported actions.
3. Free-tier quotas are not an SLA; the capacity model flags where paid capacity becomes necessary (CAPACITY_AND_COST_MODEL.md).
4. Deriv does not guarantee candle-boundary expiry; drift is measured and displayed, and off-grid proposals are refused.

## No-hidden-dependencies proof

- Grep-verified: no `VERCEL_URL`/Vercel-specific env in the handler chain; `ws` is the only Node-only dependency and is already replaced in the worker path.
- Original repo/domain/database untouched: SMART-TRADERS-COM never cloned/written; `smart-traders-2` only read via API; original Supabase (root) never contacted — Premium DB only, counts-only queries without PII.

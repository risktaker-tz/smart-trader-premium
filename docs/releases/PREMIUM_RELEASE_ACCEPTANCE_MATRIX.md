# PREMIUM_RELEASE_ACCEPTANCE_MATRIX.md — production evidence (2026-11-28)

Deployment: production READY, project `smart-trader-premium`, HEAD `ccf4cac` (+ UX/docs commits pushed after).

## A. Canonical URL & routing

| Check | Result |
|---|---|
| Root site unaffected | `https://dsmarttraders.com` → 200 (original app) · `www` → 200 |
| `dsmarttraders.com/premium` | **Blocked by decision gate** — serves original SPA today; requires owner Decision 1 (one-rewrite option documented, rollback ≤1 min) |
| Premium origin live | `https://smart-trader-premium.vercel.app/premium` → 200 |

## B. Layer 1 (public) — verified in real browser (desktop 1440 + mobile 375)

| Check | Result |
|---|---|
| Scroll unlock | body `overflow-y:auto`; max scroll reached on both widths (658 / 1269) |
| Premium theme | Playfair display type, navy glass system, gold accents, glowing rounded logo (screenshots 11–15) |
| Nav | Home · Premium Services · How It Works · Contact · Member Login; drawer <860px; aria-current; 44px targets |
| Footer | Terms / Privacy pages live with real content + risk notice |
| Services | Live Signals section shipped (follow-not-trade, windows, labeled performance) |
| Apply | Real registration flow unchanged; status list works |

## C. Layer 2 (member) — member-bound E2E **14/14 PASS** against production (evidence/e2e_member_signals_flow.txt)

| Check | Result |
|---|---|
| Member identity | Real Supabase account via production auth (`e2e.member@dsmarttraders.com`, password-grant JWT) |
| Two-layer gate proof | Suspended member → signals API **403** even with valid JWT; approve_user + plan-attached approval → **200** |
| Subscription | fn_approve_user with 1-Month plan created an active subscription (verified expiry +1 month) |
| Live tab | Live probe signal visible; DTO keys exactly the safe set (no created_by/payload/deleted_at/change_reason/user_id) |
| Follow/unfollow | POST follow → mine-tab lists it → detail (revisions, attempts, risk-guidance note) → unfollow |
| Reference outcomes | Publisher attempt visible only with the editorial label + outcome_source |
| Signals tab in member nav | `LIVE_SIGNALS` registry + whitelist + tab pane; build green |
| Defect found & fixed by this E2E | signals POST missing `readJsonBody` import (500 on follow) — fixed, deployed, re-verified |
| Test account note | `e2e.member@dsmarttraders.com` remains approved+subscribed (expires 2026-12-28) for future E2E; owner may disable it in the admin console |

## D. Live Signals backend — production E2E 17/17 PASS (evidence/e2e_signals_lifecycle.txt)

Draft→scheduled→live→revised→revoked→soft-delete; 409 on stale writes and on commands against revoked signals; invalid market/duration/time-range/extreme-recovery rejected; performance labeled with explicit denominator (win_rate 0.5 @ 1W/1L/1V); soft-delete retains evidence; server-clock expiry sweep materializes despite missed scheduler. Cleanup: probe signals soft-deleted; console KPIs show zero active.

## E. Admin Control Center — verified in browser session

Login → Command Center (trading frozen/enabled toggles intact) → **Live Signals console renders (KPIs + table)** → Contact Channels intact. All commands audited.

## F. Engine specs (inherited 39)

49/49 fixed across matches-tool, hybrid, rise-fall-boom-crash, layout/nav suites. Remaining 37 = one suite of stale string assertions vs the rewritten OUA signal machine — documented in ENGINE_SPEC_RECONCILIATION.md as implemented-but-unverified; no silent rewrite.

## G. Security posture

Migration 0005 RLS deny-all; service-role API only; server-time status everywhere; optimistic concurrency; audited admin commands; no secrets in repo; tokens verified via provider endpoints only.

## Readiness

| Area | Status |
|---|---|
| Premium origin (app + API + signals) | **Ready** |
| Canonical domain | **Ready pending owner Decision 1** |
| Member-bound browser E2E | Needs one approved member credential |
| OUA spec rewrite (37 tests) | Scheduled follow-up |

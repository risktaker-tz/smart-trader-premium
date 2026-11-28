# ROLLBACK_AND_INCIDENT_RESPONSE.md — Premium (2026-11-28)

## Deployments

- Premium app: Vercel project `smart-trader-premium`, production from GitHub `main`. Rollback: Vercel dashboard → Deployments → previous READY deployment → **Promote to Production** (or `vercel rollback`). No DB rollback needed for code-only deploys.
- Feature branch `feat/live-signals` retained for reference; merged via `ccf4cac`.

## Database (Supabase Premium)

- All changes this release are **additive**: migration `0005_live_signals.sql` creates six new tables only. No existing table was altered or dropped.
- Full reverse script is included in the migration file as a comment (`DROP TABLE … signals CASCADE` set). Apply via the same execution path only if a signals rollback is required — dropping loses signal history/evidence by design.
- Verification after any DB action: `select table_name from information_schema.tables where table_schema='public' order by 1;` → expect 34 tables (28 + 6).

## Live Signals incident runbook

| Symptom | Immediate action |
|---|---|
| Bad signal published | Admin console → **Pause** (removes from actionable feed) or **Revoke** (final, stops everything server-side; history preserved) |
| Wrong content | **Edit** → new revision (old revision immutable); or Revoke + recreate |
| Scheduler down / signals stuck | Console **Reconcile expiry** — server-clock sweep materializes expiry; reads are safe regardless (effective status computed per request) |
| Suspicious member activity | Command Center → freeze purchases / disable trading (unchanged controls); signals are advisory and cannot place orders |
| Data concern on a member row | `signal_attempts` rows are per-user; revoke the signal if needed — evidence is retained for audit |

## Signals are advisory by construction

Nothing in the signals path calls Deriv `buy`. A compromised or buggy signals component cannot move money; worst case is wrong advice, which revoke/pause removes from all surfaces immediately.

## Escalation references

- CURRENT_STATE_AUDIT.md — verified topology & credentials status (never contains secrets).
- OWNER_ACTIONS_DOMAIN_CUTOVER.md — the only pending owner decisions (canonical URL rewrite; optional CF DNS).
- LIVE_SIGNALS_STATE_MACHINE.md — exact transition guards and 409 conditions.

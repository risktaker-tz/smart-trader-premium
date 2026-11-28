# RISK REGISTER & GAP MATRIX — Smart Traders Premium

## Risks

| ID | Risk | Severity | Mitigation | Residual |
|---|---|---|---|---|
| R01 | Deriv OAuth has no refresh tokens; offline sessions can lose authorization | High | Autonomous mode uses per-user API tokens (PAT) stored encrypted; auth failure ⇒ no new buys, open contracts still reconciled; re-auth surfaced in UI | Token expiry mid-session suspends bot honestly |
| R02 | Vercel Hobby cron = daily only; minute-level sweeps need external scheduler | High | Monitor endpoint is secret-protected and sweep-based; free external scheduler (e.g., cron-job.org) documented; admission control on backlog | Sweep interval > 1 min delays re-entry (documented, never silent) |
| R03 | Buy response lost ⇒ unknown outcome / duplicate purchase | High | Intent-before-buy, unique active-intent constraint, UNKNOWN state blocks new buys, broker statement/portfolio reconciliation, suspend if unresolved | Broker-level exactly-once impossible without broker idempotency |
| R04 | Stop/permission races (stale alarms, double stops) | High | Monotonic `generation` + `permission_epoch` fencing checked at every buy; manual stop precedence | — |
| R05 | Free-tier capacity (Vercel functions, Supabase pause ~7d inactivity) | Medium | Admission control, quota counters, incident rows; capacity formulas documented in plan | Not a 24/7 SLA; flagged to owner |
| R06 | Sub-path serving regressions (assets, SW, OAuth callback) | Medium | Base-path parameterization + premium-specific vercel.json rewrites + smoke tests at `/premium/`, `/premium/adminTZ`, refresh paths | Cloudflare proxy caveats (Vercel reverse-proxy guidance) |
| R07 | Payment fraud (fake claims, code brute-force) | Medium | Claims never self-approve; codes CSPRNG + hashed + expiry + attempt limits + atomic redemption; rate limits on endpoints | Owner review still required for money truth |
| R08 | Secrets leakage (repo/logs/client) | High | No secrets committed (scan in CI); server-only env; tokens AES-256-GCM encrypted at rest; masked responses | Sandbox egress blocks R2 endpoint (verification pending) |
| R09 | Excluded features resurface via stale state or hidden routes | Medium | Registry/tab filters + fail-closed fallbacks + persisted-state sanitization + tests | Deep code deletion deferred (unreachable, guarded) |
| R10 | Original production (root site) regression | Critical | Zero changes to `SMART-TRADERS-COM` repo or `smart-traders-2` project; routing change staged behind approval AR-1 | — |

## Gaps that remain after this engagement (honest list)

1. Cloudflare Workers/DO architecture from the blueprint was **not** deployable: the Cloudflare API token is invalid and R2 endpoint is unreachable from the sandbox. The autonomous core was implemented provider-neutral (Supabase state + Vercel serverless sweep), which satisfies the user's mandatory Vercel deployment instruction; the DO port remains optional future work if a valid Cloudflare token is supplied.
2. Load benchmarks (N=10…1000 sessions) not run — free-tier quotas make owner-scale deployment a business decision; formulas + admission control provided.
3. MFA for admin not implemented (documented recommendation).
4. Penetration test / external audit not performed (static security review + RLS + rate limits done).
5. Live-money release gate intentionally not passed (demo-only).

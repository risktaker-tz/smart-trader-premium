# CAPACITY_AND_COST_MODEL — Cloudflare Workers Free plan

**Honesty rule (MASTER BRIEF §14):** free-tier quotas are NOT an SLA. This document models the measured architecture against published Free limits; sustained paid live-money trading on Free must not be marketed.

## Per-session workload model (from the implemented design)

The scheduler is event-driven: per session, ONE Durable Object holds one armed alarm for the earliest durable event. For a session with L layers on a G-second grid with C open contracts:

| Component | Rate per session |
|---|---|
| DO invocations (alarm wakes) | ≈ 2–4 per grid interval (prepare_entry optional, entry_due, settlement reconcile + 1 poll) |
| Worker fetch invocations | client heartbeats + cron sweep share — amortized |
| Supabase writes | ≈ 3–6 per trade cycle (intent, intent update, contract, settlement, journal, session tick) |
| Deriv calls | ≈ 3–5 per trade cycle (requalify symbols+contracts, proposal, buy, open-contract reconciles) |

## Model at candidate scales (15M grid, 2 layers, single session per user)

| Users × sessions | DO requests/day | DO duration (worst case) | Supabase rows/day | Deriv calls/day | Free-plan verdict |
|---|---|---|---|---|---|
| 10 × 1 | ≈ 800–1,600 | minutes — objects hibernate between alarms | ≈ 6–12k | ≈ 3–5k | Comfortable |
| 50 × 1 | ≈ 4–8k | minutes | ≈ 30–60k | ≈ 15–25k | Comfortable |
| 100 × 1 | ≈ 8–16k | minutes | ≈ 60–120k | ≈ 30–50k | Within DO Free (100k/day); watch Supabase compute |
| 500 × 1 | ≈ 40–80k | minutes | ≈ 300–600k | ≈ 150–250k | DO near limit; Worker requests near 100k/day; **upgrade conversation required** |

Multi-hour/1D grids and multi-layer sessions scale linearly downward (fewer boundaries per day = fewer wakes). The dominant risk is not CPU but **quota rejection** — the Free plan fails requests past quotas rather than degrading.

## Cost gates and backpressure (implemented)

1. Quota alarms: cron sweep is bounded (`limit=100` sessions per run); DO processing is idempotent so repeated sweeps are safe.
2. Fail-closed risk gates stop purchases on entitlement/funding loss — no runaway buying when quotas degrade.
3. No long-lived sockets: DOs hibernate between alarms; duration stays in the minutes range per day per session.
4. Global admin switch (`premium_global_new_buys_enabled`) is a hard off-switch across all layers.

## What is NOT yet measured (and when it will be)

- Real DO alarm invocation delay (needs the Cloudflare deploy → staging).
- Real p50/p95/p99 drift under Deriv practice (needs migration 0006 + a practice connection).
- Concurrent-sell burst behavior at scale (needs ≥5 practice sessions running).

**Projection if paid capacity becomes necessary:** Workers Paid ($5/mo minimum) lifts the 100k/day and CPU limits; DO usage-based pricing applies. A written estimate will be presented for approval BEFORE any upgrade — no silent plan changes.

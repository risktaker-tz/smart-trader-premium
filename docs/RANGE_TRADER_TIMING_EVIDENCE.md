# Premium Range Trader — Timing Evidence

**Commit:** `d7b8b82` (verification-matrix run) · **Raw measurements:** `docs/range-trader-timing-evidence-raw.json` (written by `src/lib/range-trader/__tests__/engine-matrix.spec.ts` afterAll)

## What is measured vs what is configured

| Quantity | Status |
|---|---|
| Grid boundary math (15M…1D, UTC epoch anchor) | **Verified deterministic** — 12 grid assertions green |
| Intended boundary vs submitted vs broker-accepted purchase time | **Instrumented** — recorded per purchase in `ProcessedEventResult.measured` |
| Broker expiry drift vs targeted boundary | **Measured** — MockBroker injects 800 ms; engine records `expiry_drift_ms`; Deriv path records real drift once trading starts |
| On-boundary tolerance (`RANGE_BOUNDARY_TOLERANCE_MS`, default 2000) | **Config, not constant** — production must be tuned from live `time`-endpoint offset measurements; currently an engineering default, disclosed as such |
| Execution latency budget (`RANGE_EXECUTION_LATENCY_MS`, default 700) | Same — tuned after first Practice purchases |
| Alarm/invocation delay | Not yet measurable — the DO alarm path activates after the Cloudflare deploy; the cron+client-pump path on Vercel is deliberately NOT claimed as a precision scheduler |

## Verification-matrix results (36/36 green)

| # | Scenario | Result |
|---|---|---|
| 1 | Start exactly at a 15M boundary → immediate purchase once, replay-safe | ✅ (measured: planned 36000000 → submitted 36000000 → broker 36000100) |
| 2 | Start ~2 s before boundary → schedules the upcoming boundary | ✅ |
| 3 | Start 12 min before → optional prepare only; executes at boundary | ✅ |
| 4 | Force Sync 4m40s → wait 40s → exact 4-minute bridge → full grid resumes at next boundary | ✅ (bridge expiry drift 800 ms measured) |
| 5 | Force Sync 59s, minute-only support → skip, next full boundary | ✅ |
| 6 | Force Sync 2h07m25s → exact 127m after 25 s wait (23H grid) | ✅ |
| 6b | Larger-unit encoding with longer wait still lands on the boundary; no fitting unit → explicit refusal | ✅ |
| 7 | Force Sync while another layer runs → only the specified leg changes; open-contract legs refuse to bridge | ✅ |
| 8 | 30M/45M/1H/23H/1D anchors (continuous grid, no hourly reset) | ✅ |
| 9 | Account/market changes → prior open trades visible, no cross-account leakage | ✅ |
| 10 | Two layers same+different market → aggregate exposure gate fires across layers | ✅ |
| 11 | Sell one layer mid-duration → only that leg sold/suppressed; other continues | ✅ |
| 12 | Sell Selected with non-sellable → partial outcomes reported accurately | ✅ |
| 13 | Sell All while contracts settle concurrently → exactly one settlement each, no auto-replacement | ✅ |
| 14 | STOP during buy-unknown / after logout → no unauthorized new trades; reconcile continues | ✅ |
| 15 | Late settlement → next eligible boundary, never off-grid chase | ✅ |
| 16 | Session finished → zero pending events (no pointless watchers) | ✅ |
| 17 | Subscription/token expiry while offline → buys blocked (MEMBERSHIP), settlement ledger continues | ✅ |
| 18 | Balance/exposure depletion → fail closed (INSUFFICIENT_FUNDS), no Martingale | ✅ |
| 19 | Journal persists across restart; deletion only explicit | ✅ |
| 20 | Practice/Live separation → account mismatch fails closed (ACCOUNT_MISMATCH) | ✅ |

## Practice-account measurement plan (pending owner actions)

Once (a) migration `0006_range_trader.sql` is applied and (b) a member connects a **Practice** Deriv account, the first live measurements to record here are:

1. `serverTimeMs()` offset distribution (p50/p95/p99 over 24 h) → tune `RANGE_BOUNDARY_TOLERANCE_MS`.
2. Proposal→buy→`proposal_open_contract` purchase-time delta → tune `RANGE_EXECUTION_LATENCY_MS`.
3. Broker expiry vs targeted boundary drift per market/family (the matrix in §3 of the architecture doc).
4. DO alarm invocation delay vs `due_utc` (after Cloudflare deploy).

**No claim is made that Deriv guarantees candle-boundary expiry.** Actual expiry offsets are recorded per contract and shown in the journal; entries whose proposal expiry misses the target boundary beyond tolerance are blocked, not bought.

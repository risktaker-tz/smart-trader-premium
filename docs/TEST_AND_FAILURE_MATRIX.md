# TEST_AND_FAILURE_MATRIX

## Baseline (inherited, measured at this run's start — commit `dd73394` state, BEFORE any Range Trader change)

```
Test Suites: 1 failed, 162 passed, 163 total
Tests:       37 failed, 2604 passed, 2641 total   (jest, 331 s)
```

## Classification of the 37 failures (MASTER BRIEF §19.1)

All 37 failures sit in **one suite**: `src/pages/digit-trading-lab/__tests__/over-under-automation-engine.spec.ts` ("Mounted Automation with a mock broker" block), e.g.:

- "backs off a throttled bootstrap and discovers it later…"
- "blocks Back-to-Back purchases when the actual prediction drops below the minimum"
- "does not replay an equality observed before START"
- "drains overlapping Fast contracts before accepting an entry…"
- "honors Back-to-Back without a new signal…"

**Classification: inherited engine-spec failures in the Over/Under Automation tool (one of the six retained Trading Lab tools).** They predate this run (present before any Range Trader commit) and are unrelated to the files touched this run (marketing skin, `src/lib/range-trader/*`, `worker/*`, `api/_premium_handlers/range.js`, migration 0006, nav/home constants).

**Disposition:** NOT marked green, not skipped, not deleted. They are a separate, scoped work stream: re-derive each expectation against the current engine behavior, fix real regressions in `over-under-automation-engine.ts`, or update stale specs where the product requirement changed — with the owner-visible diff. Estimated as its own session because each test drives a mock broker through a full entry cycle.

**No new failures introduced:** the Range Trader core suite passes 36/36; the full suite failure count is unchanged (37) after the Range Trader + worker commits.

## New Range Trader tests (this run)

| Suite | Tests | Result |
|---|---|---|
| `src/lib/range-trader/__tests__/grid-and-force-sync.spec.ts` | 12 | ✅ all green |
| `src/lib/range-trader/__tests__/engine-matrix.spec.ts` | 24 | ✅ all green |

Covering MASTER BRIEF §9 scenarios 1–20 (see RANGE_TRADER_TIMING_EVIDENCE.md for the mapping table) with fake clocks, injectable broker drift/latency/lost-response injection, and an in-memory store implementing the same contract as Supabase/Durable-Object storage.

## Outage/timeout/concurrent evidence captured

- Buy response lost → `BUY_OUTCOME_UNKNOWN` → portfolio match → confirmed or treated as not-executed; dependent buys blocked meanwhile (S14).
- Late broker settlement (injectable `delayedSettleMs`) → bounded re-poll → next eligible boundary decision (S15).
- Concurrent sell + settlement → exactly one settlement per broker contract, no auto-replacement (S13).
- STOP during unknown-buy → no unauthorized new trades; reconcile continues (S14).
- Session completion → zero pending events (S16).

## E2E executed against production this run

- Authenticated Range API smoke with a fresh service-created member (`range-e2e-…@smarttraders.example`): GET sessions → honest `503 schema not migrated` until 0006 is applied; POST pump → `200 {processed:[]}`.
- Unauthenticated: 401 on protected ops.
- Deployment chain: `dpl_8x2D77xUhP19LG6Z4iUthgL48EAT` (Range Trader UI/API), `dpl_E2UeATwxMxZCEN6sHbz9b7WZgYNv` (range.js 503 fix) — both production-READY.

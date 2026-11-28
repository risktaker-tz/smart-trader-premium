# Premium Range Trader — Architecture

**Status:** implemented, deployed to the current Premium host, 36/36 verification-matrix tests green.
**Source of truth:** `src/lib/range-trader/` (pure TypeScript, framework-portable). The Vercel serverless path and the Cloudflare Durable Object path both import the **same** engine — there is no forked state machine.

## 1. Module layout

| File | Responsibility |
|---|---|
| `types.ts` | Session/layer/event/intent/contract/settlement/journal types, normalized states, grid presets (15M…23H, 1D) |
| `clock.ts` | `Clock` interface, `SystemClock`/`FakeClock`, UTC-epoch grid math (`nextBoundaryMs`, `boundaryAfterMs`, `isBoundaryDue`, `boundaryId`) |
| `force-sync.ts` | Bridge planner (owner-approved rounding policy), latency feasibility gate |
| `events.ts` | Durable event model, min-heap, dedupe keys (`layer:kind:boundary`), 3-minute prepare horizon constant |
| `risk.ts` | Pure risk gates (fail-closed) + per-leg recovery stake calculation |
| `broker.ts` | `Broker` interface + `MockBroker` (drift/latency/lost-response injection) |
| `store.ts` | `RangeStore` interface (Supabase and Durable-Object implementations) |
| `engine.ts` | The state machine: `startSession`, `stopBot`, `stopLayer`, `addLayer`, `forceSyncLayer`, `sellContracts`, `processDueEvents` |

## 2. Card layout (mandatory order, MASTER BRIEF §2)

`src/pages/range-trader/index.tsx` renders exactly:

1. **Market & Contract Configuration** — Practice/Live account select, broker-qualified market list (`active_symbols`), contract family (`contracts_for`), direction. Catalog refreshes from the live API per symbol.
2. **Timeframe, Duration & Synchronization** — 27 grid presets, editable numeric duration + unit (min/max shown per broker caps), UTC grid anchor with local-time display, next eligible entry countdown, expected expiry, Force Sync preview computed by the same planner the server uses.
3. **Unified Active Trades & Layer Manager** — all open contracts across sessions/layers/accounts, selectable rows, per-contract Sell, Sell Selected, Sell All Eligible, status/start/expiry/P-L, per-layer stop. Client-side symbol/selector changes never hide rows.
4. **Start / Stop / Force Sync Controls** — backend-owned state; states surfaced as chips (`waiting_boundary`, `buy_outcome_unknown`, `stopped`, …); countdowns to the next boundary.
5. **Trade Settings (penultimate)** — stake, TP/SL, max trades, per-leg recovery (toggle/rounds/multiplier), layer cap, max stake, aggregate exposure cap, daily loss cap, UTC deadline.
6. **Premium Range Trader Journal (final)** — durable events, planned vs actual entry/settlement, drift, filters, CSV export, explicit deletion with confirmation (protected ledger untouched).

Navigation: `Premium Range Trader` sits **immediately after Trading Lab** in the member sidebar (`navigation-tabs.ts` order + `main.tsx` pane `id-premium-range-trader`), plus a Home shortcut card.

## 3. Per-leg state machine

Session: `draft → ready → waiting_boundary → preparing_entry → buy_pending → open → reconciling → settled → completed` with `buy_outcome_unknown`, `stop_requested`, `stopped`, `suspended`, `manually_sold`, `error_requires_review` branches. `TERMINAL_SESSION_STATUSES` halts all purchase scheduling.

Boundary event lifecycle (per layer):

```
start → schedule entry_due at nextBoundary(now)
       (+ optional prepare_entry at boundary−3min ONLY if gap > 3 min)
entry_due → STOP? halt → still-open dependent contract? reconcile first
          → boundary missed beyond tolerance? skip + journal off-grid → next boundary
          → risk gates (fail-closed) → persist intent (unique) → proposal
          → expiry-vs-boundary verification → buy → contract row
          → arm pre_expiry (~3min) + settlement_reconcile (expiry + poll)
settlement_reconcile → broker terminal state ONLY → settle exactly once
                     → TP/SL/max-trades/deadline → next ELIGIBLE boundary
                     → or stop; sold legs suppress auto-replace
```

## 4. Grid algorithm and Force Sync

Anchor = UTC epoch. `45M` is a continuous 45-minute cycle (00:00 → 00:45 → 01:30 …) — never an hourly reset; `1D` boundaries are UTC midnight. Decisions and persistence are UTC; only display converts to local time.

**Force Sync** (`force-sync.ts::planBridge`): for `remaining = k whole units + s`:
- `s > 0` → wait exactly `s`, then purchase exactly `k` units (4m40s → wait 40s → 4-minute contract, never 5).
- `remaining` already an exact multiple → purchase immediately.
- Mixed durations (2h07m25s) encode exactly in minutes (127m) when the family allows; when a larger unit is used the wait absorbs the remainder so the expiry still lands on the boundary (verified: wait 7m25s → 2h, or refused when nothing fits — never silent rounding).
- `remaining < 1 unit` with no supported finer unit → **skip bridge**, next full boundary; zero-unit contracts are impossible by construction.
- The engine recomputes the plan immediately before purchase and re-schedules its own alarm until `waitMs == 0` — the countdown is never trusted after a delay.
- Latency feasibility: `wait + executionLatencyMs` must land within the documented alignment tolerance, else refuse.
- Bridge < 15 minutes is flagged `is_bridge` — the one authorized sub-grid-minimum exception.

## 5. Watcher scheduling (Cloudflare DO model)

One armed alarm per session coordinator = earliest pending event (`RangeCoordinator::armEarliest`). Alarms are at-least-once → every handler is idempotent (dedupe keys, intent uniqueness, settlement uniqueness). The 3-minute horizon is an **optional preparation** trigger — an already-due event runs immediately. When a contract settles and no authorized future work exists, all events complete and the alarm is deleted (`deleteAlarm`) — no idle loops, no permanent watches. The cron sweep is a separate recovery layer that re-arms stuck intents; it never buys blindly.

## 6. Data model

`supabase/migrations/premium/0006_range_trader.sql`: `range_strategies`, `range_sessions`, `range_layers`, `range_events` (partial-unique pending dedupe), `range_trade_intents` (unique session+layer+boundary+slot), `range_contracts` (unique broker contract+loginid), `range_settlements` (one terminal effect per broker contract+account), `range_journal_entries` (user-deletable display journal), `range_incidents`, `fn_range_user_request_stop` (fenced generation bump). RLS per owner via `range_sessions.user_id`; money `NUMERIC(20,2)`.

## 7. Purchase safety invariants

1. Intent persisted **before** any broker call; duplicate delivery of a boundary event can never double-purchase.
2. `BUY_OUTCOME_UNKNOWN`: transport-level buy failure → intent frozen, session flags unknown, portfolio matched within a bounded window (symbol+type+purchase time) → confirmed or treated as not-executed; dependent purchases blocked meanwhile.
3. Manual sale marks suppression **before** dispatch; delayed settlement callbacks cannot trigger auto-replacement.
4. STOP outranks everything: fenced generation bump, entry/bridge events cancelled, open contracts keep reconciling.
5. Risk gates run immediately before every purchase on server-derived snapshots (membership, trading_enabled, global pause, token validity, stakes, aggregate exposure across layers, daily loss, TP/SL, max trades, deadline, account mismatch).
6. Live accounts fail closed until `PRODUCTION_TRADING_ENABLED=true` (owner-approved).

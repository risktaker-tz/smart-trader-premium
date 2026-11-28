# Over & Under Automation — Implementation Reference

The Trading Lab's **Over & Under Automation** tool — the entry directly
below the original Over/Under contract. A lab-side automation over the
EXISTING `DIGITOVER` / `DIGITUNDER` purchase paths (never a new broker
contract code): every purchase goes through the shared trade engine with
the user's stake, duration, money management, risk stops, settlement,
journal and notifications.

## Strategy identity (defaults, all editable)

> **BUY OVER 3 using OVER 6 histogram data. BUY UNDER 6 using UNDER 3
> histogram data.**

| Field | Default | Edited on |
|---|---|---|
| Over purchase prediction | 3 | Both-mode inputs (trading card / histogram side) |
| Under purchase prediction | 6 | Both-mode inputs (trading card / histogram side) |
| Over data barrier | 6 | Histogram left side "Data barrier" |
| Under data barrier | 3 | Histogram right side "Data barrier" |
| Distribution threshold | 9.8% (strict `<`) | Automation card |
| Equality tolerance | 0 pp (exact counts) | Automation card |
| Both mode | OFF | Trading card toggle (replaces Entry Point) |
| Single-side prediction | Over, via the first card's Barrier Mode / Barrier Digit (ranked resolves per market) | Pinned first card |

The **purchase prediction** and the **data barrier** are never the same
setting: the bot buys Over 3 but qualifies that purchase on the computed
Over 6 histogram percentage (share of digits 7, 8, 9). Both series derive
from the same active market, the same rolling tick window ("Ticks to
Analyse", default 1,000) and the same denominator, so comparing them is
meaningful. The data barrier never leaks into the purchase request.

## Distribution gate (before any histogram entry)

A market is eligible for a side only when every LOSING digit of that
side's purchase prediction is STRICTLY below the threshold (a digit at
exactly 9.8% fails):

- Over B purchase → digits `0 … B` (Over 3 → 0, 1, 2, 3).
- Under B purchase → digits `B … 9` (Under 6 → 6, 7, 8, 9).
- Optional quality bonus (never a gate): digit `B+1` for Over (4),
  `B−1` for Under (5) — preferred when CHOOSING a candidate, never used
  to interrupt an already-eligible active market.

Non-default barriers automatically derive their own losing-digit sets.

## Histogram entry + retest state machine (per side, mirrored)

`O` = the Over data series, `U` = the Under data series, `epsilon` = the
equality tolerance (default 0 → exact integer-count equality). Equal when
`|O − U| <= epsilon`; Over-leading when `O > U + epsilon`.

Phases: `WAIT_DISTRIBUTION → WAIT_EQUALITY_CROSS → EQUALITY_READY →
LEADING_WAIT_RETEST → RETEST_DECLINE_1/2 → (rebound) → EQUALITY_READY`.

- **First entry** — the primary series rises from below into equality
  with the opposite series, observed on a fresh tick (a jump straight
  past equality counts as the observed crossing). Startup at equality
  never invents an earlier rise; startup already-leading enforces the
  retest gate.
- **Follow-on** — while equality holds, fresh ticks may purchase again,
  subject to the lab's existing concurrency policy (result-serial in
  Normal/Medium; the in-flight lock and settlement gating apply).
- **Retest** — once leading, no chase-buy. 1–2 declines of the primary
  (integer-count changes, so no float noise) while it never drops below
  the opposite, then a renewed rise → one eligible purchase. A THIRD
  decline invalidates the attempt and requires a brand-new setup.
- **Dominance loss** — primary drops below the opposite → no trade,
  re-arm from a future valid crossing.

Both-mode conflict (both sides actionable on one tick): the side whose
data histogram leads its opposite by the larger margin (percentage
points) wins; an exact tie resolves to the Over side. At most ONE
purchase per market tick — Both never hedges.

## Market scan, stickiness, switching

- Scans ONLY the user-selected categories/markets of the tool's Auto
  Market Monitor card (the four Over/Under groups: Continuous, 1s,
  Daily Reset, Jump) — the monitor's filters ARE the scanner's filters.
- Rate-safe: bounded sequential history seeding (4 markets per batch),
  one live subscription per market, per-market independent samples,
  epoch-guarded dedupe, debounced UI publish.
- The ACTIVE (armed) market is STICKY while any enabled side qualifies —
  never switched away merely because another market ranks higher.
- When it stops qualifying: trades block immediately, the switch is
  deferred while a purchase is in flight / a settlement is pending
  (settlement tracking is contract-id based and never lost), then the
  top qualifying candidate is armed through the lab's existing
  market-selection mechanism and the machines re-arm from a fresh state.
- No qualifying candidate → the armed market stays subscribed WATCH-ONLY
  and scanning continues; a later requalification resumes from a fresh
  state.
- Ranking (for choosing a NEW candidate): mandatory gate → bonus digit →
  lower worst mandatory percentage → lower average → fresher revision →
  alphabetical symbol.

## Config namespace + invalidation

All tool state lives under the `ouAutomation*` keys of the tool's own
config record (`configs.over_under_automation`) — the original
Over/Under contract's config, monitor settings and behavior are a
separate record and remain untouched. The monitor card's threshold in
this view is unified with the tool's gate threshold.

Every change to market, prediction, mode, data barrier, threshold,
tolerance or sample length resets the machines — a stale pending signal
can never purchase; a new valid setup must form. Stop clears every
pending trigger and handoff; Start re-arms from scratch.

## Limitations + rate budget

- The histogram/distribution rules are SIGNAL LOGIC, not proof of
  predictive edge or profitability.
- Coverage is bounded by the Deriv API budget: per-market
  `ticks_history` seeding in batches of 4 plus one live tick stream per
  selected market. The Automation card shows the scanner status and the
  active sample so "last checked" is always visible.
- Trades fire only while the tool's view is the active Trading Lab view
  (the same convention as every other scanner tool in the lab).

## Files

- `src/pages/digit-trading-lab/over-under-automation-engine.ts` — pure
  strategy logic (gate, series, state machine, ranking, conflict).
- `src/pages/digit-trading-lab/over-under-automation-card.tsx` — the
  tool's card workspace (trading card, digit circles, dual histogram,
  Automation card).
- `src/pages/digit-trading-lab/digit-trading-lab.tsx` — scanner effect,
  sticky switching, fireTrade handoff, render block.
- `src/pages/digit-trading-lab/digit-trading-engine.ts` — config fields,
  defaults, sanitization, loader.
- `src/pages/digit-trading-lab/__tests__/over-under-automation-engine.spec.ts`
  — the worked examples (A–H) as unit tests.

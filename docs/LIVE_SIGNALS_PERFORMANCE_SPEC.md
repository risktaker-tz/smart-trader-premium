# LIVE_SIGNALS_PERFORMANCE_SPEC.md

Master-spec requirement: no invented returns, no fake success metrics, explicit outcome sources, honest denominators.

## Three strictly separated evidence layers

1. **Publisher reference attempts** (`signal_attempts.kind='reference'`, `outcome_source='editorial_reference'`)
   Recorded by the administrator through the console ("Record outcome": won / lost / void). Displayed to members **only** with the label "Publisher reference attempt — editorial record, NOT a member trade". These are the administrator's market notes; they carry no member P/L.
2. **Member verified attempts** (`kind='member'`, `outcome_source='broker_settlement'`)
   Derive only from contracts on that member's own Deriv account binding. Visible exclusively to that member (API filters `user_id = requesting user`; other members never see them). This is the only layer that may be presented as a member's personal result.
3. **Model simulations** (`outcome_source='model_simulation'`)
   Reserved; currently never written by production code.

## Metrics and their denominators

- `win_rate = wins / (wins + losses)` — **voids are excluded and the exclusion is explicit** in the payload.
- `insufficient_evidence: true` when fewer than 3 settled reference attempts exist — the UI shows "insufficient evidence" instead of a percentage.
- `total / wins / losses / voids` are always included so a reader can recompute every ratio.
- `verified_broker` section always carries the note: per-member outcomes are visible only to that member via their own account binding.

## Prohibitions (enforced by code review + tests)

- No aggregate "average member profit" claims (no such computation exists).
- No cross-member P/L aggregation.
- Reference outcomes can never be displayed without their source label.
- Recovery guidance is displayed with its cap and the sentence "recovery never guarantees a win".

## API surface

Admin: `signal_performance { id }` returns the labeled summary (verified E2E Case 12: labeled basis, explicit denominator, win_rate 0.5 with 1W/1L/1V).
Member: `GET /api/premium/signals?id=…` returns `attempts` with `outcome_source` per row.

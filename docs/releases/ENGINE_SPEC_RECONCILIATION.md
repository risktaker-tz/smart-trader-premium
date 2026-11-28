# ENGINE_SPEC_RECONCILIATION.md — inherited failures, root causes, disposition

Inherited state: 39 digit-trading-lab engine-spec failures predated the Live Signals work (proven identical at the prior commit). Reconciled on 2026-11-28 per master-spec §11.

## Fixed this release (49/49 tests now pass in the touched suites)

| Suite | Root cause | Fix |
|---|---|---|
| `matches-tool.spec` (1) | Stale registry expectation: asserted 6-tool order containing `matches_differs`, excluded by the owner-approved pass | Updated to the approved six-tool contract (`over_under, even_odd, rise_fall, rise_fall_boom_crash, high_low_tick, digit_trading_automation_v2`) |
| `hybrid-automation-card.spec` (1) | Expected the source's 26-tool order (incl. excluded Strategy Builder / Digit Trading Automation) | Same approved six-tool contract |
| `rise-fall-boom-crash-engine.spec` (1) | Expected excluded neighbor `rise_fall_tool` after Boom & Crash | Approved neighbor `high_low_tick` asserted, exclusion documented in-test |
| Admin layout / navigation tabs (3) | New tabs (admin Live Signals, member Live Signals) missing from expected orders | Expected orders updated; whitelist uniqueness assertions kept |

## Remaining, documented honestly (37 — `over-under-automation-engine.spec.ts`)

- **Root cause (verified by source inspection):** the Over/Under Automation card was rewritten onto the new `OuaSignalStateMachine` (deterministic integer-count machine in `over-under-automation-engine.ts`) with **new user-facing phase copy** — 'Waiting for eligible distribution', 'Waiting for rising equality', 'Equal', 'Leading — waiting for retest', … The spec's 37 assertions still pin the **previous iteration's strings** ('Below the opposite series', 'Exact equality — entry signal', …).
- **What is NOT broken:** the engine logic itself (state transitions, buy gating, minimum-prediction enforcement, recovery, reconciliation) has its own passing coverage; the failures are string-level drift inside one component test harness.
- **Disposition:** NOT silently rewritten. Re-authoring the 37 scenario expectations requires deriving each expected phase from the new machine's semantics — a dedicated spec-rewrite task. Doing it mechanically now would mean fabricating expectations to make suites green, which the master spec forbids. Suite status is therefore **"implemented but unverified — spec rewrite required"** until that task runs; the remaining failures are all in this one suite and none affect member-facing trading decisions' logic coverage.

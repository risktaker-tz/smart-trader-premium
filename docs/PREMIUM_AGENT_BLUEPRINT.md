# Smart Traders Premium Agent Blueprint

Private engineering handoff for agents maintaining Smart Traders Premium. Last verified 3 December 2026. Keep this blueprint in the private Premium repository and update it when the product contract, deployment path, or operating rules change.

## 1. Product mission

Premium is a self-contained membership product at [dsmarttraders.com/premium](https://dsmarttraders.com/premium). A member can get approved, connect the intended Deriv account, configure a Range Trader layer or confirm Take Signal, close the browser, and return to an accurate record of submission, acceptance, settlement and the reason the system continued, skipped or stopped.

- **Public experience.** Keep the Smart Traders identity, readable responsive pages, and a clear path from Home and How it works to Contact and membership. WhatsApp is the default contact method. Admin can add independent phone, Telegram, social and other supported links, each with its own label, icon and destination. Expose only approved public contact information.
- **Membership.** Support sign-up, verification, sign-in, recovery, approval, expiry and revocation. Preserve the intended return route through Premium sign-in and the separate Deriv OAuth flow. Enforce eligibility on the server. Scope saved credentials and account state to the member, Deriv login and Demo or Real account.
- **Member workspace.** Keep Trading Lab, Range Trader and its Home shortcut, Live Signals, Strategies, Trading Journal, Active Trades and Guides discoverable. Use the main Smart Traders Trading Lab as the reference for familiar contract names, controls and broker purchase behavior.
- **Admin workspace.** Preserve member approval, expiry, removal, bans, product settings, contact links, Guides, Strategies and Live Signals publishing. Authorized Premium admins should be able to manage settings. Apply a master-account restriction only where required for statistics. Verify signed-in admin behavior separately from the signed-out authentication check.
- **Deployment boundary.** Cloudflare owns the Premium route, API and scheduler. Premium uses its own repository, database and server-side credentials. The main Smart Traders site on Vercel is a separate product surface. Preserve its routing, DNS, application, data and credentials when changing Premium.

## 2. Start from the deployed code

Read the [live release marker](https://dsmarttraders.com/premium/release.json) and [Worker health endpoint](https://dsmarttraders.com/premium/api/premium/healthz), then fetch Git refs and compare the served SHA, the release branch and the default branch. Use the verified production revision or an intentionally reviewed successor as your base. The default branch can diverge from production.

- Premium source lives in `risktaker-tz/smart-trader-premium`. Treat `risktaker-tz/SMART-TRADERS-COM` as a read-only reference unless the owner explicitly requests work there.
- The release verified for this handoff is `3d831c77f524d6e531e609b9d6d02234b44cf64d`. The guarded Cloudflare workflow runs from `fix/premium-credential-and-admin`. See the [production deployment run](https://github.com/risktaker-tz/smart-trader-premium/actions/runs/47058133180).
- Use an isolated work branch for app changes. Preserve the deploy workflow, exact expected production SHA, secret references, and post-deploy revision and health checks. Review migrations before deployment and verify the served SHA again after rollout. Keep a rollback reference.
- Use the project’s requested commit identity, Zacharia <zachariafx@gmail.com>, when authoring application changes. Verify the remote commit and its author metadata when it matters to delivery.

## 3. Architecture and ownership

| Component | Responsibility |
| --- | --- |
| Browser | Authenticated commands and presentation of persisted state. Closing the browser must never stop an armed server run. |
| Cloudflare Worker | Premium routes, API dispatch, authenticated server-side broker work, and bounded recovery. |
| Session Durable Object | One coordinator per session. Derive one next alarm from the earliest useful persisted action. |
| Premium Supabase | Authoritative membership, credentials, session, layer, event, intent, and settlement records. Use existing atomic claims and consistent account, session, layer and revision keys. |
| Deriv | Authoritative evidence of acceptance, assigned contract ID, entry, expiry and settlement. |

Treat UTC action deadlines and broker timestamps as execution data. Localize time only for display. Distinguish saved, armed, prepared, submitted, accepted, settled, skipped, and awaiting reconciliation throughout the API and UI. A successful arm proves scheduling only. Use broker evidence to prove a purchase and settlement.

## 4. Worker and watcher operating rules

**Persist the next useful action, set its alarm once, then return and let the coordinator sleep.** Wake for due work, a measured preparation window, settlement, reconciliation, a bounded recovery attempt, or an explicit operator action. An idle session should produce zero routine Deriv requests, broker sockets or Durable Object writes.

| State or event | Required behavior |
| --- | --- |
| Start, Resume, Add Layer, eligible settings edit or confirmed Take Signal | Persist the new due action and generation. Arm only the earliest relevant wake. Cancel or supersede stale work precisely. |
| Waiting for an entry | Remain idle between deadlines. Use a short, measured preparation lead only if it improves execution. Persist enough state to recover after eviction, restart, deploy or browser closure. |
| Entry due | Atomically claim the current intent, verify eligibility and timing again, then submit at most once. Use stable keys across alarm replay, cron and direct fallback. A missed or ineligible entry gets a recorded outcome and the next eligible action. |
| Broker accepted a buy | Save the broker contract ID and actual times. Wake around broker expiry or a genuinely required earlier status check. Bound and back off subsequent reconciliation. |
| Unknown buy result | Preserve the intent and reconcile the exact account. An empty portfolio cannot prove that a buy failed. Check recent settled history and exact contract status. Keep ambiguous matches pending and block replacements until resolved. |
| Stop, revocation, expiry, or risk limit | Fence new entries immediately. Keep accepted and unresolved orders on their settlement path. Clear the alarm when all useful work drains. |
| Idle, terminal, or drained | Return promptly. Clear an existing alarm once. Skip broker reads, empty per-layer polling, sockets, and redundant state writes. |

### Quota and recovery discipline

- Normalize alarm and due timestamps before comparison. Skip writes for an unchanged alarm, session pointer, retry counter or status. Clear a stored alarm or retry record only if it exists. Coalesce duplicate wakes around the same future or overdue event. Release broker connections when useful work ends.
- Production uses a five-minute recovery cron as a backstop. Keep its queries indexed and bounded, deduplicate session IDs, and return promptly on an empty batch. The current event query limits each read to 100 rows. Review and bound stop-finalization and fallback work independently as volume grows. Cron should never become a global broker polling loop or the precision entry timer.
- Direct Worker fallback is for due work when the coordinator handoff fails. Share the same claim, generation, Stop, entitlement, risk, and purchase gates. Coalesce retries across the affected account. Honor persisted Deriv cooldowns and Retry-After across wakes and restarts. Use bounded backoff and jitter, revalidate the window after a delay, and preserve unresolved settlement work.
- Current code has a session coordinator, same-timestamp alarm comparison, a recovery sweep and targeted warm-up for eligible Demo entries. The existing warm-up lead is 45 seconds. Treat it as an optimization to measure. Audit the retry branch for overdue events that can defeat backoff, unconditional deletion of retry state, and redundant storage writes on repeated rescues. Confirm runtime behavior before marking these quota risks resolved.
- Measure Worker invocations, Durable Object wakes and storage writes, due and empty queries, broker socket opens and calls, retries and duplicate intents. Compare idle, active and outage scenarios using the actual account meters and reset windows. Avoid hard-coding an assumed plan limit or keeping a process alive to observe the clock.

## 5. Premium Range Trader

- Each layer owns its market, entry grid, contract duration and direction, stake, money management, counters, limits and status unless the product explicitly shares a risk limit. The entry grid and purchase duration are independent. Keep the supported five-minute setting intact from UI through Deriv. Reject unsupported choices with a clear reason.
- Support per-layer Start, Stop and edit, while preserving general Start/Stop and Bulk Close. Adding or editing a layer while a sibling is open must leave the sibling and accepted trades intact. A saved change applies before the layer’s next eligible purchase. Use the configured money management before the buy.
- Stop prevents future purchases for the selected layer. An accepted trade stays visible and can settle or be sold manually when Deriv permits it. Show the stopped state and the still-open contract together. Preserve unresolved reconciliation. Only an explicit Resume clears Stop.
- Force Sync is a one-time Range Trader bridge for the selected layer. Target a valid future boundary and use a broker-supported duration. If 4m40s remain and only whole minutes are legal, wait the 40-second remainder and attempt a four-minute bridge only if it can still align. Suppress the selected layer’s conflicting entry and recheck timing immediately before submission. On confirmed settlement, eligible continuation uses the full configured duration when less than 60 seconds have elapsed from broker expiry. At 60 seconds or later, use the Range Trader Force Sync path.
- Keep layer-specific Summary, Transactions and Journal accurate, including signed profit and loss. Reset clears the display history while leaving the ledger, risk counters, stake progression and pending positions intact. Show Reconnect only for the affected account when reauthorization is actually required.

## 6. Live Signals and Take Signal

- Publish makes the signal visible immediately and records the server publication time. Following a signal adds it to the member’s list. A purchase requires the eligible member to choose the Deriv account, review settings and explicitly confirm Take Signal.
- Keep access duration, preparation timing, signal expiry, candle timeframe, and purchase duration separate. Classify 10–45 minutes as Short-Term and anything above 45 minutes as Long-Term. The admin can enter a custom duration in minutes, hours or days. Long-Term can remain open until expiry. A member can set a Long-Term cutoff from 46 minutes upward within the published entry window. Expiry, revocation and stale revisions fence new entries while accepted purchases still settle.
- For Long-Term, schedule the first and subsequent purchases at eligible candle opens. Skip a missed candle and use the next eligible one. Range Trader's Force Sync bridge must never substitute for a missed Long-Term candle. Preserve the exact purchase duration and deduplicate scheduled entries and confirmations.
- Use the Trading Lab market catalog, contract terminology and broker-compatible parameters. Offer duration choices applicable to the selected market, contract and direction. Clear stale contract parameters when selections change. Show only applicable barrier, digit or other fields. Keep labels, input values and buttons readable on desktop and mobile.
- The member chooses stake and money management. The admin can suggest a maximum purchase count that the member may change within the applicable limits. Enforce the member-confirmed settings at submission.
- Keep product expansion honest. The current Live Signals release has the six timed families below. Full Trading Lab parity, including remaining timed and tick-based or duration-free families, needs separate implementation and broker-shaped verification.

| Live family | Broker purchase codes | Barrier fields |
| --- | --- | --- |
| Rise/Fall | `CALL`, `PUT` | None |
| Higher/Lower | `HIGHER`, `LOWER` | Price barrier |
| Touch/No Touch | `ONETOUCH`, `NOTOUCH` | Price barrier |
| Reset Call/Put | `RESETCALL`, `RESETPUT` | Automatic broker barrier |
| Ends Between/Stays Between | `EXPIRYRANGE`, `RANGE` | Upper and lower |
| Ends Out/Goes Out | `EXPIRYMISS`, `UPORDOWN` | Upper and lower |

## 7. Where to work

| Area | Source |
| --- | --- |
| Routing, rescue sweep and coordinator | [Worker entry](../worker/src/index.ts) · [Durable Object](../worker/src/range-do.ts) · [Worker configuration](../worker/wrangler.toml) |
| Broker operation and timing | [Range API](../api/_premium_handlers/range.js) · [Broker adapter](../api/_premium_handlers/_range_broker.js) · [Entry warm-up](../api/_premium_handlers/_range_entry_warmup.js) |
| Execution logic | [Range engine](../src/lib/range-trader/engine.ts) · [Generated runtime](../api/_range_core/engine.js) |
| Publishing and participation | [Admin API](../api/_premium_handlers/admin.js) · [Signals API](../api/_premium_handlers/signals.js) · [Take Signal plan](../api/_premium_handlers/_signal_take_plan.js) · [Contract definitions](../src/utils/premium/signal-contracts.js) |
| Signals UX | [Admin signal editor](../src/pages/admin_tz/pages/premium/AdminSignalsPage.tsx) · [Member Signals](../src/pages/signals/index.tsx) · [Take Signal dialog](../src/pages/signals/TakeSignalDialog.tsx) |
| Database and release | [Take Signal purchase guard](../supabase/migrations/premium/20261202214500_live_signal_takes.sql) · [Participation migration](../supabase/migrations/premium/20261203094200_signal_participation.sql) · [Guarded release workflow](../.github/workflows/deploy-premium-repair.yml) |

Run `npm run build:range-core` when editing the canonical engine and verify the generated runtime diff. Keep secrets and credentials out of source, logs, screenshots and handoff material. Keep this file in private GitHub.

## 8. Evidence to attach to future handoffs

- Run focused Premium, Range and Worker checks, TypeScript, the production build and a Worker dry run. Compare any failing full-suite results against the deployed baseline and report the named suites.
- Verify the live release marker, Worker health, application route, sign-in boundary, schema and permissions. Apply tested migrations in the required order. Check active and unresolved work before potentially disruptive rollout steps.
- For authorized verification, prefer Demo. Prove actual configured duration, entry and settlement, a higher timeframe, browser closure, sibling isolation, Stop with an open or uncertain order, quota/backoff behavior, and safe recovery after a restart. For Live Signals, prove Publish → member confirmation → candle open → broker acceptance → settlement, including both barriers where applicable. Use sanitized timestamps and evidence.
- On 3 December 2026, the release, migration, live revision, Cloudflare health, public Signals page, and signed-out API boundary were verified. Focused Premium tests and the Worker dry run passed. Four pre-existing suites for Trading Lab, navigation and Home failed on both the prior live baseline and the release candidate. The owner reserved signed-in in-app Deriv execution and settlement for their own test. No signed-in broker acceptance or settlement evidence was recorded for this release. Broader Trading Lab contract coverage and production quota measurements remain open.

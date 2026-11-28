# Shared copy-trading purchases

Sharing-enabled purchases use the common Deriv compatibility transport, not a
strategy-specific purchase implementation. Ordinary purchases retain their existing
WebSocket path. Qualification, money management, duration and settlement rules are
not changed.

## Setup

The trader registers an account-owned, trade-enabled Deriv PAT in **Share My Trades
→ Shared purchase setup**. Existing copier registration and approval remain intact.
Registration activates shared execution for that trader. Until then existing
providers retain the previous purchase/copy flow, including its timing differences.
The trader credential uses the existing `copy_trading_trader_credentials` table,
server-side AES-256-GCM encryption and server-only database access. Status and
overview responses never include token material. Do not put PATs in source,
environment files, browser storage, URLs, screenshots or logs.

Refresh older open trading tabs after deployment. Once a trader execution
credential is enabled, the server refuses independent legacy copier fan-out from
older clients. Current compatibility notifications are suppressed for activated
shared accounts, but preserve legacy behavior for providers not yet migrated.

## Execution and limits

- One stake-based contract uses one official bulk-purchase request containing the
  trader and at most 99 unique, approved, enabled copiers of matching account type
  and currency. Copiers do not need an open browser.
- Proposal-ID buys retain their original contract parameters in a bounded cache.
  Parameter buys use their existing parameters. No additional subscriptions,
  scanner workers or strategy loops are created.
- Profile authorization starts in parallel with account authorization. Credential
  and audience reads are parallel. Ordinary sharing-off trades have no per-trade
  blocking copy-service call after the initial routing-state prewarm.
- An empty eligible audience returns to ordinary purchasing without requiring a
  trader PAT. A nonempty audience with missing credentials or over 99 copiers is
  rejected before purchasing, rather than silently splitting requests.
- A unique database reservation precedes the broker request. Ambiguous replies
  are never retried, resumed or replaced by an independent WebSocket purchase.
  Check official Deriv history before manually starting again after uncertainty.
- Accepted trader receipts survive journal-write failures. Copier per-account
  failures remain separate from successful purchases.
- Shared receipts enter the same balance-message bridge as ordinary buys.
  An uncertain shared purchase blocks subsequent purchases on that connection;
  inspect Deriv history before manually refreshing/reconnecting to trade again.
- A copy-service outage does not gate an ordinary, non-activated account's
  existing WebSocket purchases. Known activated providers never fall back after
  a failed shared request.

## Broker boundary

One request removes the application's separate trader/copier dispatch paths. It
does **not** guarantee identical entry/exit spots, tick timing, prices or atomic
success across accounts. Deriv documents per-account failures, not all-or-nothing
execution. Early sells are not synchronized by this purchase change. Never alter
displayed spots to make contracts appear matched.

Official reference: <https://developers.deriv.com/docs/trading/bulk-purchase/>

## Verification

Regression tests cover transport routing, proposal replacements, ordinary-mode
isolation, unique audiences, the broker account limit, encrypted credential
registration, duplicate IDs, uncertain replies, legacy-resume rejection and
accounting failures. Real broker latency and entry/exit alignment additionally
require a trader and an approved copier demo account configured through the
secure UI. Unit tests are not evidence of identical live broker spots.

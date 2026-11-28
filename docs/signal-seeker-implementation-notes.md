# Signal Seeker — Pre-Implementation Discovery Note

Recorded before any code change, per the Signal Seeker Master Spec §2 ("Repository-first
discovery is mandatory"). Every path below was opened and verified in this repository
(commit `52360de`, branch `main`) — nothing is assumed from documentation.

## 1. Actual repo components reused (verified paths)

| Concern | Reused component | Location (verified) |
|---|---|---|
| Tool registry / ordering | `TRADING_LAB_CONTRACT_TYPE_OPTIONS` | `src/pages/digit-trading-lab/matches-tool-engine.ts:52-82` |
| Contract-type union | `DigitContractType` | `src/pages/digit-trading-lab/digit-trading-engine.ts:58-73` |
| Per-tool config + persistence | `ContractTypeConfig`, `loadAllConfigs`, `saveConfig`, `mergeStoredConfig` | `digit-trading-engine.ts:141-230, 4220-4326` (storage blob `digit_trading_lab_config`) |
| Money management (stake) | `calculateNextStake`, `processTradeResult`, `evaluateSessionRiskStops`, `isPurchaseBlocked`, `parseStakeList` | `digit-trading-engine.ts:1313, 1735, 1595, 2603` |
| Proposal → buy | `purchaseDigitContract` (errors as values; hot-proposal support; buy-retry policy `shouldRetryPurchaseAttempt`) | `digit-trading-engine.ts:3219-3362, 2627-2637` |
| Settlement | `subscribeToContractSettlement` (push + owned subscription + poll fallback; first-wins `settled` dedupe) | `digit-trading-engine.ts:3451-3751` |
| Market discovery / eligibility | `getDigitMarkets` (synthetic candidates), `getMarketContractTypes` (`contracts_for` cache), `discoverDigitMarkets` | `digit-trading-engine.ts:2643-2760` |
| Market categorisation | `getAutoMarketGroup`, `isOneSecondContinuousIndex`, `normalizeAutoMarketGroups` | `src/external/bot-skeleton/services/tradeEngine/utils/auto-market-groups.js` |
| Auto Market Monitor card | `AutoMarketMonitorCard` (four category sections, per-market selection, `externalRanking` rows) | `src/pages/digit-trading-lab/auto-market-monitor-card.tsx` |
| Monitor row model | `AutoMarketMonitorRow`, `AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS` (Continuous / 1s / Daily reset / Jump) | `auto-market-monitor-engine.ts:118-127, 160-197` |
| Start / Stop / Reset controls | `TradingPanel` (`renderSection='start-control'` → Start/Stop Control card + Trade Settings card) | `digit-trading-lab.tsx:18701-19641` |
| Session state shape | `SessionState`, `DEFAULT_SESSION` | `digit-trading-engine.ts:568-593, 884-908` |
| Settlement sounds | `playSettlementSound(profit, enabled)` + `settlementSoundsEnabled` (default ON, persisted) | `digit-trading-lab.tsx:757-769, 858-867`; audio elements in `src/components/audio/audio.tsx` |
| Run lifecycle | `startTrading` / `stopTrading` (run generation, `runContextRef`, `purchaseInFlightRef`, tool-switch auto-stop at `10194`, unmount cleanup at `10242`) | `digit-trading-lab.tsx:9746-10270` |
| Card drag/order | `CARD_REGISTRY`, `SortableCard`, `useCardOrder` (CSS-flex order) | `card-reorder.tsx:57-360` |
| Card chrome | `CollapsibleCard` (title/subtitle/persistenceKey) | `collapsible-card.tsx` |
| Deriv connection | shared singleton `api_base` (`DerivAPIBasic`); requests `api_base.api.send({...})`; `subscribe: 1` + `{ forget: id }` | `src/external/bot-skeleton/services/api/api-base.ts`, `.../api/appId.js` |
| Test infra | jest + ts-jest/babel, `*.spec.ts(x)` colocated in `__tests__/`; real-wire simulator in `testing/deriv-simulator.js` | `jest.config.ts`, `src/pages/digit-trading-lab/__tests__/` |

## 2. Verified defaults reused by Signal Seeker

- Base stake `0.35`, duration `1` tick (`purchaseDuration: 1`, `durationUnit: 't'`), MM `none` — `DEFAULT_CONFIG` (`digit-trading-engine.ts:655-855`). Signal Seeker adds **no** new money-management mathematics.
- Session sound toggle default **ON** (`settlementSoundsEnabled !== false`), stored in the shared `digit_trading_lab_config` blob.
- Ticks to Analyse: shared lab setting (1–20,000, default 1,000) in the pinned "Trading Lab" card (`ConfigSection`, `digit-trading-lab.tsx:12296+`).
- Market groups: all four groups enabled by default via `normalizeAutoMarketGroups()`; empty per-market map = every market enabled (`over_under_automation`/`differs_tool` precedent).
- `hasExecutionPrediction` start gate (`digit-trading-engine.ts:857-882`) gains an explicit `signal_seeker` arm — the strategy owns contract + barrier, no user prediction exists.
- Barrier clamp precedent for digits: DIGITOVER 0–8 / DIGITUNDER 1–9 (`digit-trading-engine.ts:3921-3924`). Signal Seeker barriers are fixed by the strategy: Over 1 / Under 6 / Over 2 (all in range, exclusive semantics per contract definition).

## 3. Installed API protocol (verified in code)

- WebSocket v3 (`wss://…/websockets/v3?app_id=…`) via `DerivAPIBasic` (`@deriv/deriv-api/dist/DerivAPIBasic`), with the optional legacy `DerivV1CompatibilityClient` shim behind `USE_DERIV_V1_API`.
- Proposal/buy use the repository's canonical **`proposal: 1` → `{ buy: proposal_id, price: ask_price }`** flow (`makeProposalRequest` / `purchaseDigitContract`), barrier sent as a string for `DIGITOVER`/`DIGITUNDER` (`NEEDS_BARRIER`, `digit-trading-engine.ts:968`).
- Settlement uses **`proposal_open_contract`** subscription + polling; win/loss is the provider's settled `profit` (`> 0` = WIN). The newer streaming-proposal/`underlying_symbol` API is **not** used — the repo's compatible adapter is authoritative.
- Subscriptions: `{ ticks: symbol, subscribe: 1 }` with `subscription.id` bookkeeping and `{ forget: id }` cleanup; one shared `onMessage` listener per feature (OUA/monitor pattern, `digit-trading-lab.tsx:2984-3480`).

## 4. Minimal integration files requiring change

1. `digit-trading-engine.ts` — type union + `signalSeekerMarketGroups`/`signalSeekerMarkets` config fields + defaults + `hasExecutionPrediction` arm + `loadAllConfigs` (×3 literals).
2. `matches-tool-engine.ts` — one registry entry after `differs_tool`.
3. `card-reorder.tsx` — one `CARD_REGISTRY` entry (four card ids in spec order).
4. `digit-trading-lab.tsx` — `signal_seeker` key in the 18 per-tool record maps; fast-tick driver skip; `startTrading`/`stopTrading` arms; render branch between Differs Tool and Advanced Over & Under Pro; `TradingPanel` split-card inclusion + execution-mode hiding for this tool only.
5. New files: `signal-seeker-strategy.ts`, `signal-seeker-rotation.ts`, `signal-seeker-monitor.ts`, `signal-seeker-controller.ts`, `signal-seeker-card.tsx`, `+ tests`.
6. `digit-trading-lab.scss` — a few `dtl__ss-*` classes (additive only).

## 5. Backward-compatibility statement

Every shared edit above is additive: a new union member, a new registry entry, a new config key with a default, and tool-scoped conditionals. No existing tool's branch, key, or default changes. The full record maps require the new key (TS `Record<DigitContractType, …>` completeness) — adding the key with neutral defaults (`false`, `null`, `0`, `{...DEFAULT_SESSION}`) is behavior-neutral for every other tool.

# Default Bot Strategy Runtime

## Scope

This extension adds Strategy Builder and Advanced Synchronized Entry to the Default Bot Trade Options block. Normal, Hedging, and Synchronized Entry keep their existing generated purchase branches. The existing Trade Options duration and Run Once stake/money-management blocks remain authoritative.

## Reused from Trading Lab

- Digit extraction and ranked digit distribution helpers.
- Digit-group parsing and candle timeframe conversion.
- Per-market tick/candle state rather than a shared analysis buffer.
- Signal latching so one confirmed tick cannot dispatch twice.

The Default Bot does not import Trading Lab UI, saved-strategy storage, session controls, or money-management settings.

## Default Bot Optimizations

- Strategy services are inactive unless Strategy Builder or Advanced Synchronized Entry is selected.
- Candle history is requested only when an enabled condition uses candles.
- Auto-Market Monitor uses one routed WebSocket listener with isolated state per symbol.
- Runtime session IDs invalidate stale callbacks after mode, strategy, market, stop, or engine changes.
- A scanner-selected symbol is passed into proposal construction and purchase; it no longer falls back to the workspace market.
- Trade Action cards form a result-routed sequence. Only one card executes per signal; later cards activate from configured win/loss counts and can run immediately or after fresh condition analysis.
- Contract IDs retain their path/action context through settlement, including overlapping fast execution, so a result cannot advance the wrong action chain.

## Auto-Market Root Cause

The previous Default Bot monitor was restricted to custom hedging, and only the configured-hedge purchase branch consumed the selected market. Normal and synchronized purchases therefore used the workspace symbol even when another market produced the signal. The monitor is now mode-aware, and the chosen symbol and action context travel through signal, proposal, and purchase stages.

## Diagnostics

Structured console diagnostics are disabled by default. Enable them temporarily with either:

```js
window.BinaryBotDebugDefaultRuntime = true;
```

or local storage key `binarybot:debug-default-runtime=1`.

The logs identify runtime session, signal, proposal, purchase, symbol, action path, and monitor lifecycle without exposing account credentials.

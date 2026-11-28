// ═══════════════════════════════════════════════════════════════════
// Candle Sniper Entry — pure candle-boundary eligibility math.
//
// Replaces the retired Smart Trigger adaptive learner inside the lab's
// Entry Point (FixedEntryPointEditor). Two event-driven modes:
//
//   • Opening Candle — the engine fires at the CANDLE BOUNDARY itself:
//     as soon as the current candle closes, the new candle opens, so
//     the trigger is that closing instant — there is no waiting into
//     the new candle. With integer epochs the boundary second
//     `[S, S+1)` maps exactly to `now === S`, and the fireTrade loop
//     re-polls every 250 ms, so the purchase goes out within a quarter
//     second of the close. An opening whose boundary second passed
//     without execution is MISSED — skipped, never replayed later,
//     never purchased late. Each opening epoch is consumed exactly
//     once, so a purchase can never repeat for the same opening event.
//
//   • Closed Candle — the engine fires in the FINAL SECOND of the
//     CURRENT candle (`[E-1, E)`, before the next candle begins —
//     never the next candle's first second). Qualification uses the
//     latest N GENUINELY COMPLETED candles (the forming candle is
//     always excluded) against the selected direction: Bullish,
//     Bearish or Any (a doji matches Any only). Unqualified windows
//     are skipped; each closing window is identified by the current
//     candle's opening epoch and consumed exactly once, and a
//     completion that happened during an outage (older than the
//     previous boundary) is STALE — never purchased on reconnect.
//
// The requested candle timeframe is separate from the contract
// duration: the engine never touches duration settings. Granularities
// are snapped DOWN to the candle intervals the provider actually
// serves (ticks_history style 'candles'), so no unsupported interval is
// ever requested. Pure functions only — no API, no state, no clocks:
// callers pass the authoritative time. For one-second candles the
// opening and closing windows coincide (every second is both) — the
// selected mode alone decides, and the per-window consumption prevents
// duplicate execution.
// ═══════════════════════════════════════════════════════════════════

// The candle granularities the provider serves for ticks_history
// style 'candles' — anything else is rejected by the API, so the sniper
// never requests one of these.
export const SNIPER_CANDLE_GRANULARITIES = [
    60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400,
] as const;

// The Opening Candle window is the BOUNDARY SECOND `[S, S+1)` itself:
// an integer epoch `now === S` covers exactly that wall-clock second,
// so eligibility is `secondsSinceOpen === 0`. As soon as the current
// candle closes the new one opens — there is no waiting into the new
// candle. The fireTrade loop re-polls every 250 ms (in both speed
// modes), so the trade is submitted within a quarter second of the
// close; past the boundary second the opening is MISSED — skipped,
// never purchased late.
export const SNIPER_OPEN_WINDOW_SECONDS = 0;

const SNIPER_UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86400 } as const;

export type SniperTimeframeUnit = keyof typeof SNIPER_UNIT_SECONDS;
export type SniperCandleDirection = 'bullish' | 'bearish' | 'any';

export interface SniperCandle {
    epoch: number;
    open: number;
    close: number;
}

// Resolve the requested timeframe to a supported provider granularity.
// Invalid values (zero, negative, decimal, nonnumeric — anything not a
// positive finite number) resolve to the smallest supported interval
// rather than fabricating one; valid values that the provider does not
// serve snap DOWN to the nearest supported interval (2000 minutes →
// 1-day candles, 45 seconds → 1-minute candles).
export const resolveSniperGranularity = (value: number, unit: SniperTimeframeUnit): number => {
    const unitSeconds = SNIPER_UNIT_SECONDS[unit] ?? 60;
    const requested = Number.isFinite(value) && value > 0 ? Math.floor(value) * unitSeconds : 0;
    if (requested <= 0) return SNIPER_CANDLE_GRANULARITIES[0];
    if (requested >= SNIPER_CANDLE_GRANULARITIES[SNIPER_CANDLE_GRANULARITIES.length - 1]) {
        return SNIPER_CANDLE_GRANULARITIES[SNIPER_CANDLE_GRANULARITIES.length - 1];
    }
    let resolved: number = SNIPER_CANDLE_GRANULARITIES[0];
    for (const granularity of SNIPER_CANDLE_GRANULARITIES) {
        if (granularity <= requested) resolved = granularity;
    }
    return resolved;
};

export type SniperOpeningDecision = 'eligible' | 'missed' | 'waiting';

export interface SniperOpeningVerdict {
    decision: SniperOpeningDecision;
    openEpoch: number;
    secondsSinceOpen: number;
    secondsToNextOpening: number;
}

// Opening Candle mode: decide what the current candle boundary means.
// The close of the current candle IS the opening of the next one, so
// the engine fires on that instant — eligible only while
// `secondsSinceOpen === 0` (the boundary second `[S, S+1)`; an integer
// `now === S` covers exactly that wall-clock second).
//   eligible — the boundary second of a fresh opening (fire once)
//   missed   — a fresh opening whose boundary second already passed
//              (skip; never replayed, never purchased late)
//   waiting  — inside a candle that was already acted upon
export const evaluateSniperOpening = (
    nowSeconds: number,
    granularity: number,
    consumedOpenEpoch: number | null
): SniperOpeningVerdict => {
    const openEpoch = Math.floor(nowSeconds / granularity) * granularity;
    const secondsSinceOpen = Math.max(0, nowSeconds - openEpoch);
    const secondsToNextOpening = Math.max(0, openEpoch + granularity - nowSeconds);
    if (consumedOpenEpoch !== null && consumedOpenEpoch >= openEpoch) {
        return { decision: 'waiting', openEpoch, secondsSinceOpen, secondsToNextOpening };
    }
    if (secondsSinceOpen <= SNIPER_OPEN_WINDOW_SECONDS) {
        return { decision: 'eligible', openEpoch, secondsSinceOpen, secondsToNextOpening };
    }
    return { decision: 'missed', openEpoch, secondsSinceOpen, secondsToNextOpening };
};

// Direction match for one closed candle. Bullish/bearish preserve the
// established convention: a doji (open === close) matches neither. Any
// removes the bullish-versus-bearish restriction entirely.
export const sniperCandleMatches = (candle: SniperCandle, direction: SniperCandleDirection): boolean => {
    if (direction === 'any') return true;
    if (direction === 'bullish') return candle.close > candle.open;
    return candle.close < candle.open;
};

// The trailing consecutive run of direction-matching CLOSED candles,
// capped at the required count — the progress indicator for Closed
// Candle mode. Candles must be ordered oldest → newest.
export const getSniperQualifyingCount = (
    closedCandles: SniperCandle[],
    direction: SniperCandleDirection,
    required: number
): number => {
    let run = 0;
    for (let index = closedCandles.length - 1; index >= 0; index -= 1) {
        if (!sniperCandleMatches(closedCandles[index], direction)) break;
        run += 1;
    }
    return Math.min(run, Math.max(1, required));
};

export type SniperClosedDecision = 'eligible' | 'unqualified' | 'stale' | 'waiting';

export interface SniperClosedVerdict {
    decision: SniperClosedDecision;
    qualifyingCount: number;
    lastClosedEpoch: number | null;
    // The closing window's stable identifier: the CURRENT candle's
    // opening epoch. Consumed exactly once at purchase submission, so
    // one closing window can never produce two purchases.
    entryEpoch: number;
}

// Closed Candle mode: decide what the current candle boundary means.
// `closedCandles` must contain the provider's latest candles (oldest →
// newest) — genuinely completed candles are filtered internally
// (`epoch + granularity <= now`), so the forming candle can never be
// counted. The execution window is the FINAL SECOND of the CURRENT
// candle (`offset === granularity - 1`): the trade goes out before the
// next candle begins, never in the next candle's first second.
//   eligible    — final second, qualification met (fire once, consume
//                 the window epoch)
//   unqualified — final second, qualification not met or history
//                 insufficient (skip this window; re-evaluate at the
//                 next candle's final second)
//   stale       — the newest completion predates the previous boundary:
//                 it happened during an outage; never purchased
//   waiting     — outside the final second, or this window already
//                 handled
export const evaluateSniperClosed = (
    closedCandles: SniperCandle[],
    direction: SniperCandleDirection,
    required: number,
    nowSeconds: number,
    granularity: number,
    consumedWindowEpoch: number | null
): SniperClosedVerdict => {
    const currentOpenEpoch = Math.floor(nowSeconds / granularity) * granularity;
    const offset = nowSeconds - currentOpenEpoch;
    const entryEpoch = currentOpenEpoch;
    const needed = Math.max(1, Math.floor(required));
    const completed = closedCandles.filter(candle => candle.epoch + granularity <= nowSeconds);
    const lastClosedEpoch = completed.length ? completed[completed.length - 1].epoch : null;
    const qualifyingCount = getSniperQualifyingCount(completed, direction, needed);
    // The current candle's final second — the only execution window.
    // For one-second candles this holds every second (the windows
    // coincide; the selected mode and the window consumption keep
    // execution single-shot).
    if (offset !== granularity - 1) {
        return { decision: 'waiting', qualifyingCount, lastClosedEpoch, entryEpoch };
    }
    if (lastClosedEpoch !== null && lastClosedEpoch + granularity < currentOpenEpoch) {
        return { decision: 'stale', qualifyingCount, lastClosedEpoch, entryEpoch };
    }
    if (consumedWindowEpoch !== null && consumedWindowEpoch >= entryEpoch) {
        return { decision: 'waiting', qualifyingCount, lastClosedEpoch, entryEpoch };
    }
    if (lastClosedEpoch === null || completed.length < needed) {
        return { decision: 'unqualified', qualifyingCount, lastClosedEpoch, entryEpoch };
    }
    if (qualifyingCount >= needed) {
        return { decision: 'eligible', qualifyingCount, lastClosedEpoch, entryEpoch };
    }
    return { decision: 'unqualified', qualifyingCount, lastClosedEpoch, entryEpoch };
};

// Human label for a supported granularity ("1m", "2h", "1d") — used by
// the countdown and event journal lines so the reported interval is
// always the RESOLVED (provider-supported) one.
export const formatSniperInterval = (granularity: number): string => {
    if (granularity % 86400 === 0) {
        const days = granularity / 86400;
        return `${days}d`;
    }
    if (granularity % 3600 === 0) {
        const hours = granularity / 3600;
        return `${hours}h`;
    }
    if (granularity % 60 === 0) {
        const minutes = granularity / 60;
        return `${minutes}m`;
    }
    return `${granularity}s`;
};

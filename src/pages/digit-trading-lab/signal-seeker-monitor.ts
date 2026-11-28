// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — SIGNAL SEEKER ROTATION QUEUE ADAPTER
//
// Maps the Signal Seeker rotation into the per-market queue the tool's
// cards display (correction spec §2/§3): the ACTIVE market first, then
// the eligible cycle in canonical order. Statuses are TRUTHFUL — set
// only from real subscription/purchase/settlement events; no strength
// scores, rankings or entry conditions exist anywhere in this tool.
//
// (The former monitor-rows/status-line builders were retired with the
// ranking UI — the fifth card is selection-only now.)
// ═══════════════════════════════════════════════════════════════════════

/** Per-market status inside the rotation (truthful — set from real events only). */
export type SignalSeekerMarketStatus =
    | 'active_subscribed' // ACTIVE — SUBSCRIBED (live tick stream confirmed)
    | 'active_subscribing' // SUBSCRIBING (requested, no confirmation yet)
    | 'active_trading' // TRADING (purchase in flight on this market)
    | 'active_settlement' // AWAITING SETTLEMENT (owned contract open)
    | 'active_paused' // PAUSED (run active but sequencing paused)
    | 'queued' // QUEUED (later in the rotation)
    | 'unavailable' // UNAVAILABLE (failed the current contract check)
    | 'error'; // ERROR (last purchase on this market failed technically)

export type SignalSeekerQueueEntry = {
    symbol: string;
    displayName: string;
    status: SignalSeekerMarketStatus;
};

/**
 * Rotation-ordered queue starting at the current market (position #1 =
 * the active market). `rotationMarkets` is the full cycle in order,
 * `currentIndex` marks the active position, and `statusFor` overrides the
 * default status of any symbol.
 */
export const buildSignalSeekerQueue = (
    rotationMarkets: string[],
    currentIndex: number,
    displayNameFor: (symbol: string) => string,
    statusFor: (symbol: string) => SignalSeekerMarketStatus
): SignalSeekerQueueEntry[] => {
    if (!rotationMarkets.length) return [];
    const queue: SignalSeekerQueueEntry[] = [];
    for (let offset = 0; offset < rotationMarkets.length; offset += 1) {
        const index = (currentIndex + offset) % rotationMarkets.length;
        const symbol = rotationMarkets[index];
        queue.push({ symbol, displayName: displayNameFor(symbol) || symbol, status: statusFor(symbol) });
    }
    return queue;
};

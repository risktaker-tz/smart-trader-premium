// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — SIGNAL SEEKER MARKET ROTATION (pure, dependency-free)
//
// Deterministic cyclic rotation over the tool's eligible markets (master
// spec §5.2). The eligible order is the existing Trading Lab market order
// filtered by the user's Auto Market Monitor selection — each selected
// eligible symbol appears exactly once.
//
//   • "Next market" = the next DISTINCT eligible selected symbol in the
//     cycle, wrapping at the end.
//   • Same-market transitions never advance or re-select.
//   • Unavailable / unsupported symbols are SKIPPED without placing a
//     trade or counting a loss — and without a blacklist: a skipped
//     market becomes eligible again on the next wrap (no cooldowns).
//   • When no distinct eligible next market exists, rotation returns an
//     explicit pause reason — callers must pause, never silently reuse
//     the same market and claim a rotation.
// ═══════════════════════════════════════════════════════════════════════

export type SignalSeekerRotation = {
    /** Canonical, user-ordered eligible markets (existing Trading Lab order). */
    markets: string[];
    /** Index into `markets` of the current market. */
    currentIndex: number;
};

export type SignalSeekerAdvanceResult = {
    /** Index after advancing; null means "no distinct eligible market — pause". */
    index: number | null;
    /** Explicit human-readable reason when index is null. */
    pauseReason: string | null;
};

/** Create a rotation starting on the first eligible market (spec §4.1 #1). */
export const createSignalSeekerRotation = (markets: string[]): SignalSeekerRotation => {
    if (!markets.length) throw new Error('Signal Seeker: rotation requires at least one eligible market');
    return { markets: [...markets], currentIndex: 0 };
};

/** Current market symbol, or null when the snapshot is inconsistent. */
export const currentSignalSeekerMarket = (rotation: SignalSeekerRotation): string | null =>
    rotation.markets[rotation.currentIndex] ?? null;

/**
 * Advance exactly one eligible market from `fromIndex`, wrapping at the
 * end. `isAvailable` reports whether a symbol currently supports the
 * upcoming contract/duration (unknown/unavailable symbols are skipped —
 * never traded, never counted as a loss). Returns null + reason when
 * nothing distinct is eligible.
 */
export const advanceSignalSeekerRotation = (
    rotation: SignalSeekerRotation,
    fromIndex: number,
    isAvailable: (symbol: string) => boolean = () => true
): SignalSeekerAdvanceResult => {
    const { markets } = rotation;
    const total = markets.length;
    if (!total) return { index: null, pauseReason: 'No eligible markets selected' };
    for (let step = 1; step <= total; step += 1) {
        const index = (fromIndex + step) % total;
        if (index === fromIndex) break; // wrapped fully around — only this market exists
        if (isAvailable(markets[index])) return { index, pauseReason: null };
    }
    return {
        index: null,
        pauseReason:
            total > 1
                ? 'No next eligible market: all other selected markets are unavailable'
                : 'No next eligible market: only one market is selected',
    };
};

/** Convenience: advance from the rotation's current index (see `advanceSignalSeekerRotation`). */
export const advanceCurrentSignalSeekerMarket = (
    rotation: SignalSeekerRotation,
    isAvailable: (symbol: string) => boolean = () => true
): SignalSeekerAdvanceResult => advanceSignalSeekerRotation(rotation, rotation.currentIndex, isAvailable);

/** Pure re-wrap returning a new rotation with `index` applied. */
export const withSignalSeekerIndex = (rotation: SignalSeekerRotation, index: number): SignalSeekerRotation => {
    if (index < 0 || index >= rotation.markets.length)
        throw new Error(`Signal Seeker: market index ${index} out of range`);
    return { ...rotation, currentIndex: index };
};

/**
 * Resolve the market for the next trade given the strategy's
 * `advanceMarket` decision (spec §4.2). Same-market phases keep the
 * current index untouched (the SAME rotation object — no new selection);
 * advancing uses the cyclic skip semantics above.
 */
export const resolveNextSignalSeekerMarket = (
    rotation: SignalSeekerRotation,
    advanceMarket: boolean,
    isAvailable: (symbol: string) => boolean = () => true
): { rotation: SignalSeekerRotation | null; pauseReason: string | null } => {
    if (!advanceMarket) return { rotation, pauseReason: null };
    const { index, pauseReason } = advanceCurrentSignalSeekerMarket(rotation, isAvailable);
    if (index === null) return { rotation: null, pauseReason: pauseReason ?? 'No next eligible market' };
    return { rotation: withSignalSeekerIndex(rotation, index), pauseReason: null };
};

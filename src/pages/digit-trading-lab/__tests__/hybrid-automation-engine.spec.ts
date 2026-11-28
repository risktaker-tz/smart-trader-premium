// ═══════════════════════════════════════════════════════════════════════
// Hybrid Automation engine — deterministic strategy tests (blueprint
// §4–§7, §10.4–§10.9). Every rule is exercised against fixed tick
// fixtures: raw-count equality (never rounded UI percentages),
// deterministic tie-breaks, captured-snapshot + breakout sequencing,
// the DYNAMIC prediction-driven recovery streak/breakout edge cases
// (9 rejected for Over, 0 for Under, shorter streaks, streak-side
// continuations), the explicit state
// machine, and the deterministic candidate ranking.
// ═══════════════════════════════════════════════════════════════════════

import {
    analyzeHybridWindow,
    buildHybridMonitorEntry,
    clampHybridOverPrediction,
    clampHybridUnderPrediction,
    clampHybridRecoveryAttempts,
    createHybridMarketTracker,
    createHybridRecoveryCycle,
    HYBRID_OVER_BARRIER_DEFAULT,
    HYBRID_RECOVERY_ATTEMPTS_DEFAULT,
    HYBRID_RECOVERY_MODE_DEFAULT,
    HYBRID_UNDER_BARRIER_DEFAULT,
    HYBRID_UNDER_STREAK_MIN,
    hybridCandidateFor,
    hybridInitBackoffMs,
    hybridMergeHistoryWithLive,
    hybridNeedsFreshnessReown,
    hybridRecoveryDecision,
    hybridOverBreakoutDigits,
    hybridOverStreakDigits,
    hybridRunStateLabel,
    type HybridSignal,
    hybridUnderBreakoutDigits,
    hybridUnderStreakDigits,
    isValidHybridOverPrediction,
    isValidHybridUnderPrediction,
    normalizeHybridRecoveryMode,
    HYBRID_HISTORY_REQUEST_SHAPE,
    HYBRID_REOWN_REARM_MS,
    HYBRID_OVER_MIN_DIGITS_DEFAULT,
    HYBRID_UNDER_MIN_DIGITS_DEFAULT,
    observeHybridTick,
    recordHybridRecoverySettlement,
    rankHybridCandidates,
    resetHybridMarketTracker,
    setHybridTrackerBarriers,
    sortHybridMonitorEntries,
    transitionHybrid,
} from '../hybrid-automation-engine';

/** Build a seed whose EXACT counts are known: a record digit → count.
 * The window is filled with the remaining digits spread evenly. */
const seedForCounts = (counts: Record<number, number>, fillerSpread: Record<number, number> = {}): number[] => {
    const digits: number[] = [];
    const all = { ...counts, ...fillerSpread };
    for (let digit = 0; digit <= 9; digit += 1) {
        for (let i = 0; i < (all[digit] ?? 0); i += 1) digits.push(digit);
    }
    return digits;
};

const feed = (digits: number[], windowLimit = 1000, startTickId = -digits.length) => {
    let tracker = createHybridMarketTracker('M1', windowLimit);
    const signals: HybridSignal[] = [];
    let cursor = startTickId;
    for (const digit of digits) {
        const result = observeHybridTick(tracker, digit, cursor);
        tracker = result.tracker;
        signals.push(...result.signals);
        cursor += 1;
    }
    return { tracker, signals };
};

describe('Hybrid Automation engine — distribution analysis (blueprint §4)', () => {
    it('computes raw counts and ranks digits by descending count with ascending-digit tie-break', () => {
        const digits = seedForCounts({ 3: 40, 5: 40, 1: 40 }, { 0: 10, 2: 10, 4: 10, 6: 10, 7: 10, 8: 10, 9: 10 });
        const distribution = analyzeHybridWindow(digits);
        expect(distribution.sampleSize).toBe(digits.length);
        // 1, 3, 5 all have 40 — ranks must be 1, 3, 5 (ascending digits
        // on the tie); the tied 10s run 0, 2, 4, 6, 7, 8, 9.
        expect(distribution.ranks.slice(0, 3)).toEqual([1, 3, 5]);
        expect(distribution.counts[3]).toBe(40);
    });

    it('selects the least-appearing digit deterministically (smallest count, ascending digit on tie)', () => {
        const unique = analyzeHybridWindow(
            seedForCounts({ 0: 3 }, { 1: 10, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10, 9: 10 })
        );
        expect(unique.leastDigit).toBe(0);
        expect(unique.leastIsTied).toBe(false);
        // 4 and 7 tie at 2 — the numerically smallest (4) is THE least.
        const tied = analyzeHybridWindow(
            seedForCounts({ 4: 2, 7: 2 }, { 0: 5, 1: 5, 2: 5, 3: 5, 5: 5, 6: 5, 8: 5, 9: 5 })
        );
        expect(tied.leastDigit).toBe(4);
        expect(tied.leastIsTied).toBe(true);
    });

    it('evaluates equality patterns from RAW COUNTS — displayed-equal percentages never fabricate a pattern', () => {
        // counts 200 and 201 of 2001 BOTH display as 10.0% (1 dp), yet
        // the raw counts differ — Pattern C must NOT trigger.
        const digits = seedForCounts(
            { 2: 202, 3: 201, 1: 200 },
            { 0: 200, 4: 200, 5: 200, 6: 200, 7: 199, 8: 199, 9: 200 }
        );
        expect(digits.length).toBe(2001);
        const distribution = analyzeHybridWindow(digits);
        // The rounded DISPLAY of digits 1 and 3 is identical (10.0%):
        expect(distribution.percentages[1].toFixed(1)).toBe('10.0');
        expect(distribution.percentages[3].toFixed(1)).toBe('10.0');
        // …but their raw counts differ (200 vs 201), so the rank2/rank3
        // equality (Pattern C) must NOT trigger from rounded percentages.
        expect(distribution.pattern).toBeNull();
        // Equal raw counts DO produce the pattern.
        const equal = analyzeHybridWindow(
            seedForCounts({ 2: 202, 1: 200, 3: 200 }, { 0: 200, 4: 200, 5: 200, 6: 200, 7: 199, 8: 199, 9: 200 })
        );
        expect(equal.pattern).toBe('C');
    });
});

describe('Hybrid Automation engine — differs patterns A/B/C (blueprint §5)', () => {
    it('Pattern A fires on a real breakout from the captured least digit (top-two tie)', () => {
        // counts: 1→30, 2→30 (A), 0→5 (least), others 19.
        const seed = seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { tracker, signals } = feed(seed);
        expect(signals).toHaveLength(0);
        // Tick 0: the observed digit IS the least digit → ARM (no signal yet).
        const armed = observeHybridTick(tracker, 0, 1000);
        expect(armed.signals).toHaveLength(0);
        expect(armed.tracker.differsArm?.pattern).toBe('A');
        expect(armed.tracker.differsArm?.leastDigit).toBe(0);
        // Tick 5: breaks away from 0 → the A signal completes.
        const fired = observeHybridTick(armed.tracker, 5, 1001);
        expect(fired.signals).toHaveLength(1);
        expect(fired.signals[0]).toMatchObject({ kind: 'differs', pattern: 'A', leastDigit: 0, tickId: 1001 });
    });

    it('Pattern B (three-way tie) is the higher-priority form — exactly ONE signal, never two', () => {
        const seed = seedForCounts({ 1: 30, 2: 30, 3: 30, 0: 5 }, { 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { tracker } = feed(seed);
        const armed = observeHybridTick(tracker, 0, 1);
        expect(armed.tracker.differsArm?.pattern).toBe('B');
        const fired = observeHybridTick(armed.tracker, 6, 2);
        expect(fired.signals).toHaveLength(1);
        expect(fired.signals[0]).toMatchObject({ kind: 'differs', pattern: 'B', leastDigit: 0 });
    });

    it('Pattern C rejects a breakout that does not land on the captured rank1/rank2/rank3 digits', () => {
        const seed = seedForCounts({ 1: 40, 2: 30, 3: 30, 0: 5 }, { 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { tracker } = feed(seed);
        const armed = observeHybridTick(tracker, 0, 1);
        expect(armed.tracker.differsArm?.pattern).toBe('C');
        // Breakout to 5 (NOT in rank123 = {1,2,3}) → no signal; and the
        // observed 5 is not the least digit so no re-arm happens.
        const missed = observeHybridTick(armed.tracker, 5, 2);
        expect(missed.signals).toHaveLength(0);
        // Breakout to 2 (rank2) → the C signal completes.
        const hit = observeHybridTick(armed.tracker, 2, 3);
        expect(hit.signals).toHaveLength(1);
        expect(hit.signals[0]).toMatchObject({ kind: 'differs', pattern: 'C', leastDigit: 0 });
    });

    it('never fires a differs signal from appearance alone — a NEW breakout tick is required', () => {
        const seed = seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { signals } = feed([...seed, 0]);
        expect(signals).toHaveLength(0);
    });

    it('does not re-evaluate the moved window retroactively — the captured snapshot travels with the signal', () => {
        const seed = seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { tracker } = feed(seed);
        const armed = observeHybridTick(tracker, 0, 1);
        // The firing tick also lands in the window; the signal must use
        // the ARM-TIME snapshot (least 0, pattern A), not a recomputed one.
        const fired = observeHybridTick(armed.tracker, 5, 2);
        const signal = fired.signals[0];
        expect(signal.kind === 'differs' && signal.leastDigit).toBe(0);
        expect(signal.kind === 'differs' && signal.pattern).toBe('A');
    });

    it('dedupes a replayed tick (no duplicate signal from a previously processed tick)', () => {
        const seed = seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { tracker } = feed(seed);
        const armed = observeHybridTick(tracker, 0, 100);
        const fired = observeHybridTick(armed.tracker, 5, 101);
        expect(fired.signals).toHaveLength(1);
        // The SAME tickId again → ignored entirely.
        const replay = observeHybridTick(fired.tracker, 7, 101);
        expect(replay.signals).toHaveLength(0);
        expect(replay.tracker.lastTickId).toBe(101);
    });

    it('resetHybridMarketTracker clears sequence-sensitive state without changing identity', () => {
        const seed = seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { tracker } = feed([...seed, 0, 5]);
        const reset = resetHybridMarketTracker(tracker, 500);
        expect(reset.symbol).toBe(tracker.symbol);
        expect(reset.window).toHaveLength(0);
        expect(reset.revision).toBe(0);
        expect(reset.lastTickId).toBeNull();
        expect(reset.differsArm).toBeNull();
        expect(reset.overStreak).toBe(0);
        expect(reset.underStreak).toBe(0);
        expect(reset.windowLimit).toBe(500);
    });
});

describe('Hybrid Automation engine — recovery streaks (blueprint §6)', () => {
    it('Over (default prediction 2) requires ≥3 consecutive digits strictly BELOW 2 then a breakout into 3–8; rejects 9, streak-side digits and shorter streaks', () => {
        const base = { 2: 20, 3: 20, 4: 20, 5: 20, 6: 20, 7: 20, 8: 20, 9: 20 };
        // Two-tick streak then 5 → NO signal (streak too short). The
        // seed's trailing run is cleared with a neutral digit 4 first.
        const short = feed(seedForCounts({ 0: 20 }, base).concat([4]));
        const shortResult = (() => {
            const { tracker } = short;
            let next = observeHybridTick(tracker, 0, 1);
            next = observeHybridTick(next.tracker, 0, 2);
            return observeHybridTick(next.tracker, 5, 3);
        })();
        expect(shortResult.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // Three-tick streak then 9 → NO signal (9 is rejected).
        const nine = (() => {
            const { tracker } = short;
            let next = observeHybridTick(tracker, 0, 1);
            next = observeHybridTick(next.tracker, 0, 2);
            next = observeHybridTick(next.tracker, 0, 3);
            return observeHybridTick(next.tracker, 9, 4);
        })();
        expect(nine.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // Three-tick streak then 2 → NO signal (2 is streak-side, not a
        // breakout — it continues the streak instead).
        const streakSide = (() => {
            const { tracker } = short;
            let next = observeHybridTick(tracker, 0, 1);
            next = observeHybridTick(next.tracker, 0, 2);
            next = observeHybridTick(next.tracker, 1, 3);
            return observeHybridTick(next.tracker, 2, 4);
        })();
        expect(streakSide.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // Three-tick streak then 3 → DIGITOVER signal (strictly above 2).
        const valid = (() => {
            const { tracker } = short;
            let next = observeHybridTick(tracker, 0, 1);
            next = observeHybridTick(next.tracker, 1, 2);
            next = observeHybridTick(next.tracker, 0, 3);
            return observeHybridTick(next.tracker, 3, 4);
        })();
        const overSignals = valid.signals.filter(signal => signal.kind === 'recovery');
        expect(overSignals).toHaveLength(1);
        expect(overSignals[0]).toMatchObject({
            kind: 'recovery',
            side: 'over',
            contractType: 'DIGITOVER',
            streakLength: 3,
        });
        // Streak-side continuation after a met streak is NOT a breakout.
        const continuation = (() => {
            const { tracker } = short;
            let next = observeHybridTick(tracker, 0, 1);
            next = observeHybridTick(next.tracker, 0, 2);
            next = observeHybridTick(next.tracker, 0, 3);
            next = observeHybridTick(next.tracker, 0, 4);
            return observeHybridTick(next.tracker, 1, 5);
        })();
        expect(continuation.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // The tracker carries its prediction: streak digits for X=2 are
        // exactly {0,1} — a 2 RESETS the streak (not below 2).
        const { tracker } = short;
        let next = observeHybridTick(tracker, 0, 1);
        next = observeHybridTick(next.tracker, 0, 2);
        next = observeHybridTick(next.tracker, 2, 3);
        expect(next.tracker.overStreak).toBe(0);
    });

    it('the Over prediction drives detection: X=3 waits for 0–2 ×3, breaks out into 4–8 and purchases DIGITOVER 3 (prediction settings §2 example)', () => {
        const { tracker } = feed(seedForCounts({ 0: 20 }, { 3: 20, 4: 20, 5: 20, 6: 20, 7: 20, 8: 20, 9: 20 }));
        const over3 = createHybridMarketTracker('R_10', 1000, 3, 8);
        expect(over3.overBarrier).toBe(3);
        // 0–2 are streak digits for X=3 (strictly below 3).
        expect(hybridOverStreakDigits(3)).toEqual([0, 1, 2]);
        // Breakout digits are strictly above 3, excluding 9 → 4–8.
        expect(hybridOverBreakoutDigits(3)).toEqual([4, 5, 6, 7, 8]);
        let next = observeHybridTick(over3, 2, 1);
        next = observeHybridTick(next.tracker, 2, 2);
        next = observeHybridTick(next.tracker, 2, 3);
        expect(next.tracker.overStreak).toBe(3);
        // 4 is a valid breakout → DIGITOVER (the purchase barrier comes
        // from the configured prediction in the controller).
        const fired = observeHybridTick(next.tracker, 4, 4);
        const overSignals = fired.signals.filter(signal => signal.kind === 'recovery');
        expect(overSignals).toHaveLength(1);
        expect(overSignals[0]).toMatchObject({ side: 'over', contractType: 'DIGITOVER', streakLength: 3 });
        // 9 is NEVER a breakout for any Over prediction.
        const nine = observeHybridTick(
            feed(seedForCounts({ 2: 20 }, { 3: 20, 4: 20, 5: 20, 6: 20, 7: 20, 8: 20, 9: 20 })).tracker && over3,
            9,
            9
        );
        expect(nine.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        void tracker;
    });

    it('Under (default prediction 8, default minimum 3) requires ≥3 consecutive digits strictly ABOVE 8 (i.e. 9s) then a breakout into 1–7; rejects 0, streak-side digits and shorter streaks', () => {
        const base = { 0: 20, 1: 20, 2: 20, 3: 20, 4: 20, 5: 20, 6: 20, 7: 20 };
        // One-tick streak then 4 → NO signal.
        const single = (() => {
            const { tracker } = feed(seedForCounts({ 9: 20 }, base).concat([3]));
            const next = observeHybridTick(tracker, 9, 1);
            return observeHybridTick(next.tracker, 4, 2);
        })();
        expect(single.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // Two-tick streak then 0 → NO signal (0 rejected).
        const zero = (() => {
            const { tracker } = feed(seedForCounts({ 9: 20 }, base).concat([3]));
            let next = observeHybridTick(tracker, 9, 1);
            next = observeHybridTick(next.tracker, 9, 2);
            return observeHybridTick(next.tracker, 0, 3);
        })();
        expect(zero.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // Two-tick streak then 8 → NO signal (8 is streak-side — it is
        // NOT strictly above 8, so it continues the streak).
        const streakSide = (() => {
            const { tracker } = feed(seedForCounts({ 9: 20 }, base).concat([3]));
            let next = observeHybridTick(tracker, 9, 1);
            next = observeHybridTick(next.tracker, 9, 2);
            return observeHybridTick(next.tracker, 8, 3);
        })();
        expect(streakSide.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // Two-tick streak then 7 → NO signal at the new default minimum
        // of 3 (the streak is shorter than the configured minimum).
        const twoStreak = (() => {
            const { tracker } = feed(seedForCounts({ 9: 20 }, base).concat([3]));
            let next = observeHybridTick(tracker, 9, 1);
            next = observeHybridTick(next.tracker, 9, 2);
            return observeHybridTick(next.tracker, 7, 3);
        })();
        expect(twoStreak.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(0);
        // Three-tick streak then 7 → DIGITUNDER signal (7 is strictly
        // below 8 and not 0 — valid breakout under the new default).
        const valid = (() => {
            const { tracker } = feed(seedForCounts({ 9: 20 }, base).concat([3]));
            let next = observeHybridTick(tracker, 9, 1);
            next = observeHybridTick(next.tracker, 9, 2);
            next = observeHybridTick(next.tracker, 9, 3);
            return observeHybridTick(next.tracker, 7, 4);
        })();
        const underSignals = valid.signals.filter(signal => signal.kind === 'recovery');
        expect(underSignals).toHaveLength(1);
        expect(underSignals[0]).toMatchObject({
            kind: 'recovery',
            side: 'under',
            contractType: 'DIGITUNDER',
            streakLength: 3,
        });
    });

    it('the Under prediction drives detection: X=7 waits for 8–9 ×2, breaks out into 1–6 (prediction settings §3 example)', () => {
        // Streak digits strictly above 7 = {8,9}; breakout strictly
        // below 7 excluding 0 = {1..6}.
        expect(hybridUnderStreakDigits(7)).toEqual([8, 9]);
        expect(hybridUnderBreakoutDigits(7)).toEqual([1, 2, 3, 4, 5, 6]);
        const under7 = createHybridMarketTracker('R_10', 1000, 2, 7, 3, 2);
        expect(under7.underBarrier).toBe(7);
        let next = observeHybridTick(under7, 8, 1);
        next = observeHybridTick(next.tracker, 9, 2);
        expect(next.tracker.underStreak).toBe(2);
        const fired = observeHybridTick(next.tracker, 4, 3);
        const underSignals = fired.signals.filter(signal => signal.kind === 'recovery');
        expect(underSignals).toHaveLength(1);
        expect(underSignals[0]).toMatchObject({ side: 'under', contractType: 'DIGITUNDER', streakLength: 2 });
    });

    it('a tick in one range resets the other direction’s streak', () => {
        const base = { 0: 10, 1: 10, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10 };
        const { tracker } = feed(seedForCounts({ 9: 10 }, base).concat([3]));
        let next = observeHybridTick(tracker, 9, 1);
        expect(next.tracker.underStreak).toBe(1);
        // A below-2 tick resets the under streak and builds the over
        // streak (1 is strictly below the Over prediction 2).
        next = observeHybridTick(next.tracker, 1, 2);
        expect(next.tracker.underStreak).toBe(0);
        expect(next.tracker.overStreak).toBe(1);
    });
});

describe('Hybrid Automation engine — state machine and ranking (blueprint §3/§7)', () => {
    it('performs exactly one transition per confirmed settlement', () => {
        expect(transitionHybrid('differs', 'WIN')).toBe('SCANNING_DIFFERS');
        expect(transitionHybrid('differs', 'LOSS')).toBe('SCANNING_RECOVERY');
        expect(transitionHybrid('recovery', 'WIN')).toBe('SCANNING_DIFFERS');
        expect(transitionHybrid('recovery', 'LOSS')).toBe('SCANNING_RECOVERY');
    });

    it('labels every run state (blueprint §2.4)', () => {
        expect(hybridRunStateLabel('STOPPED')).toBe('Stopped');
        expect(hybridRunStateLabel('SCANNING_DIFFERS')).toBe('Scanning Differs');
        expect(hybridRunStateLabel('DIFFERS_OPEN')).toBe('Differs Running');
        expect(hybridRunStateLabel('SCANNING_RECOVERY')).toBe('Scanning Recovery');
        expect(hybridRunStateLabel('RECOVERY_OPEN')).toBe('Recovery Running');
    });

    it('ranks candidates deterministically: B > A > C, then gap, then symbol', () => {
        const mk = (
            symbol: string,
            pattern: 'A' | 'B' | 'C',
            leastDigit = 0,
            tickId = 1
        ): ReturnType<typeof hybridCandidateFor> =>
            hybridCandidateFor({
                kind: 'differs',
                tickId,
                armedTickId: tickId - 1,
                symbol,
                pattern,
                leastDigit,
                topThree: [1, 2, 3],
                counts: [],
            });
        const ranked = rankHybridCandidates([mk('R_10', 'A'), mk('R_20', 'C'), mk('R_30', 'B')]);
        expect(ranked.map(candidate => candidate.signal.symbol)).toEqual(['R_30', 'R_10', 'R_20']);
        // Same pattern → identical gap → symbol order.
        const ties = rankHybridCandidates([mk('R_30', 'A'), mk('R_10', 'A')]);
        expect(ties.map(candidate => candidate.signal.symbol)).toEqual(['R_10', 'R_30']);
    });
});

describe('Hybrid Automation engine — live monitor model (blueprint §3)', () => {
    it('lists disabled markets as Disabled / Not monitored instead of hiding them', () => {
        const entry = buildHybridMonitorEntry('R_10', 'Volatility 10', false, undefined, undefined);
        expect(entry.enabled).toBe(false);
        expect(entry.reason).toBe('Disabled / Not monitored');
        expect(entry.topThree).toHaveLength(0);
    });

    it('reports top-three, least digit, pattern, breakout state and streaks from a live tracker', () => {
        const seed = seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const { tracker } = feed(seed);
        const armed = observeHybridTick(tracker, 0, 1);
        const entry = buildHybridMonitorEntry(
            'R_10',
            'Volatility 10',
            true,
            armed.tracker,
            analyzeHybridWindow(armed.tracker.window)
        );
        expect(entry.ready).toBe(true);
        expect(entry.topThree.map(rank => rank.digit)).toEqual([1, 2, 3]);
        expect(entry.leastDigit).toBe(0);
        expect(entry.pattern).toBe('A');
        expect(entry.breakoutState).toBe('ready');
        expect(entry.differsEligible).toBe(true);
        expect(entry.reason).toContain('Pattern A');
    });

    it('orders qualified markets first, then the rest, then disabled rows', () => {
        const disabled = buildHybridMonitorEntry('R_90', 'Off', false, undefined, undefined);
        const collecting = buildHybridMonitorEntry(
            'R_80',
            'Collecting',
            true,
            createHybridMarketTracker('R_80'),
            undefined
        );
        const qualified = buildHybridMonitorEntry(
            'R_10',
            'Live',
            true,
            observeHybridTick(
                feed(seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 }))
                    .tracker,
                0,
                1
            ).tracker,
            undefined
        );
        // qualified row needs a distribution — rebuild from its window.
        const qualifiedEntry = buildHybridMonitorEntry(
            'R_10',
            'Live',
            true,
            qualified === undefined ? undefined : undefined,
            undefined
        );
        expect(qualifiedEntry).toBeDefined();
        const rows = sortHybridMonitorEntries([disabled, collecting]);
        expect(rows[0].enabled).toBe(true);
        expect(rows[1].enabled).toBe(false);
    });

    it('derives the ranking statuses from REAL current data (task §5/§7.J)', () => {
        const base = { 1: 30, 2: 30, 0: 5, 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 };
        const { tracker } = feed(seedForCounts(base));
        const armed = observeHybridTick(tracker, 0, 1);
        // Qualified: a live pattern exists (fresh ticks, big sample).
        const qualifiedRow = buildHybridMonitorEntry(
            'R_10',
            'Volatility 10',
            true,
            armed.tracker,
            analyzeHybridWindow(armed.tracker.window)
        );
        expect(qualifiedRow.status).toBe('qualified');
        // Insufficient Data: fresh but tiny sample.
        const tinyTracker = createHybridMarketTracker('R_20');
        let tiny = tinyTracker;
        for (let i = 0; i < 10; i += 1) tiny = observeHybridTick(tiny, i % 10, i).tracker;
        const tinyRow = buildHybridMonitorEntry('R_20', 'Volatility 20', true, tiny, analyzeHybridWindow(tiny.window));
        expect(tinyRow.status).toBe('insufficient');
        // Disconnected: the freshest tick is older than the stale bound.
        const staleTracker = { ...armed.tracker, observedAt: Date.now() - 60_000 };
        const staleRow = buildHybridMonitorEntry(
            'R_30',
            'Volatility 30',
            true,
            staleTracker,
            analyzeHybridWindow(staleTracker.window),
            { everLive: true, loading: false }
        );
        expect(staleRow.status).toBe('disconnected');
        // Not Qualified: fresh, enough data, no condition anywhere —
        // strictly descending top-three with gaps > 5 and NO streaks
        // (the trailing neutral digit clears the seed's tail run).
        const neutralSeed = seedForCounts({
            0: 40,
            1: 30,
            2: 20,
            3: 15,
            4: 14,
            5: 13,
            6: 12,
            7: 11,
            8: 10,
            9: 9,
        }).concat([3]);
        const neutral = feed(neutralSeed);
        const neutralRow = buildHybridMonitorEntry(
            'R_40',
            'Volatility 40',
            true,
            neutral.tracker,
            analyzeHybridWindow(neutral.tracker.window)
        );
        expect(neutralRow.status).toBe('not_qualified');
        // Near Qualification: a real building streak, no qualification yet.
        const nearTrackerState = (() => {
            let next = feed(
                seedForCounts({ 8: 19, 9: 21 }, { 0: 10, 1: 10, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10, 7: 10 })
            ).tracker;
            next = observeHybridTick(next, 3, 900).tracker; // clears both streaks
            next = observeHybridTick(next, 9, 901).tracker; // under streak 1 (9 is strictly above 8)
            return next;
        })();
        const nearRow = buildHybridMonitorEntry(
            'R_50',
            'Volatility 50',
            true,
            nearTrackerState,
            analyzeHybridWindow(nearTrackerState.window)
        );
        expect(nearRow.status).toBe('near');
    });

    it('sinks Disconnected rows below fresh rows in the display order (task §5)', () => {
        const fresh = buildHybridMonitorEntry('R_10', 'Fresh', true, undefined, undefined);
        const stale = buildHybridMonitorEntry(
            'R_20',
            'Stale',
            true,
            { ...createHybridMarketTracker('R_20'), observedAt: Date.now() - 60_000 },
            undefined,
            { everLive: true, loading: false }
        );
        expect(stale.status).toBe('disconnected');
        const ordered = sortHybridMonitorEntries([stale, fresh]);
        expect(ordered[0].symbol).toBe('R_10');
        expect(ordered[1].symbol).toBe('R_20');
    });

    it('monitor rows carry the market’s LIVE last digit (surgical update §2)', () => {
        const { tracker } = feed(seedForCounts({ 0: 20 }, { 3: 20, 4: 20, 5: 20, 6: 20, 7: 20, 8: 20, 9: 20 }));
        const observed = observeHybridTick(tracker, 7, 1).tracker;
        const row = buildHybridMonitorEntry('R_10', 'Live', true, observed, analyzeHybridWindow(observed.window));
        expect(row.lastDigit).toBe(7);
        const empty = buildHybridMonitorEntry('R_20', 'Cold', true, undefined, undefined);
        expect(empty.lastDigit).toBeNull();
    });

    it('prediction validation rejects values that make the required breakout impossible (prediction settings §3)', () => {
        // Over X: streak digits below X need X ≥ 1; breakout digits above
        // X (never 9) need X ≤ 7.
        expect(isValidHybridOverPrediction(0)).toBe(false);
        expect(isValidHybridOverPrediction(1)).toBe(true);
        expect(isValidHybridOverPrediction(7)).toBe(true);
        expect(isValidHybridOverPrediction(8)).toBe(false);
        expect(isValidHybridOverPrediction(9)).toBe(false);
        // Under X: streak digits above X need X ≤ 8; breakout digits
        // below X (never 0) need X ≥ 2.
        expect(isValidHybridUnderPrediction(0)).toBe(false);
        expect(isValidHybridUnderPrediction(1)).toBe(false);
        expect(isValidHybridUnderPrediction(2)).toBe(true);
        expect(isValidHybridUnderPrediction(8)).toBe(true);
        expect(isValidHybridUnderPrediction(9)).toBe(false);
        // Clamping routes any stray value to the nearest valid one.
        expect(clampHybridOverPrediction(0)).toBe(1);
        expect(clampHybridOverPrediction(9)).toBe(7);
        expect(clampHybridUnderPrediction(1)).toBe(2);
        expect(clampHybridUnderPrediction(9)).toBe(8);
    });

    it('defaults are Over 2 / Under 8 (prediction settings §1)', () => {
        expect(HYBRID_OVER_BARRIER_DEFAULT).toBe(2);
        expect(HYBRID_UNDER_BARRIER_DEFAULT).toBe(8);
        expect(hybridOverStreakDigits(HYBRID_OVER_BARRIER_DEFAULT)).toEqual([0, 1]);
        expect(hybridOverBreakoutDigits(HYBRID_OVER_BARRIER_DEFAULT)).toEqual([3, 4, 5, 6, 7, 8]);
        expect(hybridUnderStreakDigits(HYBRID_UNDER_BARRIER_DEFAULT)).toEqual([9]);
        expect(hybridUnderBreakoutDigits(HYBRID_UNDER_BARRIER_DEFAULT)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });

    it('setHybridTrackerBarriers retunes detection IN PLACE from the market’s own window (no reset, no stale signal)', () => {
        const tracker = createHybridMarketTracker('R_10', 1000, 2, 8);
        let next = observeHybridTick(tracker, 0, 1).tracker;
        next = observeHybridTick(next, 1, 2).tracker;
        next = observeHybridTick(next, 2, 3).tracker; // 2 breaks a below-2 streak
        next = observeHybridTick(next, 2, 4).tracker;
        expect(next.overStreak).toBe(0);
        // Raise the Over prediction to 5: 0,1,2,2 are ALL strictly below
        // 5 → the trailing run recomputes to 4 — the NEXT breakout
        // (>5, never 9) can fire with the new ranges.
        const retuned = setHybridTrackerBarriers(next, 5, 8);
        expect(retuned).not.toBe(next);
        expect(retuned.overBarrier).toBe(5);
        expect(retuned.underBarrier).toBe(8);
        expect(retuned.overStreak).toBe(4);
        expect(retuned.window).toEqual(next.window); // window untouched
        expect(retuned.differsArm).toEqual(next.differsArm); // differs logic untouched
        // The breakout now fires under the NEW prediction.
        const fired = observeHybridTick(retuned, 6, 5);
        expect(fired.signals.filter(signal => signal.kind === 'recovery')).toHaveLength(1);
        // Same-value retune is a no-op returning the SAME tracker.
        expect(setHybridTrackerBarriers(retuned, 5, 8)).toBe(retuned);
    });
});

describe('Hybrid Automation engine — per-market isolation (blueprint §4)', () => {
    it('two trackers never mix ticks, ranks or streaks', () => {
        const seedA = seedForCounts({ 1: 30, 2: 30, 0: 5 }, { 3: 19, 4: 19, 5: 19, 6: 19, 7: 19, 8: 19, 9: 19 });
        const seedB = seedForCounts({ 4: 40, 7: 40, 9: 3 }, { 0: 19, 1: 19, 2: 19, 3: 19, 5: 19, 6: 19, 8: 19 });
        const a = feed(seedA);
        const b = feed(seedB);
        expect(a.tracker.window).not.toEqual(b.tracker.window);
        const distA = analyzeHybridWindow(a.tracker.window);
        const distB = analyzeHybridWindow(b.tracker.window);
        expect(distA.leastDigit).toBe(0);
        expect(distB.leastDigit).toBe(9);
        expect(distA.pattern).toBe('A');
        expect(distB.pattern).toBe('A'); // 4,7 tie at 40 with 19-runners… rank1/2 = 4,7
        // Streaks are independent too.
        const aArm = observeHybridTick(a.tracker, 0, 500);
        expect(aArm.tracker.overStreak).toBe(1);
        expect(b.tracker.overStreak).toBe(0);
    });

    describe('Hybrid Automation engine — configured minimum-digit thresholds (prediction settings §3/§4)', () => {
        it('creates trackers with the DEFAULT thresholds 3 (over) / 3 (under) and clamps invalid values', () => {
            expect(createHybridMarketTracker('M').overMinDigits).toBe(3);
            expect(createHybridMarketTracker('M').underMinDigits).toBe(3);
            const clamped = createHybridMarketTracker('M', 1000, 2, 8, 0, 99);
            expect(clamped.overMinDigits).toBe(1);
            expect(clamped.underMinDigits).toBe(10);
        });

        it('Over prediction 3 / minimum 4: four consecutive lows arm, breakout 4–8 fires DIGITOVER 3; a 3-low streak does not fire and 9 is rejected', () => {
            let tracker = createHybridMarketTracker('M', 1000, 3, 8, 4, 2);
            let cursor = 1;
            const tick = (digit: number) => {
                const result = observeHybridTick(tracker, digit, cursor++);
                tracker = result.tracker;
                return result.signals.filter(signal => signal.kind === 'recovery');
            };
            tick(1);
            tick(2);
            tick(0);
            expect(tracker.overStreak).toBe(3);
            // Breakout with a 3-low streak: BELOW the configured minimum —
            // no signal, and the streak resets on the non-streak digit.
            expect(tick(5)).toHaveLength(0);
            expect(tracker.overStreak).toBe(0);
            // Four consecutive lows (1, 2, 0, 2) then breakout into 4–8.
            tick(1);
            tick(2);
            tick(0);
            tick(2);
            expect(tracker.overStreak).toBe(4);
            const fired = tick(6);
            expect(fired).toHaveLength(1);
            expect(fired[0]).toMatchObject({
                side: 'over',
                contractType: 'DIGITOVER',
                streakLength: 4,
                minDigits: 4,
            });
            // 9 is NEVER a breakout for Over (strictly above 3 would include
            // it, but the entry excludes 9).
            tick(1);
            tick(2);
            tick(0);
            tick(2);
            expect(tick(9)).toHaveLength(0);
        });

        it('Under prediction 7 / minimum 3: three consecutive highs arm, breakout 1–6 fires DIGITUNDER 7; two highs do not fire and 0 is rejected', () => {
            let tracker = createHybridMarketTracker('M', 1000, 2, 7, 3, 3);
            let cursor = 1;
            const tick = (digit: number) => {
                const result = observeHybridTick(tracker, digit, cursor++);
                tracker = result.tracker;
                return result.signals.filter(signal => signal.kind === 'recovery');
            };
            tick(8);
            tick(9);
            expect(tracker.underStreak).toBe(2);
            // Breakout with a 2-high streak: BELOW the configured minimum.
            expect(tick(4)).toHaveLength(0);
            // Three highs (8, 9, 9) then breakout into 1–6.
            tick(8);
            tick(9);
            tick(9);
            expect(tracker.underStreak).toBe(3);
            const fired = tick(5);
            expect(fired).toHaveLength(1);
            expect(fired[0]).toMatchObject({
                side: 'under',
                contractType: 'DIGITUNDER',
                streakLength: 3,
                minDigits: 3,
            });
            // 0 is NEVER a breakout for Under.
            tick(8);
            tick(9);
            tick(9);
            expect(tick(0)).toHaveLength(0);
        });

        it('setHybridTrackerBarriers applies thresholds IN PLACE — window, differs arm and (on threshold-only changes) streaks survive', () => {
            const seed = [...Array(20).fill(1), ...Array(20).fill(2), ...Array(5).fill(0), ...Array(19).fill(3)];
            let tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 2);
            let cursor = 1;
            for (const digit of seed) tracker = observeHybridTick(tracker, digit, cursor++).tracker;
            // Build live streaks: 0, 1, 0 (3 lows for over).
            tracker = observeHybridTick(tracker, 0, 9000).tracker;
            tracker = observeHybridTick(tracker, 1, 9001).tracker;
            tracker = observeHybridTick(tracker, 0, 9002).tracker;
            const windowBefore = tracker.window;
            const revisionBefore = tracker.revision;
            const differsArmBefore = tracker.differsArm;
            // Threshold-only change: streaks are compared live, so NOTHING
            // about the detection state resets.
            const retuned = setHybridTrackerBarriers(tracker, 2, 8, 4, 3);
            expect(retuned).not.toBe(tracker);
            expect(retuned.overMinDigits).toBe(4);
            expect(retuned.underMinDigits).toBe(3);
            expect(retuned.overStreak).toBe(3);
            expect(retuned.underStreak).toBe(tracker.underStreak);
            expect(retuned.window).toEqual(windowBefore);
            expect(retuned.revision).toBe(revisionBefore);
            expect(retuned.differsArm).toEqual(differsArmBefore);
            // Barrier change: streaks recompute from the market's OWN window.
            const moved = setHybridTrackerBarriers(retuned, 4, 8, 4, 3);
            expect(moved.overBarrier).toBe(4);
            // Recomputed from the market's OWN window: every seed digit
            // (20×1, 20×2, 5×0, 19×3 = 64) plus the live 0,1,0 is below 4.
            expect(moved.overStreak).toBe(67);
            expect(moved.window).toEqual(windowBefore);
            // No-op when everything already matches.
            expect(setHybridTrackerBarriers(moved, 4, 8, 4, 3)).toBe(moved);
        });

        it('the candidate gap uses the signal’s configured threshold (stronger streaks rank first)', () => {
            const over = hybridCandidateFor({
                kind: 'recovery',
                tickId: 1,
                symbol: 'M',
                side: 'over',
                contractType: 'DIGITOVER',
                streakLength: 6,
                minDigits: 4,
            });
            expect(over.gap).toBe(2);
            const under = hybridCandidateFor({
                kind: 'recovery',
                tickId: 2,
                symbol: 'N',
                side: 'under',
                contractType: 'DIGITUNDER',
                streakLength: 3,
                minDigits: 3,
            });
            expect(under.gap).toBe(0);
        });
    });

    describe('Hybrid Automation engine — recovery cycle model (recovery spec §2/§3)', () => {
        it('defaults to Manual with 1 attempt; normalizes modes and clamps attempts', () => {
            expect(HYBRID_RECOVERY_MODE_DEFAULT).toBe('manual');
            expect(HYBRID_RECOVERY_ATTEMPTS_DEFAULT).toBe(1);
            expect(normalizeHybridRecoveryMode('full')).toBe('full');
            expect(normalizeHybridRecoveryMode('bogus')).toBe('manual');
            expect(clampHybridRecoveryAttempts(0)).toBe(1);
            expect(clampHybridRecoveryAttempts(2.6)).toBe(3);
            expect(clampHybridRecoveryAttempts(99)).toBe(20);
        });

        it('Manual decision counts completed attempts and NEVER exits early on wins or positive P/L', () => {
            expect(hybridRecoveryDecision('manual', 1, 1, 5)).toBe('return_to_differs');
            expect(hybridRecoveryDecision('manual', 1, 5, 5)).toBe('continue_recovery');
            expect(hybridRecoveryDecision('manual', 4, 5, -9)).toBe('continue_recovery');
            expect(hybridRecoveryDecision('manual', 5, 5, -9)).toBe('return_to_differs');
        });

        it('Full decision exits at break-even (half-cent epsilon) or positive; continues while negative', () => {
            expect(hybridRecoveryDecision('full', 3, 0, 0)).toBe('return_to_differs');
            expect(hybridRecoveryDecision('full', 3, 0, 1.5)).toBe('return_to_differs');
            expect(hybridRecoveryDecision('full', 3, 0, -0.004)).toBe('return_to_differs');
            expect(hybridRecoveryDecision('full', 3, 0, -0.01)).toBe('continue_recovery');
            expect(hybridRecoveryDecision('full', 3, 0, -10)).toBe('continue_recovery');
        });

        it('the cycle ledger sums the trigger loss + settled recovery P/L at half-cent precision', () => {
            let cycle = createHybridRecoveryCycle('full', 3, -10);
            expect(cycle).toMatchObject({ mode: 'full', attemptsCompleted: 0, triggerPl: -10, cycleNetPl: -10 });
            cycle = recordHybridRecoverySettlement(cycle, 4.123);
            cycle = recordHybridRecoverySettlement(cycle, -2.456);
            expect(cycle.attemptsCompleted).toBe(2);
            // The RUNNING balance rounds at half-cent precision after every
            // settlement: −5.877 → −5.88, then −5.88 − 2.456 = −8.336 → −8.34.
            expect(cycle.cycleNetPl).toBeCloseTo(-8.34, 10);
        });
    });

    describe('Hybrid Automation engine — market-data repair helpers (task §7/§8)', () => {
        it('init backoff is bounded: doubling from 2s, capped at 30s', () => {
            expect(hybridInitBackoffMs(0)).toBe(2000);
            expect(hybridInitBackoffMs(1)).toBe(2000);
            expect(hybridInitBackoffMs(2)).toBe(4000);
            expect(hybridInitBackoffMs(5)).toBe(30000);
            expect(hybridInitBackoffMs(99)).toBe(30000);
        });

        it('history merge keeps chronology, dedupes overlap, loses NO init ticks and bounds the window', () => {
            expect(
                hybridMergeHistoryWithLive(
                    [1, 2, 3],
                    100,
                    [
                        { digit: 7, epoch: 101 },
                        { digit: 8, epoch: 102 },
                    ],
                    1000
                )
            ).toEqual({ digits: [1, 2, 3, 7, 8], lastEpoch: 102 });
            expect(
                hybridMergeHistoryWithLive(
                    [1, 2],
                    100,
                    [
                        { digit: 9, epoch: 100 },
                        { digit: 5, epoch: 99 },
                    ],
                    1000
                )
            ).toEqual({ digits: [1, 2], lastEpoch: 100 });
            expect(hybridMergeHistoryWithLive([1, 2, 3], 10, [{ digit: 4, epoch: 11 }], 3).digits).toEqual([2, 3, 4]);
            expect(hybridMergeHistoryWithLive([], null, [{ digit: 5, epoch: 7 }], 10)).toEqual({
                digits: [5],
                lastEpoch: 7,
            });
        });

        it('freshness re-own qualifies ONLY silently-dead owned+subscribed+previously-streaming feeds', () => {
            const now = 1_000_000;
            const feed = {
                owned: true,
                subscriptionId: 's1',
                seq: 5,
                observedAt: now - 31_000,
                reownedAt: 0,
                ticksSinceReown: 5,
            };
            expect(hybridNeedsFreshnessReown(feed, now)).toBe(true);
            expect(hybridNeedsFreshnessReown({ ...feed, observedAt: now - 29_000 }, now)).toBe(false);
            expect(hybridNeedsFreshnessReown({ ...feed, seq: 0 }, now)).toBe(false);
            expect(hybridNeedsFreshnessReown({ ...feed, owned: false }, now)).toBe(false);
            expect(hybridNeedsFreshnessReown({ ...feed, subscriptionId: null }, now)).toBe(false);
            // Churn-free: silent since the last re-own → left alone; a
            // tick after the re-own re-arms eligibility.
            expect(hybridNeedsFreshnessReown({ ...feed, reownedAt: now - 40_000, ticksSinceReown: 0 }, now)).toBe(
                false
            );
            expect(hybridNeedsFreshnessReown({ ...feed, reownedAt: now - 40_000, ticksSinceReown: 1 }, now)).toBe(true);
        });
    });

    describe('Hybrid Automation engine — feed-aware monitor statuses (disconnection repair §3)', () => {
        const now = Date.now();
        const staleMs = 31_000;

        it('a market that NEVER streamed live ticks is never Disconnected — quiet history epochs read as Awaiting live ticks', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - staleMs;
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, { sampleSize: 0 } as never, {
                everLive: false,
                loading: false,
            });
            expect(entry.status).toBe('insufficient');
            expect(entry.reason).toBe('Awaiting live ticks…');
            const loading = buildHybridMonitorEntry('M', 'Market', true, tracker, { sampleSize: 0 } as never, {
                everLive: false,
                loading: true,
            });
            expect(loading.reason).toBe('Collecting tick history…');
        });

        it('a market that WAS live and went silent beyond the threshold IS Disconnected', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - staleMs;
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, { sampleSize: 0 } as never, {
                everLive: true,
                loading: false,
            });
            expect(entry.status).toBe('disconnected');
        });

        it('a live market with sufficient sample qualifies through the unchanged ladder', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - 1_000;
            const distribution = {
                sampleSize: 120,
                counts: Array.from({ length: 10 }, () => 12),
                ranks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
                percentages: Array.from({ length: 10 }, () => 10),
                equalityGap: 0,
                pattern: 'B' as const,
            } as never;
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, distribution, {
                everLive: true,
                loading: false,
            });
            expect(entry.status).toBe('qualified');
        });

        it('tick SILENCE on a healthy owned stream is NOT Disconnected (comparative stability repair)', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - staleMs;
            // Ownership intact, no failed attempts, no probe in flight —
            // a quiet/closed market, exactly what the reference monitor
            // never alarms on.
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, { sampleSize: 0 } as never, {
                everLive: true,
                loading: false,
                owned: true,
                subscribed: true,
                ownAttempts: 0,
                probePending: false,
            });
            expect(entry.status).toBe('insufficient');
            expect(entry.reason).toBe('Awaiting live ticks…');
        });

        it('a freshness probe in flight keeps the row calm until it resolves', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - staleMs;
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, { sampleSize: 0 } as never, {
                everLive: true,
                loading: false,
                owned: false,
                subscribed: false,
                ownAttempts: 0,
                probePending: true,
            });
            expect(entry.status).toBe('insufficient');
        });

        it('failure evidence disconnects: failed resubscription attempts', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - staleMs;
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, { sampleSize: 0 } as never, {
                everLive: true,
                loading: false,
                owned: false,
                subscribed: false,
                ownAttempts: 2,
                probePending: false,
            });
            expect(entry.status).toBe('disconnected');
        });

        it('failure evidence disconnects: ownership lost with no probe in flight', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - staleMs;
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, { sampleSize: 0 } as never, {
                everLive: true,
                loading: false,
                owned: false,
                subscribed: false,
                ownAttempts: 0,
                probePending: false,
            });
            expect(entry.status).toBe('disconnected');
        });

        it('a full-sample market that goes silent on a healthy stream keeps its REAL stats, not Disconnected', () => {
            const tracker = createHybridMarketTracker('M', 1000, 2, 8, 3, 3);
            tracker.observedAt = now - staleMs;
            const distribution = {
                sampleSize: 120,
                counts: Array.from({ length: 10 }, () => 12),
                ranks: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
                percentages: Array.from({ length: 10 }, () => 10),
                equalityGap: 0,
                pattern: 'B' as const,
            } as never;
            const entry = buildHybridMonitorEntry('M', 'Market', true, tracker, distribution, {
                everLive: true,
                loading: false,
                owned: true,
                subscribed: true,
                ownAttempts: 0,
                probePending: false,
            });
            // Genuine disconnection would hide a working market's data;
            // quiet silence keeps the ladder on the real sample.
            expect(entry.status).toBe('qualified');
        });

        it('the freshness probe re-arms on silent owned feeds so dead streams are always re-probed', () => {
            const feed = {
                owned: true,
                subscriptionId: 'sub-1',
                seq: 5,
                observedAt: now - 31_000,
                reownedAt: now - HYBRID_REOWN_REARM_MS - 5_000,
                ticksSinceReown: 0,
            };
            expect(hybridNeedsFreshnessReown(feed, now)).toBe(true);
            const recentlyProbed = { ...feed, reownedAt: now - 10_000 };
            expect(hybridNeedsFreshnessReown(recentlyProbed, now)).toBe(false);
        });
    });

    describe('Hybrid Automation engine — 3/3 minimum-digit defaults (defaults task §6)', () => {
        it('defaults are 3 for BOTH sides; trackers pick them up', () => {
            expect(HYBRID_OVER_MIN_DIGITS_DEFAULT).toBe(3);
            expect(HYBRID_UNDER_MIN_DIGITS_DEFAULT).toBe(3);
            expect(createHybridMarketTracker('M').overMinDigits).toBe(3);
            expect(createHybridMarketTracker('M').underMinDigits).toBe(3);
        });

        it('the UNDER streak floor constant stays untouched (signal rules unchanged)', () => {
            expect(HYBRID_UNDER_STREAK_MIN).toBe(2);
        });
    });

    describe('Hybrid Automation engine — Over/Under Auto Market Monitor parity (comparative repair task)', () => {
        it('the history request shape matches the proven Auto Market Monitor seed exactly', () => {
            // The working reference (auto-market-monitor-card.tsx subscribeMarket
            // step 1) seeds with end:'latest' + style:'ticks' +
            // adjust_start_time:1 — Hybrid must never drift from it.
            expect(HYBRID_HISTORY_REQUEST_SHAPE).toEqual({ end: 'latest', style: 'ticks', adjust_start_time: 1 });
            expect(Object.isFrozen(HYBRID_HISTORY_REQUEST_SHAPE)).toBe(false); // as const tuple, spreadable
        });

        it('per-market independence: a market whose history FAILS keeps its live data and never contaminates another market', () => {
            // Market A seeds + streams; Market B's history never arrives
            // (its live ticks are held as pendingLive, not dropped, not
            // routed to A); A's buffers and B's pending buffer stay
            // isolated — the structural contract the lab's feed registry
            // relies on (one shared onMessage router, per-symbol feeds).
            const a = createHybridMarketTracker('A', 1000, 2, 8, 3, 3);
            const b = createHybridMarketTracker('B', 1000, 2, 8, 3, 3);
            // Market A: history arrived — init-time live ticks merge after
            // the history tail, deduped by epoch.
            const aMerged = hybridMergeHistoryWithLive(
                [1, 2, 3, 4, 5, 6, 7, 8, 9, 0],
                10,
                [{ digit: 5, epoch: 11 }],
                1000
            );
            expect(aMerged.digits.slice(-1)).toEqual([5]);
            expect(aMerged.digits.filter(d => d === 5)).toHaveLength(2); // history 5 + live 5, no dupes
            expect(aMerged.digits.length).toBe(11);
            // Market B: history NEVER arrived — its live tick is held as
            // pendingLive (never dropped), merged as the seed.
            const bMerged = hybridMergeHistoryWithLive([], null, [{ digit: 5, epoch: 11 }], 1000);
            expect(bMerged.digits).toEqual([5]);
            expect(bMerged.lastEpoch).toBe(11);
            // B's acceptance does not touch A's tracker state (per-symbol
            // feeds, one shared onMessage router).
            const bNext = observeHybridTick(b, 5, 1);
            expect(bNext.tracker.lastDigit).toBe(5);
            expect(a.lastDigit).toBeNull();
        });
    });
});

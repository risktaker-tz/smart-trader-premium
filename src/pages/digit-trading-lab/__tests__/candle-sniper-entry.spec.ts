// ═══════════════════════════════════════════════════════════════════
// Candle Sniper Entry — pure eligibility math.
//
// Covers the entry-engine matrix: granularity resolution (seconds,
// minutes, hours, days, invalid values), Opening Candle detection
// (fires on the boundary instant itself — the previous candle's close
// IS the new candle's open — eligible only during the boundary second,
// never before it, missed openings never replayed or purchased late)
// and Closed Candle execution (fires in the FINAL SECOND of the current
// candle, never the next candle's first second; qualification on
// genuinely completed candles only — bullish, bearish, any, count of
// one, multiple candles, insufficient history, one purchase per closing
// window, stale completions after an outage, no double-counting of the
// forming candle, and one-second candles where the windows coincide).
// ═══════════════════════════════════════════════════════════════════

import {
    evaluateSniperClosed,
    evaluateSniperOpening,
    formatSniperInterval,
    getSniperQualifyingCount,
    resolveSniperGranularity,
    SNIPER_CANDLE_GRANULARITIES,
    sniperCandleMatches,
    SNIPER_OPEN_WINDOW_SECONDS,
} from '../candle-sniper-entry';

const candle = (epoch: number, open: number, close: number) => ({ epoch, open, close });
const bull = (epoch: number) => candle(epoch, 100, 110);
const bear = (epoch: number) => candle(epoch, 110, 100);
const doji = (epoch: number) => candle(epoch, 105, 105);

describe('resolveSniperGranularity — supported provider intervals only', () => {
    it('passes through exact supported values for every timeframe unit', () => {
        expect(resolveSniperGranularity(60, 's')).toBe(60);
        expect(resolveSniperGranularity(1, 'm')).toBe(60);
        expect(resolveSniperGranularity(5, 'm')).toBe(300);
        expect(resolveSniperGranularity(15, 'm')).toBe(900);
        expect(resolveSniperGranularity(30, 'm')).toBe(1800);
        expect(resolveSniperGranularity(1, 'h')).toBe(3600);
        expect(resolveSniperGranularity(4, 'h')).toBe(14400);
        expect(resolveSniperGranularity(1, 'd')).toBe(86400);
    });

    it('snaps unsupported values DOWN to the nearest served interval', () => {
        expect(resolveSniperGranularity(45, 's')).toBe(60);
        expect(resolveSniperGranularity(90, 's')).toBe(60);
        expect(resolveSniperGranularity(2, 'm')).toBe(120);
        expect(resolveSniperGranularity(7, 'm')).toBe(300);
        expect(resolveSniperGranularity(150, 'm')).toBe(7200);
        expect(resolveSniperGranularity(2000, 'm')).toBe(86400);
        expect(resolveSniperGranularity(2, 'd')).toBe(86400);
    });

    it('rejects invalid values without fabricating an interval', () => {
        expect(resolveSniperGranularity(0, 'm')).toBe(60);
        expect(resolveSniperGranularity(-5, 'm')).toBe(60);
        expect(resolveSniperGranularity(NaN, 'm')).toBe(60);
        // Non-finite numbers are invalid too — smallest supported interval.
        expect(resolveSniperGranularity(Infinity, 'm')).toBe(60);
        expect(SNIPER_CANDLE_GRANULARITIES).toContain(resolveSniperGranularity(0.5, 'm'));
    });
});

describe('evaluateSniperOpening — fires on the boundary instant itself', () => {
    const G = 60;
    const NOON = 12 * 3600;

    it('is eligible only during the boundary second [S, S+1)', () => {
        // The 12:00 candle opens at NOON; the previous candle's close IS
        // this opening — the engine fires on that instant, with no wait
        // into the new candle.
        const verdict = evaluateSniperOpening(NOON, G, null);
        expect(verdict.decision).toBe('eligible');
        expect(verdict.openEpoch).toBe(NOON);
        expect(verdict.secondsSinceOpen).toBe(0);
        expect(verdict.secondsToNextOpening).toBe(G);
        expect(SNIPER_OPEN_WINDOW_SECONDS).toBe(0);
    });

    it('never treats a second after the boundary as the opening', () => {
        // 12:00:05 is NOT an Opening Candle entry (and neither is 12:00:01
        // — the boundary second [S, S+1) has already passed).
        expect(evaluateSniperOpening(NOON + 5, G, null).decision).toBe('missed');
        expect(evaluateSniperOpening(NOON + 1, G, null).decision).toBe('missed');
        expect(evaluateSniperOpening(NOON + 5, G, null).openEpoch).toBe(NOON);
        expect(evaluateSniperOpening(NOON + 5, G, null).secondsToNextOpening).toBe(G - 5);
    });

    it('never fires for the same opening event twice', () => {
        const first = evaluateSniperOpening(NOON, G, null);
        expect(first.decision).toBe('eligible');
        // The engine consumed this opening — the same boundary second now
        // waits instead of purchasing again.
        const second = evaluateSniperOpening(NOON, G, first.openEpoch);
        expect(second.decision).toBe('waiting');
        expect(evaluateSniperOpening(NOON + 30, G, first.openEpoch).decision).toBe('waiting');
    });

    it('never fires before the candle opening', () => {
        // Last second of the 11:59 candle: the 12:00 opening has not
        // happened yet, and the 11:59 opening was already consumed — the
        // engine waits instead of purchasing early.
        const verdict = evaluateSniperOpening(NOON - 1, G, NOON - G + 1);
        expect(verdict.decision).toBe('waiting');
        expect(verdict.openEpoch).toBe(NOON - G);
    });

    it('works for hour and day timeframes on their exact boundaries', () => {
        const hourly = evaluateSniperOpening(12 * 3600, 3600, null);
        expect(hourly.decision).toBe('eligible');
        expect(hourly.openEpoch).toBe(12 * 3600);
        const daily = evaluateSniperOpening(86400 * 5, 86400, null);
        expect(daily.decision).toBe('eligible');
        expect(daily.openEpoch).toBe(86400 * 5);
        // Seconds into the period are missed — not opening entries.
        expect(evaluateSniperOpening(12 * 3600 + 5, 3600, null).decision).toBe('missed');
    });

    it('treats every second of a one-second candle as a boundary', () => {
        // The opening and closing windows coincide; the selected mode and
        // the per-window consumption keep execution single-shot.
        expect(evaluateSniperOpening(1000, 1, null).decision).toBe('eligible');
        expect(evaluateSniperOpening(1001, 1, 1000).decision).toBe('eligible');
        expect(evaluateSniperOpening(1001, 1, 1001).decision).toBe('waiting');
    });
});

describe('sniperCandleMatches and getSniperQualifyingCount — direction semantics', () => {
    it('bullish matches rising candles; bearish falling ones', () => {
        expect(sniperCandleMatches(bull(1), 'bullish')).toBe(true);
        expect(sniperCandleMatches(bear(1), 'bullish')).toBe(false);
        expect(sniperCandleMatches(bear(1), 'bearish')).toBe(true);
        expect(sniperCandleMatches(bull(1), 'bearish')).toBe(false);
    });

    it('a doji matches neither direction — and Any removes the restriction', () => {
        expect(sniperCandleMatches(doji(1), 'bullish')).toBe(false);
        expect(sniperCandleMatches(doji(1), 'bearish')).toBe(false);
        expect(sniperCandleMatches(doji(1), 'any')).toBe(true);
        expect(sniperCandleMatches(bull(1), 'any')).toBe(true);
        expect(sniperCandleMatches(bear(1), 'any')).toBe(true);
    });

    it('counts the trailing consecutive run, capped at the requirement', () => {
        const candles = [bull(1), bull(2), doji(3), bull(4), bull(5)];
        expect(getSniperQualifyingCount(candles, 'bullish', 3)).toBe(2);
        expect(getSniperQualifyingCount(candles, 'bearish', 3)).toBe(0);
        expect(getSniperQualifyingCount(candles, 'any', 3)).toBe(3);
        expect(getSniperQualifyingCount([bull(1)], 'bullish', 5)).toBe(1);
    });
});

describe('evaluateSniperClosed — fires in the final second of the current candle', () => {
    const G = 60;
    // The CURRENT (forming) candle spans [12:05:00, 12:06:00); its final
    // second is 12:05:59. The latest genuinely completed candle is the
    // one that closed at 12:05:00 (epoch 12:04).
    const S = 12 * 3600 + 5 * 60;
    const FINAL = S + G - 1;

    it('waits outside the final second even when qualified', () => {
        const closed = [bull(S - 3 * G), bull(S - 2 * G), bull(S - G)];
        const mid = evaluateSniperClosed(closed, 'bullish', 3, S + 30, G, null);
        expect(mid.decision).toBe('waiting');
        expect(mid.entryEpoch).toBe(S);
        // One second past the window is already the next candle's first
        // second — never an execution moment.
        expect(evaluateSniperClosed(closed, 'bullish', 3, S + G, G, null).decision).toBe('waiting');
    });

    it('executes in the final second on three consecutive bullish candles', () => {
        const closed = [bull(S - 3 * G), bull(S - 2 * G), bull(S - G)];
        const verdict = evaluateSniperClosed(closed, 'bullish', 3, FINAL, G, null);
        expect(verdict.decision).toBe('eligible');
        expect(verdict.qualifyingCount).toBe(3);
        expect(verdict.lastClosedEpoch).toBe(S - G);
        expect(verdict.entryEpoch).toBe(S);
    });

    it('qualifies two bearish candles and rejects a broken streak', () => {
        const qualified = [bear(S - 2 * G), bear(S - G)];
        expect(evaluateSniperClosed(qualified, 'bearish', 2, FINAL, G, null).decision).toBe('eligible');
        // A doji in the middle breaks the consecutive bearish requirement.
        const broken = [bear(S - 3 * G), doji(S - 2 * G), bear(S - G)];
        const verdict = evaluateSniperClosed(broken, 'bearish', 2, FINAL, G, null);
        expect(verdict.decision).toBe('unqualified');
        expect(verdict.qualifyingCount).toBe(1);
    });

    it('evaluates Any without imposing a direction restriction', () => {
        const mixed = [bull(S - 3 * G), doji(S - 2 * G), bear(S - G)];
        const verdict = evaluateSniperClosed(mixed, 'any', 3, FINAL, G, null);
        expect(verdict.decision).toBe('eligible');
        expect(verdict.qualifyingCount).toBe(3);
    });

    it('handles a candle count of one', () => {
        expect(evaluateSniperClosed([bull(S - G)], 'bullish', 1, FINAL, G, null).decision).toBe('eligible');
        expect(evaluateSniperClosed([doji(S - G)], 'bullish', 1, FINAL, G, null).decision).toBe('unqualified');
    });

    it('skips the window when history is insufficient — never fabricates candles', () => {
        const verdict = evaluateSniperClosed([bull(S - G)], 'bullish', 3, FINAL, G, null);
        expect(verdict.decision).toBe('unqualified');
        expect(verdict.qualifyingCount).toBe(1);
        expect(evaluateSniperClosed([], 'any', 1, FINAL, G, null).decision).toBe('unqualified');
        // Mid-candle the same state simply waits for the final second.
        expect(evaluateSniperClosed([bull(S - G)], 'bullish', 3, S + 10, G, null).decision).toBe('waiting');
    });

    it('never counts the forming candle as completed', () => {
        // bull(S) is the CURRENT candle (it closes at S + G, after the
        // final second) — it must not join the qualification set.
        const withForming = [bull(S - G), bull(S)];
        const verdict = evaluateSniperClosed(withForming, 'bullish', 2, FINAL, G, null);
        expect(verdict.decision).toBe('unqualified');
        expect(verdict.lastClosedEpoch).toBe(S - G);
    });

    it('never repeats a purchase for the same closing window', () => {
        const closed = [bull(S - 2 * G), bull(S - G)];
        const first = evaluateSniperClosed(closed, 'bullish', 2, FINAL, G, null);
        expect(first.decision).toBe('eligible');
        // Consumed on the attempt — further polls inside the same final
        // second must not duplicate the entry.
        const repeat = evaluateSniperClosed(closed, 'bullish', 2, FINAL, G, first.entryEpoch);
        expect(repeat.decision).toBe('waiting');
        // The NEXT candle's final second is a fresh window.
        const nextClosed = [bull(S - G), bull(S)];
        const later = evaluateSniperClosed(nextClosed, 'bullish', 2, FINAL + G, G, first.entryEpoch);
        expect(later.decision).toBe('eligible');
        expect(later.entryEpoch).toBe(S + G);
    });

    it('treats a completion from an outage as stale — no replay on reconnect', () => {
        // The forming candle opened at 12:10; the newest closed candle is
        // from 12:08 — the 12:09 period was missed while disconnected.
        const staleS = 12 * 3600 + 10 * 60;
        const closed = [bull(staleS - 3 * G), bull(staleS - 2 * G)];
        const verdict = evaluateSniperClosed(closed, 'bullish', 2, staleS + G - 1, G, null);
        expect(verdict.decision).toBe('stale');
    });

    it('coincides with the opening window for one-second candles', () => {
        // Every second is both a closing and an opening instant; the
        // selected mode alone decides and the window consumption keeps
        // execution single-shot.
        const closed = [bull(998), bull(999)];
        const verdict = evaluateSniperClosed(closed, 'bullish', 2, 1000, 1, null);
        expect(verdict.decision).toBe('eligible');
        expect(verdict.entryEpoch).toBe(1000);
        // The candle with epoch 1000 closes at 1001 — still forming, not counted.
        expect(evaluateSniperClosed([bull(999), bull(1000)], 'bullish', 2, 1000, 1, null).decision).toBe(
            'unqualified'
        );
    });
});

describe('formatSniperInterval — journal labels use the resolved interval', () => {
    it('labels minutes, hours and days', () => {
        expect(formatSniperInterval(60)).toBe('1m');
        expect(formatSniperInterval(300)).toBe('5m');
        expect(formatSniperInterval(1800)).toBe('30m');
        expect(formatSniperInterval(3600)).toBe('1h');
        expect(formatSniperInterval(14400)).toBe('4h');
        expect(formatSniperInterval(86400)).toBe('1d');
    });
});

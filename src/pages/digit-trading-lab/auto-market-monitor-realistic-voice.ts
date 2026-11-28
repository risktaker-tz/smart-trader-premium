// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — OVER/UNDER AUTO MARKET MONITOR — REALISTIC VOICE PACK
//
// Pre-recorded, Kokoro-82M (Apache-2.0, voice "af_heart") replacements
// for the monitor's spoken sentences. The sentences are a small fixed
// grammar (phrase + market names + "and N more"), so instead of pulling
// a multi-megabyte speech model into the browser or calling any server,
// the monitor plays tiny pre-recorded MP3 clips (HTTP-cached after the
// first alert). That keeps the free Vercel Hobby plan viable at any
// user count — no per-user model download, no server compute, no
// third-party API — and the FIFO notification sequencer in
// auto-market-monitor-sounds.ts already guarantees playback can never
// interrupt trading (fire-and-forget, failure-safe, queue-capped).
//
// FLUENCY CONTRACT (why this pack never stumbles):
//   • A single-market alert plays ONE whole pre-recorded sentence clip
//     (sent-*) — a single natural intonation contour, zero stitching.
//   • Every multi-clip part uses CONTINUATION prosody: each clip ends
//     with a trailing comma (non-final pitch) and its natural pause is
//     BAKED into the clip tail at generation time, so the chain player
//     inserts no artificial gaps and no clip ends with the falling
//     "end of sentence" cadence that sounded like hesitating.
//   • Every clip is loudness-normalized (EBU R128 I=-16 LUFS), so the
//     Over/Under words and market names are always clearly heard.
//
// Design contracts:
//   • Clip ids map 1:1 to /assets/media/voice/<id>.mp3 files.
//   • Market clips are keyed by Deriv SYMBOL (stable across display
//     name changes) and come in four prosody variants
//     (-c continuation / -f final / -and-c / -and-f). A symbol without
//     any variant degrades the WHOLE sentence to the previous Web
//     Speech synthesis path (never a partial sentence, never silence).
//   • Every callback is failure-safe: any load/play error falls back
//     and the sequencer's finish() always fires — the queue never
//     stalls and trading is never touched.
// ═══════════════════════════════════════════════════════════════════════

/** Public path of the pre-recorded monitor voice pack. */
export const MONITOR_VOICE_PACK_BASE = '/assets/media/voice/';

/** Pseudo-clip: a longer pause between whole sentences (no file). */
export const MONITOR_VOICE_PAUSE_CLAUSE = 'pause-clause';
/** Pseudo-clip ids are never URLs — only real clip ids resolve to files. */
const MONITOR_VOICE_PSEUDO_CLIPS = new Set<string>([MONITOR_VOICE_PAUSE_CLAUSE]);

/** Continuation openers (singular/plural × side × event). Each ends
 * with "…on," — continuation pitch with the pause baked in. */
const MONITOR_VOICE_OPENER_CLIPS = [
    'opener-over-signal-found',
    'opener-over-signals-found',
    'opener-under-signal-found',
    'opener-under-signals-found',
    'opener-over-signal-disqualified',
    'opener-over-signals-disqualified',
    'opener-under-signal-disqualified',
    'opener-under-signals-disqualified',
];

/** Deriv symbol → market clip BASE id. These are ALL the markets the
 * site knows (monitor groups, boom/crash, step, forex, baskets, stocks,
 * crypto, commodities), so a future monitor group already has a voice.
 * Each base id has four prosody variants: -c, -f, -and-c, -and-f. */
export const MONITOR_MARKET_CLIP_BY_SYMBOL: Record<string, string> = {
    // Continuous indices
    R_10: 'market-R_10',
    R_25: 'market-R_25',
    R_50: 'market-R_50',
    R_75: 'market-R_75',
    R_100: 'market-R_100',
    // 1-second indices
    '1HZ10V': 'market-1HZ10V',
    '1HZ15V': 'market-1HZ15V',
    '1HZ25V': 'market-1HZ25V',
    '1HZ30V': 'market-1HZ30V',
    '1HZ50V': 'market-1HZ50V',
    '1HZ75V': 'market-1HZ75V',
    '1HZ90V': 'market-1HZ90V',
    '1HZ100V': 'market-1HZ100V',
    '1HZ150V': 'market-1HZ150V',
    '1HZ200V': 'market-1HZ200V',
    '1HZ250V': 'market-1HZ250V',
    '1HZ300V': 'market-1HZ300V',
    // Daily reset indices
    RDBULL: 'market-RDBULL',
    RDBEAR: 'market-RDBEAR',
    // Jump indices
    JD10: 'market-JD10',
    JD25: 'market-JD25',
    JD50: 'market-JD50',
    JD75: 'market-JD75',
    JD100: 'market-JD100',
    JD150: 'market-JD150',
    JD200: 'market-JD200',
    // Step indices
    STPRNG: 'market-STPRNG',
    STPRNG1: 'market-STPRNG1',
    STPRNG2: 'market-STPRNG2',
    STPRNG3: 'market-STPRNG3',
    STPRNG4: 'market-STPRNG4',
    STPRNG5: 'market-STPRNG5',
    stpRNG: 'market-stpRNG',
    stpRNG1: 'market-stpRNG1',
    stpRNG2: 'market-stpRNG2',
    stpRNG3: 'market-stpRNG3',
    stpRNG4: 'market-stpRNG4',
    stpRNG5: 'market-stpRNG5',
    // Boom / Crash
    BOOM300N: 'market-BOOM300N',
    BOOM500: 'market-BOOM500',
    BOOM1000: 'market-BOOM1000',
    CRASH300N: 'market-CRASH300N',
    CRASH500: 'market-CRASH500',
    CRASH1000: 'market-CRASH1000',
    // Forex majors (word-form readings — letter codes are unclear)
    FRXAUDCAD: 'market-FRXAUDCAD',
    FRXAUDCHF: 'market-FRXAUDCHF',
    FRXAUDJPY: 'market-FRXAUDJPY',
    FRXAUDNZD: 'market-FRXAUDNZD',
    FRXAUDPLN: 'market-FRXAUDPLN',
    FRXAUDUSD: 'market-FRXAUDUSD',
    FRXBROUSD: 'market-FRXBROUSD',
    FRXEURAUD: 'market-FRXEURAUD',
    FRXEURCAD: 'market-FRXEURCAD',
    FRXEURCHF: 'market-FRXEURCHF',
    FRXEURGBP: 'market-FRXEURGBP',
    FRXEURJPY: 'market-FRXEURJPY',
    FRXEURNZD: 'market-FRXEURNZD',
    FRXEURUSD: 'market-FRXEURUSD',
    FRXGBPAUD: 'market-FRXGBPAUD',
    FRXGBPCAD: 'market-FRXGBPCAD',
    FRXGBPCHF: 'market-FRXGBPCHF',
    FRXGBPJPY: 'market-FRXGBPJPY',
    FRXGBPNOK: 'market-FRXGBPNOK',
    FRXGBPUSD: 'market-FRXGBPUSD',
    FRXNZDJPY: 'market-FRXNZDJPY',
    FRXNZDUSD: 'market-FRXNZDUSD',
    FRXUSDCAD: 'market-FRXUSDCAD',
    FRXUSDCHF: 'market-FRXUSDCHF',
    FRXUSDJPY: 'market-FRXUSDJPY',
    FRXUSDNOK: 'market-FRXUSDNOK',
    FRXUSDPLN: 'market-FRXUSDPLN',
    FRXUSDSEK: 'market-FRXUSDSEK',
    // Forex (legacy lowercase symbols)
    frxEURUSD: 'market-frxEURUSD',
    frxGBPUSD: 'market-frxGBPUSD',
    frxUSDJPY: 'market-frxUSDJPY',
    frxAUDUSD: 'market-frxAUDUSD',
    frxAUDCAD: 'market-frxAUDCAD',
    frxEURGBP: 'market-frxEURGBP',
    frxEURJPY: 'market-frxEURJPY',
    frxGBPJPY: 'market-frxGBPJPY',
    // Forex baskets
    WLDAUD: 'market-WLDAUD',
    WLDEUR: 'market-WLDEUR',
    WLDGBP: 'market-WLDGBP',
    WLDUSD: 'market-WLDUSD',
    // Stock indices
    OTC_AEX: 'market-OTC_AEX',
    OTC_AS51: 'market-OTC_AS51',
    OTC_DJI: 'market-OTC_DJI',
    OTC_FCHI: 'market-OTC_FCHI',
    OTC_FTSE: 'market-OTC_FTSE',
    OTC_GDAXI: 'market-OTC_GDAXI',
    OTC_HSI: 'market-OTC_HSI',
    OTC_IBEX35: 'market-OTC_IBEX35',
    OTC_N225: 'market-OTC_N225',
    OTC_NDX: 'market-OTC_NDX',
    OTC_SPC: 'market-OTC_SPC',
    OTC_SPX500: 'market-OTC_SPX500',
    OTC_SSMI: 'market-OTC_SSMI',
    OTC_SX5E: 'market-OTC_SX5E',
    // Cryptocurrencies
    CRYBCHUSD: 'market-CRYBCHUSD',
    CRYBNBUSD: 'market-CRYBNBUSD',
    CRYBTCLTC: 'market-CRYBTCLTC',
    CRYIOTUSD: 'market-CRYIOTUSD',
    CRYNEOUSD: 'market-CRYNEOUSD',
    CRYOMGUSD: 'market-CRYOMGUSD',
    CRYTRXUSD: 'market-CRYTRXUSD',
    CRYBTCETH: 'market-CRYBTCETH',
    CRYZECUSD: 'market-CRYZECUSD',
    CRYXMRUSD: 'market-CRYXMRUSD',
    CRYXMLUSD: 'market-CRYXMLUSD',
    CRYXRPUSD: 'market-CRYXRPUSD',
    CRYBTCUSD: 'market-CRYBTCUSD',
    CRYDSHUSD: 'market-CRYDSHUSD',
    CRYETHUSD: 'market-CRYETHUSD',
    CRYEOSUSD: 'market-CRYEOSUSD',
    CRYLTCUSD: 'market-CRYLTCUSD',
    // Cryptocurrencies (legacy lowercase symbols)
    cryBTCUSD: 'market-cryBTCUSD',
    cryETHUSD: 'market-cryETHUSD',
    // Commodities
    FRXXAGUSD: 'market-FRXXAGUSD',
    FRXXAUUSD: 'market-FRXXAUUSD',
    FRXXPDUSD: 'market-FRXXPDUSD',
    FRXXPTUSD: 'market-FRXXPTUSD',
    WLDXAU: 'market-WLDXAU',
    // Commodities (legacy lowercase symbols)
    frxXAUUSD: 'market-frxXAUUSD',
    frxXAGUSD: 'market-frxXAGUSD',
};

/** The symbols the monitor's four groups can discover — these also have
 * WHOLE-SENTENCE clips (the zero-stitch gold path for single-market
 * alerts): sent-{over|under}-{found|disqualified}-<symbol>.mp3. Because
 * the single-market case always plays the whole sentence, a monitor
 * symbol never needs the plain final name variant. */
const MONITOR_SENTENCE_SYMBOLS: ReadonlySet<string> = new Set([
    'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
    '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ90V',
    '1HZ100V', '1HZ150V', '1HZ200V', '1HZ250V', '1HZ300V',
    'RDBULL', 'RDBEAR',
    'JD10', 'JD25', 'JD50', 'JD75', 'JD100', 'JD150', 'JD200',
]);

/** Whole-sentence clip id for a single-market alert — the dominant case
 * plays ONE recorded sentence with a single natural contour. */
export const monitorVoiceSentenceClip = (
    side: 'over' | 'under',
    type: 'found' | 'disqualified',
    symbol: string
): string | null =>
    MONITOR_SENTENCE_SYMBOLS.has(symbol) ? `sent-${side}-${type}-${symbol}` : null;

/** The "and N more" sentence tail ("and N more." — final). null when the
 * count has no recorded tail (the whole sentence then falls back to
 * synthesis). Practical batches stay far below the cap. */
export const MONITOR_VOICE_MAX_TAIL = 30;

export const monitorVoiceMoreTailClip = (value: number): string | null => {
    const count = Math.round(Number(value));
    if (!Number.isFinite(count) || count < 1 || count > MONITOR_VOICE_MAX_TAIL) return null;
    return `tail-${count}`;
};

/** Name variants recorded per symbol class (mirrors the generator): a
 * monitor symbol appears in lists as -c / -and-c / -and-f (its singles
 * use the whole-sentence clip); every OTHER site symbol additionally
 * carries the plain final -f so a single-name composed fallback speaks
 * exactly the text (no stray "and"). Any variant outside these sets is
 * deliberately unknown — the grammar then degrades the whole sentence
 * to synthesis instead of playing a half voice. */
const marketVariantsFor = (symbol: string): readonly string[] =>
    MONITOR_SENTENCE_SYMBOLS.has(symbol) ? ['-c', '-and-c', '-and-f'] : ['-c', '-f', '-and-f'];

const MONITOR_VOICE_KNOWN_CLIPS = new Set<string>([
    ...MONITOR_VOICE_OPENER_CLIPS,
    ...Object.entries(MONITOR_MARKET_CLIP_BY_SYMBOL).flatMap(([symbol, base]) =>
        marketVariantsFor(symbol).map(v => `${base}${v}`)
    ),
    ...[...MONITOR_SENTENCE_SYMBOLS].flatMap(symbol =>
        (['over', 'under'] as const).flatMap(side =>
            (['found', 'disqualified'] as const).map(type => `sent-${side}-${type}-${symbol}`)
        )
    ),
    ...Array.from({ length: MONITOR_VOICE_MAX_TAIL }, (_, i) => `tail-${i + 1}`),
]);

/** True when a clip id resolves to a real pre-recorded file. */
export const isKnownMonitorVoiceClip = (clipId: string): boolean =>
    MONITOR_VOICE_KNOWN_CLIPS.has(clipId);

/** Public URL for one clip id (pseudo-clips have no URL). */
export const monitorVoiceClipUrl = (clipId: string): string =>
    `${MONITOR_VOICE_PACK_BASE}${clipId}.mp3`;

/** Clips warmed as soon as the player is created (the openers — the
 * common part of every multi-name sentence). Sentence, name and tail
 * clips load lazily on first use and are HTTP-cached. */
export const MONITOR_VOICE_PRELOAD_CLIP_IDS = [...MONITOR_VOICE_OPENER_CLIPS];

/** Every clip id the manifest promises (spec + pack audit). */
export const MONITOR_VOICE_CLIP_IDS: readonly string[] = [...MONITOR_VOICE_KNOWN_CLIPS];

// ─── Clip chain player (browser only; tests inject an audio factory) ────

// All rhythm lives INSIDE the clips (baked continuation pauses), so the
// chain needs no artificial gap — clips butt-join like natural speech.
const MONITOR_VOICE_GAP_MS = 0;
const MONITOR_VOICE_CLAUSE_GAP_MS = 300;
const MONITOR_VOICE_CLIP_WATCHDOG_MS = 12000;

export type TMonitorVoiceClipChain = {
    /** Stop playback and clear timers — the sequencer's stop() path. */
    abort: () => void;
};

export type TMonitorVoiceClipPlayerOptions = {
    /** Injectable Audio constructor (tests). Defaults to window.Audio. */
    audioFactory?: (url: string) => HTMLAudioElement;
};

export type TMonitorVoiceClipCallbacks = {
    /** Every clip finished — the sentence is complete. */
    onDone: () => void;
    /** Any clip could not load/play — the caller falls back to synthesis. */
    onClipError: () => void;
};

export type TMonitorVoiceClipPlayer = {
    /** False outside a browser (or without an Audio constructor) — the
     * caller then speaks through Web Speech synthesis directly. */
    isAvailable: () => boolean;
    /** Warm the common clips once (no-op outside a browser). */
    preload: () => void;
    /** Play a clip sequence (pauses are baked into the clips). Fire-and-
     * forget: callbacks are failure-safe and exactly one of them
     * eventually fires. */
    play: (clips: string[], callbacks: TMonitorVoiceClipCallbacks) => TMonitorVoiceClipChain;
};

export const createMonitorVoiceClipPlayer = (
    options: TMonitorVoiceClipPlayerOptions = {}
): TMonitorVoiceClipPlayer => {
    const resolveAudioFactory = (): ((url: string) => HTMLAudioElement) | null => {
        if (options.audioFactory) return options.audioFactory;
        if (typeof window === 'undefined' || typeof window.Audio !== 'function') return null;
        return (url: string) => new window.Audio(url);
    };
    const audioFactory = resolveAudioFactory();
    const audioCache = new Map<string, HTMLAudioElement>();
    let timers: Array<ReturnType<typeof setTimeout>> = [];

    const clearTimers = () => {
        timers.forEach(timer => clearTimeout(timer));
        timers = [];
    };

    const audioFor = (clipId: string): HTMLAudioElement | null => {
        const cached = audioCache.get(clipId);
        if (cached) return cached;
        if (!audioFactory || !isKnownMonitorVoiceClip(clipId) || MONITOR_VOICE_PSEUDO_CLIPS.has(clipId)) {
            return null;
        }
        const audio = audioFactory(monitorVoiceClipUrl(clipId));
        audio.preload = 'auto';
        audioCache.set(clipId, audio);
        return audio;
    };

    return {
        isAvailable: () => Boolean(audioFactory),
        preload() {
            if (!audioFactory) return;
            MONITOR_VOICE_PRELOAD_CLIP_IDS.forEach(clipId => {
                try {
                    audioFor(clipId);
                } catch {
                    /* a failed preload falls back at play time */
                }
            });
        },
        play(clips: string[], { onDone, onClipError }: TMonitorVoiceClipCallbacks): TMonitorVoiceClipChain {
            let finished = false;
            let aborted = false;
            let current: HTMLAudioElement | null = null;

            const settle = (callback: () => void) => {
                if (finished || aborted) return;
                finished = true;
                clearTimers();
                current = null;
                callback();
            };

            // Hard guard — a wedged clip must never stall the FIFO queue.
            // One watchdog period PER CLIP plus one spare, so the backstop
            // can never collide with the per-clip safety nets.
            const guard = setTimeout(
                () => settle(onClipError),
                Math.max(4000, (clips.length + 1) * MONITOR_VOICE_CLIP_WATCHDOG_MS)
            );
            timers.push(guard);

            const step = (index: number) => {
                if (aborted || finished) return;
                if (index >= clips.length) {
                    settle(onDone);
                    return;
                }
                const clipId = clips[index];
                if (clipId === MONITOR_VOICE_PAUSE_CLAUSE) {
                    timers.push(setTimeout(() => step(index + 1), MONITOR_VOICE_CLAUSE_GAP_MS));
                    return;
                }
                let audio: HTMLAudioElement | null = null;
                try {
                    audio = audioFor(clipId);
                } catch {
                    audio = null;
                }
                if (!audio) {
                    settle(onClipError);
                    return;
                }
                current = audio;
                let clipSettled = false;
                const advance = () => {
                    if (clipSettled || aborted || finished) return;
                    clipSettled = true;
                    current = null;
                    if (MONITOR_VOICE_GAP_MS > 0) {
                        timers.push(setTimeout(() => step(index + 1), MONITOR_VOICE_GAP_MS));
                    } else {
                        step(index + 1);
                    }
                };
                const fail = () => {
                    if (clipSettled || aborted || finished) return;
                    clipSettled = true;
                    current = null;
                    settle(onClipError);
                };
                audio.onended = advance;
                audio.onerror = fail;
                try {
                    audio.currentTime = 0;
                    const playback = audio.play();
                    if (playback && typeof playback.catch === 'function') {
                        playback.catch(() => fail());
                    }
                } catch {
                    fail();
                    return;
                }
                // Per-clip safety net in case 'ended' never fires.
                timers.push(setTimeout(advance, MONITOR_VOICE_CLIP_WATCHDOG_MS));
            };

            step(0);
            return {
                abort() {
                    aborted = true;
                    clearTimers();
                    try {
                        if (current) current.pause();
                    } catch {
                        /* teardown is best-effort by design */
                    }
                    current = null;
                },
            };
        },
    };
};

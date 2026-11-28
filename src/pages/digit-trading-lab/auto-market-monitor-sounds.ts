// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — OVER/UNDER AUTO MARKET MONITOR NOTIFICATIONS
//
// Sound + voice notifications for the Auto Market Monitor card, built on
// the site's EXISTING notification sound set (the bot builder's
// Silent / Announcement / Earned money / Job done / Error / Severe error
// — the same ids as the globally mounted <audio> elements in
// app-content.jsx) and the Advanced Candle Master's voice-alert approach
// (Web Speech API announcing exactly what happened).
//
// Event model (pure, deterministic):
//   • A market "signal" is one side (Over / Under) of one row. A row
//     reporting side 'both' carries BOTH signals.
//   • The monitor's ACTUAL qualification boundary is the engine's own
//     rule (every mandatory digit strictly below the user's threshold,
//     default 9.9%) — it decides what the ranking list shows and is
//     never touched here.
//   • FOUND alerts wait for the ANNOUNCEMENT LINE — the boundary shifted
//     the announcement buffer deeper (at or below 9.8% with the 9.9%
//     default threshold and the 0.1% default buffer — both editable in
//     the card). A market inside the boundary but not yet that deep
//     stays listed silently; the alert fires the moment it deepens past
//     the line (first observation included).
//   • DISQUALIFIED is announced ONLY for a signal whose found alert
//     fired, and ONLY when it leaves the ACTUAL boundary (any mandatory
//     digit at or above the threshold). A market that was merely listed
//     and fades out again never alerts — a severe error for something
//     never announced as found would be noise.
//   • Episode discipline: once announced, a signal stays announced
//     through shallow drift inside the boundary (no re-announcement when
//     it deepens again) until it truly exits — one found alert plus at
//     most one disqualified alert per qualifying episode.
//   • Rows that vanish from the scan (deselected market, discovery
//     change) leave SILENTLY — a UI change is not a disqualification.
//
// Non-intrusive delivery:
//   • Every publish cycle produces AT MOST one notification batch — one
//     sound chain + one spoken sentence (markets grouped per side).
//   • A short per-signal cooldown damps threshold flapping so a market
//     oscillating around the qualification edge cannot spam alerts.
//   • A strict FIFO sequencer plays the batch's sounds first and speaks
//     only after they finish — sound and voice never overlap, and
//     consecutive batches queue instead of interrupting each other.
// ═══════════════════════════════════════════════════════════════════════

// The sound ids match the bot builder's NOTIFICATION_SOUND values AND the
// globally mounted <audio> element ids ('announcement', 'earned-money',
// 'job-done', 'error', 'severe-error') — no new assets, no duplicates.
export type TMonitorSoundId = 'silent' | 'announcement' | 'earned-money' | 'job-done' | 'error' | 'severe-error';

// The realistic voice channel: pre-recorded Kokoro clips (see
// auto-market-monitor-realistic-voice.ts) that replace the robotic Web
// Speech synthesis whenever the sentence maps fully onto recorded clips.
import {
    createMonitorVoiceClipPlayer,
    isKnownMonitorVoiceClip,
    MONITOR_MARKET_CLIP_BY_SYMBOL,
    MONITOR_VOICE_PAUSE_CLAUSE,
    monitorVoiceMoreTailClip,
    monitorVoiceSentenceClip,
    type TMonitorVoiceClipPlayer,
} from './auto-market-monitor-realistic-voice';

export type TMonitorSignalSide = 'over' | 'under';

export type TMonitorNotificationEvent = {
    symbol: string;
    displayName: string;
    side: TMonitorSignalSide;
    type: 'found' | 'disqualified';
};

/** Structural subset of the monitor row the notification engine needs —
 * AutoMarketMonitorRow satisfies it without importing it (no cycle). The
 * per-side mandatory percentages decide the announcement line. */
export type TMonitorSignalObservation = {
    symbol: string;
    displayName: string;
    qualifies: boolean;
    side: 'over' | 'under' | 'both' | null;
    /** Live percentages of the mandatory digits (0–3 over, 6–9 under). */
    overPercentages: number[];
    underPercentages: number[];
};

export const MONITOR_SOUND_OPTIONS: Array<{ value: TMonitorSoundId; label: string }> = [
    { value: 'silent', label: 'Silent' },
    { value: 'announcement', label: 'Announcement' },
    { value: 'earned-money', label: 'Earned money' },
    { value: 'job-done', label: 'Job done' },
    { value: 'error', label: 'Error' },
    { value: 'severe-error', label: 'Severe error' },
];

export const MONITOR_FOUND_SOUND_DEFAULT: TMonitorSoundId = 'announcement';
export const MONITOR_DISQUALIFIED_SOUND_DEFAULT: TMonitorSoundId = 'severe-error';

/** Damping window per market signal — repeated transitions of the SAME
 * signal inside the window stay silent (the ranking list still shows the
 * live state). Long enough to stop flapping spam, short enough to stay
 * immediately informative. */
export const MONITOR_NOTIFY_COOLDOWN_MS = 15000;

/** Found alerts wait until a signal sits this far INSIDE the actual
 * qualification boundary — with the 9.9% default the announcement line is
 * 9.8%, so borderline candidates cannot chatter the alerts on and off.
 * The ranking list itself still shows every market inside the actual
 * boundary; this buffer shapes the NOTIFICATIONS only.
 * DEFAULT value — the card exposes it as the editable Announcement
 * buffer setting (see normalizeMonitorAnnounceBuffer). */
export const MONITOR_ANNOUNCE_BUFFER_PERCENT = 0.1;

/** The announcement buffer's editable band. 0 announces at the actual
 * boundary itself; the cap keeps the line meaningful (a buffer at or
 * beyond realistic thresholds would silence found alerts entirely). */
export const MONITOR_ANNOUNCE_BUFFER_MIN_PERCENT = 0;
export const MONITOR_ANNOUNCE_BUFFER_MAX_PERCENT = 2;

/** Coerce a stored or edited announcement buffer onto its band with
 * two-decimal granularity (the derivation compares in integer
 * hundredths); anything non-finite falls back to the default. */
export const normalizeMonitorAnnounceBuffer = (value: unknown): number => {
    const numeric = Number(value);
    const source = Number.isFinite(numeric) ? numeric : MONITOR_ANNOUNCE_BUFFER_PERCENT;
    const clamped = Math.min(
        MONITOR_ANNOUNCE_BUFFER_MAX_PERCENT,
        Math.max(MONITOR_ANNOUNCE_BUFFER_MIN_PERCENT, source)
    );
    return Math.round(clamped * 100) / 100;
};

/** The announcement line for a threshold and buffer, in percent (9.9
 * with the 0.1 default buffer → 9.8) — used for display; the derivation
 * compares in integer hundredths. */
export const monitorAnnouncementThresholdFor = (
    threshold: number,
    bufferPercent: number = MONITOR_ANNOUNCE_BUFFER_PERCENT
): number => (Math.round(threshold * 100) - Math.round(bufferPercent * 100)) / 100;

/** Voice sentences name at most this many markets (strongest first, the
 * monitor's own ranking order); the rest are summarised as "and N more". */
export const MONITOR_VOICE_MAX_NAMES = 5;

export const isMonitorSoundId = (value: unknown): value is TMonitorSoundId =>
    MONITOR_SOUND_OPTIONS.some(option => option.value === value);

export const normalizeMonitorSoundId = (value: unknown, fallback: TMonitorSoundId): TMonitorSoundId =>
    isMonitorSoundId(value) ? value : fallback;

export type TMonitorNotificationSettings = {
    /** Master switch for the site-sound channel. */
    soundAlerts: boolean;
    /** Sound played when a market qualifies ('silent' = off for the event). */
    foundSound: TMonitorSoundId;
    /** Sound played when a qualified market stops qualifying. */
    disqualifiedSound: TMonitorSoundId;
    /** Speak which market qualified and for which signal. */
    voiceFound: boolean;
    /** Speak which qualified market has been disqualified. */
    voiceDisqualified: boolean;
};

export const MONITOR_NOTIFICATION_DEFAULTS: TMonitorNotificationSettings = {
    soundAlerts: true,
    foundSound: MONITOR_FOUND_SOUND_DEFAULT,
    disqualifiedSound: MONITOR_DISQUALIFIED_SOUND_DEFAULT,
    voiceFound: true,
    voiceDisqualified: true,
};

// ─── Transition detection ───────────────────────────────────────────────

export const monitorSignalKey = (symbol: string, side: TMonitorSignalSide): string => `${symbol}::${side}`;

/** Per-signal notification episode state: 'watching' tracks a signal the
 * list shows but has not announced (inside the boundary, not yet
 * announcement-buffer deep — or already announced and lost again);
 * 'announced' tracks one whose found alert fired and whose
 * disqualification alert is armed. */
export type TMonitorSignalAnnounceState = 'watching' | 'announced';

export type TMonitorAnnounceStateMap = Map<string, TMonitorSignalAnnounceState>;

const signalQualified = (row: TMonitorSignalObservation, side: TMonitorSignalSide): boolean =>
    row.qualifies && (row.side === side || row.side === 'both');

/** The side's binding mandatory percentage in integer hundredths — float
 * dust must never flip an alert, and "exactly or below 9.8" has to hold
 * for a percentage that PRINTS as 9.80 however it was computed. */
const sideWorstHundredths = (row: TMonitorSignalObservation, side: TMonitorSignalSide): number => {
    const percentages = side === 'over' ? row.overPercentages : row.underPercentages;
    if (!Array.isArray(percentages) || percentages.length === 0) return Number.POSITIVE_INFINITY;
    return Math.round(Math.max(...percentages) * 100);
};

/**
 * Compare the previous per-signal announcement state with the fresh
 * ranked rows and derive the found / disqualified events.
 *
 * Found fires when a listed signal reaches the announcement line (the
 * threshold shifted the announcement buffer deeper — the default 0.1%)
 * and has not been announced in its current episode — first observation
 * included. Disqualified fires only for an announced signal that leaves
 * the ACTUAL boundary; a signal that was merely listed and fades out
 * again exits silently. The returned `next` state must replace the
 * caller's `previous` map — it is the observation baseline for the next
 * publish, events or no events.
 */
export const deriveAutoMarketMonitorEvents = (
    previous: TMonitorAnnounceStateMap,
    rows: TMonitorSignalObservation[],
    threshold: number,
    bufferPercent: number = MONITOR_ANNOUNCE_BUFFER_PERCENT
): { events: TMonitorNotificationEvent[]; next: TMonitorAnnounceStateMap } => {
    const events: TMonitorNotificationEvent[] = [];
    const next: TMonitorAnnounceStateMap = new Map();
    const announceLine = Math.round(threshold * 100) - Math.round(bufferPercent * 100);
    rows.forEach(row => {
        (['over', 'under'] as TMonitorSignalSide[]).forEach(side => {
            const key = monitorSignalKey(row.symbol, side);
            const listed = signalQualified(row, side);
            const wasAnnounced = previous.get(key) === 'announced';
            let state: TMonitorSignalAnnounceState = previous.get(key) ?? 'watching';
            if (!listed) {
                // Outside the actual boundary — the episode ends for an
                // announced signal (its disqualification alert fires); a
                // never-announced one exits silently.
                if (wasAnnounced) {
                    events.push({ symbol: row.symbol, displayName: row.displayName, side, type: 'disqualified' });
                }
                state = 'watching';
            } else if (sideWorstHundredths(row, side) <= announceLine && !wasAnnounced) {
                // Deep enough for the announcement line — the found alert
                // fires once per episode; further deepening inside the
                // boundary stays silent.
                events.push({ symbol: row.symbol, displayName: row.displayName, side, type: 'found' });
                state = 'announced';
            }
            next.set(key, state);
        });
    });
    // Signals whose market vanished from the scan simply drop out of the
    // state — silently by design.
    return { events, next };
};

// ─── Flapping damping ───────────────────────────────────────────────────

export type TMonitorCooldownMap = Map<string, number>;

export const filterAutoMarketMonitorEventsByCooldown = (
    events: TMonitorNotificationEvent[],
    lastNotified: TMonitorCooldownMap,
    now: number,
    cooldownMs: number = MONITOR_NOTIFY_COOLDOWN_MS
): { allowed: TMonitorNotificationEvent[]; updated: TMonitorCooldownMap } => {
    const updated = new Map(lastNotified);
    const allowed = events.filter(event => {
        const key = monitorSignalKey(event.symbol, event.side);
        const last = updated.get(key);
        if (typeof last === 'number' && now - last < cooldownMs) return false;
        updated.set(key, now);
        return true;
    });
    return { allowed, updated };
};

// ─── Batch builders ─────────────────────────────────────────────────────

export type TMonitorNotificationBatch = {
    /** Site sounds to chain, in order, before any voice. */
    sounds: TMonitorSoundId[];
    /** One spoken sentence for the whole batch (or null). */
    voice: string | null;
    /** Pre-recorded clips speaking exactly that sentence (or null when
     * the sentence cannot be fully mapped — the player then falls back to
     * Web Speech synthesis for the whole sentence, never half of it). */
    voiceClips?: string[] | null;
};

const joinMonitorNames = (names: string[]): string => {
    if (names.length === 0) return '';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

const namesForVoice = (names: string[]): string => {
    if (names.length <= MONITOR_VOICE_MAX_NAMES) return joinMonitorNames(names);
    const remaining = names.length - MONITOR_VOICE_MAX_NAMES;
    return `${joinMonitorNames(names.slice(0, MONITOR_VOICE_MAX_NAMES))} and ${remaining} more`;
};

export const buildAutoMarketMonitorFoundVoice = (events: TMonitorNotificationEvent[]): string | null => {
    const bySide: Record<TMonitorSignalSide, string[]> = { over: [], under: [] };
    events.forEach(event => bySide[event.side].push(event.displayName));
    const parts: string[] = [];
    (['over', 'under'] as TMonitorSignalSide[]).forEach(side => {
        const names = bySide[side];
        if (!names.length) return;
        const signalWord = names.length === 1 ? 'signal' : 'signals';
        parts.push(`Strong ${side === 'over' ? 'Over' : 'Under'} ${signalWord} found on ${namesForVoice(names)}`);
    });
    return parts.length ? parts.join('. ') : null;
};

export const buildAutoMarketMonitorDisqualifiedVoice = (events: TMonitorNotificationEvent[]): string | null => {
    const bySide: Record<TMonitorSignalSide, string[]> = { over: [], under: [] };
    events.forEach(event => bySide[event.side].push(event.displayName));
    const parts: string[] = [];
    (['over', 'under'] as TMonitorSignalSide[]).forEach(side => {
        const names = bySide[side];
        if (!names.length) return;
        const signalWord = names.length === 1 ? 'signal' : 'signals';
        parts.push(
            `Strong ${side === 'over' ? 'Over' : 'Under'} ${signalWord} disqualified on ${namesForVoice(names)}`
        );
    });
    return parts.length ? parts.join('. ') : null;
};

export const buildAutoMarketMonitorSoundBatch = (
    events: TMonitorNotificationEvent[],
    settings: TMonitorNotificationSettings
): TMonitorSoundId[] => {
    if (!settings.soundAlerts || !events.length) return [];
    const sounds: TMonitorSoundId[] = [];
    if (events.some(event => event.type === 'found') && settings.foundSound !== 'silent') {
        sounds.push(settings.foundSound);
    }
    if (events.some(event => event.type === 'disqualified') && settings.disqualifiedSound !== 'silent') {
        sounds.push(settings.disqualifiedSound);
    }
    return sounds;
};

export const buildAutoMarketMonitorVoiceMessage = (
    events: TMonitorNotificationEvent[],
    settings: TMonitorNotificationSettings
): string | null => {
    if (!events.length) return null;
    const parts: string[] = [];
    if (settings.voiceFound) {
        const found = buildAutoMarketMonitorFoundVoice(events.filter(event => event.type === 'found'));
        if (found) parts.push(found);
    }
    if (settings.voiceDisqualified) {
        const disqualified = buildAutoMarketMonitorDisqualifiedVoice(
            events.filter(event => event.type === 'disqualified')
        );
        if (disqualified) parts.push(disqualified);
    }
    return parts.length ? parts.join('. ') : null;
};

// ─── Realistic voice clip builders (exact grammar twins of the text
// ─── builders above; any unmapped symbol/number degrades the WHOLE
// ─── sentence to synthesis so audio never differs from the text) ────────

const monitorVoiceSideClipPart = (
    events: TMonitorNotificationEvent[],
    side: TMonitorSignalSide,
    type: 'found' | 'disqualified'
): string[] | null => {
    const symbols = events.filter(event => event.side === side).map(event => event.symbol);
    if (!symbols.length) return null;
    // Gold path — a single market plays ONE whole recorded sentence: a
    // single natural intonation contour, nothing stitched, no pauses
    // that sound like hesitating.
    if (symbols.length === 1) {
        const sentence = monitorVoiceSentenceClip(side, type, symbols[0]);
        if (sentence && isKnownMonitorVoiceClip(sentence)) return [sentence];
    }
    // Continuation path — every clip ends with continuation prosody and
    // its natural pause baked in, so the chain reads like one sentence.
    const opener = `opener-${side}-${symbols.length === 1 ? 'signal' : 'signals'}-${type}`;
    if (!isKnownMonitorVoiceClip(opener)) return null;
    const clips: string[] = [opener];
    const listed = symbols.slice(0, MONITOR_VOICE_MAX_NAMES);
    const remaining = symbols.length - listed.length;
    for (let index = 0; index < listed.length; index += 1) {
        const base = MONITOR_MARKET_CLIP_BY_SYMBOL[listed[index]];
        if (!base) return null;
        // Last-item prosody: a joined list member takes the "and" variant
        // ("…and <name>") with continuation pitch while more names or the
        // "and N more" tail follow, final pitch at the end. A SOLO composed
        // name (single market without a whole-sentence clip) takes the
        // plain final variant — no stray "and" that the text never has.
        const isLast = index === listed.length - 1;
        const variant = !isLast
            ? '-c'
            : listed.length > 1
              ? remaining > 0
                ? '-and-c'
                : '-and-f'
              : '-f';
        const clip = `${base}${variant}`;
        if (!isKnownMonitorVoiceClip(clip)) return null;
        clips.push(clip);
    }
    if (remaining > 0) {
        const tail = monitorVoiceMoreTailClip(remaining);
        if (!tail) return null;
        clips.push(tail);
    }
    return clips;
};

/** The pre-recorded clip sequence speaking EXACTLY what
 * buildAutoMarketMonitorVoiceMessage would speak — or null when the
 * sentence (or any slot inside it) has no recorded clip. */
export const buildAutoMarketMonitorVoiceClips = (
    events: TMonitorNotificationEvent[],
    settings: TMonitorNotificationSettings
): string[] | null => {
    if (!events.length) return null;
    const parts: string[][] = [];
    if (settings.voiceFound) {
        const found = monitorVoiceSideClipPart(events.filter(event => event.type === 'found'), 'over', 'found');
        const foundUnder = monitorVoiceSideClipPart(events.filter(event => event.type === 'found'), 'under', 'found');
        if (found) parts.push(found);
        if (foundUnder) parts.push(foundUnder);
    }
    if (settings.voiceDisqualified) {
        const disqualified = monitorVoiceSideClipPart(
            events.filter(event => event.type === 'disqualified'),
            'over',
            'disqualified'
        );
        const disqualifiedUnder = monitorVoiceSideClipPart(
            events.filter(event => event.type === 'disqualified'),
            'under',
            'disqualified'
        );
        if (disqualified) parts.push(disqualified);
        if (disqualifiedUnder) parts.push(disqualifiedUnder);
    }
    if (!parts.length) return null;
    return parts.flatMap((part, index) => (index ? [MONITOR_VOICE_PAUSE_CLAUSE, ...part] : part));
};

export const buildAutoMarketMonitorNotificationBatch = (
    events: TMonitorNotificationEvent[],
    settings: TMonitorNotificationSettings
): TMonitorNotificationBatch => {
    const voice = buildAutoMarketMonitorVoiceMessage(events, settings);
    return {
        sounds: buildAutoMarketMonitorSoundBatch(events, settings),
        voice,
        voiceClips: voice ? buildAutoMarketMonitorVoiceClips(events, settings) : null,
    };
};

// ─── FIFO sequencer (pure — playback primitives injected) ───────────────

export type TMonitorPlaybackPair = {
    /** Fire one sound; MUST call finished() when it ends (or immediately
     * when it could not play — the queue must never stall). */
    playSound: (soundId: TMonitorSoundId, finished: () => void) => void;
    /** Speak one sentence; MUST call finished() when it ends. The optional
     * pre-recorded clip sequence replaces synthesis when it fully maps. */
    speak: (text: string, finished: () => void, voiceClips?: string[]) => void;
};

const MONITOR_NOTIFICATION_QUEUE_MAX = 3;

export const createMonitorNotificationSequencer = (playback: TMonitorPlaybackPair) => {
    const queue: TMonitorNotificationBatch[] = [];
    let running = false;
    let stopped = false;

    const runNext = () => {
        if (stopped || running) return;
        const batch = queue.shift();
        if (!batch) return;
        running = true;

        const afterVoice = () => {
            running = false;
            runNext();
        };

        const speakVoice = () => {
            if (stopped) {
                running = false;
                return;
            }
            if (!batch.voice) {
                afterVoice();
                return;
            }
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                afterVoice();
            };
            playback.speak(batch.voice, finish, batch.voiceClips || []);
        };

        const playSoundAt = (index: number) => {
            if (stopped) {
                running = false;
                return;
            }
            if (index >= batch.sounds.length) {
                speakVoice();
                return;
            }
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                playSoundAt(index + 1);
            };
            playback.playSound(batch.sounds[index], finish);
        };

        playSoundAt(0);
    };

    return {
        /** Queue one batch (sounds then voice). Empty batches are ignored;
         * a full queue drops the OLDEST batch — the newest events matter. */
        enqueue(batch: TMonitorNotificationBatch) {
            if (stopped) return;
            if (!batch.sounds.length && !batch.voice) return;
            while (queue.length >= MONITOR_NOTIFICATION_QUEUE_MAX) queue.shift();
            queue.push(batch);
            runNext();
        },
        /** Terminal flush — pending batches are dropped and the running
         * chain halts at its next step boundary. */
        stop() {
            stopped = true;
            queue.length = 0;
        },
        size: () => queue.length,
        isStopped: () => stopped,
    };
};

export type TMonitorNotificationSequencer = ReturnType<typeof createMonitorNotificationSequencer>;

// ─── DOM playback primitives (browser only; tests inject fakes) ─────────

export type TMonitorDomPlayback = TMonitorPlaybackPair & { stop: () => void };

export const createMonitorDomPlayback = (): TMonitorDomPlayback => {
    let activeAudio: HTMLAudioElement | null = null;
    let speaking = false;
    let activeClipChain: ReturnType<TMonitorVoiceClipPlayer['play']> | null = null;
    const clipPlayer = createMonitorVoiceClipPlayer();
    try {
        clipPlayer.preload();
    } catch {
        /* preload is best-effort — playback falls back per clip */
    }

    const speakWithSynthesis = (text: string, finish: () => void) => {
        try {
            if (typeof window === 'undefined' || !window.speechSynthesis) {
                finish();
                return;
            }
            const utterance = new SpeechSynthesisUtterance(text);
            utterance.rate = 0.95;
            utterance.pitch = 1;
            utterance.volume = 1;
            utterance.onend = finish;
            utterance.onerror = finish;
            speaking = true;
            window.speechSynthesis.speak(utterance);
            // Safety net — a wedged synth must never block the queue.
            setTimeout(finish, 20000);
        } catch {
            finish();
        }
    };

    return {
        playSound(soundId, finished) {
            if (soundId === 'silent') {
                finished();
                return;
            }
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                finished();
            };
            try {
                if (typeof document === 'undefined') {
                    finish();
                    return;
                }
                const element = document.getElementById(soundId);
                if (!(element instanceof HTMLAudioElement)) {
                    finish();
                    return;
                }
                activeAudio = element;
                element.currentTime = 0;
                const playback = element.play();
                if (playback && typeof playback.catch === 'function') {
                    // Autoplay blocks and similar failures must never stall
                    // the queue — the alert simply continues without sound.
                    playback.catch(() => finish());
                }
                element.addEventListener('ended', finish, { once: true });
                // Safety net in case 'ended' never fires (missing metadata).
                setTimeout(finish, 4000);
            } catch {
                finish();
            }
        },
        speak(text, finished, voiceClips) {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                speaking = false;
                finished();
            };
            // Realistic channel first — pre-recorded clips speaking exactly
            // this sentence; ANY failure falls back to Web Speech synthesis
            // so the queue keeps flowing and the alert is never lost.
            try {
                if (voiceClips && voiceClips.length && clipPlayer.isAvailable()) {
                    activeClipChain = clipPlayer.play(voiceClips, {
                        onDone: () => {
                            activeClipChain = null;
                            finish();
                        },
                        onClipError: () => {
                            activeClipChain = null;
                            speakWithSynthesis(text, finish);
                        },
                    });
                    return;
                }
            } catch {
                activeClipChain = null;
            }
            speakWithSynthesis(text, finish);
        },
        stop() {
            try {
                if (activeClipChain) {
                    activeClipChain.abort();
                    activeClipChain = null;
                }
                if (activeAudio) {
                    activeAudio.pause();
                    activeAudio.currentTime = 0;
                    activeAudio = null;
                }
                // Only this feature speaks on the lab page — cutting our own
                // sentence on teardown is safe and professional.
                if (speaking && typeof window !== 'undefined' && window.speechSynthesis) {
                    window.speechSynthesis.cancel();
                    speaking = false;
                }
            } catch {
                /* teardown is best-effort by design */
            }
        },
    };
};

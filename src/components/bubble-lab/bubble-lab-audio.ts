// Bubble Lab — premium settlement audio manager.
//
// Follow-up "Premium Settlement & Reactive Audio" §2–§4 (correction 6
// revision: the reactive/ambient character-audio feature was REMOVED in full —
// catalog, manager internals, timers, settings and assets — while the
// dedicated settlement-sound feature is preserved exactly):
//  - Exactly 10 distinct win + 10 distinct loss settlement cues, bundled
//    locally (no third-party streaming, no runtime dependency on source
//    sites). All assets are original works synthesized for this project and
//    dedicated to the public domain (CC0 1.0) — see
//    docs/bubble-lab-audio-provenance.md for the full manifest.
//  - Audio is a NON-CRITICAL presentation side effect: nothing here is ever
//    awaited in the purchase/settlement/recovery/Stop path, playback errors
//    are swallowed, and a missing element never affects trading.
//  - Bounded manager: cached elements, a serialized settlement queue with a
//    hard cap, and dedupe by stable contract identity + terminal event.
//  - Routing: the selected win/loss cue plays ONLY for an authoritative,
//    Bubble Lab-owned settlement and ONLY when the user enabled settlement
//    audio (default OFF). Neutral/void outcomes never play a win/loss cue.
//    Ordinary Trading Lab alerts are untouched.

import { getBubbleLabPrefs, isBubbleLabEnabled } from './bubble-lab-preference';

export const BUBBLE_LAB_AUDIO_PATH = '/assets/bubble-lab/audio/';

export type TBubbleLabSoundOption = {
    id: string;
    label: string;
    file: string;
    /** Rounded duration in ms — surfaced for the settings preview hints. */
    durationMs: number;
};

// ─── Catalog: exactly 10 win + 10 loss settlement alerts ────────────────

export const SETTLEMENT_WIN_SOUNDS: TBubbleLabSoundOption[] = [
    { id: 'bl-win-01', label: 'Aurora Chime', file: 'win-01.mp3', durationMs: 550 },
    { id: 'bl-win-02', label: 'Twin Spark', file: 'win-02.mp3', durationMs: 600 },
    { id: 'bl-win-03', label: 'Soft Confirm', file: 'win-03.mp3', durationMs: 480 },
    { id: 'bl-win-04', label: 'Rise Pulse', file: 'win-04.mp3', durationMs: 440 },
    { id: 'bl-win-05', label: 'Glass Arpeggio', file: 'win-05.mp3', durationMs: 800 },
    { id: 'bl-win-06', label: 'Robot Nod', file: 'win-06.mp3', durationMs: 500 },
    { id: 'bl-win-07', label: 'Coin Light', file: 'win-07.mp3', durationMs: 500 },
    { id: 'bl-win-08', label: 'Prism Bell', file: 'win-08.mp3', durationMs: 900 },
    { id: 'bl-win-09', label: 'Neon Uplink', file: 'win-09.mp3', durationMs: 700 },
    { id: 'bl-win-10', label: 'Warm Crest', file: 'win-10.mp3', durationMs: 600 },
];

export const SETTLEMENT_LOSS_SOUNDS: TBubbleLabSoundOption[] = [
    { id: 'bl-loss-01', label: 'Soft Descend', file: 'loss-01.mp3', durationMs: 560 },
    { id: 'bl-loss-02', label: 'Low Breath', file: 'loss-02.mp3', durationMs: 800 },
    { id: 'bl-loss-03', label: 'Muted Thud', file: 'loss-03.mp3', durationMs: 400 },
    { id: 'bl-loss-04', label: 'Downlink Blurp', file: 'loss-04.mp3', durationMs: 500 },
    { id: 'bl-loss-05', label: 'Fade Step', file: 'loss-05.mp3', durationMs: 620 },
    { id: 'bl-loss-06', label: 'Sub Drop', file: 'loss-06.mp3', durationMs: 700 },
    { id: 'bl-loss-07', label: 'Dim Pulse', file: 'loss-07.mp3', durationMs: 500 },
    { id: 'bl-loss-08', label: 'Cold Pluck', file: 'loss-08.mp3', durationMs: 520 },
    { id: 'bl-loss-09', label: 'Gentle Wobble', file: 'loss-09.mp3', durationMs: 700 },
    { id: 'bl-loss-10', label: 'Quiet Close', file: 'loss-10.mp3', durationMs: 900 },
];

export const getSettlementSoundById = (id: string, kind: 'win' | 'loss') =>
    (kind === 'win' ? SETTLEMENT_WIN_SOUNDS : SETTLEMENT_LOSS_SOUNDS).find(sound => sound.id === id) || null;

export const getSettlementSoundLabel = (id: string) =>
    [...SETTLEMENT_WIN_SOUNDS, ...SETTLEMENT_LOSS_SOUNDS].find(sound => sound.id === id)?.label || id;

// ─── Manager internals (bounded, non-blocking, swallows playback errors) ──

const SETTLEMENT_CUE_VOLUME = 0.9;
const PREVIEW_VOLUME = 0.9;
/** Serialized settlement queue hard cap — closely spaced alerts never build
 *  an unbounded backlog; surplus alerts are dropped instead of piling up. */
const SETTLEMENT_QUEUE_MAX = 2;
/** Same contract settling twice within this window replays nothing. */
const SETTLEMENT_DEDUPE_TTL_MS = 10_000;
const SETTLEMENT_DEDUPE_MAX = 128;

type TAudioCtor = new (url?: string) => HTMLAudioElement;

const getAudioCtor = (): TAudioCtor | null => {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { Audio?: TAudioCtor }).Audio || null;
};

const elementCache = new Map<string, HTMLAudioElement>();

const getElement = (file: string): HTMLAudioElement | null => {
    const AudioCtor = getAudioCtor();
    if (!AudioCtor) return null;
    const cached = elementCache.get(file);
    if (cached) return cached;
    try {
        const element = new AudioCtor(`${BUBBLE_LAB_AUDIO_PATH}${file}`);
        element.preload = 'auto';
        element.volume = SETTLEMENT_CUE_VOLUME;
        elementCache.set(file, element);
        // Keep the cache bounded — the catalogs are fixed and small, but a
        // stale id must never accumulate entries forever.
        if (elementCache.size > 48) {
            const oldest = elementCache.keys().next().value;
            if (oldest !== undefined && oldest !== file) elementCache.delete(oldest);
        }
        return element;
    } catch {
        return null;
    }
};

const startElement = (element: HTMLAudioElement, volume: number) => {
    try {
        element.pause();
        element.currentTime = 0;
        element.volume = volume;
        const playback = element.play();
        if (playback && typeof playback.catch === 'function') {
            // Autoplay denial, decode failure, missing file — never retried,
            // never propagated, never allowed to touch trading.
            playback.catch(() => undefined);
        }
    } catch {
        // Playback is optional presentation.
    }
};

const stopElement = (element: HTMLAudioElement | null) => {
    if (!element) return;
    try {
        element.pause();
        element.currentTime = 0;
    } catch {
        // Ignore.
    }
};

// Serialized settlement playback (no overlapping alerts).
let settlementPlaying: HTMLAudioElement | null = null;
const settlementQueue: TBubbleLabSoundOption[] = [];

const playSettlementElement = (sound: TBubbleLabSoundOption) => {
    const element = getElement(sound.file);
    if (!element) {
        startNextSettlement();
        return;
    }
    settlementPlaying = element;
    element.onended = () => {
        if (settlementPlaying === element) settlementPlaying = null;
        startNextSettlement();
    };
    startElement(element, SETTLEMENT_CUE_VOLUME);
    // Safety valve: a stalled element must never wedge the queue.
    window.setTimeout(
        () => {
            if (settlementPlaying === element) {
                settlementPlaying = null;
                stopElement(element);
                startNextSettlement();
            }
        },
        Math.max(1200, sound.durationMs + 800)
    );
};

const startNextSettlement = () => {
    const next = settlementQueue.shift();
    if (!next) return;
    playSettlementElement(next);
};

// Dedupe registry — stable contract identity + terminal event.
const settlementDedupe = new Map<string, number>();

const isDuplicateSettlement = (dedupeKey: string | undefined) => {
    if (!dedupeKey) return false;
    const now = Date.now();
    const previous = settlementDedupe.get(dedupeKey);
    if (previous !== undefined && now - previous < SETTLEMENT_DEDUPE_TTL_MS) return true;
    settlementDedupe.set(dedupeKey, now);
    if (settlementDedupe.size > SETTLEMENT_DEDUPE_MAX) {
        const oldest = settlementDedupe.keys().next().value;
        if (oldest !== undefined) settlementDedupe.delete(oldest);
    }
    return false;
};

// ─── Public API ─────────────────────────────────────────────────────────

export const isBubbleLabSettlementAudioEnabled = (): boolean =>
    getBubbleLabPrefs().settlementAudioEnabled === true && isBubbleLabEnabled();

/**
 * Play the selected win/loss settlement cue ONCE. Called from the lab's
 * canonical settlement hook only when the settlement is Bubble Lab-owned and
 * the settlement-audio toggle is ON. Neutral/void outcomes never reach this
 * path with a misclassified kind.
 */
export const playBubbleLabSettlementCue = (kind: 'win' | 'loss', dedupeKey?: string) => {
    // Gates live here too (defense in depth): the lab's routing hook checks
    // the toggle first, but the manager itself must never emit a cue while
    // the settlement audio is OFF or while Bubble Lab is disabled (Close /
    // menu OFF suppress future Bubble Lab audio — follow-up §6).
    if (!isBubbleLabSettlementAudioEnabled()) return;
    if (isDuplicateSettlement(dedupeKey)) return;
    const prefs = getBubbleLabPrefs();
    const selectedId = kind === 'win' ? prefs.winSoundId : prefs.lossSoundId;
    const sound = getSettlementSoundById(selectedId, kind);
    if (!sound) return;
    if (settlementPlaying) {
        if (settlementQueue.length < SETTLEMENT_QUEUE_MAX) settlementQueue.push(sound);
        return;
    }
    playSettlementElement(sound);
};

// Previews — explicit user-initiated auditions in Settings. They may play
// while automatic audio is OFF, never auto-play on selection/hydration, and
// always stop the previous preview first.
let previewElement: HTMLAudioElement | null = null;

export const stopBubbleLabPreview = () => {
    stopElement(previewElement);
    previewElement = null;
};

export const playBubbleLabPreview = (soundId: string) => {
    const sound = getSettlementSoundById(soundId, 'win') || getSettlementSoundById(soundId, 'loss');
    if (!sound) return;
    stopBubbleLabPreview();
    const element = getElement(sound.file);
    if (!element) return;
    previewElement = element;
    element.onended = () => {
        if (previewElement === element) previewElement = null;
    };
    startElement(element, PREVIEW_VOLUME);
};

/** Stop everything (menu OFF, Close) — timers and elements, immediately. */
export const stopAllBubbleLabAudio = () => {
    stopBubbleLabPreview();
    settlementQueue.length = 0;
    if (settlementPlaying) {
        stopElement(settlementPlaying);
        settlementPlaying = null;
    }
};

/** Test/teardown helper — clears every internal registry. */
export const resetBubbleLabAudioManagerForTests = () => {
    stopAllBubbleLabAudio();
    elementCache.clear();
    settlementDedupe.clear();
};

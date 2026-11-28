// Bubble Lab preference + safe visual preference persistence.
//
// Only the enabled preference and safe visual preferences (surface position,
// size, pin state) persist. No running state, no session state, nothing that
// could restart execution (MASTER_IMPLEMENTATION.md §3: the enabled
// preference is NOT permission to trade).

export const BUBBLE_LAB_ENABLED_KEY = 'bubble_lab_enabled';
export const BUBBLE_LAB_PREFS_KEY = 'bubble_lab_prefs';

export type TBubbleLabPrefs = {
    /** Collapsed mascot position, viewport px. */
    mascotX: number | null;
    mascotY: number | null;
    /** Expanded panel top-left position, viewport px. */
    panelX: number | null;
    panelY: number | null;
    /** Expanded panel preferred NORMAL size, viewport px (master repair §9:
     *  preferred normal size persists; maximize bounds are never stored). */
    panelWidth: number | null;
    panelHeight: number | null;
    /** Expanded panel size (maximize/restore toggle target). */
    maximized: boolean;
    pinned: boolean;
    lastTab: string;
    /** Last read event timestamp for the unread badge. */
    lastReadEventTime: number;
    /** ── Bubble Lab presentation-history boundary (correction 3). ──
     *  Epoch ms set by "Clear Bubble Lab history". Bubble Lab's Stats
     *  (Summary, Transactions, Journal) render only records inside this
     *  presentation scope; the canonical transaction/journal stores and the
     *  original Trading Lab drawer are NEVER touched. Persisted so the
     *  cleared state survives navigation and reload. */
    historyResetAt: number;
    /** ── Premium settlement audio (follow-up §4). ──
     *  Toggle defaults OFF for NEW preferences and persists independently.
     *  Bubble Lab preferences stay separate from the normal Trading Lab
     *  sound preferences. (Reactive/ambient character audio was removed —
     *  correction 6; the keys are scrubbed from stored preferences.) */
    settlementAudioEnabled: boolean;
    /** Selected settlement cue ids (catalog: bubble-lab-audio.ts). */
    winSoundId: string;
    lossSoundId: string;
};

export const DEFAULT_WIN_SOUND_ID = 'bl-win-01';
export const DEFAULT_LOSS_SOUND_ID = 'bl-loss-01';

export const DEFAULT_PREFS: TBubbleLabPrefs = {
    mascotX: null,
    mascotY: null,
    panelX: null,
    panelY: null,
    panelWidth: null,
    panelHeight: null,
    maximized: false,
    pinned: false,
    lastTab: 'trade',
    lastReadEventTime: 0,
    historyResetAt: 0,
    settlementAudioEnabled: false,
    winSoundId: DEFAULT_WIN_SOUND_ID,
    lossSoundId: DEFAULT_LOSS_SOUND_ID,
};

export const isBubbleLabEnabled = (): boolean => {
    if (typeof window === 'undefined') return false;
    try {
        return window.localStorage.getItem(BUBBLE_LAB_ENABLED_KEY) === '1';
    } catch {
        return false;
    }
};

export const setBubbleLabEnabled = (enabled: boolean) => {
    try {
        if (enabled) {
            window.localStorage.setItem(BUBBLE_LAB_ENABLED_KEY, '1');
        } else {
            // OFF removes the preference entirely — a fresh session starts OFF.
            window.localStorage.removeItem(BUBBLE_LAB_ENABLED_KEY);
        }
    } catch {
        // localStorage unavailable — preference stays session-only.
    }
    notifyEnabledSubscribers();
};

const enabledSubscribers = new Set<() => void>();

export const subscribeBubbleLabEnabled = (callback: () => void) => {
    enabledSubscribers.add(callback);
    return () => {
        enabledSubscribers.delete(callback);
    };
};

const notifyEnabledSubscribers = () => {
    enabledSubscribers.forEach(callback => callback());
};

// Cached snapshot: useSyncExternalStore requires getSnapshot to return a
// STABLE reference between store updates, otherwise React re-renders forever.
let prefsCache: TBubbleLabPrefs = { ...DEFAULT_PREFS };

const loadPrefs = (): TBubbleLabPrefs => {
    if (typeof window === 'undefined') return { ...DEFAULT_PREFS };
    try {
        const raw = window.localStorage.getItem(BUBBLE_LAB_PREFS_KEY);
        if (!raw) return { ...DEFAULT_PREFS };
        const parsed = JSON.parse(raw) as Partial<TBubbleLabPrefs>;
        // Removed-feature keys (reactive/ambient audio) must not survive in
        // the cached snapshot — they are scrubbed here and dropped from the
        // stored JSON on the next preference write.
        delete (parsed as Partial<TBubbleLabPrefs> & { reactiveAudioEnabled?: unknown }).reactiveAudioEnabled;
        delete (parsed as Partial<TBubbleLabPrefs> & { reactiveVolume?: unknown }).reactiveVolume;
        return { ...DEFAULT_PREFS, ...parsed };
    } catch {
        return { ...DEFAULT_PREFS };
    }
};

prefsCache = loadPrefs();

export const getBubbleLabPrefs = (): TBubbleLabPrefs => prefsCache;

export const updateBubbleLabPrefs = (patch: Partial<TBubbleLabPrefs>) => {
    const next = { ...getBubbleLabPrefs(), ...patch };
    try {
        window.localStorage.setItem(BUBBLE_LAB_PREFS_KEY, JSON.stringify(next));
    } catch {
        // Persistence unavailable — preferences stay session-only.
    }
    prefsCache = next;
    notifyPrefsSubscribers();
};

const prefsSubscribers = new Set<() => void>();

export const subscribeBubbleLabPrefs = (callback: () => void) => {
    prefsSubscribers.add(callback);
    return () => {
        prefsSubscribers.delete(callback);
    };
};

const notifyPrefsSubscribers = () => {
    prefsSubscribers.forEach(callback => callback());
};

/** Window-level toggle used by the app menu row (same pattern as 'open-color-themes'). */
export const BUBBLE_LAB_TOGGLE_EVENT = 'bubble-lab:set-enabled';

export const dispatchBubbleLabToggle = (enabled: boolean) => {
    setBubbleLabEnabled(enabled);
    window.dispatchEvent(new CustomEvent(BUBBLE_LAB_TOGGLE_EVENT, { detail: { enabled } }));
};

export const isBubbleLabReducedMotion = (): boolean => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};

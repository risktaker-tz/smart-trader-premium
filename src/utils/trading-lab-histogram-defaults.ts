import { useEffect, useSyncExternalStore } from 'react';
import { APP_SETTINGS_CHANGED_EVENT } from '@/utils/supabase/appSettings';

// ═══════════════════════════════════════════════════════════════════
// TRADING LAB — CONFIDENTIAL HISTOGRAM DEFAULTS (client resolution)
//
// The Trading Lab histogram sections (Over/Under Major + Minor, Even/Odd
// Confirmation, Rise/Fall Confirmation) resolve their DEFAULT tick windows
// from admin-controlled values stored in app_settings behind the admin-role
// RLS allowlist. The read-only /api/trading-lab-config endpoint is the single
// sanctioned resolution path for user clients.
//
// CONFIDENTIALITY CONTRACT:
//   • The numerical defaults are administrative configuration values.
//   • They are held ONLY in module memory — never written to localStorage,
//     sessionStorage, URLs, or any persisted client state.
//   • They are never logged and never rendered. Users only ever see the
//     literal state "DEFAULT" in the histogram controls.
//   • Even/Odd and Rise/Fall PRIMARY defaults are NOT admin-controlled —
//     they follow the user-editable "Ticks to Analyse" configuration and
//     are intentionally absent from this module.
//
// FRESHNESS CONTRACT (admin changes take effect when users return):
//   • Every Trading Lab mount/view switch triggers a network-fresh fetch
//     (in-flight de-duplicated, never served from a TTL cache).
//   • Admin saves fire APP_SETTINGS_CHANGED_EVENT (same tab) and the
//     storage revision event (other tabs), both triggering an immediate
//     refresh — a changed default is applied live without a reload.
// ═══════════════════════════════════════════════════════════════════

export const TRADING_LAB_HISTOGRAM_SETTING_KEYS = {
    ouMajor: 'trading_lab_histogram_ou_major_default_ticks',
    ouMinor: 'trading_lab_histogram_ou_minor_default_ticks',
    evenOddConfirmation: 'trading_lab_histogram_even_odd_confirmation_default_ticks',
    riseFallConfirmation: 'trading_lab_histogram_rise_fall_confirmation_default_ticks',
} as const;

export type TTradingLabHistogramDefaultKey = keyof typeof TRADING_LAB_HISTOGRAM_SETTING_KEYS;

// The supported tick-history range — identical to the Trading Lab
// "Ticks to Analyse" input limits and the digit-stream buffer depth.
export const HISTOGRAM_WINDOW_MIN = 1;
export const HISTOGRAM_WINDOW_MAX = 20000;

// The neutral starting quantity for a CUSTOM window: the moment a user
// switches a histogram section to CUSTOM without a quantity of their own,
// the input is pre-filled with this value and the section immediately
// analyses it — always editable afterwards within the supported range.
// This is deliberately a PUBLIC, fixed constant, wholly independent of the
// confidential admin-configured DEFAULT values, so the seed can never hint
// at what the administrator has configured (and vice versa: admin changes
// never alter it). Stored CUSTOM values are likewise never re-seeded — the
// 200 applies only to the first switch, until the user edits it.
export const HISTOGRAM_CUSTOM_DEFAULT_TICKS = 200;

export type TTradingLabHistogramDefaultsStatus = 'idle' | 'loading' | 'ready' | 'error';

type TTradingLabHistogramDefaultsSnapshot = {
    status: TTradingLabHistogramDefaultsStatus;
    values: Partial<Record<TTradingLabHistogramDefaultKey, number>>;
};

const INITIAL_SNAPSHOT: TTradingLabHistogramDefaultsSnapshot = { status: 'idle', values: {} };

const parseHistogramWindowValue = (raw: unknown): number | null => {
    if (raw === null || raw === undefined) return null;
    const trimmed = String(raw).trim();
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < HISTOGRAM_WINDOW_MIN || parsed > HISTOGRAM_WINDOW_MAX) {
        return null;
    }
    return parsed;
};

let snapshot: TTradingLabHistogramDefaultsSnapshot = INITIAL_SNAPSHOT;
const listeners = new Set<() => void>();
let inFlightRefresh: Promise<void> | null = null;

const publish = (next: TTradingLabHistogramDefaultsSnapshot) => {
    snapshot = next;
    listeners.forEach(listener => listener());
};

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

const getSnapshot = () => snapshot;

/**
 * Network-fresh resolution of the confidential histogram defaults.
 * Concurrent callers share one request. Previously resolved values remain
 * visible (stale-while-revalidate) until the fresh response lands, so a
 * re-entry into the Trading Lab never flashes an empty configuration
 * state; the swap to the new values is atomic.
 */
export const refreshTradingLabHistogramDefaults = (): Promise<void> => {
    if (inFlightRefresh) return inFlightRefresh;
    if (snapshot.status === 'idle') publish({ status: 'loading', values: {} });
    inFlightRefresh = (async () => {
        try {
            const response = await fetch('/api/trading-lab-config', {
                method: 'GET',
                headers: { Accept: 'application/json' },
            });
            if (!response.ok) throw new Error('request failed');
            const payload = (await response.json()) as {
                values?: Partial<Record<TTradingLabHistogramDefaultKey, unknown>> | null;
            };
            const raw = payload?.values ?? {};
            const values: TTradingLabHistogramDefaultsSnapshot['values'] = {};
            (Object.keys(TRADING_LAB_HISTOGRAM_SETTING_KEYS) as TTradingLabHistogramDefaultKey[]).forEach(key => {
                const parsed = parseHistogramWindowValue(raw[key]);
                if (parsed !== null) values[key] = parsed;
            });
            publish({ status: 'ready', values });
        } catch {
            // Keep any previously resolved values usable; the affected
            // histogram sections surface an explicit configuration-
            // unavailable state whenever their default is missing.
            publish({ status: 'error', values: snapshot.values });
        } finally {
            inFlightRefresh = null;
        }
    })();
    return inFlightRefresh;
};

/**
 * React binding for histogram consumers. Triggers a fresh resolution on
 * every mount (the store de-duplicates concurrent requests) and exposes a
 * strictly numeric-or-null getter — never a displayable string.
 */
export const useTradingLabHistogramDefaults = (): {
    status: TTradingLabHistogramDefaultsStatus;
    getValue: (key: TTradingLabHistogramDefaultKey) => number | null;
} => {
    const current = useSyncExternalStore(subscribe, getSnapshot, () => INITIAL_SNAPSHOT);

    useEffect(() => {
        void refreshTradingLabHistogramDefaults();
    }, []);

    return {
        status: current.status,
        getValue: key => current.values[key] ?? null,
    };
};

// Live propagation of admin changes: the admin save path dispatches
// APP_SETTINGS_CHANGED_EVENT (same tab) and the app_settings storage
// revision listener re-dispatches it for other tabs — both trigger an
// immediate network-fresh refresh.
if (typeof window !== 'undefined') {
    window.addEventListener(APP_SETTINGS_CHANGED_EVENT, () => {
        void refreshTradingLabHistogramDefaults();
    });
}

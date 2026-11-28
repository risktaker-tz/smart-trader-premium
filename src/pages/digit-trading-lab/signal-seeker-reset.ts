// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — SIGNAL SEEKER "RESET TO DEFAULTS" (master spec §3)
//
// Pure, testable reset primitives. The CONFIRMED user action is the only
// caller — nothing here runs automatically (no migration, no background
// defaulting). Scope is Signal Seeker ONLY:
//   • the tool's own config entry  → its true baseline defaults,
//   • the SS fold-state keys       → §1's documented defaults,
//   • the SS card-order views      → default placement,
// and NEVER: trading history, P/L, journals, other tools, global keys.
// ═══════════════════════════════════════════════════════════════════════

import { CARD_ORDER_STORAGE_KEY } from './card-reorder';
import { type ContractTypeConfig, DEFAULT_CONFIG } from './digit-trading-engine';

/** A deep copy of the tool's true baseline config (Series A stages
 * Over 1 / Under 6 / Over 2 / Under 6, Series B stages Under 8 / Over 3 /
 * Under 7 / Over 3, filter OFF (dual-series spec §4/§12), category
 * selections at their application defaults, SS-only trading config at
 * its defaults). JSON round-trip is safe: the config holds only JSON
 * values, and the copy guarantees the caller can never mutate the shared
 * DEFAULT_CONFIG. */
export const buildSignalSeekerDefaultConfig = (): ContractTypeConfig =>
    JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as ContractTypeConfig;

/** The first-use fold defaults, keyed by the card slot suffix. Storage
 * convention matches CollapsibleCard: '1' = open, '0' = folded. The
 * pinned "Trading Lab" card OPENS by default (user decision — it is the
 * view's first card); every other card stays folded by default and every
 * card can always be folded/unfolded by the user. */
const FOLD_DEFAULTS: Record<string, string> = {
    trading_lab: '1',
    signal_config: '0',
    market_category: '0',
    prediction_barriers: '0',
    trade_settings: '1',
    start_stop: '1',
};

/** Restore every Signal Seeker fold-state key under the user's base
 * (`dtl_ss_fold::<loginid>`) to the documented defaults — covering both
 * key shapes the tool has used (`::slot` and `.slot`) and dropping any
 * unknown SS-only fold keys so their first-use defaults apply again.
 * Keys outside the base are never touched. */
export const resetSignalSeekerFoldStates = (base: string): void => {
    if (!base) return;
    const prefix = `${base}`;
    const removeKeys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key && key.startsWith(prefix)) removeKeys.push(key);
    }
    for (const key of removeKeys) {
        const suffix = key.startsWith(`${base}::`)
            ? key.slice(base.length + 2)
            : key.startsWith(`${base}.`)
              ? key.slice(base.length + 1)
              : null;
        const restored = suffix !== null ? FOLD_DEFAULTS[suffix] : undefined;
        if (restored !== undefined) localStorage.setItem(key, restored);
        else localStorage.removeItem(key);
    }
};

/** Restore the Signal Seeker card-order views (per-user + legacy global)
 * to default placement by removing their saved orders. Views belonging
 * to other tools are never touched. */
export const resetSignalSeekerCardOrder = (loginid: string | null): void => {
    try {
        const stored = JSON.parse(localStorage.getItem(CARD_ORDER_STORAGE_KEY) ?? '{}') as Record<string, unknown>;
        const views = ['signal_seeker', loginid ? `signal_seeker::${loginid}` : ''].filter(Boolean);
        let changed = false;
        for (const view of views) {
            if (view in stored) {
                delete stored[view];
                changed = true;
            }
        }
        if (changed) localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify(stored));
    } catch {
        // A corrupt order blob is not user data worth preserving — clear
        // only the Signal Seeker views would be impossible; leave it.
    }
};

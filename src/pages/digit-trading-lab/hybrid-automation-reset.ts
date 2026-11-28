// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — HYBRID AUTOMATION "RESET TO DEFAULTS"
//
// Pure, testable reset primitives, invoked ONLY by the confirmed user
// action (the Hybrid workspace card's Reset button). Scope is Hybrid
// Automation ONLY:
//   • the tool's own config entry  → its true baseline defaults
//     (Martingale money management, Over 2 / Under 7 recovery barriers,
//     the shared trading defaults),
//   • the Hybrid fold-state keys   → documented defaults,
//   • the Hybrid card-order view   → default placement,
// and NEVER: trading history, P/L, journals, other tools, global keys.
// ═══════════════════════════════════════════════════════════════════════

import { CARD_ORDER_STORAGE_KEY } from './card-reorder';
import { type ContractTypeConfig, DEFAULT_CONFIG } from './digit-trading-engine';
import {
    HYBRID_OVER_BARRIER_DEFAULT,
    HYBRID_OVER_MIN_DIGITS_DEFAULT,
    HYBRID_RECOVERY_ATTEMPTS_DEFAULT,
    HYBRID_RECOVERY_MODE_DEFAULT,
    HYBRID_UNDER_BARRIER_DEFAULT,
    HYBRID_UNDER_MIN_DIGITS_DEFAULT,
} from './hybrid-automation-engine';

/** A deep copy of the tool's true baseline config: the shared trading
 * defaults with Hybrid's own overrides — Martingale money management is
 * THIS tool's default only, the recovery predictions default to
 * Over 2 / Under 7, and the category selection starts at the shared
 * application defaults. JSON round-trip is safe (the config holds only
 * JSON values) and guarantees the caller can never mutate the shared
 * DEFAULT_CONFIG. */
export const buildHybridAutomationDefaultConfig = (): ContractTypeConfig => {
    const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as ContractTypeConfig;
    config.mmType = 'martingale';
    config.prediction = 'differs';
    config.executionMode = 'continuous';
    config.hybridOverBarrier = HYBRID_OVER_BARRIER_DEFAULT;
    config.hybridUnderBarrier = HYBRID_UNDER_BARRIER_DEFAULT;
    config.hybridOverMinDigits = HYBRID_OVER_MIN_DIGITS_DEFAULT;
    config.hybridUnderMinDigits = HYBRID_UNDER_MIN_DIGITS_DEFAULT;
    config.hybridRecoveryMode = HYBRID_RECOVERY_MODE_DEFAULT;
    config.hybridRecoveryAttempts = HYBRID_RECOVERY_ATTEMPTS_DEFAULT;
    return config;
};

/** The first-use fold defaults, keyed by the card slot suffix. Storage
 * convention matches CollapsibleCard: '1' = open, '0' = folded. The
 * status card opens by default (it is the tool's primary view); the
 * monitor and the reused category card start folded and can always be
 * unfolded by the user. */
const FOLD_DEFAULTS: Record<string, string> = {
    hybrid_status: '1',
    market_category: '0',
    hybrid_monitor: '0',
    trade_settings: '1',
    start_stop: '1',
};

/** Restore every Hybrid Automation fold-state key under the user's base
 * (`dtl_hybrid_fold::<loginid>`) to the documented defaults — covering
 * both key shapes the tool may have used (`::slot` and `.slot`) and
 * dropping any unknown Hybrid-only fold keys so their first-use defaults
 * apply again. Keys outside the base are never touched. */
export const resetHybridFoldStates = (base: string): void => {
    if (!base) return;
    const removeKeys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key && key.startsWith(base)) removeKeys.push(key);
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

/** Restore the Hybrid Automation card-order views (per-user + legacy
 * global) to default placement by removing their saved orders. Views
 * belonging to other tools are never touched. */
export const resetHybridCardOrder = (loginid: string | null): void => {
    try {
        const stored = JSON.parse(localStorage.getItem(CARD_ORDER_STORAGE_KEY) ?? '{}') as Record<string, unknown>;
        const views = ['hybrid_automation', loginid ? `hybrid_automation::${loginid}` : ''].filter(Boolean);
        let changed = false;
        for (const view of views) {
            if (view in stored) {
                delete stored[view];
                changed = true;
            }
        }
        if (changed) localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify(stored));
    } catch {
        // A corrupt order blob is not user data worth preserving — leave it.
    }
};

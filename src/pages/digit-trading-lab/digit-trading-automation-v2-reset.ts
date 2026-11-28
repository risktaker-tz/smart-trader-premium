// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — DIGIT TRADING AUTOMATION V2 "RESET TO DEFAULTS"
//
// Pure, testable reset primitives, invoked ONLY by the confirmed user
// action (the V2 workspace card's Reset button). Scope is Digit Trading
// Automation V2 ONLY:
//   • the tool's own config entry  → its true baseline defaults
//     (Martingale money management — V2's factory MM only, the factory
//     Differs/Over 2/Under 7 sequence, patterns A/B+C, the factory
//     detection rules, first-win recovery, the shared trading defaults),
//   • the V2 fold-state keys      → documented defaults,
//   • the V2 card-order view      → default placement,
// and NEVER: trading history, P/L, journals, other tools (V1, Hybrid,
// Strategy Builder), global keys. A factory reset restores V2 defaults
// only (V2 master spec §4.3).
// ═══════════════════════════════════════════════════════════════════════

import { CARD_ORDER_STORAGE_KEY } from './card-reorder';
import {
    DTV2_OVER_DETECTION_DEFAULT,
    DTV2_PATTERNS_ALL_ENABLED,
    DTV2_RECOVERY_ATTEMPTS_DEFAULT,
    DTV2_RECOVERY_POLICY_DEFAULT,
    DTV2_UNDER_DETECTION_DEFAULT,
} from './digit-trading-automation-v2-engine';
import { type ContractTypeConfig, DEFAULT_CONFIG } from './digit-trading-engine';

/** A deep copy of the tool's true baseline config: the shared trading
 * defaults with V2's own overrides — Martingale money management is THIS
 * tool's factory default only (editable to any existing supported
 * method), the sequence defaults to the Hybrid strategy rows, and the
 * detection rules carry the spec §4.3 factory values. JSON round-trip is
 * safe (the config holds only JSON values) and guarantees the caller can
 * never mutate the shared DEFAULT_CONFIG. */
export const buildDtv2DefaultConfig = (): ContractTypeConfig => {
    const config = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as ContractTypeConfig;
    config.mmType = 'martingale';
    config.prediction = 'differs';
    config.executionMode = 'continuous';
    config.dtv2Sequence = [
        { id: 'dtv2-seq-default-1', kind: 'differs', barrier: null },
        { id: 'dtv2-seq-default-2', kind: 'over', barrier: 2 },
        { id: 'dtv2-seq-default-3', kind: 'under', barrier: 7 },
    ];
    config.dtv2Patterns = { ...DTV2_PATTERNS_ALL_ENABLED };
    config.dtv2OverDetection = JSON.parse(
        JSON.stringify(DTV2_OVER_DETECTION_DEFAULT)
    ) as typeof DTV2_OVER_DETECTION_DEFAULT;
    config.dtv2UnderDetection = JSON.parse(
        JSON.stringify(DTV2_UNDER_DETECTION_DEFAULT)
    ) as typeof DTV2_UNDER_DETECTION_DEFAULT;
    config.dtv2RecoveryPolicy = DTV2_RECOVERY_POLICY_DEFAULT;
    config.dtv2RecoveryAttempts = DTV2_RECOVERY_ATTEMPTS_DEFAULT;
    config.dtv2MarketGroups = {};
    config.dtv2Markets = {};
    return config;
};

/** The first-use fold defaults, keyed by the card slot suffix. Storage
 * convention matches CollapsibleCard: '1' = open, '0' = folded. The
 * status card opens by default (the tool's primary view); the monitor
 * starts folded and can always be unfolded. */
const FOLD_DEFAULTS: Record<string, string> = {
    dtv2_status: '1',
    market_category: '0',
    dtv2_sequence: '1',
    dtv2_strategy: '1',
    dtv2_monitor: '0',
    trade_settings: '1',
    start_stop: '1',
};

/** Restore every Digit Trading Automation V2 fold-state key under the
 * user's base (`dtl_dtv2_fold::<loginid>`) to the documented defaults —
 * covering both key shapes (`::slot` and `.slot`) and dropping unknown
 * V2-only fold keys. Keys outside the base are never touched. */
export const resetDtv2FoldStates = (base: string): void => {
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

/** Restore the Digit Trading Automation V2 card-order views (per-user +
 * legacy global) to default placement by removing their saved orders.
 * Views belonging to other tools are never touched. */
export const resetDtv2CardOrder = (loginid: string | null): void => {
    try {
        const stored = JSON.parse(localStorage.getItem(CARD_ORDER_STORAGE_KEY) ?? '{}') as Record<string, unknown>;
        const views = ['digit_trading_automation_v2', loginid ? `digit_trading_automation_v2::${loginid}` : ''].filter(
            Boolean
        );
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

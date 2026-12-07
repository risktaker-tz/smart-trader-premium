// ═══════════════════════════════════════════════════════════════════
// Card reordering for the Trading Lab — pure presentation layer.
//
// Lets the user rearrange the lab's cards (touch-and-hold on touch
// devices, drag on mouse) by the grip handle at each card's top-right
// corner. The first card of the lab (market/contract selection) is
// PINNED (negative flex order — it can never move and always stays on
// top), and the Strategy Builder view is not wrapped at all.
//
// Ordering is applied with the CSS `order` property on the direct flex
// children of the lab column: the DOM never changes, so no card state,
// subscription, persistence or engine behavior can be affected by a
// rearrange. The permutation is persisted per contract view in
// localStorage and sanitized against the view's known card ids.
//
// Visual layer (pure presentation, zero logic coupling):
//  • While dragging, a faithful live clone of the grabbed card floats
//    under the pointer (canvases redrawn, ids stripped, very tall cards
//    height-capped with a bottom fade) so the user always sees exactly
//    which card they are moving.
//  • Magnetic repel: as the pointer passes a card, that card — and every
//    card between it and the landing slot — glides aside to make room,
//    so each position exchange is previewed live while the dragged
//    card's dimmed source slot travels to the spot it will occupy.
//  • On release, the exchange animates (FLIP): the dragged card glides
//    from the pointer position into its new slot while the other cards
//    slide out of the way — instead of snapping instantly.
// ═══════════════════════════════════════════════════════════════════

import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import classNames from 'classnames';

export const CARD_ORDER_STORAGE_KEY = 'digit_trading_lab_card_order.v1';

/** Where a dragged card should land relative to its drop target. */
export type TCardDropPosition = 'before' | 'after';

// ─── Card registry (pure presentation data) ─────────────────────────────
//
// Every foldable card of the lab is its own movable card — per contract
// view, `defaults` lists each card's id in the view's default visual
// order and `titles` carries the human-readable name used by the drag
// handle's aria-label and the screen-reader drag announcement. Tool
// workspaces expose their inner foldable cards individually (analysis,
// distribution, histogram, scanner, ...) so each of them can
// be dragged on its own — no card is assumed to belong to a group.

export const CARD_REGISTRY: Record<string, { defaults: string[]; titles: Record<string, string> }> = {
    over_under: {
        defaults: [
            'trading',
            'analysis',
            'digit_distribution',
            'histogram',
            'start_stop',
            'hedging',
            'trade_settings',
            // The Over/Under Auto Market Monitor — the contract view's own
            // monitor-only card, directly below Trade Settings by default.
            'auto_market_monitor',
        ],
        titles: {
            trading: 'Over/Under Trading',
            analysis: 'Over/Under Analysis',
            digit_distribution: 'Live Digit Distribution',
            histogram: 'Over/Under Histogram',
            start_stop: 'Start/Stop Control',
            hedging: 'Hedging (Over + Under)',
            trade_settings: 'Trade Settings',
            auto_market_monitor: 'Auto Market Monitor',
        },
    },
    over_under_automation: {
        // The Over & Under Automation tool's card sequence: trading card
        // (signal side + Both) → Live Digit Distribution → Over/Under
        // Histogram → Automation (collapsed by default, below the
        // histogram, above Start/Stop) → Start/Stop Control → Trade
        // Settings → the reused Auto Market Monitor card. The Start/Stop
        // and Trade Settings cards arrive as the TradingPanel
        // 'start-control' fragment wrapped by the lab.
        defaults: [
            'main',
            'digit_distribution',
            'histogram',
            'automation',
            'start_stop',
            'trade_settings',
            'auto_market_monitor',
        ],
        titles: {
            main: 'Over/Under Automation Trading',
            digit_distribution: 'Live Digit Distribution',
            histogram: 'Over/Under Histogram',
            automation: 'Automation',
            start_stop: 'Start/Stop Control',
            trade_settings: 'Trade Settings',
            auto_market_monitor: 'Auto Market Monitor',
        },
    },
    even_odd: {
        defaults: ['trading', 'analysis', 'digit_distribution', 'histogram', 'start_stop', 'hedging', 'trade_settings'],
        titles: {
            trading: 'Even/Odd Trading',
            analysis: 'Even/Odd Analysis',
            digit_distribution: 'Live Digit Distribution',
            histogram: 'Even/Odd Histogram',
            start_stop: 'Start/Stop Control',
            hedging: 'Hedging (Even + Odd)',
            trade_settings: 'Trade Settings',
        },
    },
    matches_differs: {
        defaults: ['analysis', 'digit_distribution', 'histogram', 'trading', 'trade_settings'],
        titles: {
            analysis: 'Matches/Differs Analysis',
            digit_distribution: 'Live Digit Distribution',
            histogram: 'Matches/Differs Histogram',
            trading: 'Matches/Differs Trading',
            trade_settings: 'Trade Settings',
        },
    },
    matches_tool: {
        defaults: [
            'main',
            'md_analysis',
            'digit_distribution',
            'most_appearing',
            'least_appearing',
            'auto_scanner',
            'markets',
            'trading',
            'trade_settings',
        ],
        titles: {
            main: 'Matches Tool',
            md_analysis: 'M/D Analysis',
            digit_distribution: 'Live Digit Distribution',
            most_appearing: 'Most Appearing',
            least_appearing: 'Least Appearing',
            auto_scanner: 'Auto Scanner',
            markets: 'Markets to Monitor',
            trading: 'Matches Tool Trading',
            trade_settings: 'Trade Settings',
        },
    },
    differs_tool: {
        defaults: [
            'main',
            'dd_analysis',
            'digit_distribution',
            'most_appearing',
            'least_appearing',
            'auto_scanner',
            'markets',
            'trading',
            'trade_settings',
        ],
        titles: {
            main: 'Differs Tool',
            dd_analysis: 'D/D Analysis',
            digit_distribution: 'Live Digit Distribution',
            most_appearing: 'Most Appearing (Ranks 1–4)',
            least_appearing: 'Least Appearing',
            auto_scanner: 'Auto Scanner',
            markets: 'Markets to Monitor',
            trading: 'Differs Tool Trading',
            trade_settings: 'Trade Settings',
        },
    },
    advanced_over_under_pro: {
        defaults: [
            'main',
            'ou_analysis',
            'histogram',
            'digit_distribution',
            'most_appearing',
            'least_appearing',
            'auto_scanner',
            'markets',
            'trading',
            'trade_settings',
        ],
        titles: {
            main: 'Advanced Over & Under Pro',
            ou_analysis: 'O/U Analysis',
            histogram: 'Over/Under Barrier Histogram',
            digit_distribution: 'Live Digit Distribution',
            most_appearing: 'Most Appearing (Ranks 1–4)',
            least_appearing: 'Least Appearing',
            auto_scanner: 'Auto Scanner',
            markets: 'Markets to Monitor',
            trading: 'Advanced Over & Under Pro Trading',
            trade_settings: 'Trade Settings',
        },
    },
    hybrid_automation: {
        // Hybrid Automation card layout (blueprint §2): Trade Settings →
        // Start/Stop Control → the tool's status/execution view → the
        // reused Market Category card → the Live Market Qualification
        // Monitor directly below it. The Trade Settings and Start/Stop
        // cards arrive as the TradingPanel fragments wrapped by the lab.
        // Prediction Settings sits DIRECTLY ABOVE the Live Markets
        // ranking — the same slot the retired Live Digit Distribution
        // card occupied (surgical update spec §1/§2).
        defaults: [
            'trade_settings',
            'start_stop',
            'hybrid_status',
            'market_category',
            'hybrid_predictions',
            'hybrid_monitor',
        ],
        titles: {
            trade_settings: 'Trade Settings',
            start_stop: 'Start/Stop Control',
            hybrid_status: 'Hybrid Automation',
            market_category: 'Market Category',
            hybrid_predictions: 'Prediction Settings',
            hybrid_monitor: 'Live Market Qualification Monitor',
        },
    },
    digit_trading_automation: {
        // Digit Trading Automation card layout (master spec §4/§5/§7/§13):
        // Trade Settings → Start/Stop Control → the Digit Trading sequence
        // editor → Live Digit Distribution → the Even/Odd Distribution
        // DIRECTLY below it → Comeback Recovery → the simplified Auto
        // Market Monitor LAST. The Trade Settings and Start/Stop cards
        // arrive as the TradingPanel fragments wrapped by the lab.
        defaults: [
            'trade_settings',
            'start_stop',
            'digit_trading',
            'digit_distribution',
            'even_odd_distribution',
            'rise_fall_distribution',
            'comeback_recovery',
            'auto_market_monitor',
        ],
        titles: {
            trade_settings: 'Trade Settings',
            start_stop: 'Start/Stop Control',
            digit_trading: 'Digit Trading',
            digit_distribution: 'Live Digit Distribution',
            even_odd_distribution: 'Even/Odd Distribution',
            rise_fall_distribution: 'Rise/Fall Distribution',
            comeback_recovery: 'Comeback Recovery',
            auto_market_monitor: 'Auto Market Monitor',
        },
    },
    digit_trading_automation_v2: {
        // Digit Trading Automation V2 card layout (V2 master spec §3):
        // Trade Settings → Start/Stop Control → the V2 status workspace →
        // the reused Market Category card → the editable Digit Trading
        // sequence → Strategy Configuration (V2-only Hybrid rules) → the
        // Auto Market Monitor. The bottom question-mark help control is
        // NOT a card: it renders below the last movable card and never
        // participates in the drag order.
        defaults: [
            'trade_settings',
            'start_stop',
            'dtv2_status',
            'market_category',
            'dtv2_sequence',
            'dtv2_strategy',
            'dtv2_monitor',
        ],
        titles: {
            trade_settings: 'Trade Settings',
            start_stop: 'Start/Stop Control',
            dtv2_status: 'Digit Trading Automation V2',
            market_category: 'Market Category',
            dtv2_sequence: 'Digit Trading',
            dtv2_strategy: 'Strategy Configuration',
            dtv2_monitor: 'Auto Market Monitor',
        },
    },
    signal_seeker: {
        // The Signal Seeker EXACT six-card layout (enhancement spec §1 —
        // the final user decision, top to bottom): the pinned "Trading
        // Lab" card renders above every movable card, then Trade Settings
        // → Start/Stop Control → Market and Contract Configuration →
        // Market Category → Prediction Barrier Settings (the NEW card,
        // always last by default). The Trade Settings and Start/Stop
        // cards arrive as the TradingPanel 'start-control' fragment
        // wrapped by the lab. Legacy five-card saved orders migrate by
        // appending the new id once (sanitizeCardOrder).
        defaults: [
            'trade_settings',
            'start_stop',
            'signal_config',
            'auto_market_monitor',
            'prediction_barrier_settings',
        ],
        titles: {
            trade_settings: 'Trade Settings',
            start_stop: 'Start/Stop Control',
            signal_config: 'Market and Contract Configuration',
            auto_market_monitor: 'Market Category',
            prediction_barrier_settings: 'Prediction Barrier Settings',
        },
    },
    rise_fall: {
        defaults: [
            'premium_force_sync',
            'trading',
            'analysis',
            'chart',
            'trend_identifier',
            'histogram',
            'start_stop',
            'premium_live_trades',
            'hedging',
            'step_hedging',
            'trade_settings',
        ],
        titles: {
            premium_force_sync: 'Force Sync',
            premium_live_trades: 'Live Trades',
            trading: 'Rise/Fall Trading',
            analysis: 'Rise/Fall Analysis',
            chart: 'Rise/Fall Chart',
            trend_identifier: 'Trend Identifier',
            histogram: 'Rise/Fall Histogram',
            start_stop: 'Start/Stop Control',
            hedging: 'Hedging (Rise + Fall)',
            step_hedging: 'Step Index Hedging Automation',
            trade_settings: 'Trade Settings',
        },
    },
    rise_fall_gold: {
        defaults: [
            'premium_force_sync',
            'trading',
            'analysis',
            'chart',
            'trend_identifier',
            'histogram',
            'start_stop',
            'premium_live_trades',
            'hedging',
            'trade_settings',
        ],
        titles: {
            premium_force_sync: 'Force Sync',
            premium_live_trades: 'Live Trades',
            trading: 'Rise/Fall Trading',
            analysis: 'Rise/Fall Analysis',
            chart: 'Rise/Fall Chart',
            trend_identifier: 'Trend Identifier',
            histogram: 'Rise/Fall Histogram',
            start_stop: 'Start/Stop Control',
            hedging: 'Hedging (Rise + Fall)',
            trade_settings: 'Trade Settings',
        },
    },
    rise_fall_boom_crash: {
        // Same cards, labels and order as Rise/Fall — WITHOUT the Step Index
        // Hedging Automation card (Step Index execution stays exclusive to the
        // original Rise/Fall interface).
        defaults: [
            'trading',
            'analysis',
            'chart',
            'trend_identifier',
            'histogram',
            'start_stop',
            'hedging',
            'trade_settings',
        ],
        titles: {
            trading: 'Rise/Fall Trading',
            analysis: 'Rise/Fall Analysis',
            chart: 'Rise/Fall Chart',
            trend_identifier: 'Trend Identifier',
            histogram: 'Rise/Fall Histogram',
            start_stop: 'Start/Stop Control',
            hedging: 'Hedging (Rise + Fall)',
            trade_settings: 'Trade Settings',
        },
    },
    rise_fall_tool: {
        defaults: ['analysis', 'histogram', 'trading', 'trade_settings', 'purchase_timing'],
        titles: {
            analysis: 'Rise/Fall Analysis',
            histogram: 'Rise/Fall Histogram',
            trading: 'Rise and Fall Tool Trading',
            trade_settings: 'Trade Settings',
            purchase_timing: 'Purchase Timing',
        },
    },
    only_ups_downs: {
        defaults: ['analysis', 'chart', 'trading', 'trade_settings'],
        titles: {
            analysis: 'Only Ups/Downs Analysis',
            chart: 'Only Ups/Downs Chart',
            trading: 'Only Ups/Downs Trading',
            trade_settings: 'Trade Settings',
        },
    },
    high_low_tick: {
        defaults: ['scanner', 'chart', 'markets', 'trading', 'hedging', 'trade_settings'],
        titles: {
            scanner: 'Auto Market Trend Scanner',
            chart: 'High/Low Tick Chart',
            markets: 'High/Low Tick Markets',
            trading: 'High/Low Tick Trading',
            hedging: 'Hedging (High + Low)',
            trade_settings: 'Trade Settings',
        },
    },
    multipliers: {
        defaults: ['trading', 'multiplier_settings', 'histogram', 'chart', 'start_stop', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'Multipliers Trading',
            multiplier_settings: 'Multiplier Settings',
            histogram: 'Rise/Fall Histogram',
            chart: 'Multipliers Chart',
            start_stop: 'Start/Stop Control',
            trade_settings: 'Trade Settings',
            barrier_updates: 'Live Barrier Updates',
            open_deal: 'Open deal',
        },
    },
    accumulators: {
        // The user's default arrangement, right after the lab's pinned
        // first card (market/contract selection): Accumulator Settings →
        // Accumulators Chart → Accumulators Trading → Trade Settings —
        // Trade Settings is its OWN card (never merged into the trading
        // card), and an open deal card joins at the end while one is open.
        defaults: ['accumulator_settings', 'chart', 'trading', 'trade_settings', 'open_deal'],
        titles: {
            accumulator_settings: 'Accumulator Settings',
            chart: 'Accumulators Chart',
            trading: 'Accumulators Trading',
            trade_settings: 'Trade Settings',
            open_deal: 'Accumulators open deal',
        },
    },
    touch_no_touch: {
        defaults: ['trading', 'histogram', 'chart', 'start_stop', 'barrier_updates', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'Touch/No Touch Trading',
            histogram: 'Rise/Fall Histogram',
            chart: 'Touch/No Touch Chart',
            start_stop: 'Start/Stop Control',
            barrier_updates: 'Live Barrier Updates',
            trade_settings: 'Trade Settings',
            open_deal: 'Open deal',
        },
    },
    vanilla_options: {
        defaults: ['trading', 'histogram', 'chart', 'start_stop', 'barrier_updates', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'Vanilla Options Trading',
            histogram: 'Rise/Fall Histogram',
            chart: 'Vanilla Options Chart',
            start_stop: 'Start/Stop Control',
            barrier_updates: 'Live Barrier Updates',
            trade_settings: 'Trade Settings',
            open_deal: 'Open deal',
        },
    },
    turbo_options: {
        defaults: ['trading', 'histogram', 'chart', 'start_stop', 'barrier_updates', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'Turbo Options Trading',
            histogram: 'Rise/Fall Histogram',
            chart: 'Turbo Options Chart',
            start_stop: 'Start/Stop Control',
            barrier_updates: 'Live Barrier Updates',
            trade_settings: 'Trade Settings',
            open_deal: 'Open deal',
        },
    },
    between_contracts: {
        defaults: ['trading', 'histogram', 'chart', 'start_stop', 'barrier_updates', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'Ends Between / Stays Between Trading',
            histogram: 'Rise/Fall Histogram',
            chart: 'Ends Between / Stays Between Chart',
            start_stop: 'Start/Stop Control',
            barrier_updates: 'Live Barrier Updates',
            trade_settings: 'Trade Settings',
            open_deal: 'Open deal',
        },
    },
    in_out_contracts: {
        defaults: ['trading', 'histogram', 'chart', 'start_stop', 'barrier_updates', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'In/Out Trading',
            histogram: 'Rise/Fall Histogram',
            chart: 'In/Out Chart',
            start_stop: 'Start/Stop Control',
            barrier_updates: 'Live Barrier Updates',
            trade_settings: 'Trade Settings',
            open_deal: 'Open deal',
        },
    },
    asian_options: {
        defaults: ['trading', 'histogram', 'chart', 'start_stop', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'Asian Options Trading',
            histogram: 'Rise/Fall Histogram',
            chart: 'Asian Options Chart',
            start_stop: 'Start/Stop Control',
            trade_settings: 'Trade Settings',
            open_deal: 'Open deal',
        },
    },
    reset_call_put: {
        defaults: ['trading', 'histogram', 'chart', 'start_stop', 'barrier_updates', 'trade_settings', 'open_deal'],
        titles: {
            trading: 'Reset Call / Reset Put Trading',
            histogram: 'Rise/Fall Histogram',
            chart: 'Reset Call / Reset Put Chart',
            start_stop: 'Start/Stop Control',
            barrier_updates: 'Live Barrier Updates',
            trade_settings: 'Trade Settings',
            open_deal: 'Open deal',
        },
    },
};

// TradingPanel slot → card id (stable across every contract view).
export const TRADING_PANEL_SLOT_IDS: Record<string, string> = {
    trading: 'trading',
    start_control: 'start_stop',
    hedging: 'hedging',
    extra: 'barrier_updates',
    trade_settings: 'trade_settings',
};

export const cardTitleFor = (view: string, id: string): string => CARD_REGISTRY[view]?.titles[id] ?? id;

// ─── Pure order helpers (unit-tested) ───────────────────────────────────

/** Sanitize a saved order against the known default ids: keep only known
 * ids, drop duplicates, then append any ids the saved order did not know
 * about (new cards) in their default positions at the end. */
export const sanitizeCardOrder = (saved: unknown, defaults: string[]): string[] => {
    if (!Array.isArray(defaults) || defaults.length === 0) return [];
    const known = new Set(defaults);
    const seen = new Set<string>();
    const result: string[] = [];
    if (Array.isArray(saved)) {
        saved.forEach(entry => {
            if (typeof entry === 'string' && known.has(entry) && !seen.has(entry)) {
                seen.add(entry);
                result.push(entry);
            }
        });
    }
    defaults.forEach(id => {
        if (!seen.has(id)) result.push(id);
    });
    // Insert the new Premium cards next to their controls on first load.
    // Once saved, their positions work like any other movable card.
    const forceSyncOrder = !seen.has('premium_force_sync')
        ? computeCardMove(result, 'premium_force_sync', 'trading', 'before')
        : result;
    return !seen.has('premium_live_trades')
        ? computeCardMove(forceSyncOrder, 'premium_live_trades', 'start_stop', 'after')
        : forceSyncOrder;
};

/** Move `dragId` before/after `targetId` in one permutation. Returns the
 * SAME array reference when the move would change nothing. */
export const computeCardMove = (
    order: string[],
    dragId: string,
    targetId: string,
    position: TCardDropPosition
): string[] => {
    if (!order.includes(dragId) || !order.includes(targetId) || dragId === targetId) return order;
    const without = order.filter(id => id !== dragId);
    const insertAt = without.indexOf(targetId) + (position === 'before' ? 0 : 1);
    const next = [...without.slice(0, insertAt), dragId, ...without.slice(insertAt)];
    for (let index = 0; index < next.length; index += 1) {
        if (next[index] !== order[index]) return next;
    }
    return order;
};

// ─── Magnetic repel (pure geometry, unit-tested) ────────────────────────

/** Layout box of one card, captured before any repel offset is applied. */
export type TCardGeometry = { top: number; bottom: number; height: number };

/** Compute the vertical offset every visible card must slide by so the
 * stack previews a committed move — the "magnetic repel": cards between
 * the dragged card's old and new slots are pushed aside by exactly one
 * slot, the dragged card's source slot travels to its landing spot, and
 * locked/pinned cards keep their positions.
 *
 * `visualNow` lists the visible card ids top-to-bottom, `geometry` holds
 * their un-transformed boxes, `permNow` is the current movable
 * permutation and `permNext` the would-be one (null, or the same
 * reference, when nothing would change). Collapsed cards that occupy no
 * visual slot are ignored; the result is empty when the move cannot be
 * previewed, which simply falls back to the drop indicator. */
export const computeRepelDeltas = (
    visualNow: string[],
    geometry: Map<string, TCardGeometry>,
    permNow: string[],
    permNext: string[] | null
): Map<string, number> => {
    const deltas = new Map<string, number>();
    if (!permNext || permNext.length === 0 || permNext === permNow) return deltas;
    const visible = new Set(visualNow);
    const movable = new Set(permNow);
    const slots = visualNow.filter(id => movable.has(id));
    // The movable slots are re-filled in the new permutation's order;
    // ids without a visual slot (collapsed cards) are skipped.
    const refill = permNext.filter(id => visible.has(id));
    if (slots.length === 0 || refill.length !== slots.length) return deltas;
    // One shared column gap — the median of the observed inter-card gaps
    // keeps the walk robust against stray margins.
    const gaps: number[] = [];
    for (let index = 1; index < visualNow.length; index += 1) {
        const previous = geometry.get(visualNow[index - 1]);
        const current = geometry.get(visualNow[index]);
        if (!previous || !current) continue;
        const gap = current.top - previous.bottom;
        if (gap >= 0 && Number.isFinite(gap)) gaps.push(gap);
    }
    gaps.sort((a, b) => a - b);
    const gap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 0;
    // Rebuild the would-be stack: non-movable cards keep their slots,
    // the movable slots re-fill in the new permutation's order.
    let cursor = 0;
    const visualNext = visualNow.map(id => {
        if (!movable.has(id)) return id;
        const nextId = refill[cursor];
        cursor += 1;
        return nextId ?? id;
    });
    // Walk the would-be stack from the top of the column — a reorder
    // never changes the stack's total extent, so the column keeps its
    // starting edge — and assign each card its new top.
    const minTop = visualNow.length > 0 ? (geometry.get(visualNow[0])?.top ?? 0) : 0;
    const topNext = new Map<string, number>();
    visualNext.forEach((id, index) => {
        const box = geometry.get(id);
        if (!box) return;
        if (index === 0) {
            topNext.set(id, minTop);
            return;
        }
        const previousBox = geometry.get(visualNext[index - 1]);
        const previousTop = topNext.get(visualNext[index - 1]);
        if (!previousBox || previousTop === undefined) return; // cascade skip
        topNext.set(id, previousTop + previousBox.height + gap);
    });
    visualNow.forEach(id => {
        const box = geometry.get(id);
        const nextTop = topNext.get(id);
        if (!box || nextTop === undefined) return;
        const dy = Math.round(nextTop - box.top);
        if (Math.abs(dy) >= 1) deltas.set(id, dy);
    });
    return deltas;
};

// ─── Persistence (best-effort; private browsing falls back to memory) ───

type TCardOrdersByView = Record<string, string[]>;

const isStringArray = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(entry => typeof entry === 'string');

const loadStoredOrders = (): TCardOrdersByView => {
    try {
        const raw = window.localStorage.getItem(CARD_ORDER_STORAGE_KEY);
        if (!raw) return {};
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const result: TCardOrdersByView = {};
        Object.entries(parsed as Record<string, unknown>).forEach(([view, order]) => {
            if (typeof view === 'string' && isStringArray(order)) result[view] = order;
        });
        return result;
    } catch {
        return {};
    }
};

const saveStoredOrders = (orders: TCardOrdersByView): void => {
    try {
        window.localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify(orders));
    } catch {
        /* best-effort — reordering still works for the session */
    }
};

// ─── Per-view order state hook ──────────────────────────────────────────

export type TCardOrder = {
    /** The sanitized order of the card ids for the active view. */
    order: string[];
    /** Position (flex order) of a card id — −1 when unknown. */
    orderOf: (id: string) => number;
    /** Commit a drag: move dragId before/after targetId and persist. */
    moveCard: (dragId: string, targetId: string, position: TCardDropPosition) => void;
};

export const useCardOrder = (
    view: string,
    defaultIds: string[],
    options?: {
        /** Read-only legacy views: when `view` itself has no saved
        order yet, the first fallback WITH a saved order is sanitized as
        the starting order (one-time migration — moves are persisted under
        the primary view key only). Used to carry an existing global order
        into a per-user view without ever writing it back globally. */
        fallbackViews?: string[];
    }
): TCardOrder => {
    const [stored, setStored] = useState<TCardOrdersByView>(loadStoredOrders);
    const defaultsKey = useMemo(() => defaultIds.join('\n'), [defaultIds]);
    const fallbackKey = useMemo(() => (options?.fallbackViews ?? []).join('\n'), [options]);
    const order = useMemo(() => {
        const defaults = defaultsKey ? defaultsKey.split('\n') : [];
        const saved = stored[view];
        if (saved === undefined && fallbackKey) {
            // Migration: no order under this (per-user) view yet — adopt
            // the first legacy view that HAS one, still sanitized against
            // the current defaults (unknown/new ids appended at the end).
            for (const legacyView of fallbackKey.split('\n')) {
                if (!legacyView) continue;
                const legacy = stored[legacyView];
                if (legacy !== undefined) return sanitizeCardOrder(legacy, defaults);
            }
        }
        return sanitizeCardOrder(saved, defaults);
    }, [stored, view, defaultsKey, fallbackKey]);
    const orderOf = useCallback((id: string) => order.indexOf(id), [order]);
    const moveCard = useCallback(
        (dragId: string, targetId: string, position: TCardDropPosition) => {
            setStored(previous => {
                const defaults = defaultsKey ? defaultsKey.split('\n') : [];
                const current = sanitizeCardOrder(previous[view], defaults);
                const next = computeCardMove(current, dragId, targetId, position);
                if (next === current) return previous;
                const updated = { ...previous, [view]: next };
                saveStoredOrders(updated);
                return updated;
            });
        },
        [view, defaultsKey]
    );
    return { order, orderOf, moveCard };
};

// ─── Drag context ───────────────────────────────────────────────────────

type TDropTarget = { id: string; position: TCardDropPosition };

type TCardReorderContextValue = {
    order: string[];
    orderOf: (id: string) => number;
    moveCard: (dragId: string, targetId: string, position: TCardDropPosition) => void;
    registerCard: (id: string, el: HTMLDivElement | null) => void;
    beginDrag: (id: string, title: string, event: React.PointerEvent) => void;
    dragActiveId: string | null;
    dropTarget: TDropTarget | null;
};

const CardReorderContext = createContext<TCardReorderContextValue | null>(null);

export const HOLD_TO_DRAG_MS = 280; // touch-and-hold before the drag starts
const MOUSE_START_PX = 4; // mouse starts dragging after this movement
const TOUCH_ABORT_PX = 12; // touch moved this much before the hold → cancel (let it scroll)

type TDragState = {
    id: string;
    title: string;
    targetId: string | null;
    position: TCardDropPosition | null;
};

type TDragOrigin = { id: string; x: number; y: number };

const prefersReducedMotion = (): boolean =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Build the live drag preview: a faithful, non-interactive clone of the
 * card the user grabbed, appended to <body> inside a fixed-position host.
 * The host only positions the clone (translated per pointermove); the
 * clone carries the lifted look. Returns null when the card has no
 * measurable box (hidden cards, test environments). */
const buildCardPreview = (source: HTMLElement): HTMLDivElement | null => {
    const rect = source.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return null;
    const host = document.createElement('div');
    host.className = 'dtl__card-drag-preview-host';
    host.setAttribute('aria-hidden', 'true');
    const clone = source.cloneNode(true) as HTMLElement;
    clone.classList.remove(
        'dtl__sortable--dragging',
        'dtl__sortable--drop-before',
        'dtl__sortable--drop-after',
        'dtl__sortable--settling'
    );
    clone.classList.add('dtl__card-drag-preview');
    clone.removeAttribute('id');
    // Duplicate ids (label targets, aria references) must never enter
    // the DOM a second time.
    clone.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    clone.querySelectorAll('[for]').forEach(node => node.removeAttribute('for'));
    // Canvas pixels are not cloned by cloneNode — redraw them from the
    // live card so charts and distribution art stay visible.
    const sourceCanvases = source.querySelectorAll('canvas');
    const cloneCanvases = clone.querySelectorAll('canvas');
    for (let index = 0; index < sourceCanvases.length && index < cloneCanvases.length; index += 1) {
        const sourceCanvas = sourceCanvases[index] as HTMLCanvasElement;
        const cloneCanvas = cloneCanvases[index] as HTMLCanvasElement;
        try {
            if (sourceCanvas.width > 0 && sourceCanvas.height > 0) {
                cloneCanvas.width = sourceCanvas.width;
                cloneCanvas.height = sourceCanvas.height;
                cloneCanvas.getContext('2d')?.drawImage(sourceCanvas, 0, 0);
            }
        } catch {
            /* a blank canvas in the preview is acceptable */
        }
    }
    // Match the source card's width; very tall cards are height-capped
    // and fade out at the bottom instead of covering the whole screen.
    clone.style.width = `${Math.round(rect.width)}px`;
    const maxHeight = Math.max(260, Math.round(window.innerHeight * 0.5));
    clone.style.maxHeight = `${maxHeight}px`;
    host.appendChild(clone);
    document.body.appendChild(host);
    if (clone.scrollHeight > maxHeight + 2) clone.classList.add('dtl__card-drag-preview--tall');
    return host;
};

export const CardReorderProvider = ({
    order,
    orderOf,
    moveCard,
    children,
}: {
    order: string[];
    orderOf: (id: string) => number;
    moveCard: (dragId: string, targetId: string, position: TCardDropPosition) => void;
    children: React.ReactNode;
}) => {
    const cardsRef = useRef<Map<string, HTMLDivElement>>(new Map());
    const [drag, setDrag] = useState<TDragState | null>(null);
    const gestureRef = useRef<{ active: boolean; id: string | null }>({ active: false, id: null });
    const moveCardRef = useRef(moveCard);
    moveCardRef.current = moveCard;
    // Drop-exchange bookkeeping: geometry captured just before a move is
    // committed, consumed by the layout effect after the order changes.
    const pendingOriginRef = useRef<TDragOrigin | null>(null);
    const flipRectsRef = useRef<Map<string, DOMRect> | null>(null);
    const flipOriginRef = useRef<TDragOrigin | null>(null);
    const previewHostRef = useRef<HTMLDivElement | null>(null);
    // Magnetic-repel bookkeeping: the ongoing drag's un-transformed stack
    // snapshot plus the offsets currently applied to the real cards.
    const orderRef = useRef(order);
    orderRef.current = order;
    const dragVisualRef = useRef<string[] | null>(null);
    const startGeomRef = useRef<Map<string, TCardGeometry> | null>(null);
    const displacedRef = useRef<Map<string, number>>(new Map());

    const registerCard = useCallback((id: string, el: HTMLDivElement | null) => {
        if (el) cardsRef.current.set(id, el);
        else cardsRef.current.delete(id);
    }, []);

    const measureAll = useCallback(() => {
        const rects = new Map<string, DOMRect>();
        cardsRef.current.forEach((el, cardId) => rects.set(cardId, el.getBoundingClientRect()));
        return rects;
    }, []);

    /** Play the drop exchange (FLIP): every card whose position changed
     * glides from where it was into where it is now. The dragged card
     * starts from the pointer — exactly where the preview was — so the
     * hand-off from preview to card reads as one continuous move. */
    const playFlip = useCallback((before: Map<string, DOMRect>, origin: TDragOrigin | null) => {
        displacedRef.current = new Map(); // the commit owns the layout now
        if (prefersReducedMotion()) {
            cardsRef.current.forEach(el => {
                if (!el.style.transform) return;
                el.style.transition = 'none';
                el.style.transform = '';
                el.style.transition = '';
            });
            return;
        }
        cardsRef.current.forEach((el, cardId) => {
            // Neutralize any live drag-repel offset first: after the
            // commit the natural layout already sits at the previewed
            // slots, so the glide must start from the un-transformed box.
            if (el.style.transform) {
                el.style.transition = 'none';
                el.style.transform = '';
                el.getBoundingClientRect(); // flush the neutralized box
                el.style.transition = '';
            }
            const now = el.getBoundingClientRect();
            let dx = 0;
            let dy = 0;
            if (origin && cardId === origin.id) {
                dx = origin.x - now.left;
                dy = origin.y - now.top;
            } else {
                const previous = before.get(cardId);
                if (!previous) return;
                dy = previous.top - now.top;
            }
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
            const duration = Math.round(Math.max(160, Math.min(340, Math.hypot(dx, dy) * 0.45)));
            // A token per animation: a newer animation supersedes the
            // cleanup of an older one (rapid keyboard moves).
            const token = (el.dataset.flipToken = String(Number(el.dataset.flipToken ?? '0') + 1));
            el.classList.add('dtl__sortable--settling');
            el.style.transition = 'none';
            el.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0)`;
            el.getBoundingClientRect(); // flush the start position
            el.style.transition = `transform ${duration}ms cubic-bezier(0.22, 0.8, 0.3, 1), opacity 0.15s ease`;
            el.style.transform = '';
            const cleanup = () => {
                if (el.dataset.flipToken !== token) return; // superseded
                el.style.transition = '';
                el.classList.remove('dtl__sortable--settling');
                el.removeEventListener('transitionend', cleanup);
            };
            el.addEventListener('transitionend', cleanup);
            window.setTimeout(cleanup, duration + 80);
        });
    }, []);

    const resetDrag = useCallback(() => {
        gestureRef.current = { active: false, id: null };
        setDrag(null);
        document.body.classList.remove('dtl-card-dragging--active');
        pendingOriginRef.current = null;
        dragVisualRef.current = null;
        startGeomRef.current = null;
        const host = previewHostRef.current;
        previewHostRef.current = null;
        if (!host) return;
        if (prefersReducedMotion()) {
            host.remove();
            return;
        }
        // Fade the preview out while the real card glides into its slot.
        host.classList.add('dtl__card-drag-preview-host--dropped');
        window.setTimeout(() => host.remove(), 180);
    }, []);

    /** Snapshot the un-transformed visual stack (ids top-to-bottom plus
     * their boxes) — the base for the repel math AND for hit-testing,
     * whose slots must stay immune to the live offsets. Stable for the
     * whole drag because reordering never touches the DOM or layout. */
    const captureStartGeometry = useCallback(() => {
        const geometry = new Map<string, TCardGeometry>();
        const visual: { id: string; top: number }[] = [];
        cardsRef.current.forEach((el, cardId) => {
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            geometry.set(cardId, { top: rect.top, bottom: rect.bottom, height: rect.height });
            visual.push({ id: cardId, top: rect.top });
        });
        visual.sort((a, b) => a.top - b.top);
        return { visual: visual.map(entry => entry.id), geometry };
    }, []);

    /** Apply (or clear) the repel offsets imperatively — no React state
     * per pointermove; the glide comes from the drag-active CSS rule. */
    const applyRepel = useCallback((deltas: Map<string, number>) => {
        displacedRef.current.forEach((_, cardId) => {
            if (deltas.has(cardId)) return;
            const el = cardsRef.current.get(cardId);
            if (el) el.style.transform = '';
        });
        deltas.forEach((dy, cardId) => {
            const el = cardsRef.current.get(cardId);
            if (!el) return;
            el.style.transform = `translate3d(0px, ${dy}px, 0)`;
        });
        displacedRef.current = deltas;
    }, []);

    /** Clear the repel offsets. `smooth` glides the cards home (drag
     * cancelled or a no-op release); otherwise the clear is instant
     * because a committed exchange takes over the layout immediately. */
    const settleRepel = useCallback((smooth: boolean) => {
        const displaced = displacedRef.current;
        displacedRef.current = new Map();
        if (displaced.size === 0) return;
        const reduced = prefersReducedMotion();
        displaced.forEach((dy, cardId) => {
            const el = cardsRef.current.get(cardId);
            if (!el) return;
            if (!smooth || reduced || Math.abs(dy) < 1) {
                el.style.transition = 'none';
                el.style.transform = '';
                el.getBoundingClientRect(); // flush before restoring transitions
                el.style.transition = '';
                return;
            }
            // The drag-active transition rule disappears with the body
            // class, so the glide home carries its own inline transition.
            const token = (el.dataset.flipToken = String(Number(el.dataset.flipToken ?? '0') + 1));
            el.style.transition = 'transform 0.2s cubic-bezier(0.22, 0.8, 0.3, 1)';
            el.style.transform = '';
            window.setTimeout(() => {
                if (el.dataset.flipToken !== token) return; // superseded
                el.style.transition = '';
            }, 240);
        });
    }, []);

    /** Wrap the persistence moveCard with exchange bookkeeping: capture
     * the pre-move geometry (and the preview position as the dragged
     * card's animation origin) only when the move actually changes the
     * order. */
    const moveCardWithFlip = useCallback(
        (dragId: string, targetId: string, position: TCardDropPosition) => {
            if (computeCardMove(order, dragId, targetId, position) === order) {
                pendingOriginRef.current = null;
                return;
            }
            flipRectsRef.current = measureAll();
            flipOriginRef.current = pendingOriginRef.current;
            pendingOriginRef.current = null;
            moveCardRef.current(dragId, targetId, position);
        },
        [order, measureAll]
    );
    const moveCardWithFlipRef = useRef(moveCardWithFlip);
    moveCardWithFlipRef.current = moveCardWithFlip;

    // After the committed order reaches the DOM, play the exchange.
    useLayoutEffect(() => {
        if (!flipRectsRef.current) return;
        const before = flipRectsRef.current;
        const origin = flipOriginRef.current;
        flipRectsRef.current = null;
        flipOriginRef.current = null;
        playFlip(before, origin);
    }, [order, playFlip]);

    /** Nearest card edge to (x, y) — the drop target and side. Vertical
     * slots come from the drag-start snapshot: those are the un-transformed
     * layout slots, immune to the live repel offsets and their in-flight
     * glide (a mid-transition rect would misrepresent the slot). Repel
     * never moves cards horizontally, so the live rect answers the x-band. */
    const hitTest = useCallback((x: number, y: number, dragId: string): TDropTarget | null => {
        const geometry = startGeomRef.current;
        if (!geometry) return null;
        let bestId = '';
        let bestPosition: TCardDropPosition = 'before';
        let bestDist = Number.POSITIVE_INFINITY;
        cardsRef.current.forEach((el, cardId) => {
            if (cardId === dragId) return;
            const box = geometry.get(cardId);
            if (!box || box.height <= 0) return;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0) return;
            if (x < rect.left - 80 || x > rect.right + 80) return;
            let position: TCardDropPosition;
            let dist: number;
            if (y < box.top) {
                position = 'before';
                dist = box.top - y;
            } else if (y > box.bottom) {
                position = 'after';
                dist = y - box.bottom;
            } else {
                position = y < box.top + box.height / 2 ? 'before' : 'after';
                dist = 0;
            }
            if (dist < bestDist) {
                bestId = cardId;
                bestPosition = position;
                bestDist = dist;
            }
        });
        return bestId ? { id: bestId, position: bestPosition } : null;
    }, []);

    const beginDrag = useCallback(
        (id: string, title: string, event: React.PointerEvent) => {
            if (event.button !== 0 && event.pointerType === 'mouse') return;
            if (gestureRef.current.active) return;
            const isTouch = event.pointerType !== 'mouse';
            const startX = event.clientX;
            const startY = event.clientY;
            let started = false;
            let cancelled = false;
            let holdTimer: ReturnType<typeof setTimeout> | null = null;

            // Grab offset: the preview stays exactly where the card was
            // and follows the pointer 1:1, so the card never jumps to the
            // finger — it simply lifts from under it.
            let grabOffsetX = 0;
            let grabOffsetY = 0;
            let previewX = 0;
            let previewY = 0;
            let lastRepelKey = '';
            const positionPreview = (pointerX: number, pointerY: number) => {
                const host = previewHostRef.current;
                if (!host) return;
                previewX = pointerX - grabOffsetX;
                previewY = pointerY - grabOffsetY;
                host.style.transform = `translate3d(${Math.round(previewX)}px, ${Math.round(previewY)}px, 0)`;
            };

            /** Preview the exchange live: push the cards between the
             * dragged card's slot and the pointer aside (magnetic repel). */
            const updateRepel = (target: TDropTarget | null) => {
                const visual = dragVisualRef.current;
                const geometry = startGeomRef.current;
                if (!visual || !geometry) return;
                const permNext = target ? computeCardMove(orderRef.current, id, target.id, target.position) : null;
                applyRepel(computeRepelDeltas(visual, geometry, orderRef.current, permNext));
            };

            // The hit-test slots are viewport coordinates captured at drag
            // start — re-base them when the document itself scrolls (inner
            // containers scrolling must not shift the snapshot).
            let lastScrollX = window.scrollX;
            let lastScrollY = window.scrollY;
            const rebaseOnScroll = () => {
                const geometry = startGeomRef.current;
                if (!geometry) return;
                if (window.scrollX === lastScrollX && window.scrollY === lastScrollY) return;
                lastScrollX = window.scrollX;
                lastScrollY = window.scrollY;
                cardsRef.current.forEach((el, cardId) => {
                    const box = geometry.get(cardId);
                    if (!box) return;
                    const rect = el.getBoundingClientRect();
                    const dy = displacedRef.current.get(cardId) ?? 0;
                    box.top = rect.top - dy;
                    box.bottom = box.top + box.height;
                });
            };

            const finish = () => {
                if (holdTimer) {
                    clearTimeout(holdTimer);
                    holdTimer = null;
                }
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onCancel);
                window.removeEventListener('keydown', onKeyDown);
                window.removeEventListener('blur', onCancel);
                window.removeEventListener('scroll', rebaseOnScroll, { capture: true });
            };
            const start = (pointerX: number, pointerY: number) => {
                started = true;
                gestureRef.current = { active: true, id };
                setDrag({ id, title, targetId: null, position: null });
                document.body.classList.add('dtl-card-dragging--active');
                // Lift a faithful clone of the card — the user sees the
                // card itself following the pointer, not a label.
                const sourceEl = cardsRef.current.get(id);
                if (sourceEl) {
                    const rect = sourceEl.getBoundingClientRect();
                    const host = buildCardPreview(sourceEl);
                    if (host) {
                        previewHostRef.current = host;
                        grabOffsetX = pointerX - rect.left;
                        grabOffsetY = pointerY - rect.top;
                        positionPreview(pointerX, pointerY);
                    }
                }
                // Snapshot the stack so the repel can preview exchanges
                // while the user passes over the other cards.
                const captured = captureStartGeometry();
                dragVisualRef.current = captured.visual;
                startGeomRef.current = captured.geometry;
                updateRepel(null);
                if (isTouch && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
                    try {
                        navigator.vibrate(12);
                    } catch {
                        /* vibration is a nicety only */
                    }
                }
            };
            const onMove = (move: PointerEvent) => {
                if (cancelled) return;
                if (!started) {
                    const dist = Math.hypot(move.clientX - startX, move.clientY - startY);
                    if (isTouch) {
                        // Moved before the hold completed — treat as a scroll
                        // gesture: abort quietly (the browser pans the page).
                        if (dist > TOUCH_ABORT_PX) {
                            cancelled = true;
                            finish();
                        }
                        return;
                    }
                    if (dist < MOUSE_START_PX) return;
                    start(move.clientX, move.clientY);
                    return;
                }
                if (move.cancelable) move.preventDefault();
                // The preview follows the pointer imperatively — no React
                // re-render per move (only drop-target changes re-render).
                positionPreview(move.clientX, move.clientY);
                const target = hitTest(move.clientX, move.clientY, id);
                // Repel only when the drop target actually changes — the
                // CSS transition glides the cards between states.
                const repelKey = target ? `${target.id}:${target.position}` : '';
                if (repelKey !== lastRepelKey) {
                    lastRepelKey = repelKey;
                    updateRepel(target);
                }
                const nextTargetId = target ? target.id : null;
                const nextPosition = target ? target.position : null;
                setDrag(previous => {
                    if (previous && previous.targetId === nextTargetId && previous.position === nextPosition) {
                        return previous;
                    }
                    return { id, title, targetId: nextTargetId, position: nextPosition };
                });
            };
            const onUp = (up: PointerEvent) => {
                if (cancelled) {
                    finish();
                    return;
                }
                if (!started) {
                    cancelled = true;
                    finish();
                    return;
                }
                const target = hitTest(up.clientX, up.clientY, id);
                pendingOriginRef.current = previewHostRef.current ? { id, x: previewX, y: previewY } : null;
                const willMove =
                    !!target && computeCardMove(orderRef.current, id, target.id, target.position) !== orderRef.current;
                if (willMove && target) {
                    moveCardWithFlipRef.current(id, target.id, target.position);
                } else {
                    // No exchange to commit — let repelled cards glide
                    // home instead of snapping back.
                    settleRepel(true);
                }
                if (isTouch && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
                    try {
                        navigator.vibrate(15);
                    } catch {
                        /* vibration is a nicety only */
                    }
                }
                resetDrag();
                finish();
            };
            const onCancel = () => {
                cancelled = true;
                finish();
                if (started) {
                    settleRepel(true);
                    resetDrag();
                }
            };
            const onKeyDown = (key: KeyboardEvent) => {
                if (key.key === 'Escape') onCancel();
            };

            window.addEventListener('pointermove', onMove, { passive: false });
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onCancel);
            window.addEventListener('keydown', onKeyDown);
            window.addEventListener('blur', onCancel);
            window.addEventListener('scroll', rebaseOnScroll, { capture: true, passive: true });
            if (isTouch) {
                holdTimer = setTimeout(() => {
                    holdTimer = null;
                    if (!cancelled) start(startX, startY);
                }, HOLD_TO_DRAG_MS);
            }
        },
        [applyRepel, captureStartGeometry, hitTest, resetDrag, settleRepel]
    );

    useEffect(() => resetDrag, [resetDrag]);

    const contextValue = useMemo<TCardReorderContextValue>(
        () => ({
            order,
            orderOf,
            moveCard: moveCardWithFlip,
            registerCard,
            beginDrag,
            dragActiveId: drag ? drag.id : null,
            dropTarget: drag && drag.targetId ? { id: drag.targetId, position: drag.position ?? 'after' } : null,
        }),
        [order, orderOf, moveCardWithFlip, registerCard, beginDrag, drag]
    );

    return (
        <CardReorderContext.Provider value={contextValue}>
            {children}
            {/* Screen-reader announcement for the ongoing drag — the
                visual preview carries the same information on screen. */}
            <span className='dtl__card-drag-live' role='status' aria-live='assertive'>
                {drag ? `Moving ${drag.title}` : ''}
            </span>
        </CardReorderContext.Provider>
    );
};

const useCardReorder = (): TCardReorderContextValue | null => useContext(CardReorderContext);

// ─── SortableCard wrapper ───────────────────────────────────────────────

/**
 * Wraps one lab card. Renders the card's own children plus (when
 * draggable) a grip handle at the card's top-right corner. The wrapper
 * takes part in the lab column's flex `order` so a rearrange never
 * touches the DOM structure — only the CSS order value changes.
 *
 * `locked` cards (pinned first card, status ribbons) render no handle
 * and cannot be dragged, but still take part in ordering and remain
 * valid drop targets. `pinnedOrder` bypasses the context lookup for
 * cards that must always sit above every movable card.
 */
export const SortableCard = ({
    id,
    title,
    locked = false,
    pinnedOrder,
    children,
}: {
    id: string;
    title: string;
    locked?: boolean;
    pinnedOrder?: number;
    children: React.ReactNode;
}) => {
    const reorder = useCardReorder();
    const setRef = useCallback(
        (el: HTMLDivElement | null) => {
            reorder?.registerCard(id, el);
        },
        [reorder, id]
    );
    // Pinned cards take their explicit negative order; movable cards use
    // their position in the current permutation (−1 = unknown → no style).
    const resolvedOrder = pinnedOrder !== undefined ? pinnedOrder : reorder ? reorder.orderOf(id) : undefined;
    const orderStyle =
        pinnedOrder !== undefined
            ? { order: pinnedOrder }
            : resolvedOrder !== undefined && resolvedOrder >= 0
              ? { order: resolvedOrder }
              : undefined;
    const isDragging = !!reorder && reorder.dragActiveId === id;
    const isDropBefore = !!reorder && reorder.dropTarget?.id === id && reorder.dropTarget.position === 'before';
    const isDropAfter = !!reorder && reorder.dropTarget?.id === id && reorder.dropTarget.position === 'after';

    const onKeyDown = (event: React.KeyboardEvent) => {
        if (locked || !reorder) return;
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const index = reorder.order.indexOf(id);
        if (index < 0) return;
        const nextIndex = event.key === 'ArrowUp' ? index - 1 : index + 1;
        if (nextIndex < 0 || nextIndex >= reorder.order.length) return;
        reorder.moveCard(id, reorder.order[nextIndex], event.key === 'ArrowUp' ? 'before' : 'after');
    };

    return (
        <div
            ref={setRef}
            className={classNames('dtl__sortable', {
                'dtl__sortable--draggable': !locked,
                'dtl__sortable--dragging': isDragging,
                'dtl__sortable--drop-before': isDropBefore,
                'dtl__sortable--drop-after': isDropAfter,
            })}
            style={orderStyle}
        >
            {children}
            {!locked && reorder && (
                <button
                    type='button'
                    className='dtl__card-drag-handle'
                    aria-label={`Move ${title} — drag, or hold ArrowUp / ArrowDown to reposition`}
                    title={`Drag to move ${title}`}
                    onPointerDown={event => {
                        event.stopPropagation();
                        reorder.beginDrag(id, title, event);
                    }}
                    onKeyDown={onKeyDown}
                >
                    <svg width='12' height='12' viewBox='0 0 12 12' fill='currentColor' aria-hidden='true'>
                        <circle cx='3.5' cy='2' r='1.3' />
                        <circle cx='8.5' cy='2' r='1.3' />
                        <circle cx='3.5' cy='6' r='1.3' />
                        <circle cx='8.5' cy='6' r='1.3' />
                        <circle cx='3.5' cy='10' r='1.3' />
                        <circle cx='8.5' cy='10' r='1.3' />
                    </svg>
                </button>
            )}
        </div>
    );
};

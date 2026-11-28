// Bubble Lab context capability builders — THE ONE shared source (single
// source of truth for every surface that renders Bubble Lab trading context).
//
// BOTH consumers call these exact builders, so the Bubble Lab controls can
// never drift between surfaces:
//   • digit-trading-lab.tsx (the mounted lab publishes the context through
//     the bridge), and
//   • bubble-lab-standalone-context.tsx (Bubble Lab initializes OUTSIDE the
//     lab — Phase 2 independent initialization — with identical capabilities).
//
// Sources (the lab's own helpers — never duplicated values):
//   • TRADING_LAB_CONTRACT_TYPE_OPTIONS      → the canonical 24-tool order
//   • getDurationLimits(ct, unit)            → verified continuous bounds
//   • getNewContractFamilyDurationUnits      → family-supported units
//   • DURATION_UNIT_OPTIONS                  → Rise/Fall units + bounds
//   • Boom/Crash provider ranges             → discrete advertised values
//   • the shared market-catalog module       → canonical market list

import type {
    TBubbleLabContractOption,
    TBubbleLabDurationSupport,
    TBubbleLabMarketOption,
    TBubbleLabPredictionOption,
} from '@/components/bubble-lab/bubble-lab-bridge';
import {
    buildMarketCatalogGroups,
    ensureVolatilitySymbols,
    flattenMarketCatalog,
    TActiveSymbol,
} from '@/components/shared_ui/market-selector/market-catalog';
import {
    getNewContractFamilyDurationUnits,
    getNewContractSideSpec,
    isNewContractFamily,
    NEW_CONTRACT_FAMILY_SIDES,
    NewContractFamily,
    NewContractSide,
} from './deriv-contract-catalog';
import { DigitContractType, DURATION_UNIT_OPTIONS, DurationUnit, getDurationLimits } from './digit-trading-engine';
import { TRADING_LAB_CONTRACT_TYPE_OPTIONS } from './matches-tool-engine';
import {
    BOOM_CRASH_UNIT_ORDER,
    BoomCrashMarket,
    BoomCrashUnitRanges,
    RISE_FALL_BOOM_CRASH,
} from './rise-fall-boom-crash-engine';

// ─── Shared analysis settings (lab ⇄ standalone histogram fidelity) ─────

/** The Trading Lab's analysis-configuration storage (same key, same reader). */
export const TRADING_LAB_ANALYSIS_STORAGE_KEY = 'digit_trading_lab_config';

export type TTradingLabAnalysisSettings = {
    tickCount: number;
    barrierMode: 'manual' | 'ranked';
    barrierRank: string;
};

/**
 * Reads the lab's "Ticks to Analyse" / O/U barrier configuration — the SAME
 * storage the lab's own initializers read, with the SAME defaults. Used by
 * the standalone Bubble Lab context so the Histograms section resolves its
 * windows from the same configuration everywhere (never a second value set).
 */
export const readTradingLabAnalysisSettings = (): TTradingLabAnalysisSettings => {
    const fallback: TTradingLabAnalysisSettings = { tickCount: 1000, barrierMode: 'manual', barrierRank: 'most_1' };
    try {
        const raw = localStorage.getItem(TRADING_LAB_ANALYSIS_STORAGE_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const tickCount = Number(parsed.tickCount);
        const barrierMode = parsed.barrierMode === 'ranked' ? 'ranked' : 'manual';
        const barrierRank =
            typeof parsed.barrierRank === 'string' && parsed.barrierRank ? parsed.barrierRank : 'most_1';
        return {
            tickCount: Number.isFinite(tickCount) && tickCount >= 1 ? tickCount : fallback.tickCount,
            barrierMode,
            barrierRank,
        };
    } catch {
        return fallback;
    }
};

// ─── Contract/tool options ──────────────────────────────────────────────

/**
 * The canonical contract/tool option set for Bubble Lab — the SAME
 * TRADING_LAB_CONTRACT_TYPE_OPTIONS order/labels with the SAME capability
 * flags the lab's context publishes (prediction-sharing, digit-barrier,
 * dedicated-card-controls).
 */
export const buildBubbleLabContractOptions = (): TBubbleLabContractOption[] =>
    TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(({ value, label }) => ({
        value,
        label,
        uses_prediction: [
            'over_under',
            'even_odd',
            'matches_differs',
            'rise_fall',
            'rise_fall_boom_crash',
            'rise_fall_tool',
            'only_ups_downs',
            'high_low_tick',
            'multipliers',
            'touch_no_touch',
            'vanilla_options',
            'turbo_options',
            'between_contracts',
            'in_out_contracts',
            'asian_options',
            'reset_call_put',
            'accumulators',
        ].includes(value),
        // Only the plain Over/Under view trades the shared digit-barrier
        // state (barrierRef); every other tool derives its barrier from
        // its own dedicated controls or strategy rules.
        uses_digit_barrier: value === 'over_under',
        // Tools with dedicated card controls beyond the shared settings.
        has_dedicated_controls: [
            'advanced_over_under_pro',
            'over_under_automation',
            'signal_seeker',
            'matches_tool',
            'differs_tool',
            'matches_differs',
            'hybrid_automation',
            'strategy_builder',
            'multipliers',
            'touch_no_touch',
            'vanilla_options',
            'turbo_options',
            'between_contracts',
            'in_out_contracts',
            'asian_options',
            'reset_call_put',
            'accumulators',
        ].includes(value),
    }));

// ─── Market options ─────────────────────────────────────────────────────

/**
 * The FULL shared market catalog — one builder, identical grouping/ordering/
 * labels/availability to the lab's MarketSelector (the shared market-catalog
 * module is the single authoritative registry; never a second list).
 */
export const buildBubbleLabFullMarketOptions = (
    symbols: TActiveSymbol[] | undefined,
    marketsOrder: string[] | undefined
): TBubbleLabMarketOption[] => {
    const ensured = ensureVolatilitySymbols((symbols as TActiveSymbol[]) || []);
    return flattenMarketCatalog(buildMarketCatalogGroups(ensured, marketsOrder)).map(entry => ({
        symbol: entry.symbol,
        name: entry.name,
        groupLabel: entry.groupLabel,
        status: entry.status,
        statusLabel: entry.statusLabel,
    }));
};

/**
 * The Boom/Crash Rise/Fall scoped list — the discovered Boom/Crash indices
 * with the SAME directions/availability annotations the lab card renders.
 */
export const buildBubbleLabBoomCrashMarketOptions = (markets: BoomCrashMarket[]): TBubbleLabMarketOption[] => {
    const seenSymbols = new Set<string>();
    const options: TBubbleLabMarketOption[] = [];
    (markets || []).forEach(market => {
        const identity = String(market.symbol || '');
        if (!identity || seenSymbols.has(identity)) return;
        seenSymbols.add(identity);
        const directions = market.rise && market.fall ? '' : market.rise ? ' (Rise only)' : ' (Fall only)';
        const availability = market.isTradingSuspended || !market.exchangeIsOpen ? ' — unavailable' : '';
        options.push({
            symbol: identity,
            name: `${market.displayName}${directions}${availability}`,
            groupLabel: null,
            status: market.isTradingSuspended ? 'suspended' : market.exchangeIsOpen ? 'open' : 'closed',
        });
    });
    return options;
};

// ─── Duration capability ────────────────────────────────────────────────

export const BUBBLE_LAB_UNIT_LABELS: Record<string, string> = {
    t: 'Ticks',
    s: 'Seconds',
    m: 'Minutes',
    h: 'Hours',
    d: 'Days',
};

// Contracts whose shared card renders NO duration control at all.
const BUBBLE_LAB_DURATION_HIDDEN_CONTRACTS = ['strategy_builder', 'multipliers', 'accumulators'];

export const buildBubbleLabDurationSupport = (
    contractType: DigitContractType,
    boomCrashRanges: BoomCrashUnitRanges | null
): TBubbleLabDurationSupport => {
    if (BUBBLE_LAB_DURATION_HIDDEN_CONTRACTS.includes(contractType)) {
        return { hidden: true, units: [], limits: {}, allowed: null };
    }
    if (contractType === RISE_FALL_BOOM_CRASH) {
        const units = boomCrashRanges
            ? BOOM_CRASH_UNIT_ORDER.filter(unit => (boomCrashRanges[unit]?.length ?? 0) > 0)
            : [];
        const limits: TBubbleLabDurationSupport['limits'] = {};
        if (boomCrashRanges) {
            units.forEach(unit => {
                const ranges = boomCrashRanges[unit] || [];
                if (!ranges.length) return;
                limits[unit] = {
                    min: Math.min(...ranges.map(range => range.min)),
                    max: Math.max(...ranges.map(range => range.max)),
                };
            });
        }
        return {
            hidden: false,
            // Provider ranges not discovered yet → empty units render the
            // controls disabled ("Select the market first"), matching the
            // lab card's own disabled state.
            units: units.map(unit => ({ value: unit, label: BUBBLE_LAB_UNIT_LABELS[unit] || unit })),
            limits,
            allowed: boomCrashRanges ? (JSON.parse(JSON.stringify(boomCrashRanges)) as typeof boomCrashRanges) : null,
        };
    }
    if (isNewContractFamily(contractType)) {
        const familyUnits = getNewContractFamilyDurationUnits(contractType);
        const limits: TBubbleLabDurationSupport['limits'] = {};
        familyUnits.forEach(unit => {
            limits[unit] = getDurationLimits(contractType, unit);
        });
        return {
            hidden: false,
            units: familyUnits.map(unit => ({ value: unit, label: BUBBLE_LAB_UNIT_LABELS[unit] || unit })),
            limits,
            allowed: null,
        };
    }
    if (contractType === 'rise_fall_tool') {
        const limits: TBubbleLabDurationSupport['limits'] = {};
        (['t', 's', 'm', 'h', 'd'] as DurationUnit[]).forEach(unit => {
            limits[unit] = getDurationLimits(contractType, unit);
        });
        return {
            hidden: false,
            units: (['t', 's', 'm', 'h', 'd'] as DurationUnit[]).map(unit => ({
                value: unit,
                label: BUBBLE_LAB_UNIT_LABELS[unit] || unit,
            })),
            limits,
            allowed: null,
        };
    }
    if (contractType === 'rise_fall') {
        const limits: TBubbleLabDurationSupport['limits'] = {};
        DURATION_UNIT_OPTIONS.forEach(option => {
            limits[option.value] = { min: option.min, max: option.max };
        });
        return {
            hidden: false,
            units: DURATION_UNIT_OPTIONS.map(option => ({ value: option.value, label: option.label })),
            limits,
            allowed: null,
        };
    }
    // Ticks-only tools (the shared card renders "Duration (ticks)" 1-10).
    return {
        hidden: false,
        units: [{ value: 't', label: BUBBLE_LAB_UNIT_LABELS.t }],
        limits: { t: getDurationLimits(contractType, 't') },
        allowed: null,
    };
};

// ─── Direction options ──────────────────────────────────────────────────

/**
 * The direction choices for a tool — the SAME mapping the lab publishes
 * (shared controls derive from the lab's own option sets / catalog labels).
 */
export const buildBubbleLabPredictionOptions = (
    contractType: string,
    barrierDigit: number
): TBubbleLabPredictionOption[] => {
    switch (contractType) {
        case 'over_under':
            return [
                { value: 'over', label: `Over ${barrierDigit}` },
                { value: 'under', label: `Under ${barrierDigit}` },
            ];
        case 'even_odd':
            return [
                { value: 'even', label: 'Even' },
                { value: 'odd', label: 'Odd' },
            ];
        case 'matches_differs':
            return [
                { value: 'matches', label: 'Matches' },
                { value: 'differs', label: 'Differs' },
            ];
        case 'rise_fall':
        case 'rise_fall_boom_crash':
        case 'rise_fall_tool':
            return [
                { value: 'rise', label: 'Rise' },
                { value: 'fall', label: 'Fall' },
            ];
        case 'only_ups_downs':
            return [
                { value: 'only_ups', label: 'Only Ups' },
                { value: 'only_downs', label: 'Only Downs' },
            ];
        case 'high_low_tick':
            return [
                { value: 'tick_high', label: 'High' },
                { value: 'tick_low', label: 'Low' },
            ];
        default: {
            // New contract families — labels come from the shared catalog.
            if (isNewContractFamily(contractType as DigitContractType)) {
                const family = contractType as NewContractFamily;
                return NEW_CONTRACT_FAMILY_SIDES[family].map((side: NewContractSide) => ({
                    value: side,
                    label: getNewContractSideSpec(side).label,
                }));
            }
            return [];
        }
    }
};

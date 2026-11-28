// Bubble Lab — contract ⇄ market ⇄ duration adaptation (Trading Lab parity).
//
// The Trading Lab scopes every contract to its own market list (Rise/Fall
// Boom & Crash Indices → the discovered Boom/Crash indices) and reconciles
// the stored duration whenever the market changes (reconcileBoomCrashDuration:
// keep while valid, otherwise the market's advertised minimum WITH A VISIBLE
// notice — never a silent rewrite). Bubble Lab's own selection now follows
// the exact same rules through the pure decisions in this module:
//
//   1. adaptBubbleLabMarketToContract — when the selected contract publishes
//      a contract-scoped market list and the current market is not on it,
//      the selection moves to the first tradable market of that list (the
//      same remembered → first-eligible policy the lab card applies).
//   2. reconcileBubbleLabDuration — when the committed duration is not valid
//      for the CURRENT contract + market capability, it is re-aligned:
//        • unit still offered → the nearest valid value in that unit
//          (continuous bounds clamp; discrete provider ranges snap to the
//          closest boundary);
//        • unit no longer offered → the market's advertised minimum in the
//          smallest time unit (ticks only when no time unit exists) — the
//          same target getDefaultBoomCrashDuration picks for the lab card;
//        • a valid duration is kept untouched (ordinary refreshes never
//          reset it);
//        • Boom/Crash runs additionally stamp the market identity the
//          execution gate verifies (boomCrashDurationMarketSymbol), exactly
//          like the lab's own reconciliation patch.
//      Every change carries a NOTICE — adaptation is visible, never silent,
//      and the contract type itself is NEVER substituted.
//
// Pure functions only: no React, no store access, no side effects — the
// overlay applies the returned patches through bubble-lab-config.

import type { TBubbleLabDurationSupport, TBubbleLabMarketOption } from './bubble-lab-bridge';

export type TDurationLimits = { min: number; max: number };

export type TDurationValidity = { ok: boolean; reason: string };

/**
 * Whether a duration value is valid for the selected unit.
 * Boom/Crash provider ranges are discrete — a value must fall inside one of
 * the advertised ranges; plain contracts use the continuous min/max bounds.
 * Reports the SAME verdict the lab's own purchase gate enforces.
 */
export const describeDurationValidity = (
    value: number,
    unit: string,
    limitsFor: (unit: string) => TDurationLimits,
    allowed: TBubbleLabDurationSupport['allowed']
): TDurationValidity => {
    const limits = limitsFor(unit);
    if (!Number.isSafeInteger(value) || value < 1) {
        return { ok: false, reason: 'the duration must be a whole number of at least 1' };
    }
    const ranges = allowed?.[unit];
    if (ranges && ranges.length) {
        const inside = ranges.some(range => value >= range.min && value <= range.max);
        if (!inside) {
            const bounds = ranges
                .map(range => (range.min === range.max ? `${range.min}` : `${range.min}-${range.max}`))
                .join(', ');
            return {
                ok: false,
                reason: `the duration must be ${ranges.length === 1 ? `between ${ranges[0].min} and ${ranges[0].max}` : `one of: ${bounds}`}`,
            };
        }
        return { ok: true, reason: '' };
    }
    if (value < limits.min || value > limits.max) {
        return { ok: false, reason: `the duration must be between ${limits.min} and ${limits.max}` };
    }
    return { ok: true, reason: '' };
};

const UNIT_SECONDS: Partial<Record<string, number>> = { s: 1, m: 60, h: 3600, d: 86400 };

const UNIT_LABELS: Record<string, string> = {
    t: 'Ticks',
    s: 'Seconds',
    m: 'Minutes',
    h: 'Hours',
    d: 'Days',
};

const formatDuration = (value: number, unit: string): string => `${value} ${UNIT_LABELS[unit] || unit}`;

export type TDurationReconciliationPatch = {
    purchaseDuration?: number;
    durationUnit?: string;
    boomCrashDurationMarketSymbol?: string;
};

export type TDurationReconciliation =
    | { kind: 'keep' }
    | { kind: 'update'; patch: TDurationReconciliationPatch; notice: string | null };

const nearestDiscreteValue = (
    ranges: NonNullable<TBubbleLabDurationSupport['allowed']>[string],
    value: number
): number => {
    if (value <= ranges[0].min) return ranges[0].min;
    const last = ranges[ranges.length - 1];
    if (value >= last.max) return last.max;
    // Inside a gap between two advertised ranges: snap to the nearest
    // advertised boundary (a tie resolves to the smaller duration — the
    // lower boundary is examined first for equal distances).
    let best = ranges[0].max;
    let bestDistance = Math.abs(value - best);
    ranges.forEach(range => {
        if (Math.abs(range.min - value) < bestDistance) {
            bestDistance = Math.abs(range.min - value);
            best = range.min;
        }
        if (Math.abs(value - range.max) < bestDistance) {
            bestDistance = Math.abs(value - range.max);
            best = range.max;
        }
    });
    return best;
};

/**
 * Re-align Bubble Lab's committed duration with the CURRENT contract and
 * market capability (see module header for the exact rules). `stampSymbol`
 * marks the Boom/Crash market identity the execution gate verifies; when the
 * duration is already valid but the stamp is stale, the stamp alone is
 * patched (metadata — no notice, the user's value is untouched).
 */
export const reconcileBubbleLabDuration = (options: {
    support: TBubbleLabDurationSupport;
    value: number;
    unit: string;
    /** Market identity to stamp for contract-scoped (Boom/Crash) execution. */
    stampSymbol?: string;
    /** The config's current boomCrashDurationMarketSymbol (stamp freshness). */
    currentStamp?: string;
    /** True when the contract or market changed since the last reconciliation. */
    selectionChanged: boolean;
    /** Display name of the (new) market for the notice wording. */
    marketName?: string;
}): TDurationReconciliation => {
    if (options.support.hidden) return { kind: 'keep' };
    const units = options.support.units || [];
    if (!units.length) return { kind: 'keep' }; // capability unknown — controls disabled, gate blocks
    const limitsFor = (u: string) => options.support.limits?.[u] || { min: 1, max: 10 };
    const allowed = options.support.allowed;

    const unitOffered = units.some(entry => entry.value === options.unit);
    const current = describeDurationValidity(options.value, options.unit, limitsFor, allowed);

    if (current.ok) {
        // Valid duration is kept untouched — only a stale Boom/Crash market
        // stamp is refreshed (execution metadata, never a user selection).
        const stampNeeded =
            options.stampSymbol !== undefined &&
            options.stampSymbol !== '' &&
            options.currentStamp !== options.stampSymbol;
        if (!stampNeeded) return { kind: 'keep' };
        return { kind: 'update', patch: { boomCrashDurationMarketSymbol: options.stampSymbol }, notice: null };
    }

    let target: { unit: string; value: number };
    if (unitOffered) {
        const ranges = allowed?.[options.unit];
        if (ranges && ranges.length) {
            target = { unit: options.unit, value: nearestDiscreteValue(ranges, options.value) };
        } else {
            const limits = limitsFor(options.unit);
            target = { unit: options.unit, value: Math.min(limits.max, Math.max(limits.min, options.value)) };
        }
    } else {
        // The unit is no longer offered for this contract/market: fall back to
        // the market's advertised minimum — the smallest time-unit minimum
        // (the preference getDefaultBoomCrashDuration applies), ticks only
        // when no time unit exists.
        const timeTarget = units
            .map(entry => {
                const ranges = allowed?.[entry.value];
                const seconds = UNIT_SECONDS[entry.value];
                if (!seconds) return null;
                const min = ranges && ranges.length ? ranges[0].min : limitsFor(entry.value).min;
                return { unit: entry.value, value: min, seconds: min * seconds };
            })
            .filter((entry): entry is { unit: string; value: number; seconds: number } => entry !== null)
            .sort((a, b) => a.seconds - b.seconds)[0];
        if (timeTarget) {
            target = { unit: timeTarget.unit, value: timeTarget.value };
        } else {
            const first = units[0].value;
            const ranges = allowed?.[first];
            target = { unit: first, value: ranges && ranges.length ? ranges[0].min : limitsFor(first).min };
        }
    }

    const patch: TDurationReconciliationPatch = {
        purchaseDuration: target.value,
        durationUnit: target.unit,
        ...(options.stampSymbol !== undefined && options.stampSymbol !== ''
            ? { boomCrashDurationMarketSymbol: options.stampSymbol }
            : {}),
    };
    const formatted = formatDuration(target.value, target.unit);
    const notice =
        options.selectionChanged && options.marketName
            ? `Market changed to ${options.marketName}; duration set to its minimum of ${formatted}.`
            : `${formatDuration(options.value, options.unit)} is no longer offered (${current.reason}); duration set to ${formatted}.`;
    return { kind: 'update', patch, notice };
};

export type TMarketAdaptation = { kind: 'keep' } | { kind: 'update'; symbol: string; notice: string };

/**
 * Contract-scoped market policy (Trading Lab parity): when the contract
 * publishes its own market list (e.g. Rise/Fall Boom & Crash Indices → the
 * discovered Boom/Crash indices) and the current selection is not on it, the
 * selection moves to the first TRADABLE market of that list — the same
 * remembered → central → first-eligible policy the lab card applies. An
 * empty list (discovery in flight) never moves the selection.
 */
export const adaptBubbleLabMarketToContract = (options: {
    scopedList: TBubbleLabMarketOption[];
    currentSymbol: string;
    contractLabel: string;
}): TMarketAdaptation => {
    const list = options.scopedList || [];
    if (!list.length) return { kind: 'keep' };
    if (list.some(option => option.symbol === options.currentSymbol)) return { kind: 'keep' };
    const tradable = list.find(option => !option.status || option.status === 'open');
    const target = tradable || list[0];
    // The list labels carry availability annotations (" — unavailable");
    // the notice shows the clean market name.
    const name = target.name.split(' — ')[0];
    return {
        kind: 'update',
        symbol: target.symbol,
        notice: `${options.contractLabel} trades the markets in its own list only — market set to ${name}.`,
    };
};

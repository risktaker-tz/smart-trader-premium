// Bubble Lab contract ⇄ market ⇄ duration adaptation (Trading Lab parity).
//
// Regression coverage for the reported defect: switching Bubble Lab to a
// contract whose market list is contract-scoped (Rise/Fall Boom and Crash
// Indices) left a foreign market selected and the stored duration invalid,
// which surfaced as "Rise/Fall Boom and Crash Indices does not support this
// duration: the duration must be between 1 and 10". The adaptation decisions
// here are the exact policy the Trading Lab card applies
// (reconcileBoomCrashDuration + remembered → first-eligible market), so the
// specs double as parity proofs:
//   • a valid duration is NEVER touched;
//   • an invalid duration re-aligns to the market's advertised minimum WITH
//     a notice (never silent, never a different contract);
//   • a unit the market no longer offers falls back to the market's minimum
//     (smallest time unit first, ticks only when no time unit exists);
//   • Boom/Crash execution metadata (boomCrashDurationMarketSymbol) stays
//     stamped with the market the gate verifies;
//   • the market selection moves onto the contract's own list, preferring
//     tradable markets, and never moves against an empty (discovering) list.
import {
    adaptBubbleLabMarketToContract,
    describeDurationValidity,
    reconcileBubbleLabDuration,
} from '../bubble-lab-adaptation';
import { TBubbleLabDurationSupport } from '../bubble-lab-bridge';

const ticksOnlySupport = (
    ranges: { min: number; max: number }[] = [{ min: 1, max: 10 }]
): TBubbleLabDurationSupport => ({
    hidden: false,
    units: [{ value: 't', label: 'Ticks' }],
    limits: { t: { min: ranges[0].min, max: ranges[ranges.length - 1].max } },
    allowed: { t: ranges },
});

const mixedSupport = (): TBubbleLabDurationSupport => ({
    hidden: false,
    units: [
        { value: 't', label: 'Ticks' },
        { value: 's', label: 'Seconds' },
    ],
    limits: { t: { min: 1, max: 10 }, s: { min: 15, max: 59 } },
    allowed: { t: [{ min: 1, max: 10 }], s: [{ min: 15, max: 59 }] },
});

const continuousSupport = (): TBubbleLabDurationSupport => ({
    hidden: false,
    units: [{ value: 'm', label: 'Minutes' }],
    limits: { m: { min: 1, max: 60 } },
    allowed: null,
});

describe('describeDurationValidity', () => {
    it('accepts a value inside the continuous bounds', () => {
        expect(describeDurationValidity(30, 'm', () => ({ min: 1, max: 60 }), null).ok).toBe(true);
    });

    it('reports the exact bounds message for an out-of-range continuous value', () => {
        const verdict = describeDurationValidity(90, 'm', () => ({ min: 1, max: 60 }), null);
        expect(verdict.ok).toBe(false);
        expect(verdict.reason).toBe('the duration must be between 1 and 60');
    });

    it('requires a discrete provider range hit (Boom/Crash ticks)', () => {
        const inside = describeDurationValidity(5, 't', () => ({ min: 1, max: 10 }), ticksOnlySupport().allowed);
        expect(inside.ok).toBe(true);
        const outside = describeDurationValidity(30, 't', () => ({ min: 1, max: 10 }), ticksOnlySupport().allowed);
        expect(outside.ok).toBe(false);
        expect(outside.reason).toBe('the duration must be between 1 and 10');
    });

    it('rejects non-positive and non-integer values', () => {
        expect(describeDurationValidity(0, 't', () => ({ min: 1, max: 10 }), null).ok).toBe(false);
        expect(describeDurationValidity(2.5, 't', () => ({ min: 1, max: 10 }), null).ok).toBe(false);
    });
});

describe('reconcileBubbleLabDuration — keep rules', () => {
    it('keeps a valid discrete duration untouched (no notice, no patch)', () => {
        const result = reconcileBubbleLabDuration({
            support: ticksOnlySupport(),
            value: 5,
            unit: 't',
            stampSymbol: 'JD10',
            currentStamp: 'JD10',
            selectionChanged: true,
            marketName: 'Boom 1000 Index',
        });
        expect(result).toEqual({ kind: 'keep' });
    });

    it('keeps a valid continuous duration untouched', () => {
        const result = reconcileBubbleLabDuration({
            support: continuousSupport(),
            value: 30,
            unit: 'm',
            selectionChanged: true,
            marketName: 'Volatility 100 Index',
        });
        expect(result).toEqual({ kind: 'keep' });
    });

    it('keeps everything while capability is unknown (discovery in flight)', () => {
        const pending: TBubbleLabDurationSupport = { hidden: false, units: [], limits: {}, allowed: null };
        expect(
            reconcileBubbleLabDuration({
                support: pending,
                value: 999,
                unit: 'm',
                selectionChanged: true,
            }).kind
        ).toBe('keep');
    });

    it('keeps everything for contracts without a duration control', () => {
        const hidden: TBubbleLabDurationSupport = { hidden: true, units: [], limits: {}, allowed: null };
        expect(
            reconcileBubbleLabDuration({ support: hidden, value: 999, unit: 'm', selectionChanged: true }).kind
        ).toBe('keep');
    });
});

describe('reconcileBubbleLabDuration — Boom/Crash market stamp', () => {
    it('stamps the market alone when the duration is already valid but the stamp is stale', () => {
        const result = reconcileBubbleLabDuration({
            support: ticksOnlySupport(),
            value: 5,
            unit: 't',
            stampSymbol: 'JD10',
            currentStamp: 'JB500',
            selectionChanged: true,
            marketName: 'Boom 1000 Index',
        });
        expect(result).toEqual({
            kind: 'update',
            patch: { boomCrashDurationMarketSymbol: 'JD10' },
            notice: null,
        });
    });
});

describe('reconcileBubbleLabDuration — invalid duration re-alignment', () => {
    it('falls back to the market minimum when the unit is no longer offered (the reported defect)', () => {
        // Stored: 30 Minutes. Boom/Crash market offers Ticks 1–10 only.
        const result = reconcileBubbleLabDuration({
            support: ticksOnlySupport(),
            value: 30,
            unit: 'm',
            stampSymbol: 'JD10',
            selectionChanged: true,
            marketName: 'Boom 1000 Index',
        });
        expect(result.kind).toBe('update');
        if (result.kind !== 'update') return;
        expect(result.patch).toEqual({
            purchaseDuration: 1,
            durationUnit: 't',
            boomCrashDurationMarketSymbol: 'JD10',
        });
        expect(result.notice).toBe('Market changed to Boom 1000 Index; duration set to its minimum of 1 Ticks.');
    });

    it('uses the no-longer-offered wording without a selection change', () => {
        const result = reconcileBubbleLabDuration({
            support: ticksOnlySupport(),
            value: 30,
            unit: 'm',
            selectionChanged: false,
        });
        expect(result.kind).toBe('update');
        if (result.kind !== 'update') return;
        expect(result.notice).toBe(
            '30 Minutes is no longer offered (the duration must be between 1 and 10); duration set to 1 Ticks.'
        );
    });

    it('prefers the smallest time-unit minimum when several units exist (lab default rule)', () => {
        const result = reconcileBubbleLabDuration({
            support: mixedSupport(),
            value: 45,
            unit: 'h',
            selectionChanged: true,
        });
        expect(result.kind).toBe('update');
        if (result.kind !== 'update') return;
        // Seconds (15s = the smallest advertised time minimum) beat ticks.
        expect(result.patch.durationUnit).toBe('s');
        expect(result.patch.purchaseDuration).toBe(15);
    });

    it('clamps into the continuous bounds of a unit that is still offered', () => {
        const result = reconcileBubbleLabDuration({
            support: continuousSupport(),
            value: 90,
            unit: 'm',
            selectionChanged: false,
        });
        expect(result.kind).toBe('update');
        if (result.kind !== 'update') return;
        expect(result.patch).toEqual({ purchaseDuration: 60, durationUnit: 'm' });
    });

    it('raises a below-minimum continuous duration to the minimum', () => {
        const result = reconcileBubbleLabDuration({
            support: continuousSupport(),
            value: 0,
            unit: 'm',
            selectionChanged: false,
        });
        expect(result.kind).toBe('update');
        if (result.kind !== 'update') return;
        expect(result.patch).toEqual({ purchaseDuration: 1, durationUnit: 'm' });
    });

    it('snaps a discrete value inside a gap to the nearest advertised boundary', () => {
        const gapped = ticksOnlySupport([
            { min: 1, max: 3 },
            { min: 5, max: 10 },
        ]);
        const below = reconcileBubbleLabDuration({ support: gapped, value: 4, unit: 't', selectionChanged: false });
        expect(below.kind === 'update' && below.patch.purchaseDuration).toBe(3);
        const above = reconcileBubbleLabDuration({ support: gapped, value: 42, unit: 't', selectionChanged: false });
        expect(above.kind === 'update' && above.patch.purchaseDuration).toBe(10);
    });
});

describe('adaptBubbleLabMarketToContract', () => {
    const list = [
        { symbol: 'JD10', name: 'Boom 1000 Index', status: 'open' as const },
        { symbol: 'JCR10', name: 'Crash 1000 Index — unavailable', status: 'closed' as const },
    ];

    it('keeps a selection already on the contract list', () => {
        expect(
            adaptBubbleLabMarketToContract({
                scopedList: list,
                currentSymbol: 'JD10',
                contractLabel: 'Rise/Fall Boom and Crash Indices',
            }).kind
        ).toBe('keep');
    });

    it('keeps the selection while the scoped list is still discovering', () => {
        expect(
            adaptBubbleLabMarketToContract({
                scopedList: [],
                currentSymbol: 'R_100',
                contractLabel: 'Rise/Fall Boom and Crash Indices',
            }).kind
        ).toBe('keep');
    });

    it('moves a foreign selection to the first tradable market with a notice', () => {
        const result = adaptBubbleLabMarketToContract({
            scopedList: list,
            currentSymbol: 'R_100',
            contractLabel: 'Rise/Fall Boom and Crash Indices',
        });
        expect(result.kind).toBe('update');
        if (result.kind !== 'update') return;
        expect(result.symbol).toBe('JD10');
        expect(result.notice).toBe(
            'Rise/Fall Boom and Crash Indices trades the markets in its own list only — market set to Boom 1000 Index.'
        );
    });

    it('skips unavailable markets when a tradable one exists', () => {
        const suspendedFirst = [
            { symbol: 'JD10', name: 'Boom 1000 Index — unavailable', status: 'suspended' as const },
            { symbol: 'JCR10', name: 'Crash 1000 Index', status: 'open' as const },
        ];
        const result = adaptBubbleLabMarketToContract({
            scopedList: suspendedFirst,
            currentSymbol: 'R_100',
            contractLabel: 'Rise/Fall Boom and Crash Indices',
        });
        expect(result.kind === 'update' && result.symbol).toBe('JCR10');
    });
});

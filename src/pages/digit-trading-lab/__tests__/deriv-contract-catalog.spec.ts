// ═══════════════════════════════════════════════════════════════════
// Deriv contract catalog — verified request shapes and validation rules.
// Every expected payload below mirrors a LIVE proposal response observed
// on the production Deriv options websocket (see the file header of
// deriv-contract-catalog.ts).
// ═══════════════════════════════════════════════════════════════════

import type { NewContractFamily } from '../deriv-contract-catalog';
import {
    buildNewContractProposalRequest,
    computeBarrierAbsolute,
    familyHasBarrierCard,
    formatBarrierAbsolute,
    getBarrierCardRows,
    getFamilyDerivTypes,
    getNewContractDurationLimits,
    getNewContractDurationUnits,
    getNewContractSideSpec,
    getSideForDerivType,
    isNewContractDerivType,
    isNewContractFamily,
    isValidBarrierOffset,
    MULTIPLIER_CHOICES,
    parseBarrierOffsetInput,
    validateNewContractDuration,
} from '../deriv-contract-catalog';

const base = {
    symbol: 'R_100',
    currency: 'USD',
    stake: 10,
    duration: 5,
    durationUnit: 'm' as const,
    extras: { barrierOffsets: {} },
};

describe('deriv contract catalog — proposal request builders', () => {
    it('builds the Multiplier Up request with multiplier, limit order and cancellation — and NO duration', () => {
        const request = buildNewContractProposalRequest({
            ...base,
            side: 'multup',
            duration: 5,
            durationUnit: 'm',
            extras: {
                multiplier: 200,
                limitOrder: { take_profit: 5, stop_loss: 5 },
                cancellation: '10m',
            },
        });
        expect(request).toEqual({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'MULTUP',
            currency: 'USD',
            symbol: 'R_100',
            multiplier: 200,
            limit_order: { take_profit: 5, stop_loss: 5 },
            cancellation: '10m',
        });
        expect(request.duration).toBeUndefined();
        expect(request.duration_unit).toBeUndefined();
    });

    it('omits limit_order / cancellation when they are disabled or "none"', () => {
        const request = buildNewContractProposalRequest({ ...base, side: 'multdown', extras: { multiplier: 100 } });
        expect(request).toEqual({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'MULTDOWN',
            currency: 'USD',
            symbol: 'R_100',
            multiplier: 100,
        });
    });

    it('builds the Touch request with a single signed barrier offset', () => {
        const request = buildNewContractProposalRequest({
            ...base,
            side: 'touch',
            extras: { barrierOffsets: { barrier: '+0.50' } },
        });
        expect(request).toEqual({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'ONETOUCH',
            currency: 'USD',
            symbol: 'R_100',
            duration: 5,
            duration_unit: 'm',
            barrier: '+0.50',
        });
    });

    it('builds the two-barrier Ends Between request with barrier + barrier2 (never barrier1)', () => {
        const request = buildNewContractProposalRequest({
            ...base,
            side: 'ends_between',
            extras: { barrierOffsets: { barrier: '+1.00', barrier2: '-1.00' } },
        });
        expect(request.contract_type).toBe('EXPIRYRANGE');
        expect(request.barrier).toBe('+1.00');
        expect(request.barrier2).toBe('-1.00');
        expect(request.barrier1).toBeUndefined();
    });

    it('builds Stays Between as RANGE and Goes Out as UPORDOWN with both barriers', () => {
        const stays = buildNewContractProposalRequest({
            ...base, side: 'stays_between',
            extras: { barrierOffsets: { barrier: '+0.5', barrier2: '-0.5' } },
        });
        const goes = buildNewContractProposalRequest({
            ...base, side: 'goes_out',
            extras: { barrierOffsets: { barrier: '+0.5', barrier2: '-0.5' } },
        });
        expect(stays.contract_type).toBe('RANGE');
        expect(goes.contract_type).toBe('UPORDOWN');
        expect(stays.barrier2).toBe('-0.5');
        expect(goes.barrier2).toBe('-0.5');
    });

    it('sends NO barrier for Reset contracts (ATM barrier is contract-defined)', () => {
        const request = buildNewContractProposalRequest({
            ...base, side: 'reset_call', duration: 10, durationUnit: 'm', extras: {},
        });
        expect(request.contract_type).toBe('RESETCALL');
        expect(request.barrier).toBeUndefined();
        expect(request.barrier2).toBeUndefined();
        expect(request.duration).toBe(10);
    });

    it('sends Asian contracts in ticks without any barrier field', () => {
        const request = buildNewContractProposalRequest({
            ...base, side: 'asian_up', duration: 5, durationUnit: 't', extras: {},
        });
        expect(request.contract_type).toBe('ASIANU');
        expect(request.duration).toBe(5);
        expect(request.duration_unit).toBe('t');
        expect(request.barrier).toBeUndefined();
    });

    it('sends the Vanilla strike as a signed offset choice', () => {
        const request = buildNewContractProposalRequest({
            ...base, side: 'vanilla_call', duration: 30,
            extras: { barrierOffsets: { barrier: '+3.10' } },
        });
        expect(request.contract_type).toBe('VANILLALONGCALL');
        expect(request.barrier).toBe('+3.10');
        expect(request.duration_unit).toBe('m');
    });

    it('sends Turbo Long / Short barriers via `barrier` (never barrier_offset) with subscribe support', () => {
        const long = buildNewContractProposalRequest({
            ...base, side: 'turbo_long', duration: 15, durationUnit: 's',
            extras: { barrierOffsets: { barrier: '-1.90' } },
        }, true);
        const short = buildNewContractProposalRequest({
            ...base, side: 'turbo_short', duration: 15, durationUnit: 's',
            extras: { barrierOffsets: { barrier: '+1.90' } },
        });
        expect(long.contract_type).toBe('TURBOSLONG');
        expect(long.barrier).toBe('-1.90');
        expect(long.subscribe).toBe(1);
        expect(long.barrier_offset).toBeUndefined();
        expect(short.contract_type).toBe('TURBOSSHORT');
        expect(short.barrier).toBe('+1.90');
        expect(short.subscribe).toBeUndefined();
    });
});

describe('deriv contract catalog — barrier offset parsing', () => {
    it.each([
        ['+1.5', '+1.5'],
        ['-0.25', '-0.25'],
        ['+2', '+2'],
        ['-10', '-10'],
    ])('accepts signed offset %s', (input, expected) => {
        expect(parseBarrierOffsetInput(input)).toBe(expected);
    });

    it.each(['1.5', 'abc', '', '+', '-', '0', '+0', '-0', '++1', '1.2.3'])('rejects invalid offset %s', input => {
        expect(parseBarrierOffsetInput(input)).toBeNull();
    });

    it('enforces sign constraints for turbos', () => {
        expect(isValidBarrierOffset('-1.90', 'negative')).toBe(true);
        expect(isValidBarrierOffset('+1.90', 'negative')).toBe(false);
        expect(isValidBarrierOffset('+1.90', 'positive')).toBe(true);
        expect(isValidBarrierOffset('-1.90', 'positive')).toBe(false);
        expect(isValidBarrierOffset('1.90', 'negative')).toBe(false); // sign required
    });

    it('computes the live absolute barrier from spot + offset', () => {
        expect(computeBarrierAbsolute('+1.00', 613.5)).toBe(614.5);
        expect(computeBarrierAbsolute('-1.00', 613.5)).toBe(612.5);
        expect(computeBarrierAbsolute('bogus', 613.5)).toBeNull();
        expect(computeBarrierAbsolute('+1', NaN)).toBeNull();
    });

    it('formats absolute values with the market pip precision (clamped)', () => {
        expect(formatBarrierAbsolute(614.5, 2)).toBe('614.50');
        expect(formatBarrierAbsolute(null, 2)).toBe('—');
        expect(formatBarrierAbsolute(1.123456789, 20)).toBe('1.12345679');
    });
});

describe('deriv contract catalog — duration validation', () => {
    it('accepts verified units and ranges', () => {
        expect(validateNewContractDuration('touch', 5, 't')).toEqual({ ok: true });
        expect(validateNewContractDuration('touch', 30, 'm')).toEqual({ ok: true });
        expect(validateNewContractDuration('ends_between', 2, 'h')).toEqual({ ok: true });
        expect(validateNewContractDuration('asian_up', 10, 't')).toEqual({ ok: true });
        expect(validateNewContractDuration('turbo_long', 15, 's')).toEqual({ ok: true });
        expect(validateNewContractDuration('reset_call', 10, 'm')).toEqual({ ok: true });
    });

    it('rejects units the API refused in live probes', () => {
        // seconds refused for touch / between / reset
        expect(validateNewContractDuration('touch', 15, 's').ok).toBe(false);
        expect(validateNewContractDuration('ends_between', 15, 's').ok).toBe(false);
        expect(validateNewContractDuration('reset_call', 15, 's').ok).toBe(false);
        // ticks refused for two-barrier contracts, seconds refused for asian
        expect(validateNewContractDuration('ends_out', 5, 't').ok).toBe(false);
        expect(validateNewContractDuration('asian_up', 5, 's').ok).toBe(false);
        // turbo minimum 15s
        expect(validateNewContractDuration('turbo_long', 10, 's').ok).toBe(false);
        // asian 5-10 ticks only
        expect(validateNewContractDuration('asian_up', 1, 't').ok).toBe(false);
        expect(validateNewContractDuration('asian_up', 11, 't').ok).toBe(false);
    });

    it('always accepts multipliers (duration is not part of the request)', () => {
        expect(validateNewContractDuration('multup', 0, 's')).toEqual({ ok: true });
        expect(getNewContractDurationUnits('multup')).toEqual([]);
    });

    it('exposes per-unit ranges matching the verified API limits', () => {
        expect(getNewContractDurationLimits('asian_up', 't')).toEqual({ min: 5, max: 10 });
        expect(getNewContractDurationLimits('turbo_short', 's')).toEqual({ min: 15, max: 59 });
        expect(getNewContractDurationLimits('vanilla_call', 'm')).toEqual({ min: 1, max: 59 });
        expect(getNewContractDurationLimits('vanilla_call', 'd')).toBeNull(); // absolute-barrier only — not offered
    });
});

describe('deriv contract catalog — barrier card rows and mappings', () => {
    it('shows one row for single-barrier contracts', () => {
        const rows = getBarrierCardRows('notouch');
        expect(rows).toHaveLength(1);
        expect(rows[0].spec.param).toBe('barrier');
    });

    it('shows Positive + Negative rows for two-barrier contracts', () => {
        const rows = getBarrierCardRows('ends_between');
        expect(rows.map(row => row.title)).toEqual(['Positive Barrier', 'Negative Barrier']);
        expect(rows.map(row => row.spec.param)).toEqual(['barrier', 'barrier2']);
    });

    it('shows a read-only ATM row for reset contracts', () => {
        const rows = getBarrierCardRows('reset_put');
        expect(rows).toHaveLength(1);
        expect(rows[0].spec.representation).toBe('atm');
        expect(rows[0].spec.customAllowed).toBe(false);
        expect(rows[0].spec.param).toBeNull();
    });

    it('returns no rows for barrier-less contracts and reports no barrier card', () => {
        expect(getBarrierCardRows('multup')).toEqual([]);
        expect(getBarrierCardRows('asian_down')).toEqual([]);
        expect(familyHasBarrierCard('multipliers')).toBe(false);
        expect(familyHasBarrierCard('asian_options')).toBe(false);
        expect(familyHasBarrierCard('touch_no_touch')).toBe(true);
        expect(familyHasBarrierCard('between_contracts')).toBe(true);
        expect(familyHasBarrierCard('reset_call_put')).toBe(true);
    });

    it('maps Deriv identifiers back to sides and detects new types', () => {
        expect(getSideForDerivType('MULTUP')).toBe('multup');
        expect(getSideForDerivType('EXPIRYRANGE')).toBe('ends_between');
        expect(getSideForDerivType('RANGE')).toBe('stays_between');
        expect(getSideForDerivType('EXPIRYMISS')).toBe('ends_out');
        expect(getSideForDerivType('UPORDOWN')).toBe('goes_out');
        expect(getSideForDerivType('DIGITMATCH')).toBeNull();
        expect(isNewContractDerivType('TURBOSLONG')).toBe(true);
        expect(isNewContractDerivType('CALL')).toBe(false);
        expect(getFamilyDerivTypes('in_out_contracts')).toEqual(['EXPIRYMISS', 'UPORDOWN']);
    });

    it('exposes the verified multiplier choice set', () => {
        expect([...MULTIPLIER_CHOICES]).toEqual([40, 100, 200, 300, 400]);
    });

    it('keeps side specs aligned with the verified contract types', () => {
        expect(getNewContractSideSpec('vanilla_put').derivType).toBe('VANILLALONGPUT');
        expect(getNewContractSideSpec('turbo_long').barriers[0].signConstraint).toBe('negative');
        expect(getNewContractSideSpec('turbo_short').barriers[0].signConstraint).toBe('positive');
    });

    it('builds the Accumulator request with growth_rate and an optional take-profit — and NO duration or barrier', () => {
        const request = buildNewContractProposalRequest({
            ...base,
            side: 'accumulator',
            duration: 5,
            extras: { barrierOffsets: {}, growthRate: 0.03 },
        });
        expect(request.contract_type).toBe('ACCU');
        expect(request.growth_rate).toBe(0.03);
        expect(request.symbol).toBe('R_100');
        expect(request.amount).toBe(10);
        expect(request.basis).toBe('stake');
        // ACCU proposals never carry a duration or a user barrier — the
        // contract runs until the growing barrier breaks or the API's
        // maximum ticks are reached.
        expect(request.duration).toBeUndefined();
        expect(request.duration_unit).toBeUndefined();
        expect(request.barrier).toBeUndefined();
        expect(request.barrier2).toBeUndefined();
        expect(request.limit_order).toBeUndefined();

        const withTp = buildNewContractProposalRequest({
            ...base,
            side: 'accumulator',
            duration: 5,
            extras: { barrierOffsets: {}, growthRate: 0.01, limitOrder: { take_profit: 7.5 } },
        });
        expect(withTp.growth_rate).toBe(0.01);
        expect(withTp.limit_order).toEqual({ take_profit: 7.5 });
    });

    it('maps ACCU to the accumulator side and treats accumulators as a duration-less family', () => {
        expect(getSideForDerivType('ACCU')).toBe('accumulator');
        expect(isNewContractDerivType('ACCU')).toBe(true);
        expect(getNewContractSideSpec('accumulator').derivType).toBe('ACCU');
        expect(getNewContractSideSpec('accumulator').barriers).toEqual([]);
        expect(getNewContractSideSpec('accumulator').omitDuration).toBe(true);
        expect(getFamilyDerivTypes('accumulators')).toEqual(['ACCU']);
        expect(familyHasBarrierCard('accumulators')).toBe(false);
    });

    it('recognizes EVERY NewContractFamily through isNewContractFamily — the array must stay in sync with the type union', () => {
        // The single source of truth for every family-specific gate (lab
        // render block, purchase-plan resolution, duration limits,
        // badges). A family missing here renders an EMPTY contract page
        // and bypasses the verified purchase-plan path (regression:
        // accumulators shipped without its entry — only the first card
        // rendered and ACCU buys lost the required growth_rate extras).
        const allFamilies: NewContractFamily[] = [
            'multipliers', 'touch_no_touch', 'vanilla_options', 'turbo_options',
            'between_contracts', 'in_out_contracts', 'asian_options', 'reset_call_put',
            'accumulators',
        ];
        for (const family of allFamilies) {
            expect(isNewContractFamily(family)).toBe(true);
            // Every recognized family must resolve to at least one side.
            expect(getFamilyDerivTypes(family).length).toBeGreaterThan(0);
        }
        expect(isNewContractFamily('rise_fall')).toBe(false);
        expect(isNewContractFamily('differs_tool')).toBe(false);
        expect(isNewContractFamily('strategy_builder')).toBe(false);
    });
});

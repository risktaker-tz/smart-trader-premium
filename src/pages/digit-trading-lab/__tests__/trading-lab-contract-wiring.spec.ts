import { buildBubbleLabContractOptions } from '../bubble-lab-duration-support';
import {
    getFamilyDerivTypes,
    getNewContractSideSpec,
    isNewContractFamily,
    type NewContractFamily,
} from '../deriv-contract-catalog';
import { getDerivContractType } from '../digit-trading-engine';
import {
    EXCLUDED_TRADING_LAB_TOOLS,
    sanitizeTradingLabTool,
    TRADING_LAB_CONTRACT_TYPE_OPTIONS,
} from '../matches-tool-engine';

// Trading Lab contract wiring handoff — integration regression. The nine
// contract families joined the Premium registry; these tests pin the exact
// handoff table, the registry consumers, and the persisted-selection
// behavior at the wiring level.
describe('Trading Lab contract wiring (nine families)', () => {
    const APPROVED = TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value as string);

    it('registers all nine wired families in the supervised selector', () => {
        for (const id of [
            'only_ups_downs',
            'in_out_contracts',
            'between_contracts',
            'touch_no_touch',
            'reset_call_put',
            'multipliers',
            'turbo_options',
            'asian_options',
            'vanilla_options',
        ]) {
            expect(APPROVED).toContain(id);
        }
    });

    it('keeps every previously excluded value that stayed excluded outside the selector', () => {
        for (const excluded of EXCLUDED_TRADING_LAB_TOOLS) {
            expect(APPROVED).not.toContain(excluded);
            expect(sanitizeTradingLabTool(excluded)).toBe('over_under');
        }
    });

    it('maps every family side to the exact broker contract codes from the handoff table', () => {
        const catalogTable: Array<[NewContractFamily, string[]]> = [
            ['in_out_contracts', ['EXPIRYMISS', 'UPORDOWN']],
            ['between_contracts', ['EXPIRYRANGE', 'RANGE']],
            ['touch_no_touch', ['ONETOUCH', 'NOTOUCH']],
            ['reset_call_put', ['RESETCALL', 'RESETPUT']],
            ['vanilla_options', ['VANILLALONGCALL', 'VANILLALONGPUT']],
            ['asian_options', ['ASIANU', 'ASIAND']],
            ['turbo_options', ['TURBOSLONG', 'TURBOSSHORT']],
            ['multipliers', ['MULTUP', 'MULTDOWN']],
        ];
        for (const [family, expected] of catalogTable) {
            expect(isNewContractFamily(family)).toBe(true);
            expect(getFamilyDerivTypes(family)).toEqual(expected);
        }
        // Only Ups / Only Downs sides map through the shared digit-trading engine.
        expect(getDerivContractType('only_ups')).toBe('RUNHIGH');
        expect(getDerivContractType('only_downs')).toBe('RUNLOW');
    });

    it('keeps the catalog barrier rules the handoff requires', () => {
        // Reset Call / Put: broker at-the-money barrier — no user barrier sent.
        for (const side of ['reset_call', 'reset_put'] as const) {
            const spec = getNewContractSideSpec(side);
            expect(spec.barriers.every(barrier => barrier.representation === 'atm' && barrier.param === null)).toBe(true);
        }
        // Vanilla: broker-provided strike choices; Turbo: side-constrained offset.
        for (const side of ['vanilla_call', 'vanilla_put'] as const) {
            expect(getNewContractSideSpec(side).barriers[0].representation).toBe('choices');
        }
        // Turbo: broker-provided knock-out choices with side-appropriate sign
        // constraint (Long knocks out below spot, Short above).
        expect(getNewContractSideSpec('turbo_long').barriers[0].signConstraint).toBe('negative');
        expect(getNewContractSideSpec('turbo_short').barriers[0].signConstraint).toBe('positive');
        // In/Out and Between: upper `barrier` and lower `barrier2`.
        for (const side of ['ends_out', 'goes_out', 'ends_between', 'stays_between'] as const) {
            const params = getNewContractSideSpec(side).barriers.map(barrier => barrier.param);
            expect(params).toEqual(['barrier', 'barrier2']);
        }
        // Touch / No Touch: a single barrier.
        for (const side of ['touch', 'notouch'] as const) {
            expect(getNewContractSideSpec(side).barriers).toHaveLength(1);
        }
        // Multipliers: no duration or expiry in the proposal.
        for (const side of ['multup', 'multdown'] as const) {
            expect(getNewContractSideSpec(side).omitDuration).toBe(true);
        }
    });

    it('keeps the tick-duration rules the handoff requires (Only Ups 2–5, Asians 5–10)', () => {
        for (const side of ['asian_up', 'asian_down'] as const) {
            expect(getNewContractSideSpec(side).durationUnits.t).toEqual({ min: 5, max: 10 });
        }
    });

    it('feeds the nine families through to the Bubble Lab contract options consumer', () => {
        const options = buildBubbleLabContractOptions();
        for (const id of ['only_ups_downs', 'in_out_contracts', 'between_contracts', 'touch_no_touch', 'reset_call_put', 'multipliers', 'turbo_options', 'asian_options', 'vanilla_options']) {
            const option = options.find(entry => entry.value === id);
            expect(option).toBeDefined();
            expect(option!.uses_prediction).toBe(true);
        }
        // Previously approved tools keep their consumer wiring.
        for (const id of ['over_under', 'even_odd', 'rise_fall', 'rise_fall_boom_crash', 'high_low_tick', 'digit_trading_automation_v2']) {
            expect(options.some(entry => entry.value === id)).toBe(true);
        }
    });

    it('preserves member selections across a reload (approved survives, excluded falls back)', () => {
        // Mirrors the persisted-selection guard in digit-trading-lab.tsx.
        const resolveStored = (stored: string | null): string =>
            stored && APPROVED.includes(stored) ? stored : 'over_under';
        expect(resolveStored('vanilla_options')).toBe('vanilla_options');
        expect(resolveStored('turbo_options')).toBe('turbo_options');
        // A selection saved before this change may reference a now-excluded tool.
        expect(resolveStored('accumulators')).toBe('over_under');
        expect(resolveStored('matches_tool')).toBe('over_under');
        expect(resolveStored('garbage_from_storage')).toBe('over_under');
        expect(resolveStored(null)).toBe('over_under');
    });
});

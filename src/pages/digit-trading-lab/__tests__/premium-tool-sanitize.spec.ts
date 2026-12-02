import {
    EXCLUDED_TRADING_LAB_TOOLS,
    sanitizeTradingLabTool,
    TRADING_LAB_CONTRACT_TYPE_OPTIONS,
} from '../matches-tool-engine';

// The nine contract families wired into Premium by the Trading Lab contract
// wiring handoff (exact IDs, in registry order).
const NINE_WIRED_TOOLS = [
    'only_ups_downs',
    'in_out_contracts',
    'between_contracts',
    'touch_no_touch',
    'reset_call_put',
    'multipliers',
    'turbo_options',
    'asian_options',
    'vanilla_options',
] as const;

// Premium fail-closed guarantees for the Trading Lab tool registry.
describe('premium Trading Lab tool sanitize', () => {
    it('keeps every approved tool value untouched', () => {
        for (const option of TRADING_LAB_CONTRACT_TYPE_OPTIONS) {
            expect(sanitizeTradingLabTool(option.value)).toBe(option.value);
        }
    });

    it('approves exactly the nine wired contract families by their exact IDs', () => {
        for (const id of NINE_WIRED_TOOLS) {
            expect(TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value)).toContain(id);
            expect(sanitizeTradingLabTool(id)).toBe(id);
        }
    });

    it('keeps each wired family independently selectable (no aliasing)', () => {
        const values = TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value as string);
        expect(new Set(values).size).toBe(values.length);
    });

    it('falls back to the first approved tool for excluded values', () => {
        for (const excluded of EXCLUDED_TRADING_LAB_TOOLS) {
            expect(sanitizeTradingLabTool(excluded)).toBe('over_under');
        }
    });

    it('falls back to the first approved tool for unknown or null values', () => {
        expect(sanitizeTradingLabTool('signal_seeker_from_stale_storage')).toBe('over_under');
        expect(sanitizeTradingLabTool(null)).toBe('over_under');
        expect(sanitizeTradingLabTool(undefined)).toBe('over_under');
    });

    it('exposes exactly 15 approved and 11 excluded tools (26 source total)', () => {
        expect(TRADING_LAB_CONTRACT_TYPE_OPTIONS).toHaveLength(15);
        expect(EXCLUDED_TRADING_LAB_TOOLS).toHaveLength(11);
    });

    it('preserves previously approved tools when the nine joined', () => {
        const values = TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value as string);
        for (const legacy of ['over_under', 'even_odd', 'rise_fall', 'rise_fall_boom_crash', 'high_low_tick', 'digit_trading_automation_v2']) {
            expect(values).toContain(legacy);
        }
    });

    it('follows the main app registry order for the supervised selector', () => {
        expect(TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value as string)).toEqual([
            'over_under',
            'even_odd',
            'rise_fall',
            'rise_fall_boom_crash',
            'only_ups_downs',
            'high_low_tick',
            'in_out_contracts',
            'between_contracts',
            'touch_no_touch',
            'reset_call_put',
            'multipliers',
            'turbo_options',
            'asian_options',
            'vanilla_options',
            'digit_trading_automation_v2',
        ]);
    });

    it('uses the main app display labels for the nine wired families', () => {
        const byValue = new Map(TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => [option.value as string, option.label]));
        expect(byValue.get('only_ups_downs')).toBe('Only Ups/Downs');
        expect(byValue.get('in_out_contracts')).toBe('In/Out (Ends Out/Goes Out)');
        expect(byValue.get('between_contracts')).toBe('Ends Between/Stays Between');
        expect(byValue.get('touch_no_touch')).toBe('Touch/No Touch');
        expect(byValue.get('reset_call_put')).toBe('Reset Call/Put');
        expect(byValue.get('multipliers')).toBe('Multipliers');
        expect(byValue.get('turbo_options')).toBe('Turbo Options');
        expect(byValue.get('asian_options')).toBe('Asian Options');
        expect(byValue.get('vanilla_options')).toBe('Vanilla Options');
    });
});

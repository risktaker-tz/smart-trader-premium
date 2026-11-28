import {
    EXCLUDED_TRADING_LAB_TOOLS,
    TRADING_LAB_CONTRACT_TYPE_OPTIONS,
    sanitizeTradingLabTool,
} from '../matches-tool-engine';

// Premium fail-closed guarantees for the Trading Lab tool registry.
describe('premium Trading Lab tool sanitize', () => {
    it('keeps every approved tool value untouched', () => {
        for (const option of TRADING_LAB_CONTRACT_TYPE_OPTIONS) {
            expect(sanitizeTradingLabTool(option.value)).toBe(option.value);
        }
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

    it('exposes exactly 6 approved and 20 excluded tools (26 source total)', () => {
        expect(TRADING_LAB_CONTRACT_TYPE_OPTIONS).toHaveLength(6);
        expect(EXCLUDED_TRADING_LAB_TOOLS).toHaveLength(20);
    });
});

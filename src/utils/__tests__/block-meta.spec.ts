import { getBlockMeta } from '../block-meta';

describe('getBlockMeta', () => {
    beforeEach(() => {
        window.Blockly = {
            Blocks: {},
        } as typeof window.Blockly;
    });

    it('returns registered metadata', () => {
        window.Blockly.Blocks.money_management_config = {
            meta: () => ({
                description: 'Managed stake policy.',
                display_name: 'Money management',
                key_words: 'stake',
            }),
        };

        expect(getBlockMeta('money_management_config')).toEqual({
            description: 'Managed stake policy.',
            display_name: 'Money management',
            key_words: 'stake',
        });
    });

    it('provides safe readable metadata for legacy blocks without a meta function', () => {
        window.Blockly.Blocks.advanced_independent_hedge_leg_recovery = {
            init: jest.fn(),
        };

        expect(getBlockMeta('advanced_independent_hedge_leg_recovery')).toEqual({
            description: '',
            display_name: 'Advanced Independent Hedge Leg Recovery',
            key_words: '',
        });
    });
});


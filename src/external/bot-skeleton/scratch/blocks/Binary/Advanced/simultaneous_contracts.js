import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const executionModeColours = {
    colour: window.Blockly.Colours.Special2.colour,
    colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
};

window.Blockly.Blocks.advanced_simultaneous_configured_contracts = {
    init() {
        this.jsonInit({
            message0: localize('Buy all configured contracts together %1'),
            args0: [
                {
                    type: 'field_checkbox',
                    name: 'ENABLED',
                    checked: false,
                },
            ],
            previousStatement: null,
            nextStatement: null,
            ...executionModeColours,
            tooltip: localize(
                'When enabled, compatible purchase blocks buy every configured contract type together at the same entry.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta() {
        return {
            display_name: localize('Buy all configured contracts together'),
            description: localize(
                'Turns a normal purchase trigger into a simultaneous entry for all configured contract types, such as Rise and Fall together.'
            ),
            key_words: localize('simultaneous, hedge, configured contracts, rise fall, execution'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_simultaneous_configured_contracts = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    return `window.BinaryBotPurchaseAllConfiguredContracts = ${enabled};\n`;
};

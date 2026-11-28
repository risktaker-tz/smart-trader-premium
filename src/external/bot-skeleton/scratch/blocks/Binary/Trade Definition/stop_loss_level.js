import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

window.Blockly.Blocks.stop_loss_level = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('set Stop loss level %1', ['%1']),
            args0: [
                {
                    type: 'input_value',
                    name: 'STOP_LOSS_AMOUNT',
                    check: 'Number',
                },
            ],
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            previousStatement: null,
            nextStatement: null,
            tooltip: localize('Set the maximum loss amount before bot stops automatically'),
            category: window.Blockly.Categories.Trade_Definition,
        };
    },
    meta() {
        return {
            display_name: localize('Stop loss level'),
            description: localize('You set the target loss'),
            key_words: localize('stop, loss, level, threshold, limit'),
        };
    },
    getRequiredValueInputs() {
        return {
            STOP_LOSS_AMOUNT: null,
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['trade_definition'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.stop_loss_level = block => {
    const amount = 
        window.Blockly.JavaScript.javascriptGenerator.valueToCode(
            block,
            'STOP_LOSS_AMOUNT',
            window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
        ) || '10';
    
    const code = `Bot.stop_loss_threshold = Math.abs(${amount});\n`;
    return code;
};

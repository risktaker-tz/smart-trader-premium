import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

window.Blockly.Blocks.take_profit_level = {
    init() {
        this.jsonInit(this.definition());
    },
    definition() {
        return {
            message0: localize('set Take profit level %1', ['%1']),
            args0: [
                {
                    type: 'input_value',
                    name: 'TAKE_PROFIT_AMOUNT',
                    check: 'Number',
                },
            ],
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            previousStatement: null,
            nextStatement: null,
            tooltip: localize('Set the target profit amount before bot stops automatically'),
            category: window.Blockly.Categories.Trade_Definition,
        };
    },
    meta() {
        return {
            display_name: localize('Take profit level'),
            description: localize('You set the target profit'),
            key_words: localize('take, profit, level, threshold, limit'),
        };
    },
    getRequiredValueInputs() {
        return {
            TAKE_PROFIT_AMOUNT: null,
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['trade_definition'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.take_profit_level = block => {
    const amount = 
        window.Blockly.JavaScript.javascriptGenerator.valueToCode(
            block,
            'TAKE_PROFIT_AMOUNT',
            window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
        ) || '20';
    
    const code = `Bot.take_profit_threshold = Math.abs(${amount});\n`;
    return code;
};

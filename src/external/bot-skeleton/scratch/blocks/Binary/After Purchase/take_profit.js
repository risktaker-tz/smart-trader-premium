import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

window.Blockly.Blocks.take_profit = {
    init() {
        this.jsonInit(this.definition());

        // Ensure this is a terminal block - no next connection
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('Take profit'),
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            previousStatement: null,
            tooltip: localize('Stops trading when take profit is triggered'),
            category: window.Blockly.Categories.After_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Take profit'),
            description: localize('Displays take profit alert and stops the bot'),
            key_words: localize('take, profit, alert, terminal'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.take_profit = block => {
    const code = `
        window.alert("Take profit hit, Total profit: " + Math.abs(Bot.getTotalProfit()));
        Bot.isTradeAgain(false);
    `;
    return code;
};

import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

window.Blockly.Blocks.stop_loss = {
    init() {
        this.jsonInit(this.definition());

        // Ensure this is a terminal block - no next connection
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('Stop loss'),
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            previousStatement: null,
            tooltip: localize('Stops trading when stop loss is triggered'),
            category: window.Blockly.Categories.After_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Stop loss'),
            description: localize('Displays stop loss alert and stops the bot'),
            key_words: localize('stop, loss, alert, terminal'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.stop_loss = block => {
    const code = `
        window.alert("Stop loss hit, Total loss: " + Math.abs(Bot.getTotalProfit()));
        Bot.isTradeAgain(false);
    `;
    return code;
};

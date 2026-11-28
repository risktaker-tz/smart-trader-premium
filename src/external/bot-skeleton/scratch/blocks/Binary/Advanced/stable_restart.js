import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const stableRestartColours = {
    colour: window.Blockly.Colours.Special2.colour,
    colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
};

window.Blockly.Blocks.advanced_stable_restart = {
    init() {
        this.jsonInit({
            message0: localize('Stable restart for next opportunity'),
            previousStatement: null,
            nextStatement: null,
            ...stableRestartColours,
            tooltip: localize(
                'Restarts the bot cleanly after settlement so candle/tick based entry blocks can re-arm for the next valid opportunity.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta() {
        return {
            display_name: localize('Stable restart'),
            description: localize(
                'A stable restart clone for advanced bots. It continues the bot after settlement without leaving candle-open countdowns stuck at zero.'
            ),
            key_words: localize('restart, trade again, stable, next opportunity, candle open'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_stable_restart = () => `
    if (typeof Bot.stop_loss_threshold !== 'undefined' && Bot.getTotalProfit(false) <= -Bot.stop_loss_threshold) {
        window.alert("Stop loss level reached, Total loss: " + Math.abs(Bot.getTotalProfit(false)));
        Bot.isTradeAgain(false);
        return false;
    }

    if (typeof Bot.take_profit_threshold !== 'undefined' && Bot.getTotalProfit(false) >= Bot.take_profit_threshold) {
        window.alert("Take profit level reached, Total profit: " + Math.abs(Bot.getTotalProfit(false)));
        Bot.isTradeAgain(false);
        return false;
    }

    Bot.isTradeAgain(true);
    return true;
`;

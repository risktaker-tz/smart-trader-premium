import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

window.Blockly.Blocks.trade_again = {
    init() {
        this.jsonInit(this.definition());

        // Ensure one of this type per statement-stack
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('Trade again'),
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            previousStatement: null,
            tooltip: localize('Continues to next trade and automatically checks stop loss/take profit levels'),
            category: window.Blockly.Categories.After_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Trade again'),
            description: localize(
                'This block continues to the next trade and automatically monitors stop loss and take profit levels. If any threshold is reached, it will show an alert and stop the bot.'
            ),
            key_words: localize('restart, continue, stop loss, take profit, automatic'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_again = () => {
    const code = `
        // Auto-check stop loss and take profit thresholds
        if (typeof Bot.stop_loss_threshold !== 'undefined' && Bot.getTotalProfit(false) <= -Bot.stop_loss_threshold) {
            window.alert("Stop loss level reached, Total loss: " + Math.abs(Bot.getTotalProfit(false)));
            Bot.isTradeAgain(false);
            return false;
        } 
        else if (typeof Bot.take_profit_threshold !== 'undefined' && Bot.getTotalProfit(false) >= Bot.take_profit_threshold) {
            window.alert("Take profit level reached, Total profit: " + Math.abs(Bot.getTotalProfit(false)));
            Bot.isTradeAgain(false);
            return false;
        }
        else {
            var BinaryBotRecoveryMarketLocked =
                typeof Bot.isPredictionHedgeExecutionMarketLocked === 'function' &&
                Bot.isPredictionHedgeExecutionMarketLocked();

            // Auto market cycling - switch to next symbol if enabled
            if (!BinaryBotRecoveryMarketLocked && window.BinaryBotPrivateMarketCyclingEnabled &&
                window.BinaryBotPrivateMarketList && 
                window.BinaryBotPrivateMarketList.length > 1) {
                
                // Increment index and cycle back to 0 when exhausted
                window.BinaryBotPrivateMarketIndex = 
                    (window.BinaryBotPrivateMarketIndex + 1) % window.BinaryBotPrivateMarketList.length;
                
                var nextSymbol = window.BinaryBotPrivateMarketList[window.BinaryBotPrivateMarketIndex];
                
                // Reinitialize Bot with next symbol
                Bot.init(Bot.getCurrentToken(), {
                    symbol: nextSymbol,
                    contractTypes: window.BinaryBotPrivateContractTypes,
                    candleInterval: window.BinaryBotPrivateCandleInterval,
                    shouldRestartOnError: window.BinaryBotPrivateRestartOnError,
                    timeMachineEnabled: window.BinaryBotPrivateTimeMachine,
                    fastTickExecutionEnabled: window.BinaryBotPrivateFastTickExecutionEnabled
                });
            }

            Bot.isTradeAgain(true);
            return true;
        }
    `;

    return code;
};

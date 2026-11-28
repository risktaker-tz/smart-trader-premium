import { localize } from '@deriv-com/translations';
import ApiHelpers from '../../../../services/api/api-helpers';
import { excludeOptionFromContextMenu, modifyContextMenu } from '../../../utils';

/* eslint-disable */
window.Blockly.Blocks.market_changer = {
    init() {
        this.jsonInit({
            message0: localize('Change market to: %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'SYMBOL_LIST',
                    options: [['', '']],
                },
            ],
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            previousStatement: null,
            nextStatement: null,
            tooltip: localize('This block changes the active market symbol during bot execution'),
            category: window.Blockly.Categories.Trade_Definition,
        });
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Market changer'),
            description: localize(
                'Changes the active market symbol during bot execution. Available symbols depend on the current market and submarket selection.'
            ),
        };
    },
    customContextMenu(menu) {
        const menu_items = [localize('Enable Block'), localize('Disable Block')];
        excludeOptionFromContextMenu(menu, menu_items);
        modifyContextMenu(menu);
    },
    onchange(event) {
        const allowed_events = ['BLOCK_CREATE', 'BLOCK_CHANGE', 'BLOCK_DRAG'];
        const is_allowed_event =
            allowed_events.findIndex(event_name => event.type === window.Blockly.Events[event_name]) !== -1;

        if (
            !this.workspace ||
            window.Blockly.derivWorkspace.isFlyoutVisible ||
            this.workspace.isDragging() ||
            !is_allowed_event
        ) {
            return;
        }

        const { active_symbols } = ApiHelpers?.instance ?? {};
        if (!active_symbols) return;

        const symbol_dropdown = this.getField('SYMBOL_LIST');
        const symbol = symbol_dropdown.getValue();

        // Get market and submarket from main trade definition block
        const trade_definition_blocks = this.workspace
            .getAllBlocks()
            .filter(block => block.type === 'trade_definition');

        let current_submarket = '';

        if (trade_definition_blocks.length > 0) {
            const trade_definition_block = trade_definition_blocks[0];
            const market_block = trade_definition_block.getChildByType('trade_definition_market');

            if (market_block) {
                current_submarket = market_block.getFieldValue('SUBMARKET_LIST');
            }
        }

        // Populate symbol dropdown based on current submarket from main block
        const populateSymbolDropdown = () => {
            if (current_submarket) {
                const symbol_options = active_symbols.getSymbolDropdownOptions(current_submarket);
                symbol_dropdown?.updateOptions(symbol_options, {
                    default_value: symbol,
                    should_pretend_empty: true,
                    event_group: event.group,
                    option_meta: active_symbols.getSymbolDropdownOptionMeta(current_submarket),
                });
            }
        };

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            populateSymbolDropdown();
        } else if (
            event.type === window.Blockly.Events.BLOCK_DRAG &&
            !event.isStart &&
            event.blockId === this.id
        ) {
            if (symbol_dropdown.isEmpty()) {
                populateSymbolDropdown();
            }
        } else if (
            event.type === window.Blockly.Events.BLOCK_CHANGE &&
            event.blockId !== this.id &&
            (event.name === 'MARKET_LIST' || event.name === 'SUBMARKET_LIST')
        ) {
            // Update symbol dropdown when main trade definition block changes
            populateSymbolDropdown();
        }
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.market_changer = block => {
    const symbol = block.getFieldValue('SYMBOL_LIST');

    const code = `
        // Market Changer - Reinitialize with new symbol: ${symbol}
        if (typeof Bot !== 'undefined') {
            Bot.init(Bot.getCurrentToken(), {
                symbol: '${symbol}',
                contractTypes: window.BinaryBotPrivateContractTypes || [],
                candleInterval: window.BinaryBotPrivateCandleInterval || 'FALSE',
                shouldRestartOnError: window.BinaryBotPrivateRestartOnError || false,
                timeMachineEnabled: window.BinaryBotPrivateTimeMachine || false,
                fastTickExecutionEnabled: window.BinaryBotPrivateFastTickExecutionEnabled || false
            });
        }
    `;

    return code;
};

import { localize } from '@deriv-com/translations';
import ApiHelpers from '../../../../services/api/api-helpers';
import DBotStore from '../../../dbot-store';
import { excludeOptionFromContextMenu, modifyContextMenu, runIrreversibleEvents } from '../../../utils';
/* eslint-disable */
window.Blockly.Blocks.trade_definition_market = {
    init() {
        this.jsonInit({
            message0: localize('Market: {{ input_market }} > {{ input_submarket }} > {{ input_symbol }}', {
                input_market: '%1',
                input_submarket: '%2',
                input_symbol: '%3',
            }),
            message1: localize('Cycle through markets: {{ checkbox }} Fast Tick Execution: {{ fast_tick }}', {
                checkbox: '%1',
                fast_tick: '%2',
            }),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'MARKET_LIST',
                    options: [['', '']],
                },
                {
                    type: 'field_dropdown',
                    name: 'SUBMARKET_LIST',
                    options: [['', '']],
                },
                {
                    type: 'field_dropdown',
                    name: 'SYMBOL_LIST',
                    options: [['', '']],
                },
            ],
            args1: [
                {
                    type: 'field_checkbox',
                    name: 'MARKET_CYCLING_ENABLED',
                    checked: false,
                    class: 'blocklyCheckbox',
                },
                {
                    type: 'field_checkbox',
                    name: 'FAST_TICK_EXECUTION_ENABLED',
                    checked: false,
                    class: 'blocklyCheckbox',
                },
            ],
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            previousStatement: null,
            nextStatement: null,
        });

        this.setMovable(false);
        this.setDeletable(false);

        this.refresh_market_dropdowns = () => this.refreshMarketDropdowns();
        window.addEventListener('bot.active_symbols.ready', this.refresh_market_dropdowns);
        [0, 500, 1500, 3000].forEach(delay => setTimeout(this.refresh_market_dropdowns, delay));
    },
    refreshMarketDropdowns(event_group) {
        const { active_symbols } = ApiHelpers?.instance ?? {};
        if (!active_symbols) return false;

        const market_dropdown = this.getField('MARKET_LIST');
        const submarket_dropdown = this.getField('SUBMARKET_LIST');
        const symbol_dropdown = this.getField('SYMBOL_LIST');
        if (!market_dropdown || !submarket_dropdown || !symbol_dropdown) return false;

        const market_options = active_symbols.getMarketDropdownOptions();
        if (!market_options?.length) return false;

        const current_market = market_dropdown.getValue();
        market_dropdown.updateOptions(market_options, {
            default_value: current_market,
            should_pretend_empty: true,
            event_group,
        });

        const market = market_dropdown.getValue() || market_options[0]?.[1];
        const submarket_options = active_symbols.getSubmarketDropdownOptions(market);
        const current_submarket = submarket_dropdown.getValue();
        submarket_dropdown.updateOptions(submarket_options, {
            default_value: current_submarket,
            should_pretend_empty: true,
            event_group,
        });

        const submarket = submarket_dropdown.getValue() || submarket_options[0]?.[1];
        const symbol_options = active_symbols.getSymbolDropdownOptions(submarket);
        const current_symbol = symbol_dropdown.getValue();
        symbol_dropdown.updateOptions(symbol_options, {
            default_value: current_symbol,
            should_pretend_empty: true,
            event_group,
            option_meta: active_symbols.getSymbolDropdownOptionMeta(submarket),
        });

        return true;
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

        this.enforceLimitations();

        const { active_symbols } = ApiHelpers?.instance ?? {};
        if (!active_symbols) return;

        const market_dropdown = this.getField('MARKET_LIST');
        const submarket_dropdown = this.getField('SUBMARKET_LIST');
        const symbol_dropdown = this.getField('SYMBOL_LIST');
        const market = market_dropdown.getValue();
        const submarket = submarket_dropdown.getValue();
        const symbol = symbol_dropdown.getValue();

        const populateMarketDropdown = () => this.refreshMarketDropdowns(event.group);

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            populateMarketDropdown();
        } else if (event.type === window.Blockly.Events.BLOCK_CHANGE && event.blockId === this.id) {
            if (event.name === 'MARKET_LIST') {
                submarket_dropdown.updateOptions(active_symbols.getSubmarketDropdownOptions(market), {
                    default_value: submarket,
                    should_pretend_empty: true,
                    event_group: event.group,
                });
            } else if (event.name === 'SUBMARKET_LIST') {
                symbol_dropdown.updateOptions(active_symbols.getSymbolDropdownOptions(submarket), {
                    default_value: symbol,
                    should_pretend_empty: true,
                    event_group: event.group,
                    option_meta: active_symbols.getSymbolDropdownOptionMeta(submarket),
                });
            } else if (event.name === 'SYMBOL_LIST') {
                const new_symbol = symbol_dropdown.getValue();
                DBotStore.instance.dashboard.setBotBuilderSymbol(new_symbol);
            }
        } else if (
            event.type === window.Blockly.Events.BLOCK_DRAG &&
            !event.isStart &&
            event.blockId === this.getRootBlock().id
        ) {
            if (market_dropdown.isEmpty() || submarket_dropdown.isEmpty() || symbol_dropdown.isEmpty()) {
                populateMarketDropdown();
            }
        }
    },
    enforceLimitations() {
        runIrreversibleEvents(() => {
            if (!this.isDescendantOf('trade_definition')) {
                this.unplug(false); // Unplug without reconnecting siblings

                const top_blocks = this.workspace.getTopBlocks();
                const trade_definition_block = top_blocks.find(block => block.type === 'trade_definition');

                // Reconnect self to trade definition block.
                if (trade_definition_block) {
                    const connection = trade_definition_block.getLastConnectionInStatement('TRADE_OPTIONS');
                    if (connection) {
                        connection.connect(this.previousConnection);
                    }
                } else {
                    this.dispose();
                }
            }
            // These blocks cannot be disabled.
            else if (this.disabled) {
                this.setDisabled(false);
            }
        });
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_market = () => {};

import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import ApiHelpers from '../../../../services/api/api-helpers';
import { initErrorHandlingListener, removeErrorHandlingEventListener } from '../../../../utils';
import DBotStore from '../../../dbot-store';
import {
    appendCollapsedMainBlocksFields,
    excludeOptionFromContextMenu,
    modifyContextMenu,
    runIrreversibleEvents,
} from '../../../utils';
import { defineContract } from '../../images';
import { serializeNormalEntryTrigger } from './trade_definition_entry_trigger';

window.Blockly.Blocks.trade_definition = {
    init() {
        this.jsonInit(this.definition());
        this.setDeletable(false);
        this.isInit = false;
    },
    definition() {
        return {
            message0: '%1 %2 %3',
            message1: '%1',
            message2: '%1 %2 %3',
            message3: '%1',
            message4: '%1 %2 %3',
            message5: '%1',
            message6: '%1',
            args0: [
                {
                    type: 'field_image',
                    src: defineContract,
                    width: 25,
                    height: 25,
                    alt: 'T',
                },
                {
                    type: 'field_label',
                    text: localize('1. Trade parameters'),
                    class: 'blocklyTextRootBlockHeader',
                },
                {
                    type: 'input_dummy',
                },
            ],
            args1: [
                {
                    type: 'input_statement',
                    name: 'TRADE_OPTIONS',
                },
            ],
            args2: [
                {
                    type: 'field_image',
                    src: ' ', // this is here to add extra padding
                    width: 4,
                    height: 25,
                },
                {
                    type: 'field_label',
                    text: localize('Run once at start:'),
                    class: 'blocklyTextRootBlockHeader',
                },
                {
                    type: 'input_dummy',
                },
            ],
            args3: [
                {
                    type: 'input_statement',
                    name: 'INITIALIZATION',
                    check: null,
                },
            ],
            args4: [
                {
                    type: 'field_image',
                    src: ' ', // this is here to add extra padding
                    width: 4,
                    height: 25,
                },
                {
                    type: 'field_label',
                    text: localize('Trade options:'),
                    class: 'blocklyTextRootBlockHeader',
                },
                {
                    type: 'input_dummy',
                },
            ],
            args5: [
                {
                    type: 'input_statement',
                    name: 'SUBMARKET',
                },
            ],
            args6: [
                {
                    type: 'field_image',
                    src: ' ', // this is here to add extra padding
                    width: 380,
                    height: 10,
                },
            ],
            colour: window.Blockly.Colours.RootBlock.colour,
            colourSecondary: window.Blockly.Colours.RootBlock.colourSecondary,
            colourTertiary: window.Blockly.Colours.RootBlock.colourTertiary,
            tooltip: localize('Here is where you define the parameters of your contract.'),
            category: window.Blockly.Categories.Trade_Definition,
        };
    },
    meta() {
        return {
            display_name: localize('Trade parameters'),
            description: localize('Here is where you define the parameters of your contract.'),
            key_words: localize('market, trade type, contract type'),
        };
    },
    customContextMenu(menu) {
        const menu_items = [localize('Enable Block'), localize('Disable Block')];
        excludeOptionFromContextMenu(menu, menu_items);
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (event.type === window.Blockly.Events.SELECTED && !this.isInit) {
            this.isInit = true;
            initErrorHandlingListener('keydown');
        } else if (window.Blockly.getSelected() === null && this.isInit) {
            this.isInit = false;
            removeErrorHandlingEventListener('keydown');
        }
        if (!this.workspace || this.workspace.isDragging() || window.Blockly.derivWorkspace.isFlyoutVisible) {
            return;
        }

        if (
            event.type === window.Blockly.Events.BLOCK_CHANGE ||
            (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart)
        ) {
            // Enforce only trade_definition_<type> blocks in TRADE_OPTIONS statement.
            const blocks_in_trade_options = this.getBlocksInStatement('TRADE_OPTIONS');

            if (blocks_in_trade_options.length > 0) {
                blocks_in_trade_options.forEach(block => {
                    if (!/^trade_definition_.+$/.test(block.type)) {
                        runIrreversibleEvents(() => {
                            block.unplug(true);
                        });
                    }
                });
            } else {
                runIrreversibleEvents(() => {
                    this.dispose();
                });
            }
        }
        if (this.isCollapsed()) {
            appendCollapsedMainBlocksFields(this);
        }
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition = block => {
    const { client } = DBotStore.instance;

    if (!client || !client.is_logged_in) {
        throw new Error('Please login');
    }

    const market_block = block.getChildByType('trade_definition_market');
    const trade_type_block = block.getChildByType('trade_definition_tradetype');
    const contract_type_block = block.getChildByType('trade_definition_contracttype');
    const stake_block = block.getChildByType('trade_definition_stake');
    const prediction_mode_block = block.getChildByType('trade_definition_prediction_mode');
    const entry_trigger_block = block.getChildByType('trade_definition_entry_trigger');
    const candle_interval_block = block.getChildByType('trade_definition_candleinterval');
    const restart_on_error_block = block.getChildByType('trade_definition_restartonerror');
    const restart_on_buy_sell_block = block.getChildByType('trade_definition_restartbuysell');

    const getFieldValue = (child_block, field_name, fallback) => {
        const value = child_block?.getFieldValue?.(field_name);
        return value === undefined || value === null || value === '' ? fallback : value;
    };

    const symbol = getFieldValue(market_block, 'SYMBOL_LIST', 'R_100');
    const submarket = getFieldValue(market_block, 'SUBMARKET_LIST', 'random_index');
    const trade_type = getFieldValue(trade_type_block, 'TRADETYPE_LIST', 'callput');
    const contract_type = getFieldValue(contract_type_block, 'TYPE_LIST', 'both');
    const stake_mode = getFieldValue(stake_block, 'MODE', 'fixed');
    const stake_value = Math.max(0.01, Number(getFieldValue(stake_block, 'VALUE', 1)) || 1);
    const candle_interval = getFieldValue(candle_interval_block, 'CANDLEINTERVAL_LIST', '60');
    const should_restart_on_error = getFieldValue(restart_on_error_block, 'RESTARTONERROR', 'TRUE') !== 'FALSE';
    const should_restart_on_buy_sell =
        getFieldValue(restart_on_buy_sell_block, 'TIME_MACHINE_ENABLED', 'FALSE') !== 'FALSE';

    // Get market cycling enabled value from the market block checkbox
    const market_cycling_enabled = getFieldValue(market_block, 'MARKET_CYCLING_ENABLED', 'FALSE') !== 'FALSE';
    const fast_tick_execution_enabled = getFieldValue(market_block, 'FAST_TICK_EXECUTION_ENABLED', 'FALSE') === 'TRUE';

    // Get all symbols in the current submarket for market cycling
    const { active_symbols } = ApiHelpers?.instance ?? {};
    let symbol_list = [symbol];
    if (active_symbols && submarket) {
        const symbol_options = active_symbols.getSymbolDropdownOptions(submarket);
        if (symbol_options && symbol_options.length > 0) {
            symbol_list = symbol_options.map(option => option[1]);
        }
    }

    const { opposites } = config();
    const opposite_contracts = opposites[trade_type.toUpperCase()] || opposites.CALLPUT || [];
    let contract_type_list =
        contract_type === 'both' ? opposite_contracts.map(opposite => Object.keys(opposite)[0]) : [contract_type];

    const prediction_mode = getFieldValue(prediction_mode_block, 'PREDICTION_MODE', 'standard');
    const hedge_mode = prediction_mode === 'hedging'
        ? getFieldValue(prediction_mode_block, 'HEDGE_MODE', 'none')
        : 'none';
    const hedge_enabled = hedge_mode !== 'none';
    const all_opposite_groups = Object.values(opposites);
    const find_mirror_contract = selected_contract => {
        for (const group of all_opposite_groups) {
            const group_contracts = group.map(item => Object.keys(item)[0]);
            const selected_index = group_contracts.indexOf(selected_contract);
            if (selected_index !== -1 && group_contracts.length > 1) {
                return group_contracts.find((_, index) => index !== selected_index) || selected_contract;
            }
        }
        return selected_contract;
    };
    const first_standard_contract = contract_type_list[0] || 'CALL';
    const mirror_contract = contract_type_list[1] || find_mirror_contract(first_standard_contract);
    const hedge_contract_types = hedge_mode === 'custom'
        ? [
              getFieldValue(prediction_mode_block, 'LEG_A_CONTRACT', 'DIGITOVER'),
              getFieldValue(prediction_mode_block, 'LEG_B_CONTRACT', 'DIGITUNDER'),
          ]
        : [first_standard_contract, mirror_contract];
    if (hedge_enabled) {
        contract_type_list = [...new Set(hedge_contract_types.filter(Boolean))];
    }
    const hedge_config = {
        enabled: hedge_enabled && contract_type_list.length > 1,
        mode: hedge_mode,
        contracts: contract_type_list,
        predictions:
            hedge_mode === 'custom'
                ? [
                      Math.max(0, Math.min(9, Number(getFieldValue(prediction_mode_block, 'LEG_A_PREDICTION', 5)) || 0)),
                      Math.max(0, Math.min(9, Number(getFieldValue(prediction_mode_block, 'LEG_B_PREDICTION', 4)) || 0)),
                  ]
                : [],
        legConfigs: [
            {
                system: getFieldValue(prediction_mode_block, 'LEG_A_MM', 'martingale'),
                parameter: Math.max(0.01, Number(getFieldValue(prediction_mode_block, 'LEG_A_MM_VALUE', 2)) || 2),
            },
            {
                system: getFieldValue(prediction_mode_block, 'LEG_B_MM', 'martingale'),
                parameter: Math.max(0.01, Number(getFieldValue(prediction_mode_block, 'LEG_B_MM_VALUE', 2)) || 2),
            },
        ],
    };
    const entry_trigger_config = serializeNormalEntryTrigger(entry_trigger_block);

    const initialization = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'INITIALIZATION');
    const trade_options_statement = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'SUBMARKET');

    // CRITICAL FIX: Instead of hardcoding the token at block generation time,
    // we use Bot.getCurrentToken() which dynamically fetches the active account's token at runtime.
    // This ensures the bot always uses the currently selected account, even after account switches.
    const code = `  
    BinaryBotPrivateInit = function BinaryBotPrivateInit() {
        // Store initialization data globally for market changer and cycling
        window.BinaryBotPrivateOriginalSymbol = '${symbol}';
        window.BinaryBotPrivateOriginalContractTypes = ${JSON.stringify(contract_type_list)};
        window.BinaryBotPrivateContractTypes = ${JSON.stringify(contract_type_list)};
        window.BinaryBotPrivateCandleInterval = '${candle_interval || 'FALSE'}';
        window.BinaryBotPrivateRestartOnError = ${should_restart_on_error};
        window.BinaryBotPrivateTimeMachine = ${should_restart_on_buy_sell};
        window.BinaryBotPrivateMarketCyclingEnabled = ${market_cycling_enabled};
        window.BinaryBotPrivateFastTickExecutionEnabled = ${fast_tick_execution_enabled};
        window.BinaryBotPrivateMarketList = ${JSON.stringify(symbol_list)};
        window.BinaryBotPrivateMarketIndex = 0;
        window.BinaryBotPurchaseAllConfiguredContracts = ${hedge_config.enabled};
        window.BinaryBotDynamicPurchaseContract = '${contract_type}' === 'both' ? undefined : '${contract_type}';
        window.BinaryBotManagedStakeEnabled = ${Boolean(stake_block)};
        window.BinaryBotPredictionHedgeConfig = ${JSON.stringify(hedge_config)};
        window.BinaryBotNormalEntryTrigger = ${JSON.stringify(entry_trigger_config)};
        window.BinaryBotUniversalEntryTrigger = window.BinaryBotNormalEntryTrigger;

        Bot.init(Bot.getCurrentToken(), {
          symbol              : '${symbol}',
          contractTypes       : ${JSON.stringify(contract_type_list)},
          candleInterval      : '${candle_interval || 'FALSE'}',
          shouldRestartOnError: ${should_restart_on_error},
          timeMachineEnabled  : ${should_restart_on_buy_sell},
          fastTickExecutionEnabled: ${fast_tick_execution_enabled},
        });
        ${
            stake_block
                ? `Bot.configureManagedStakeModule('${stake_mode}', ${
                      stake_mode === 'fixed' ? stake_value : 1
                  }, ${stake_mode === 'percentage' ? stake_value : 10});`
                : ''
        }
        Bot.configurePredictionHedge(window.BinaryBotPredictionHedgeConfig);
        ${initialization.trim()}
    };
      BinaryBotPrivateStart = function BinaryBotPrivateStart() {
        BinaryBotPrivateHasCalledTradeOptions = false;
        Bot.highlightBlock('${block.id}');
        ${trade_options_statement.trim()}
      };\n`;
    return code;
};

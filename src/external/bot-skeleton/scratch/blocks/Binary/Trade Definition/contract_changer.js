import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import { excludeOptionFromContextMenu, modifyContextMenu } from '../../../utils';

/* eslint-disable */
const getAllContractTypeOptions = () => {
    const labels_by_value = {};

    Object.values(config().opposites).forEach(contract_group => {
        contract_group.forEach(contract_type => {
            const [value, label] = Object.entries(contract_type)[0];
            labels_by_value[value] = labels_by_value[value] ? `${labels_by_value[value]} / ${label}` : label;
        });
    });

    return Object.entries(labels_by_value)
        .map(([value, label]) => [`${label} (${value})`, value])
        .sort((a, b) => a[0].localeCompare(b[0]));
};

window.Blockly.Blocks.contract_changer = {
    init() {
        this.jsonInit({
            message0: localize('Change contract to: %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'CONTRACT_TYPE_LIST',
                    options: [['', '']],
                },
            ],
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            previousStatement: null,
            nextStatement: null,
            tooltip: localize('This block changes the active contract type during bot execution'),
            category: window.Blockly.Categories.Trade_Definition,
        });
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Contract changer'),
            description: localize(
                'Changes the active contract type during bot execution. The dropdown lists all supported contract types.'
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

        const contract_dropdown = this.getField('CONTRACT_TYPE_LIST');
        const selected_contract = contract_dropdown.getValue();

        const populateContractDropdown = () => {
            const contract_options = [[localize('Both current contracts'), 'both'], ...getAllContractTypeOptions()];

            if (contract_options.length === 0) {
                contract_options.push(...config().NOT_AVAILABLE_DROPDOWN_OPTIONS);
            }

            contract_dropdown?.updateOptions(contract_options, {
                default_value: selected_contract,
                should_pretend_empty: true,
                event_group: event.group,
            });
        };

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            populateContractDropdown();
        } else if (
            event.type === window.Blockly.Events.BLOCK_DRAG &&
            !event.isStart &&
            event.blockId === this.id
        ) {
            if (contract_dropdown.isEmpty()) {
                populateContractDropdown();
            }
        }
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_changer = block => {
    const contract_type = block.getFieldValue('CONTRACT_TYPE_LIST');

    const code = `
        // Contract Changer - Reinitialize with new contract type: ${contract_type}
        if (typeof Bot !== 'undefined') {
            var contractTypes = [];
            if ('${contract_type}' === 'both') {
                contractTypes = window.BinaryBotPrivateOriginalContractTypes || window.BinaryBotPrivateContractTypes || [];
            } else if ('${contract_type}') {
                contractTypes = ['${contract_type}'];
            }

            if (contractTypes.length > 0) {
                window.BinaryBotPrivateContractTypes = contractTypes;
                window.BinaryBotDynamicPurchaseContract = '${contract_type}' === 'both' ? undefined : '${contract_type}';

                Bot.init(Bot.getCurrentToken(), {
                    symbol: (Bot._internal && Bot._internal.options && Bot._internal.options.symbol) || window.BinaryBotPrivateOriginalSymbol,
                    contractTypes: contractTypes,
                    candleInterval: window.BinaryBotPrivateCandleInterval || 'FALSE',
                    shouldRestartOnError: window.BinaryBotPrivateRestartOnError || false,
                    timeMachineEnabled: window.BinaryBotPrivateTimeMachine || false,
                    fastTickExecutionEnabled: window.BinaryBotPrivateFastTickExecutionEnabled || false
                });
            }
        }
    `;

    return code;
};

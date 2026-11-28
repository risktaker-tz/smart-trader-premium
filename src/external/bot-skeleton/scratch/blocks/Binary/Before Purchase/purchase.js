import { localize } from '@deriv-com/translations';
import { getContractTypeOptions } from '../../../shared';
import { excludeOptionFromContextMenu, modifyContextMenu } from '../../../utils';

const DEFAULT_BULK_COUNT = '5';
const MAX_BULK_COUNT = 10;

window.Blockly.Blocks.purchase = {
    init() {
        this.jsonInit(this.definition());

        // Ensure one of this type per statement-stack
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('Purchase {{ contract_type }}', { contract_type: '%1' }),
            message1: localize('Bulk trades: {{ bulk_enabled }}', { bulk_enabled: '%1' }),
            message2: localize('Number of contracts: %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'PURCHASE_LIST',
                    options: [['', '']],
                },
            ],
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'BULK_ENABLED',
                    options: [
                        [localize('Disabled'), 'FALSE'],
                        [localize('Enabled'), 'TRUE'],
                    ],
                },
            ],
            args2: [
                {
                    type: 'input_value',
                    name: 'BULK_COUNT',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'This block purchases contract of a specified type. Enable bulk trades to purchase multiple identical contracts simultaneously.'
            ),
            category: window.Blockly.Categories.Before_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Purchase'),
            description: localize(
                'Use this block to purchase the specific contract you want. You may add multiple Purchase blocks together with conditional blocks to define your purchase conditions. Enable bulk trades to purchase multiple identical contracts simultaneously. This block can only be used within the Purchase conditions block.'
            ),
            key_words: localize('buy, bulk, multiple contracts'),
        };
    },
    onchange(event) {
        if (!this.workspace || window.Blockly.derivWorkspace.isFlyoutVisible || this.workspace.isDragging()) {
            return;
        }

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            this.populatePurchaseList(event);
            this.ensureShadowBlock();
        } else if (event.type === window.Blockly.Events.BLOCK_CHANGE) {
            if (event.name === 'TYPE_LIST' || event.name === 'TRADETYPE_LIST') {
                this.populatePurchaseList(event);
            } else if (event.name === 'NUM') {
                this.validateBulkCount(event);
            }
        } else if (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id) {
            const purchase_type_list = this.getField('PURCHASE_LIST');
            const purchase_options = purchase_type_list.menuGenerator_; // eslint-disable-line

            if (purchase_options[0][0] === '') {
                this.populatePurchaseList(event);
            }
            this.ensureShadowBlock();
        }

        // Also validate on move events (when blocks are connected)
        if (event.type === window.Blockly.Events.BLOCK_MOVE && event.newParentId === this.id) {
            this.validateBulkCount(event);
        }
    },
    validateBulkCount(event) {
        const bulkCountInput = this.getInput('BULK_COUNT');
        if (!bulkCountInput || !bulkCountInput.connection.targetConnection) {
            return;
        }

        const connectedBlock = bulkCountInput.connection.targetBlock();
        if (!connectedBlock) {
            return;
        }

        // Get the value from the connected block
        const numField = connectedBlock.getField('NUM');
        if (numField) {
            const currentValue = parseFloat(numField.getValue());
            if (!isNaN(currentValue) && currentValue > MAX_BULK_COUNT) {
                numField.setValue(String(MAX_BULK_COUNT));
            }
        }
    },
    ensureShadowBlock() {
        // Ensure BULK_COUNT has a shadow block with default value
        const bulkCountInput = this.getInput('BULK_COUNT');
        if (bulkCountInput && !bulkCountInput.connection.targetConnection && this.workspace) {
            const shadowBlock = this.workspace.newBlock('math_number_positive');
            shadowBlock.setShadow(true);
            shadowBlock.setFieldValue(DEFAULT_BULK_COUNT, 'NUM');
            shadowBlock.outputConnection.connect(bulkCountInput.connection);
            shadowBlock.initSvg();
            shadowBlock.render();
        }
    },
    populatePurchaseList(event) {
        const trade_definition_block = this.workspace.getTradeDefinitionBlock();

        if (trade_definition_block) {
            const trade_type_block = trade_definition_block.getChildByType('trade_definition_tradetype');
            const trade_type = trade_type_block.getFieldValue('TRADETYPE_LIST');
            const contract_type_block = trade_definition_block.getChildByType('trade_definition_contracttype');
            const contract_type = contract_type_block.getFieldValue('TYPE_LIST');
            const purchase_type_list = this.getField('PURCHASE_LIST');
            const purchase_type = purchase_type_list.getValue();
            const contract_type_options = getContractTypeOptions(contract_type, trade_type);

            purchase_type_list.updateOptions(contract_type_options, {
                default_value: purchase_type,
                event_group: event.group,
                should_pretend_empty: true,
            });
        }
    },
    customContextMenu(menu) {
        const menu_items = [localize('Enable Block'), localize('Disable Block')];
        excludeOptionFromContextMenu(menu, menu_items);
        modifyContextMenu(menu);
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase = block => {
    const purchaseList = block.getFieldValue('PURCHASE_LIST');
    const bulkEnabled = block.getFieldValue('BULK_ENABLED') === 'TRUE';
    const tradeDefinitionBlock = block.workspace?.getTradeDefinitionBlock?.();
    const tradeOptionsBlock =
        tradeDefinitionBlock?.getChildByType?.('trade_definition_tradeoptions') ||
        tradeDefinitionBlock?.getChildByType?.('trade_definition_tradeoptions_payout');
    const isNormalTrade = (tradeOptionsBlock?.getFieldValue?.('PREDICTION_MODE') || 'normal') === 'normal';
    const purchaseContract =
        `(window.BinaryBotDynamicPurchaseContract || '${purchaseList}' || ` +
        `(window.BinaryBotPrivateContractTypes && window.BinaryBotPrivateContractTypes[0]) || 'CALL')`;

    let purchaseCode;
    let normalPurchaseCode;
    if (bulkEnabled) {
        const bulkCount =
            window.Blockly.JavaScript.javascriptGenerator.valueToCode(
                block,
                'BULK_COUNT',
                window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
            ) || DEFAULT_BULK_COUNT;

        purchaseCode = `Bot.purchaseBulk(BinaryBotSelectedPurchaseContract, Math.min(Math.max(1, Math.floor(${bulkCount})), ${MAX_BULK_COUNT}));`;
        normalPurchaseCode = purchaseCode;
    } else {
        normalPurchaseCode = 'Bot.purchase(BinaryBotSelectedPurchaseContract);';
        purchaseCode = `if (window.BinaryBotDefaultStrategyConfig && window.BinaryBotDefaultStrategyConfig.enabled) {
    Bot.purchaseDefaultStrategyActions(BinaryBotSelectedPurchaseContract);
} else if (window.BinaryBotPurchaseAllConfiguredContracts) {
    Bot.purchaseConfiguredContracts(BinaryBotSelectedPurchaseContract);
} else {
    Bot.purchase(BinaryBotSelectedPurchaseContract);
}`;
    }
    return `var BinaryBotSelectedPurchaseContract = ${purchaseContract};
if (${isNormalTrade}) {
    var BinaryBotNormalEntryTrigger = window.BinaryBotUniversalEntryTrigger || { mode: 'none' };
    if (
        BinaryBotNormalEntryTrigger.mode === 'none' ||
        Bot.isUniversalEntryTrigger(BinaryBotNormalEntryTrigger)
    ) {
        ${normalPurchaseCode}
    } else {
        // Yield to the canonical tick stream while the current trigger is not qualified.
        sleep(window.BinaryBotPrivateFastTickExecutionEnabled ? 0.01 : 0.05);
    }
} else {
var BinaryBotEntryConditionMatched = Bot.isUniversalEntryTrigger(
    window.BinaryBotUniversalEntryTrigger || { mode: 'none' }
);
var BinaryBotSynchronizedEntryMatched = Bot.isSynchronizedEntry(
    window.BinaryBotSynchronizedEntryConfig || { enabled: false },
    BinaryBotSelectedPurchaseContract,
    window.BinaryBotUniversalEntryTrigger || { mode: 'none' },
    BinaryBotEntryConditionMatched
);
if (BinaryBotSynchronizedEntryMatched) {
    ${purchaseCode}
} else if (
    window.BinaryBotUniversalEntryTrigger &&
    window.BinaryBotUniversalEntryTrigger.autoMarketMonitor
) {
    // Yield while the parallel market workers are waiting for a confirmed
    // candidate. Without this pause the before-purchase loop can starve the
    // WebSocket messages that feed those workers.
    sleep(window.BinaryBotPrivateFastTickExecutionEnabled ? 0.01 : 0.05);
} else if (
    window.BinaryBotSynchronizedEntryConfig &&
    window.BinaryBotSynchronizedEntryConfig.enabled &&
    typeof Bot.isCandleOpenWaitingForEntry === 'function' &&
    Bot.isCandleOpenWaitingForEntry()
) {
    sleep(window.BinaryBotPrivateFastTickExecutionEnabled ? 0.01 : 1);
}
}\n`;
};

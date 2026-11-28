import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const numberCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const CANDLE_TIMEFRAME_OPTIONS = [
    [localize('Use default candle interval'), 'DEFAULT'],
    [localize('1 minute'), '60'],
    [localize('2 minutes'), '120'],
    [localize('3 minutes'), '180'],
    [localize('5 minutes'), '300'],
    [localize('10 minutes'), '600'],
    [localize('15 minutes'), '900'],
    [localize('20 minutes'), '1200'],
    [localize('30 minutes'), '1800'],
    [localize('45 minutes'), '2700'],
    [localize('1 hour'), '3600'],
    [localize('2 hours'), '7200'],
    [localize('3 hours'), '10800'],
    [localize('4 hours'), '14400'],
    [localize('6 hours'), '21600'],
    [localize('10 hours'), '36000'],
    [localize('12 hours'), '43200'],
    [localize('18 hours'), '64800'],
    [localize('1 day'), '86400'],
    [localize('1 week'), '604800'],
    [localize('1 month'), '2592000'],
    [localize('1 year'), '31536000'],
    [localize('Custom seconds'), 'CUSTOM'],
];

window.Blockly.Blocks.purchase_candle_open_rise_fall = {
    init() {
        this.jsonInit(this.definition());
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('At every new candle open buy %1'),
            message1: localize('timeframe %1 seconds %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'DIRECTION',
                    options: [
                        [localize('Rise'), 'CALL'],
                        [localize('Fall'), 'PUT'],
                    ],
                },
            ],
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME_MODE',
                    options: CANDLE_TIMEFRAME_OPTIONS,
                },
                {
                    type: 'input_value',
                    name: 'CUSTOM_INTERVAL',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Waits for the first live tick of a new candle and then buys the selected Rise/Fall contract once for that candle.'
            ),
            category: window.Blockly.Categories.Before_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Candle open Rise/Fall entry'),
            description: localize(
                'Buys Rise or Fall once at the start of each new candle. It can follow the default candle interval, use a preset timeframe, or use custom seconds.'
            ),
            key_words: localize('candle open, new candle, rise, fall, timed entry, timeframe, seconds'),
        };
    },
    onchange(event) {
        if (!this.workspace || window.Blockly.derivWorkspace.isFlyoutVisible || this.workspace.isDragging()) {
            return;
        }

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            this.ensureShadowBlock();
        } else if (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id) {
            this.ensureShadowBlock();
        }
    },
    ensureShadowBlock() {
        const input = this.getInput('CUSTOM_INTERVAL');
        if (input && !input.connection.targetConnection && this.workspace) {
            const shadowBlock = this.workspace.newBlock('math_number');
            shadowBlock.setShadow(true);
            shadowBlock.setFieldValue('60', 'NUM');
            shadowBlock.outputConnection.connect(input.connection);
            shadowBlock.initSvg();
            shadowBlock.render();
        }
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_candle_open_rise_fall = block => {
    const direction = block.getFieldValue('DIRECTION') || 'CALL';
    const mode = block.getFieldValue('TIMEFRAME_MODE') || 'DEFAULT';
    const customInterval = numberCode(block, 'CUSTOM_INTERVAL', '60');

    return `
var candleOpenDirection = window.BinaryBotDynamicPurchaseContract || '${direction}';
if (Bot.isCandleOpenEntry({
    direction: candleOpenDirection,
    mode: '${mode}',
    customInterval: ${customInterval},
    blockId: '${block.id}'
})) {
    if (Bot.isMultiMarketSynchronizedEntryEnabled()) {
        Bot.purchaseMultiMarketSynchronizedEntry(candleOpenDirection);
    } else if (window.BinaryBotPurchaseAllConfiguredContracts) {
        Bot.purchaseConfiguredContracts(candleOpenDirection);
    } else {
        Bot.purchase(candleOpenDirection);
    }
} else if (
    typeof Bot.isCandleOpenWaitingForEntry === 'function' &&
    Bot.isCandleOpenWaitingForEntry()
) {
    sleep(window.BinaryBotPrivateFastTickExecutionEnabled ? 0.01 : 1);
}
`;
};

window.Blockly.Blocks.purchase_strict_candle_open_rise_fall = {
    init() {
        this.jsonInit(this.definition());
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('At next candle open buy %1'),
            message1: localize('timeframe %1 seconds %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'DIRECTION',
                    options: [
                        [localize('Rise'), 'CALL'],
                        [localize('Fall'), 'PUT'],
                        [localize('Auto'), 'AUTO'],
                    ],
                },
            ],
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME_MODE',
                    options: CANDLE_TIMEFRAME_OPTIONS,
                },
                {
                    type: 'input_value',
                    name: 'CUSTOM_INTERVAL',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Waits safely for the next candle open before buying the selected Rise/Fall contract. Auto currently uses Rise until intelligent direction is added.'
            ),
            category: window.Blockly.Categories.Before_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Strict candle open Rise/Fall entry'),
            description: localize(
                'Buys Rise or Fall only at the next candle open. If the bot starts while a candle is already open, it waits for the next one.'
            ),
            key_words: localize('strict candle open, next candle, rise, fall, auto, timed entry, timeframe'),
        };
    },
    onchange(event) {
        if (!this.workspace || window.Blockly.derivWorkspace.isFlyoutVisible || this.workspace.isDragging()) {
            return;
        }

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            this.ensureShadowBlock();
        } else if (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id) {
            this.ensureShadowBlock();
        }
    },
    ensureShadowBlock() {
        const input = this.getInput('CUSTOM_INTERVAL');
        if (input && !input.connection.targetConnection && this.workspace) {
            const shadowBlock = this.workspace.newBlock('math_number');
            shadowBlock.setShadow(true);
            shadowBlock.setFieldValue('900', 'NUM');
            shadowBlock.outputConnection.connect(input.connection);
            shadowBlock.initSvg();
            shadowBlock.render();
        }
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_strict_candle_open_rise_fall = block => {
    const direction = block.getFieldValue('DIRECTION') || 'CALL';
    const mode = block.getFieldValue('TIMEFRAME_MODE') || '900';
    const customInterval = numberCode(block, 'CUSTOM_INTERVAL', '900');

    return `
if (Bot.isStrictCandleOpenEntry({
    direction: '${direction}',
    mode: '${mode}',
    customInterval: ${customInterval},
    blockId: '${block.id}'
})) {
    Bot.purchase(Bot.getStrictCandleOpenResolvedDirection('${direction}'));
} else if (
    typeof Bot.isCandleOpenWaitingForEntry === 'function' &&
    Bot.isCandleOpenWaitingForEntry()
) {
    sleep(window.BinaryBotPrivateFastTickExecutionEnabled ? 0.01 : 1);
}
`;
};

window.Blockly.Blocks.purchase_persistent_candle_open_rise_fall = {
    init() {
        this.jsonInit(this.definition());
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('Persistent candle open buy %1'),
            message1: localize('timeframe %1 seconds %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'DIRECTION',
                    options: [
                        [localize('Rise'), 'CALL'],
                        [localize('Fall'), 'PUT'],
                        [localize('Auto'), 'AUTO'],
                    ],
                },
            ],
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME_MODE',
                    options: CANDLE_TIMEFRAME_OPTIONS,
                },
                {
                    type: 'input_value',
                    name: 'CUSTOM_INTERVAL',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Keeps monitoring until a fresh candle opens, then buys the selected Rise/Fall contract. Auto currently uses Rise until intelligent direction is added.'
            ),
            category: window.Blockly.Categories.Before_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Persistent candle open Rise/Fall entry'),
            description: localize(
                'A durable candle-open Rise/Fall entry block. It waits through active candles without market scanning and only enters at a fresh candle open.'
            ),
            key_words: localize('persistent candle open, durable wait, rise, fall, auto, timeframe'),
        };
    },
    onchange(event) {
        if (!this.workspace || window.Blockly.derivWorkspace.isFlyoutVisible || this.workspace.isDragging()) {
            return;
        }

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            this.ensureShadowBlock();
        } else if (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id) {
            this.ensureShadowBlock();
        }
    },
    ensureShadowBlock() {
        const input = this.getInput('CUSTOM_INTERVAL');
        if (input && !input.connection.targetConnection && this.workspace) {
            const shadowBlock = this.workspace.newBlock('math_number');
            shadowBlock.setShadow(true);
            shadowBlock.setFieldValue('900', 'NUM');
            shadowBlock.outputConnection.connect(input.connection);
            shadowBlock.initSvg();
            shadowBlock.render();
        }
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_persistent_candle_open_rise_fall = block => {
    const direction = block.getFieldValue('DIRECTION') || 'CALL';
    const mode = block.getFieldValue('TIMEFRAME_MODE') || '900';
    const customInterval = numberCode(block, 'CUSTOM_INTERVAL', '900');

    return `
if (Bot.isPersistentCandleOpenEntry({
    direction: '${direction}',
    mode: '${mode}',
    customInterval: ${customInterval},
    blockId: '${block.id}'
})) {
    var resolvedDirection = Bot.getPersistentCandleOpenResolvedDirection('${direction}');
    if (Bot.isMultiMarketSynchronizedEntryEnabled()) {
        Bot.purchaseMultiMarketSynchronizedEntry(resolvedDirection);
    } else if (window.BinaryBotPurchaseAllConfiguredContracts) {
        Bot.purchaseConfiguredContracts(resolvedDirection);
    } else {
        Bot.purchase(resolvedDirection);
    }
} else if (
    typeof Bot.isCandleOpenWaitingForEntry === 'function' &&
    Bot.isCandleOpenWaitingForEntry()
) {
    sleep(window.BinaryBotPrivateFastTickExecutionEnabled ? 0.05 : 1);
}
`;
};

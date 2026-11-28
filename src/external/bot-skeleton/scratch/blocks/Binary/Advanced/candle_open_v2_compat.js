import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const colours = {
    colour: window.Blockly.Colours.Special2.colour,
    colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
};

const scannerColours = {
    colour: window.Blockly.Colours.Special1.colour,
    colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
};

const groupOptions = [
    [localize('Continuous Indices'), 'continuous_indices'],
    [localize('Daily Reset Indices'), 'daily_reset_indices'],
    [localize('Jump Indices'), 'jump_indices'],
    [localize('Step Indices'), 'step_indices'],
];

const timeframeOptions = [
    [localize('Use default candle interval'), 'default'],
    [localize('1 second'), '1'],
    [localize('5 seconds'), '5'],
    [localize('10 seconds'), '10'],
    [localize('15 seconds'), '15'],
    [localize('30 seconds'), '30'],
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
    [localize('Custom seconds'), 'custom'],
];

const numberCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

window.Blockly.Blocks.advanced_bollinger_side_filter = {
    init() {
        this.jsonInit({
            message0: localize('Bollinger side filter %1 mode %2'),
            message1: localize('period %1 deviation %2 shift %3'),
            message2: localize('apply to %1 timeframe %2 custom seconds %3'),
            message3: localize('top-down alignment filter %1'),
            args0: [
                { type: 'field_checkbox', name: 'ENABLED', checked: true },
                {
                    type: 'field_dropdown',
                    name: 'MODE',
                    options: [
                        [localize('auto side'), 'auto'],
                        [localize('Rise only'), 'rise'],
                        [localize('Fall only'), 'fall'],
                    ],
                },
            ],
            args1: [
                { type: 'input_value', name: 'PERIOD', check: 'Number' },
                { type: 'input_value', name: 'DEVIATION', check: 'Number' },
                { type: 'input_value', name: 'SHIFT', check: 'Number' },
            ],
            args2: [
                {
                    type: 'field_dropdown',
                    name: 'APPLY_TO',
                    options: [
                        [localize('close'), 'close'],
                        [localize('open'), 'open'],
                        [localize('high'), 'high'],
                        [localize('low'), 'low'],
                    ],
                },
                { type: 'field_dropdown', name: 'TIMEFRAME', options: timeframeOptions },
                { type: 'input_value', name: 'CUSTOM_SECONDS', check: 'Number' },
            ],
            args3: [{ type: 'field_checkbox', name: 'TOP_DOWN_ENABLED', checked: false }],
            previousStatement: null,
            nextStatement: null,
            ...scannerColours,
            tooltip: localize('Stores the Bollinger breakout settings used by advanced candle-open market filters.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Bollinger side filter'),
            description: localize('Configures Rise/Fall direction filtering from confirmed Bollinger breakouts.'),
            key_words: localize('bollinger, side filter, rise, fall, candle open, multi market'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_bollinger_side_filter = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    const topDownEnabled = block.getFieldValue('TOP_DOWN_ENABLED') === 'TRUE';
    const mode = block.getFieldValue('MODE') || 'auto';
    const applyTo = block.getFieldValue('APPLY_TO') || 'close';
    const timeframe = block.getFieldValue('TIMEFRAME') || 'default';
    const period = numberCode(block, 'PERIOD', '10');
    const deviation = numberCode(block, 'DEVIATION', '0.9');
    const shift = numberCode(block, 'SHIFT', '0');
    const customSeconds = numberCode(block, 'CUSTOM_SECONDS', '60');

    return `Bot.configureBollingerSideFilter({
    enabled: ${enabled},
    topDownEnabled: ${topDownEnabled},
    mode: '${mode}',
    applyTo: '${applyTo}',
    timeframe: '${timeframe}',
    customSeconds: Number(${customSeconds} || 60),
    period: Number(${period} || 10),
    deviation: Number(${deviation} || 0.9),
    shift: Number(${shift} || 0)
});\n`;
};

const addGroupInput = (block, index) => {
    block
        .appendDummyInput(`GROUP_ROW${index}`)
        .appendField(index === 0 ? localize('market groups') : localize('and'))
        .appendField(new window.Blockly.FieldCheckbox('TRUE'), `GROUP_ENABLED${index}`)
        .appendField(new window.Blockly.FieldDropdown(groupOptions), `GROUP${index}`);
};

const addMarketGroupRow = (block, maxRows) => {
    const nextIndex = block.itemCount_ || 0;

    if (nextIndex >= maxRows) {
        return;
    }

    addGroupInput(block, nextIndex);
    block.itemCount_ = nextIndex + 1;
    block.moveInputBefore?.(`GROUP_ROW${nextIndex}`, 'MARKET_COUNT');
    block.render?.();
};

const removeMarketGroupRow = block => {
    const nextCount = Math.max(1, (block.itemCount_ || 1) - 1);

    if (nextCount === block.itemCount_) {
        return;
    }

    block.removeInput(`GROUP_ROW${block.itemCount_ - 1}`, true);
    block.itemCount_ = nextCount;
    block.render?.();
};

const marketGroupContextMenuItems = (block, maxRows) => [
    {
        text: localize('Add market group'),
        enabled: (block.itemCount_ || 0) < maxRows,
        callback: () => addMarketGroupRow(block, maxRows),
    },
    {
        text: localize('Remove market group'),
        enabled: (block.itemCount_ || 0) > 1,
        callback: () => removeMarketGroupRow(block),
    },
];

window.Blockly.Blocks.advanced_multi_market_synchronized_entry = {
    init() {
        this.itemCount_ = 4;
        this.appendDummyInput('HEADER')
            .appendField(localize('Multi-market synchronized entry'))
            .appendField(new window.Blockly.FieldCheckbox('TRUE'), 'ENABLED');
        this.appendDummyInput('FILTER')
            .appendField(localize('use Bollinger side filter'))
            .appendField(new window.Blockly.FieldCheckbox('TRUE'), 'BOLLINGER_FILTER_ENABLED');
        for (let index = 0; index < this.itemCount_; index++) {
            addGroupInput(this, index);
        }
        this.appendValueInput('MARKET_COUNT').setCheck('Number').appendField(localize('market trades'));
        this.setPreviousStatement(true);
        this.setNextStatement(true);
        this.setColour(scannerColours.colour);
        this.setTooltip(
            localize(
                'Enables synchronized advanced entries across selected market groups. It preserves the XML structure used by Candle Open Rise/Fall Multi-Market V2.'
            )
        );
        this.setInputsInline(false);
    },
    mutationToDom() {
        const container = document.createElement('mutation');
        container.setAttribute('items', this.itemCount_);
        return container;
    },
    domToMutation(xmlElement) {
        const count = Math.max(1, Math.min(20, Number(xmlElement.getAttribute('items')) || 4));
        for (let index = 0; index < this.itemCount_; index++) {
            this.removeInput(`GROUP_ROW${index}`, true);
        }
        this.itemCount_ = count;
        for (let index = 0; index < this.itemCount_; index++) {
            addGroupInput(this, index);
        }
    },
    meta() {
        return {
            display_name: localize('Multi-market synchronized entry'),
            description: localize(
                'Configures candle-open bots to execute synchronized entries from selected Rise/Fall compatible market groups.'
            ),
            key_words: localize('multi market, synchronized entry, candle open, market groups, rise fall'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu, marketGroupContextMenuItems(this, 20));
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_multi_market_synchronized_entry = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    const bollingerFilterEnabled = block.getFieldValue('BOLLINGER_FILTER_ENABLED') === 'TRUE';
    const marketCount = numberCode(block, 'MARKET_COUNT', '2');
    const groups = [];

    for (let index = 0; index < (block.itemCount_ || 4); index++) {
        groups.push({
            enabled: block.getFieldValue(`GROUP_ENABLED${index}`) === 'TRUE',
            group: block.getFieldValue(`GROUP${index}`) || 'continuous_indices',
        });
    }

    return `Bot.configureMultiMarketSynchronizedEntry({
    enabled: ${enabled},
    bollingerFilterEnabled: ${bollingerFilterEnabled},
    groups: ${JSON.stringify(groups)},
    marketCount: Math.max(1, Math.min(20, Number(${marketCount} || 2))),
    maxMarketCount: 20
});
window.BinaryBotPurchaseAllConfiguredContracts = ${enabled};\n`;
};

window.Blockly.Blocks.advanced_multi_market_synchronized_entry_pro = {
    init() {
        this.itemCount_ = 4;
        this.appendDummyInput('HEADER')
            .appendField(localize('Pro multi-market synchronized entry'))
            .appendField(new window.Blockly.FieldCheckbox('TRUE'), 'ENABLED');
        this.appendDummyInput('FILTER')
            .appendField(localize('use market quality filter'))
            .appendField(new window.Blockly.FieldCheckbox('TRUE'), 'BOLLINGER_FILTER_ENABLED');
        for (let index = 0; index < this.itemCount_; index++) {
            addGroupInput(this, index);
        }
        this.appendValueInput('MARKET_COUNT').setCheck('Number').appendField(localize('market trades'));
        this.setPreviousStatement(true);
        this.setNextStatement(true);
        this.setColour(scannerColours.colour);
        this.setTooltip(
            localize(
                'Enables synchronized entries across selected market groups with support for up to 30 simultaneous market positions.'
            )
        );
        this.setInputsInline(false);
    },
    mutationToDom() {
        const container = document.createElement('mutation');
        container.setAttribute('items', this.itemCount_);
        return container;
    },
    domToMutation(xmlElement) {
        const count = Math.max(1, Math.min(30, Number(xmlElement.getAttribute('items')) || 4));
        for (let index = 0; index < this.itemCount_; index++) {
            this.removeInput(`GROUP_ROW${index}`, true);
        }
        this.itemCount_ = count;
        for (let index = 0; index < this.itemCount_; index++) {
            addGroupInput(this, index);
        }
    },
    meta() {
        return {
            display_name: localize('Pro multi-market synchronized entry'),
            description: localize(
                'Configures synchronized entries from selected market groups with a 1 to 30 market trade range.'
            ),
            key_words: localize('pro multi market, synchronized entry, candle open, market groups, rise fall'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu, marketGroupContextMenuItems(this, 30));
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_multi_market_synchronized_entry_pro = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    const bollingerFilterEnabled = block.getFieldValue('BOLLINGER_FILTER_ENABLED') === 'TRUE';
    const marketCount = numberCode(block, 'MARKET_COUNT', '2');
    const groups = [];

    for (let index = 0; index < (block.itemCount_ || 4); index++) {
        groups.push({
            enabled: block.getFieldValue(`GROUP_ENABLED${index}`) === 'TRUE',
            group: block.getFieldValue(`GROUP${index}`) || 'continuous_indices',
        });
    }

    return `Bot.configureMultiMarketSynchronizedEntry({
    enabled: ${enabled},
    bollingerFilterEnabled: ${bollingerFilterEnabled},
    groups: ${JSON.stringify(groups)},
    marketCount: Math.max(1, Math.min(30, Number(${marketCount} || 2))),
    maxMarketCount: 30
});
window.BinaryBotPurchaseAllConfiguredContracts = ${enabled};\n`;
};

window.Blockly.Blocks.advanced_scanner_locked_execution = {
    init() {
        this.jsonInit({
            message0: localize('Scanner locked execution %1'),
            message1: localize('market trades %1'),
            message2: localize('scanner handoff key %1'),
            args0: [{ type: 'field_checkbox', name: 'ENABLED', checked: true }],
            args1: [{ type: 'input_value', name: 'MARKET_COUNT', check: 'Number' }],
            args2: [
                {
                    type: 'field_input',
                    name: 'SOURCE_KEY',
                    text: 'smart-traders-candle-master-scanner',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            ...scannerColours,
            tooltip: localize(
                'Executes only the markets and direction already locked by an Analysis Tool scanner. It does not scan or rank markets inside the XML.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Scanner locked execution'),
            description: localize(
                'Lightweight execution handoff block. Scanner handles market filtering; the XML only executes the locked markets.'
            ),
            key_words: localize('scanner handoff, locked execution, analysis tool, multi market, candle master'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scanner_locked_execution = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    const marketCount = numberCode(block, 'MARKET_COUNT', '2');
    const sourceKey = String(block.getFieldValue('SOURCE_KEY') || 'smart-traders-candle-master-scanner').replace(
        /\\/g,
        '\\\\'
    ).replace(/'/g, "\\'");

    return `Bot.configureScannerLockedExecution({
    enabled: ${enabled},
    sourceKey: '${sourceKey}',
    marketCount: Math.max(1, Number(${marketCount} || 2)),
    maxMarketCount: 200
});
window.BinaryBotPurchaseAllConfiguredContracts = ${enabled};\n`;
};

window.Blockly.Blocks.advanced_independent_position_recovery = {
    init() {
        this.jsonInit({
            message0: localize('Independent position recovery %1'),
            message1: localize('base stake %1 martingale factor %2'),
            message2: localize('profit cycles %1'),
            args0: [{ type: 'field_checkbox', name: 'ENABLED', checked: true }],
            args1: [
                { type: 'input_value', name: 'BASE_STAKE', check: 'Number' },
                { type: 'input_value', name: 'FACTOR', check: 'Number' },
            ],
            args2: [{ type: 'input_value', name: 'CYCLE_TARGET', check: 'Number' }],
            previousStatement: null,
            nextStatement: null,
            ...colours,
            tooltip: localize(
                'Applies independent martingale recovery per configured position leg. Winning legs reset without changing losing-leg progression.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Independent position recovery'),
            description: localize(
                'Compatibility recovery block for Candle Open Rise/Fall Multi-Market V2. It maps to the existing independent hedge-leg recovery engine.'
            ),
            key_words: localize('position recovery, martingale, independent legs, multi market, candle open'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_independent_position_recovery = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    const baseStake = numberCode(block, 'BASE_STAKE', 'Bot.getManagedStake()');
    const factor = numberCode(block, 'FACTOR', '2');
    const cycleTarget = numberCode(block, 'CYCLE_TARGET', '1');

    return `Bot.configureIndependentPositionRecovery({
    enabled: ${enabled},
    baseStake: Number(${baseStake} || Bot.getManagedStake()),
    factor: Number(${factor} || 2),
    cycleTarget: Math.max(1, Number(${cycleTarget} || 1))
});\n`;
};

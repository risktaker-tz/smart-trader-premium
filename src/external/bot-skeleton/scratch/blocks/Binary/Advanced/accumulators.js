import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const numberCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const valueCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const makeAccumulatorMeta =
    (displayName, description, keyWords = '') =>
    () => ({
        display_name: localize(displayName),
        description: localize(description),
        key_words: localize(keyWords),
    });

const accumulatorColours = {
    colour: window.Blockly.Colours.Special2.colour,
    colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
};

const growthRateOptions = [
    [localize('1%'), '1'],
    [localize('2%'), '2'],
    [localize('3%'), '3'],
    [localize('4%'), '4'],
    [localize('5%'), '5'],
];

window.Blockly.Blocks.accumulator_growth_rate = {
    init() {
        this.jsonInit({
            message0: localize('accumulator growth rate %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'GROWTH_RATE',
                    options: growthRateOptions,
                },
            ],
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Returns an accumulator growth rate from 1% to 5% for proposal and barrier logic.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Accumulator growth rate',
        'Round value block for selecting accumulator growth rate from 1% to 5%.',
        'accumulator, growth, rate, barrier'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_growth_rate = block => [
    `Number(${block.getFieldValue('GROWTH_RATE') || '1'})`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_prepare_live_range = {
    init() {
        this.jsonInit({
            message0: localize('prepare accumulator live range growth %1 stake %2'),
            args0: [
                { type: 'input_value', name: 'GROWTH_RATE', check: 'Number' },
                { type: 'input_value', name: 'STAKE', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            ...accumulatorColours,
            tooltip: localize('Requests Deriv accumulator proposal details for the active market so barriers can adapt to the selected growth rate.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Prepare accumulator live range',
        'Refreshes accumulator proposal/range data from the active market using the chosen growth rate and stake.',
        'accumulator, range, barrier, live, proposal'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { GROWTH_RATE: null, STAKE: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_prepare_live_range = block =>
    `Bot.prepareAccumulatorLiveRange({ growthRate: ${numberCode(block, 'GROWTH_RATE', '1')}, stake: ${numberCode(
        block,
        'STAKE',
        'Bot.getManagedStake ? Bot.getManagedStake() : 1'
    )} });\n`;

window.Blockly.Blocks.accumulator_current_tick_count = {
    init() {
        this.jsonInit({
            message0: localize('current accumulator tick count'),
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Returns the current open accumulator tick count when Deriv has streamed it.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Current accumulator tick count',
        'Reads the live tick count of the current accumulator contract.',
        'accumulator, ticks, count, current'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_current_tick_count = () => [
    'Bot.getAccumulatorCurrentTickCount()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_last_history_tick_count = {
    init() {
        this.jsonInit({
            message0: localize('last completed accumulator tick count'),
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Returns the tick count from the latest completed accumulator contract history.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Last completed accumulator tick count',
        'Reads the latest completed accumulator history tick count for entry-pattern checks.',
        'accumulator, history, last, tick count, breakout'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_last_history_tick_count = () => [
    'Bot.getAccumulatorLastHistoryTickCount()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_live_profit = {
    init() {
        this.jsonInit({
            message0: localize('current accumulator live profit'),
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Returns the current live profit/loss of the open accumulator contract.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Current accumulator live profit',
        'Reads the current live profit of the open accumulator contract for recovery close logic.',
        'accumulator, live, profit, recovery, break even'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_live_profit = () => [
    'Bot.getAccumulatorLiveProfit()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_last_profit = {
    init() {
        this.jsonInit({
            message0: localize('last accumulator profit/loss'),
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Returns the profit or loss from the latest closed accumulator contract.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Last accumulator profit/loss',
        'Reads the latest accumulator result amount for recovery, break-even, take-profit, and stop-loss logic.',
        'accumulator, profit, loss, recovery'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_last_profit = () => [
    'Bot.getAccumulatorLastProfit()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_last_market_stat_is = {
    init() {
        this.jsonInit({
            message0: localize('if latest accumulator market tick count is %1 using history %2'),
            args0: [
                { type: 'input_value', name: 'COUNT_VALUE', check: 'Number' },
                { type: 'input_value', name: 'HISTORY_COUNT', check: 'Number' },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Refreshes Deriv accumulator stats and checks whether the latest market tick-count history value matches the selected value.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'If latest accumulator market tick count is',
        'Entry condition block for accumulator stats such as latest tick-count breakout equals 0.',
        'accumulator, market stats, ticks stayed in, breakout, zero'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { COUNT_VALUE: null, HISTORY_COUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_last_market_stat_is = block => [
    `Bot.isAccumulatorLastMarketStat(${numberCode(block, 'COUNT_VALUE', '0')}, ${numberCode(
        block,
        'HISTORY_COUNT',
        '20'
    )})`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_tick_history_chain = {
    init() {
        this.jsonInit({
            message0: localize('accumulator tick history chain last %1'),
            args0: [{ type: 'input_value', name: 'COUNT', check: 'Number' }],
            output: 'String',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Shows completed accumulator tick counts plus the ongoing live count in a compact chain.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Accumulator tick history chain',
        'Returns the previous accumulator tick-count batches and the ongoing live count as a chain.',
        'accumulator, history, ticks, chain'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { COUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_tick_history_chain = block => [
    `Bot.getAccumulatorTickHistoryChain(${numberCode(block, 'COUNT', '10')})`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_notify_tick_history_chain = {
    init() {
        this.jsonInit({
            message0: localize('notify accumulator chain title %1 last %2'),
            args0: [
                { type: 'input_value', name: 'TITLE', check: 'String' },
                { type: 'input_value', name: 'COUNT', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            ...accumulatorColours,
            tooltip: localize('Writes a professional journal notification with the accumulator tick-count chain.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Notify accumulator tick chain',
        'Posts accumulator history/current tick counts into the journal. The title can be replaced by text or variables.',
        'accumulator, notify, journal, history, ticks'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { COUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_notify_tick_history_chain = block =>
    `Bot.notifyAccumulatorTickHistory(${valueCode(
        block,
        'TITLE',
        "'Accumulator tick history'"
    )}, ${numberCode(block, 'COUNT', '10')}, '${block.id}');\n`;

window.Blockly.Blocks.accumulator_survived_at_least_ticks = {
    init() {
        this.jsonInit({
            message0: localize('accumulator survived at least %1 ticks'),
            args0: [{ type: 'input_value', name: 'COUNT', check: 'Number' }],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Use inside if blocks to check whether the open accumulator has survived the requested ticks.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'If accumulator survived ticks',
        'Boolean condition that becomes true when the accumulator tick count reaches the selected value.',
        'accumulator, if, survived, ticks'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { COUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_survived_at_least_ticks = block => [
    `Bot.isAccumulatorSurvivedAtLeastTicks(${numberCode(block, 'COUNT', '20')})`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_sell_at_ticks = {
    init() {
        this.jsonInit({
            message0: localize('sell accumulator at target %1 ticks'),
            args0: [{ type: 'input_value', name: 'COUNT', check: 'Number' }],
            previousStatement: null,
            nextStatement: null,
            ...accumulatorColours,
            tooltip: localize('Closes the open accumulator when the current tick count reaches the editable selected target.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Sell accumulator at ticks',
        'Take-profit-in-ticks helper that sells the open accumulator once it reaches the selected tick count.',
        'accumulator, sell, close, take profit, ticks'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { COUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_sell_at_ticks = block =>
    `Bot.sellAccumulatorAtTicks(${numberCode(block, 'COUNT', '20')});\n`;

window.Blockly.Blocks.accumulator_sell_at_profit = {
    init() {
        this.jsonInit({
            message0: localize('sell accumulator at live profit %1'),
            args0: [{ type: 'input_value', name: 'TARGET_PROFIT', check: 'Number' }],
            previousStatement: null,
            nextStatement: null,
            ...accumulatorColours,
            tooltip: localize('Closes the open accumulator when live profit reaches the editable target amount.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'Sell accumulator at live profit',
        'Break-even/recovery helper that sells the open accumulator once live profit reaches a target amount.',
        'accumulator, sell, profit, break even, recovery'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { TARGET_PROFIT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_sell_at_profit = block =>
    `Bot.sellAccumulatorAtProfit(${numberCode(block, 'TARGET_PROFIT', '1')});\n`;

window.Blockly.Blocks.accumulator_knocked_out = {
    init() {
        this.jsonInit({
            message0: localize('accumulator knocked out'),
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Use inside if blocks to detect the last accumulator knockout/loss event.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'If accumulator knocked out',
        'Boolean condition for detecting whether the latest accumulator closed by knockout/loss.',
        'accumulator, knockout, loss, if'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_knocked_out = () => [
    'Bot.isAccumulatorKnockedOut()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.accumulator_closed_result_is = {
    init() {
        this.jsonInit({
            message0: localize('accumulator closed result is %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'RESULT',
                    options: [
                        [localize('profit'), 'profit'],
                        [localize('loss'), 'loss'],
                        [localize('break even'), 'breakeven'],
                    ],
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...accumulatorColours,
            tooltip: localize('Use inside if blocks to check the last accumulator result.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeAccumulatorMeta(
        'If accumulator result',
        'Boolean condition for checking whether the latest accumulator closed in profit, loss, or break even.',
        'accumulator, result, profit, loss'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.accumulator_closed_result_is = block => [
    `Bot.isAccumulatorClosedResult('${block.getFieldValue('RESULT') || 'profit'}')`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

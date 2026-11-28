import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const variableName = (block, fieldName) =>
    window.Blockly.JavaScript.variableDB_.getName(
        block.getFieldValue(fieldName),
        window.Blockly.Variables.CATEGORY_NAME
    );

const hedgeResultOptions = [
    [localize('win'), 'win'],
    [localize('loss'), 'loss'],
    [localize('break-even'), 'break_even'],
];

const afterPurchaseOnly = {
    onchange(event) {
        if (!this.workspace || window.Blockly.derivWorkspace.isFlyoutVisible || this.workspace.isDragging()) {
            return;
        }

        if (
            event.type === window.Blockly.Events.BLOCK_CREATE ||
            (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart)
        ) {
            const top_parent = this.getTopParent();

            if (top_parent) {
                const is_illegal_root_block = top_parent.isMainBlock() && top_parent.type !== 'after_purchase';

                if (is_illegal_root_block) {
                    this.setDisabled(true);
                }
            }
        }
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.Blocks.hedge_result_is = {
    init() {
        this.jsonInit({
            message0: localize('Hedge result is %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'HEDGE_RESULT',
                    options: hedgeResultOptions,
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('True when the completed hedge pair combined result matches the selected value.'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge result is'),
            description: localize('Checks the combined result of the latest completed hedge pair.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    ...afterPurchaseOnly,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_result_is = block => {
    const result = block.getFieldValue('HEDGE_RESULT');
    return [`Bot.isHedgeResult('${result}')`, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

window.Blockly.Blocks.hedge_profit_loss = {
    init() {
        this.jsonInit({
            message0: localize('Hedge profit/loss'),
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the combined profit/loss of the latest completed hedge pair.'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge profit/loss'),
            description: localize('Returns UNDER leg profit/loss plus OVER leg profit/loss.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    ...afterPurchaseOnly,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_profit_loss = () => [
    'Bot.getHedgeProfit()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

const hedgeLegOptions = [
    [localize('Rise'), 'rise'],
    [localize('Fall'), 'fall'],
    [localize('Even'), 'even'],
    [localize('Odd'), 'odd'],
    [localize('Under'), 'under'],
    [localize('Over'), 'over'],
];

window.Blockly.Blocks.hedge_leg_result_is = {
    init() {
        this.jsonInit({
            message0: localize('Hedge leg %1 result is %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'HEDGE_LEG',
                    options: hedgeLegOptions,
                },
                {
                    type: 'field_dropdown',
                    name: 'HEDGE_RESULT',
                    options: hedgeResultOptions,
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('True when the selected hedge leg result matches the selected value.'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge leg result is'),
            description: localize('Checks Rise or Fall leg independently after a completed hedge pair.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    ...afterPurchaseOnly,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_leg_result_is = block => {
    const leg = block.getFieldValue('HEDGE_LEG') || 'rise';
    const result = block.getFieldValue('HEDGE_RESULT') || 'win';
    return [`Bot.isHedgeLegResult('${leg}', '${result}')`, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

window.Blockly.Blocks.hedge_leg_profit_loss = {
    init() {
        this.jsonInit({
            message0: localize('Hedge leg %1 profit/loss'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'HEDGE_LEG',
                    options: hedgeLegOptions,
                },
            ],
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the profit/loss of the selected Rise or Fall hedge leg.'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge leg profit/loss'),
            description: localize('Returns one side of a completed independent hedge pair.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    ...afterPurchaseOnly,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_leg_profit_loss = block => {
    const leg = block.getFieldValue('HEDGE_LEG') || 'rise';
    return [`Bot.getHedgeLegProfit('${leg}')`, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

window.Blockly.Blocks.hedge_completed = {
    init() {
        this.jsonInit({
            message0: localize('Hedge completed'),
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('True only after both hedge legs have closed.'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge completed'),
            description: localize('Checks whether the latest hedge pair completed both legs.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    ...afterPurchaseOnly,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_completed = () => [
    'Bot.isHedgeCompleted()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_partially_placed = {
    init() {
        this.jsonInit({
            message0: localize('Hedge partially placed'),
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('True if only one hedge leg was bought successfully.'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge partially placed'),
            description: localize('Use this to stop or alert when one side of a hedge fails.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    ...afterPurchaseOnly,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_partially_placed = () => [
    'Bot.isHedgePartiallyPlaced()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_reset_result = {
    init() {
        this.jsonInit({
            message0: localize('Reset hedge result'),
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Clears the saved hedge result before a new strategy phase.'),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    meta() {
        return {
            display_name: localize('Reset hedge result'),
            description: localize('Clears the last hedge result memory.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_reset_result = () => 'Bot.resetHedgeResult();\n';

window.Blockly.Blocks.independent_rise_fall_recovery_startup = {
    init() {
        this.jsonInit({
            message0: localize('Independent Rise/Fall startup inputs'),
            message1: localize('Base stake %1 Martingale multiplier %2 Max steps %3 Limit action %4'),
            message2: localize('MA fast %1 slow %2'),
            message3: localize('Uptrend durations Rise %1 Fall %2 Downtrend durations Fall %3 Rise %4'),
            message4: localize('TP amount %1 SL amount %2 Profit cycle target %3'),
            args1: [
                { type: 'field_number', name: 'BASE_STAKE_DEFAULT', value: 1, min: 0.35 },
                { type: 'field_number', name: 'MULTIPLIER_DEFAULT', value: 2, min: 1 },
                { type: 'field_number', name: 'MAX_STEPS_DEFAULT', value: 5, min: 1, precision: 1 },
                {
                    type: 'field_dropdown',
                    name: 'LIMIT_ACTION_DEFAULT',
                    options: [
                        [localize('RESET_SIDE'), 'RESET_SIDE'],
                        [localize('STOP_BOT'), 'STOP_BOT'],
                    ],
                },
            ],
            args2: [
                { type: 'field_number', name: 'FAST_MA_DEFAULT', value: 14, min: 1, precision: 1 },
                { type: 'field_number', name: 'SLOW_MA_DEFAULT', value: 50, min: 1, precision: 1 },
            ],
            args3: [
                { type: 'field_number', name: 'RISE_UP_DEFAULT', value: 1, min: 1, precision: 1 },
                { type: 'field_number', name: 'FALL_UP_DEFAULT', value: 2, min: 1, precision: 1 },
                { type: 'field_number', name: 'FALL_DOWN_DEFAULT', value: 1, min: 1, precision: 1 },
                { type: 'field_number', name: 'RISE_DOWN_DEFAULT', value: 2, min: 1, precision: 1 },
            ],
            args4: [
                { type: 'field_number', name: 'TP_AMOUNT_DEFAULT', value: 20 },
                { type: 'field_number', name: 'SL_AMOUNT_DEFAULT', value: 150 },
                { type: 'field_number', name: 'CYCLE_TARGET_DEFAULT', value: 1, min: 1, precision: 1 },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special2.colour,
            colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
            tooltip: localize('Editable startup settings for the Independent Dual-Hedge Rise/Fall Recovery System.'),
            category: window.Blockly.Categories.After_Purchase,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Independent Rise/Fall startup inputs'),
            description: localize('Initializes all editable strategy inputs and state variables.'),
            key_words: localize('startup, inputs, hedge, rise, fall'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.independent_rise_fall_recovery_startup = block => {
    const values = Object.fromEntries(
        [
            'BASE_STAKE_DEFAULT',
            'MULTIPLIER_DEFAULT',
            'MAX_STEPS_DEFAULT',
            'LIMIT_ACTION_DEFAULT',
            'FAST_MA_DEFAULT',
            'SLOW_MA_DEFAULT',
            'RISE_UP_DEFAULT',
            'FALL_UP_DEFAULT',
            'FALL_DOWN_DEFAULT',
            'RISE_DOWN_DEFAULT',
            'TP_AMOUNT_DEFAULT',
            'SL_AMOUNT_DEFAULT',
            'CYCLE_TARGET_DEFAULT',
        ].map(name => [name, block.getFieldValue(name)])
    );

    return `
Base_Stake = ${Number(values.BASE_STAKE_DEFAULT) || 1};
Martingale_Multiplier = ${Number(values.MULTIPLIER_DEFAULT) || 2};
Maximum_Martingale_Steps = ${Number(values.MAX_STEPS_DEFAULT) || 5};
Fast_MA_Period = ${Number(values.FAST_MA_DEFAULT) || 14};
Slow_MA_Period = ${Number(values.SLOW_MA_DEFAULT) || 50};
Rise_Duration_Uptrend = ${Number(values.RISE_UP_DEFAULT) || 1};
Fall_Duration_Uptrend = ${Number(values.FALL_UP_DEFAULT) || 2};
Fall_Duration_Downtrend = ${Number(values.FALL_DOWN_DEFAULT) || 1};
Rise_Duration_Downtrend = ${Number(values.RISE_DOWN_DEFAULT) || 2};
Take_Profit_Amount = ${Number(values.TP_AMOUNT_DEFAULT) || 20};
Stop_Loss_Amount = ${Number(values.SL_AMOUNT_DEFAULT) || 150};
Profit_Cycle_Target = ${Number(values.CYCLE_TARGET_DEFAULT) || 1};
Martingale_Limit_Action = '${values.LIMIT_ACTION_DEFAULT || 'RESET_SIDE'}';
Bot.resetHedgeStrategyStop();
var independentStartupStake = Math.max(0.35, Base_Stake);
rise_current_stake = independentStartupStake;
fall_current_stake = independentStartupStake;
rise_loss_count = 0;
rise_martingale_step = 0;
fall_loss_count = 0;
fall_martingale_step = 0;
Starting_Balance = Number(Bot.getBalance('NUM') || 0);
Running_Profit = 0;
Running_Drawdown = 0;
profit_cycle_counter = 0;
`;
};

window.Blockly.Blocks.independent_rise_fall_recovery_accounting = {
    init() {
        this.jsonInit({
            message0: localize('Independent Rise/Fall recovery accounting'),
            message1: localize('stakes Rise %1 Fall %2 Base %3 Multiplier %4 Max steps %5'),
            message2: localize('steps Rise %1 Fall %2 loss counters Rise %3 Fall %4'),
            message3: localize('session P/L %1 drawdown %2 start balance %3 profit cycles %4'),
            message4: localize('TP amount %1 SL amount %2 cycle target %3 martingale limit action %4'),
            args1: [
                { type: 'field_variable', name: 'RISE_STAKE', variable: 'rise_current_stake' },
                { type: 'field_variable', name: 'FALL_STAKE', variable: 'fall_current_stake' },
                { type: 'field_variable', name: 'BASE_STAKE', variable: 'Base Stake' },
                { type: 'field_variable', name: 'MARTINGALE_MULTIPLIER', variable: 'Martingale Multiplier' },
                { type: 'field_variable', name: 'MAX_STEPS', variable: 'Maximum Martingale Steps' },
            ],
            args2: [
                { type: 'field_variable', name: 'RISE_STEP', variable: 'rise_martingale_step' },
                { type: 'field_variable', name: 'FALL_STEP', variable: 'fall_martingale_step' },
                { type: 'field_variable', name: 'RISE_LOSS_COUNT', variable: 'rise_loss_count' },
                { type: 'field_variable', name: 'FALL_LOSS_COUNT', variable: 'fall_loss_count' },
            ],
            args3: [
                { type: 'field_variable', name: 'SESSION_PL', variable: 'Running Profit' },
                { type: 'field_variable', name: 'DRAWDOWN', variable: 'Running Drawdown' },
                { type: 'field_variable', name: 'START_BALANCE', variable: 'Starting Balance' },
                { type: 'field_variable', name: 'PROFIT_CYCLES', variable: 'profit_cycle_counter' },
            ],
            args4: [
                { type: 'field_variable', name: 'TP_AMOUNT', variable: 'Take Profit Amount' },
                { type: 'field_variable', name: 'SL_AMOUNT', variable: 'Stop Loss Amount' },
                { type: 'field_variable', name: 'CYCLE_TARGET', variable: 'Profit Cycle Target' },
                { type: 'field_variable', name: 'LIMIT_ACTION', variable: 'Martingale Limit Action' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Updates independent Rise/Fall martingale engines, hedge accounting, amount risk controls, and profit-cycle stopping after both hedge legs settle.'
            ),
            category: window.Blockly.Categories.After_Purchase,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Independent Rise/Fall recovery accounting'),
            description: localize(
                'Production accounting block for independent Rise/Fall hedge recovery. Rise wins/losses only change Rise stake; Fall wins/losses only change Fall stake.'
            ),
            key_words: localize('hedge, recovery, martingale, rise, fall, accounting'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.independent_rise_fall_recovery_accounting = block => {
    const riseStake = variableName(block, 'RISE_STAKE');
    const fallStake = variableName(block, 'FALL_STAKE');
    const baseStake = variableName(block, 'BASE_STAKE');
    const multiplier = variableName(block, 'MARTINGALE_MULTIPLIER');
    const maxSteps = variableName(block, 'MAX_STEPS');
    const riseStep = variableName(block, 'RISE_STEP');
    const fallStep = variableName(block, 'FALL_STEP');
    const riseLossCount = variableName(block, 'RISE_LOSS_COUNT');
    const fallLossCount = variableName(block, 'FALL_LOSS_COUNT');
    const sessionPl = variableName(block, 'SESSION_PL');
    const drawdown = variableName(block, 'DRAWDOWN');
    const startBalance = variableName(block, 'START_BALANCE');
    const profitCycles = variableName(block, 'PROFIT_CYCLES');
    const tpAmount = variableName(block, 'TP_AMOUNT');
    const slAmount = variableName(block, 'SL_AMOUNT');
    const cycleTarget = variableName(block, 'CYCLE_TARGET');
    const limitAction = variableName(block, 'LIMIT_ACTION');

    return `
if (Bot.isHedgeCompleted()) {
    var hedgeProfitLoss = Number(Bot.getHedgeProfit() || 0);
    var riseProfitLoss = Number(Bot.getHedgeLegProfit('rise') || 0);
    var fallProfitLoss = Number(Bot.getHedgeLegProfit('fall') || 0);
    ${sessionPl} = Number((${sessionPl} || 0)) + hedgeProfitLoss;
    ${drawdown} = Math.max(0, -Number(${sessionPl} || 0));

    var notifyIndependentHedge = function(type, message) {
        Bot.notify({ className: 'journal__text--' + type, message: message, sound: 'silent', block_id: '${block.id}' });
    };
    var totalSessionProfit = Number(${sessionPl} || 0);

    if (riseProfitLoss > 0) {
        ${riseStake} = Math.max(0.35, Number(${baseStake} || 1));
        ${riseStep} = 0;
        ${riseLossCount} = 0;
        notifyIndependentHedge('success', 'Rise Win: Rise martingale reset to base stake.');
    } else if (riseProfitLoss < 0) {
        ${riseLossCount} = Number(${riseLossCount} || 0) + 1;
        ${riseStep} = Number(${riseStep} || 0) + 1;
        ${riseStake} = Number(Math.max(0.35, Number(${riseStake} || ${baseStake} || 1) * Number(${multiplier} || 2)).toFixed(2));
        notifyIndependentHedge('warn', 'Rise Loss: Rise martingale step ' + ${riseStep} + ', next Rise stake ' + ${riseStake});
    }

    if (fallProfitLoss > 0) {
        ${fallStake} = Math.max(0.35, Number(${baseStake} || 1));
        ${fallStep} = 0;
        ${fallLossCount} = 0;
        notifyIndependentHedge('success', 'Fall Win: Fall martingale reset to base stake.');
    } else if (fallProfitLoss < 0) {
        ${fallLossCount} = Number(${fallLossCount} || 0) + 1;
        ${fallStep} = Number(${fallStep} || 0) + 1;
        ${fallStake} = Number(Math.max(0.35, Number(${fallStake} || ${baseStake} || 1) * Number(${multiplier} || 2)).toFixed(2));
        notifyIndependentHedge('warn', 'Fall Loss: Fall martingale step ' + ${fallStep} + ', next Fall stake ' + ${fallStake});
    }

    var stopBotNow = false;
    if (Number(${riseStep} || 0) >= Number(${maxSteps} || 5)) {
        notifyIndependentHedge('error', 'Maximum Martingale Reached on Rise.');
        if (String(${limitAction}).toUpperCase() === 'STOP_BOT') {
            stopBotNow = true;
        } else {
            ${riseStake} = Math.max(0.35, Number(${baseStake} || 1));
            ${riseStep} = 0;
        }
    }
    if (Number(${fallStep} || 0) >= Number(${maxSteps} || 5)) {
        notifyIndependentHedge('error', 'Maximum Martingale Reached on Fall.');
        if (String(${limitAction}).toUpperCase() === 'STOP_BOT') {
            stopBotNow = true;
        } else {
            ${fallStake} = Math.max(0.35, Number(${baseStake} || 1));
            ${fallStep} = 0;
        }
    }

    if (hedgeProfitLoss > 0) {
        if (totalSessionProfit > 0) {
            ${profitCycles} = Number(${profitCycles} || 0) + 1;
            notifyIndependentHedge('success', 'Hedge cycle closed in profit. Total session P/L is positive: ' + totalSessionProfit.toFixed(2));
        } else {
            ${profitCycles} = 0;
            notifyIndependentHedge('warn', 'Hedge cycle recovered, but total session P/L is still ' + totalSessionProfit.toFixed(2) + '. Continuing recovery.');
        }
    } else if (hedgeProfitLoss < 0) {
        ${profitCycles} = 0;
        notifyIndependentHedge('error', 'Hedge cycle closed in loss.');
    } else {
        notifyIndependentHedge('info', 'Hedge cycle closed with mixed result.');
    }

    if (totalSessionProfit > 0 && Number(${profitCycles} || 0) >= Number(${cycleTarget} || 1)) {
        notifyIndependentHedge('success', 'Profit cycle target achieved.');
        stopBotNow = true;
    }
    if (totalSessionProfit >= Number(${tpAmount} || 20)) {
        notifyIndependentHedge('success', 'Take Profit reached.');
        stopBotNow = true;
    }
    if (${drawdown} >= Number(${slAmount} || 150)) {
        notifyIndependentHedge('error', 'Stop Loss reached.');
        stopBotNow = true;
    }

    Bot.resetHedgeResult();

    if (stopBotNow) {
        notifyIndependentHedge('error', 'Bot Stopped.');
        Bot.requestHedgeStrategyStop();
        return false;
    }

    Bot.isTradeAgain(true);
    return true;
}
`;
};

window.Blockly.Blocks.independent_rise_fall_recovery_v2_accounting = {
    init() {
        this.jsonInit({
            message0: localize('Independent Rise/Fall V2 recovery accounting'),
            message1: localize('stakes Rise %1 Fall %2 Base %3 Multiplier %4 Max steps %5'),
            message2: localize('steps Rise %1 Fall %2 loss counters Rise %3 Fall %4 recovery leg %5'),
            message3: localize('session P/L %1 drawdown %2 profit cycles %3'),
            message4: localize('TP amount %1 SL amount %2 cycle target %3 martingale limit action %4'),
            args1: [
                { type: 'field_variable', name: 'RISE_STAKE', variable: 'rise_current_stake' },
                { type: 'field_variable', name: 'FALL_STAKE', variable: 'fall_current_stake' },
                { type: 'field_variable', name: 'BASE_STAKE', variable: 'Base Stake' },
                { type: 'field_variable', name: 'MARTINGALE_MULTIPLIER', variable: 'Martingale Multiplier' },
                { type: 'field_variable', name: 'MAX_STEPS', variable: 'Maximum Martingale Steps' },
            ],
            args2: [
                { type: 'field_variable', name: 'RISE_STEP', variable: 'rise_martingale_step' },
                { type: 'field_variable', name: 'FALL_STEP', variable: 'fall_martingale_step' },
                { type: 'field_variable', name: 'RISE_LOSS_COUNT', variable: 'rise_loss_count' },
                { type: 'field_variable', name: 'FALL_LOSS_COUNT', variable: 'fall_loss_count' },
                { type: 'field_variable', name: 'RECOVERY_LEG', variable: 'recovery_leg' },
            ],
            args3: [
                { type: 'field_variable', name: 'SESSION_PL', variable: 'Running Profit' },
                { type: 'field_variable', name: 'DRAWDOWN', variable: 'Running Drawdown' },
                { type: 'field_variable', name: 'PROFIT_CYCLES', variable: 'profit_cycle_counter' },
            ],
            args4: [
                { type: 'field_variable', name: 'TP_AMOUNT', variable: 'Take Profit Amount' },
                { type: 'field_variable', name: 'SL_AMOUNT', variable: 'Stop Loss Amount' },
                { type: 'field_variable', name: 'CYCLE_TARGET', variable: 'Profit Cycle Target' },
                { type: 'field_variable', name: 'LIMIT_ACTION', variable: 'Martingale Limit Action' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'V2 accounting keeps independent martingale engines and stores the losing side so the next recovery entry waits for the matching R/F tick chain.'
            ),
            category: window.Blockly.Categories.After_Purchase,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Independent Rise/Fall V2 accounting'),
            description: localize(
                'Updates independent Rise/Fall recovery and routes the next entry to the side that lost.'
            ),
            key_words: localize('rise fall, hedge, recovery, v2, martingale'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.independent_rise_fall_recovery_v2_accounting = block => {
    const riseStake = variableName(block, 'RISE_STAKE');
    const fallStake = variableName(block, 'FALL_STAKE');
    const baseStake = variableName(block, 'BASE_STAKE');
    const multiplier = variableName(block, 'MARTINGALE_MULTIPLIER');
    const maxSteps = variableName(block, 'MAX_STEPS');
    const riseStep = variableName(block, 'RISE_STEP');
    const fallStep = variableName(block, 'FALL_STEP');
    const riseLossCount = variableName(block, 'RISE_LOSS_COUNT');
    const fallLossCount = variableName(block, 'FALL_LOSS_COUNT');
    const recoveryLeg = variableName(block, 'RECOVERY_LEG');
    const sessionPl = variableName(block, 'SESSION_PL');
    const drawdown = variableName(block, 'DRAWDOWN');
    const profitCycles = variableName(block, 'PROFIT_CYCLES');
    const tpAmount = variableName(block, 'TP_AMOUNT');
    const slAmount = variableName(block, 'SL_AMOUNT');
    const cycleTarget = variableName(block, 'CYCLE_TARGET');
    const limitAction = variableName(block, 'LIMIT_ACTION');

    return `
if (Bot.isHedgeCompleted()) {
    var hedgeProfitLossV2 = Number(Bot.getHedgeProfit() || 0);
    var riseProfitLossV2 = Number(Bot.getHedgeLegProfit('rise') || 0);
    var fallProfitLossV2 = Number(Bot.getHedgeLegProfit('fall') || 0);
    ${sessionPl} = Number((${sessionPl} || 0)) + hedgeProfitLossV2;
    ${drawdown} = Math.max(0, -Number(${sessionPl} || 0));

    var notifyRiseFallV2 = function(type, message) {
        Bot.notify({ className: 'journal__text--' + type, message: message, sound: 'silent', block_id: '${block.id}' });
    };

    if (riseProfitLossV2 > 0) {
        ${riseStake} = Math.max(0.35, Number(${baseStake} || 1));
        ${riseStep} = 0;
        ${riseLossCount} = 0;
        notifyRiseFallV2('success', 'Rise Win: Rise stake reset to base.');
    } else if (riseProfitLossV2 < 0) {
        ${riseLossCount} = Number(${riseLossCount} || 0) + 1;
        ${riseStep} = Number(${riseStep} || 0) + 1;
        ${riseStake} = Number(Math.max(0.35, Number(${riseStake} || ${baseStake} || 1) * Number(${multiplier} || 2)).toFixed(2));
        notifyRiseFallV2('warn', 'Rise Loss: next Rise stake ' + ${riseStake} + ' at martingale step ' + ${riseStep} + '.');
    }

    if (fallProfitLossV2 > 0) {
        ${fallStake} = Math.max(0.35, Number(${baseStake} || 1));
        ${fallStep} = 0;
        ${fallLossCount} = 0;
        notifyRiseFallV2('success', 'Fall Win: Fall stake reset to base.');
    } else if (fallProfitLossV2 < 0) {
        ${fallLossCount} = Number(${fallLossCount} || 0) + 1;
        ${fallStep} = Number(${fallStep} || 0) + 1;
        ${fallStake} = Number(Math.max(0.35, Number(${fallStake} || ${baseStake} || 1) * Number(${multiplier} || 2)).toFixed(2));
        notifyRiseFallV2('warn', 'Fall Loss: next Fall stake ' + ${fallStake} + ' at martingale step ' + ${fallStep} + '.');
    }

    if (riseProfitLossV2 < 0 && fallProfitLossV2 < 0) {
        ${recoveryLeg} = riseProfitLossV2 <= fallProfitLossV2 ? 'rise' : 'fall';
    } else if (riseProfitLossV2 < 0) {
        ${recoveryLeg} = 'rise';
    } else if (fallProfitLossV2 < 0) {
        ${recoveryLeg} = 'fall';
    }

    var stopRiseFallV2 = false;
    if (Number(${riseStep} || 0) >= Number(${maxSteps} || 5)) {
        notifyRiseFallV2('error', 'Maximum Martingale Reached on Rise.');
        if (String(${limitAction}).toUpperCase() === 'STOP_BOT') {
            stopRiseFallV2 = true;
        } else {
            ${riseStake} = Math.max(0.35, Number(${baseStake} || 1));
            ${riseStep} = 0;
        }
    }
    if (Number(${fallStep} || 0) >= Number(${maxSteps} || 5)) {
        notifyRiseFallV2('error', 'Maximum Martingale Reached on Fall.');
        if (String(${limitAction}).toUpperCase() === 'STOP_BOT') {
            stopRiseFallV2 = true;
        } else {
            ${fallStake} = Math.max(0.35, Number(${baseStake} || 1));
            ${fallStep} = 0;
        }
    }

    var totalSessionProfitV2 = Number(${sessionPl} || 0);
    if (hedgeProfitLossV2 > 0 && totalSessionProfitV2 > 0) {
        ${profitCycles} = Number(${profitCycles} || 0) + 1;
        ${recoveryLeg} = '';
        notifyRiseFallV2('success', 'Hedge cycle closed in profit. Session P/L: ' + totalSessionProfitV2.toFixed(2));
    } else if (hedgeProfitLossV2 > 0) {
        notifyRiseFallV2('warn', 'Hedge recovered, but session P/L is still ' + totalSessionProfitV2.toFixed(2) + '. Continuing recovery.');
    } else if (hedgeProfitLossV2 < 0) {
        ${profitCycles} = 0;
        notifyRiseFallV2('error', 'Hedge cycle closed in loss. Recovery leg: ' + ${recoveryLeg});
    } else {
        notifyRiseFallV2('info', 'Hedge cycle closed with mixed result.');
    }

    if (totalSessionProfitV2 > 0 && Number(${profitCycles} || 0) >= Number(${cycleTarget} || 1)) {
        notifyRiseFallV2('success', 'Profit cycle target achieved.');
        stopRiseFallV2 = true;
    }
    if (totalSessionProfitV2 >= Number(${tpAmount} || 20)) {
        notifyRiseFallV2('success', 'Take Profit reached.');
        stopRiseFallV2 = true;
    }
    if (${drawdown} >= Number(${slAmount} || 150)) {
        notifyRiseFallV2('error', 'Stop Loss reached.');
        stopRiseFallV2 = true;
    }

    Bot.resetHedgeResult();
    if (stopRiseFallV2) {
        notifyRiseFallV2('error', 'Bot Stopped.');
        Bot.requestHedgeStrategyStop();
        return false;
    }
    Bot.isTradeAgain(true);
    return true;
}
`;
};

window.Blockly.Blocks.independent_even_odd_recovery_startup = {
    init() {
        this.jsonInit({
            message0: localize('Independent Even/Odd startup inputs'),
            message1: localize('Base stake %1 Martingale multiplier %2 Max steps %3 Limit action %4'),
            message2: localize('Streak count %1 Duration %2'),
            message3: localize('TP amount %1 SL amount %2 Profit cycle target %3'),
            args1: [
                { type: 'field_number', name: 'BASE_STAKE_DEFAULT', value: 0.35, min: 0.35 },
                { type: 'field_number', name: 'MULTIPLIER_DEFAULT', value: 2, min: 1 },
                { type: 'field_number', name: 'MAX_STEPS_DEFAULT', value: 5, min: 1, precision: 1 },
                {
                    type: 'field_dropdown',
                    name: 'LIMIT_ACTION_DEFAULT',
                    options: [
                        [localize('RESET_SIDE'), 'RESET_SIDE'],
                        [localize('STOP_BOT'), 'STOP_BOT'],
                    ],
                },
            ],
            args2: [
                { type: 'field_number', name: 'STREAK_COUNT_DEFAULT', value: 5, min: 1, max: 20, precision: 1 },
                { type: 'field_number', name: 'DURATION_DEFAULT', value: 1, min: 1, precision: 1 },
            ],
            args3: [
                { type: 'field_number', name: 'TP_AMOUNT_DEFAULT', value: 20 },
                { type: 'field_number', name: 'SL_AMOUNT_DEFAULT', value: 150 },
                { type: 'field_number', name: 'CYCLE_TARGET_DEFAULT', value: 1, min: 1, precision: 1 },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special2.colour,
            colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
            tooltip: localize('Editable startup settings for the Even/Odd streak breakout hedge system.'),
            category: window.Blockly.Categories.After_Purchase,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Independent Even/Odd startup inputs'),
            description: localize('Initializes Even/Odd hedge stake, streak, risk, and recovery variables.'),
            key_words: localize('startup, even, odd, hedge, martingale'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.independent_even_odd_recovery_startup = block => {
    const baseStake = Number(block.getFieldValue('BASE_STAKE_DEFAULT')) || 0.35;
    const multiplier = Number(block.getFieldValue('MULTIPLIER_DEFAULT')) || 2;
    const maxSteps = Number(block.getFieldValue('MAX_STEPS_DEFAULT')) || 5;
    const streakCount = Math.min(20, Math.max(1, Number(block.getFieldValue('STREAK_COUNT_DEFAULT')) || 5));
    const duration = Number(block.getFieldValue('DURATION_DEFAULT')) || 1;
    const tpAmount = Number(block.getFieldValue('TP_AMOUNT_DEFAULT')) || 20;
    const slAmount = Number(block.getFieldValue('SL_AMOUNT_DEFAULT')) || 150;
    const cycleTarget = Number(block.getFieldValue('CYCLE_TARGET_DEFAULT')) || 1;
    const limitAction = block.getFieldValue('LIMIT_ACTION_DEFAULT') || 'RESET_SIDE';

    return `
Base_Stake = ${baseStake};
Martingale_Multiplier = ${multiplier};
Maximum_Martingale_Steps = ${maxSteps};
Even_Odd_Streak_Count = ${streakCount};
Even_Odd_Duration = ${duration};
Take_Profit_Amount = ${tpAmount};
Stop_Loss_Amount = ${slAmount};
Profit_Cycle_Target = ${cycleTarget};
Martingale_Limit_Action = '${limitAction}';
even_current_stake = Math.max(0.35, Number(Base_Stake || 0.35));
odd_current_stake = Math.max(0.35, Number(Base_Stake || 0.35));
even_loss_count = 0;
even_martingale_step = 0;
odd_loss_count = 0;
odd_martingale_step = 0;
Starting_Balance = Number(Bot.getBalance('NUM') || 0);
Running_Profit = 0;
Running_Drawdown = 0;
profit_cycle_counter = 0;
even_odd_recovery_active = false;
`;
};

window.Blockly.Blocks.independent_even_odd_recovery_accounting = {
    init() {
        this.jsonInit({
            message0: localize('Independent Even/Odd recovery accounting'),
            message1: localize('stakes Even %1 Odd %2 Base %3 Multiplier %4 Max steps %5'),
            message2: localize('steps Even %1 Odd %2 loss counters Even %3 Odd %4 recovery active %5'),
            message3: localize('session P/L %1 drawdown %2 profit cycles %3'),
            message4: localize('TP amount %1 SL amount %2 cycle target %3 martingale limit action %4'),
            args1: [
                { type: 'field_variable', name: 'EVEN_STAKE', variable: 'even_current_stake' },
                { type: 'field_variable', name: 'ODD_STAKE', variable: 'odd_current_stake' },
                { type: 'field_variable', name: 'BASE_STAKE', variable: 'Base Stake' },
                { type: 'field_variable', name: 'MARTINGALE_MULTIPLIER', variable: 'Martingale Multiplier' },
                { type: 'field_variable', name: 'MAX_STEPS', variable: 'Maximum Martingale Steps' },
            ],
            args2: [
                { type: 'field_variable', name: 'EVEN_STEP', variable: 'even_martingale_step' },
                { type: 'field_variable', name: 'ODD_STEP', variable: 'odd_martingale_step' },
                { type: 'field_variable', name: 'EVEN_LOSS_COUNT', variable: 'even_loss_count' },
                { type: 'field_variable', name: 'ODD_LOSS_COUNT', variable: 'odd_loss_count' },
                { type: 'field_variable', name: 'RECOVERY_ACTIVE', variable: 'even_odd_recovery_active' },
            ],
            args3: [
                { type: 'field_variable', name: 'SESSION_PL', variable: 'Running Profit' },
                { type: 'field_variable', name: 'DRAWDOWN', variable: 'Running Drawdown' },
                { type: 'field_variable', name: 'PROFIT_CYCLES', variable: 'profit_cycle_counter' },
            ],
            args4: [
                { type: 'field_variable', name: 'TP_AMOUNT', variable: 'Take Profit Amount' },
                { type: 'field_variable', name: 'SL_AMOUNT', variable: 'Stop Loss Amount' },
                { type: 'field_variable', name: 'CYCLE_TARGET', variable: 'Profit Cycle Target' },
                { type: 'field_variable', name: 'LIMIT_ACTION', variable: 'Martingale Limit Action' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Updates independent Even/Odd martingale engines and controls whether the next cycle returns to analysis or continues recovery.'
            ),
            category: window.Blockly.Categories.After_Purchase,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Independent Even/Odd accounting'),
            description: localize(
                'Production accounting for Even/Odd hedge cycles with independent per-leg martingale and profit-cycle stopping.'
            ),
            key_words: localize('even, odd, hedge, recovery, martingale, accounting'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    restricted_parents: ['after_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.independent_even_odd_recovery_accounting = block => {
    const evenStake = variableName(block, 'EVEN_STAKE');
    const oddStake = variableName(block, 'ODD_STAKE');
    const baseStake = variableName(block, 'BASE_STAKE');
    const multiplier = variableName(block, 'MARTINGALE_MULTIPLIER');
    const maxSteps = variableName(block, 'MAX_STEPS');
    const evenStep = variableName(block, 'EVEN_STEP');
    const oddStep = variableName(block, 'ODD_STEP');
    const evenLossCount = variableName(block, 'EVEN_LOSS_COUNT');
    const oddLossCount = variableName(block, 'ODD_LOSS_COUNT');
    const recoveryActive = variableName(block, 'RECOVERY_ACTIVE');
    const sessionPl = variableName(block, 'SESSION_PL');
    const drawdown = variableName(block, 'DRAWDOWN');
    const profitCycles = variableName(block, 'PROFIT_CYCLES');
    const tpAmount = variableName(block, 'TP_AMOUNT');
    const slAmount = variableName(block, 'SL_AMOUNT');
    const cycleTarget = variableName(block, 'CYCLE_TARGET');
    const limitAction = variableName(block, 'LIMIT_ACTION');

    return `
if (Bot.isHedgeCompleted()) {
    var hedgeProfitLossEO = Number(Bot.getHedgeProfit() || 0);
    var evenProfitLossEO = Number(Bot.getHedgeLegProfit('even') || 0);
    var oddProfitLossEO = Number(Bot.getHedgeLegProfit('odd') || 0);
    ${sessionPl} = Number((${sessionPl} || 0)) + hedgeProfitLossEO;
    ${drawdown} = Math.max(0, -Number(${sessionPl} || 0));

    var notifyEvenOdd = function(type, message) {
        Bot.notify({ className: 'journal__text--' + type, message: message, sound: 'silent', block_id: '${block.id}' });
    };

    if (evenProfitLossEO > 0) {
        ${evenStake} = Math.max(0.35, Number(${baseStake} || 0.35));
        ${evenStep} = 0;
        ${evenLossCount} = 0;
        notifyEvenOdd('success', 'Even Win: Even stake reset to base.');
    } else if (evenProfitLossEO < 0) {
        ${evenLossCount} = Number(${evenLossCount} || 0) + 1;
        ${evenStep} = Number(${evenStep} || 0) + 1;
        ${evenStake} = Number(Math.max(0.35, Number(${evenStake} || ${baseStake} || 0.35) * Number(${multiplier} || 2)).toFixed(2));
        notifyEvenOdd('warn', 'Even Loss: next Even stake ' + ${evenStake} + ' at martingale step ' + ${evenStep} + '.');
    }

    if (oddProfitLossEO > 0) {
        ${oddStake} = Math.max(0.35, Number(${baseStake} || 0.35));
        ${oddStep} = 0;
        ${oddLossCount} = 0;
        notifyEvenOdd('success', 'Odd Win: Odd stake reset to base.');
    } else if (oddProfitLossEO < 0) {
        ${oddLossCount} = Number(${oddLossCount} || 0) + 1;
        ${oddStep} = Number(${oddStep} || 0) + 1;
        ${oddStake} = Number(Math.max(0.35, Number(${oddStake} || ${baseStake} || 0.35) * Number(${multiplier} || 2)).toFixed(2));
        notifyEvenOdd('warn', 'Odd Loss: next Odd stake ' + ${oddStake} + ' at martingale step ' + ${oddStep} + '.');
    }

    var stopEvenOdd = false;
    if (Number(${evenStep} || 0) >= Number(${maxSteps} || 5)) {
        notifyEvenOdd('error', 'Maximum Martingale Reached on Even.');
        if (String(${limitAction}).toUpperCase() === 'STOP_BOT') {
            stopEvenOdd = true;
        } else {
            ${evenStake} = Math.max(0.35, Number(${baseStake} || 0.35));
            ${evenStep} = 0;
        }
    }
    if (Number(${oddStep} || 0) >= Number(${maxSteps} || 5)) {
        notifyEvenOdd('error', 'Maximum Martingale Reached on Odd.');
        if (String(${limitAction}).toUpperCase() === 'STOP_BOT') {
            stopEvenOdd = true;
        } else {
            ${oddStake} = Math.max(0.35, Number(${baseStake} || 0.35));
            ${oddStep} = 0;
        }
    }

    var totalSessionProfitEO = Number(${sessionPl} || 0);
    if (hedgeProfitLossEO > 0 && totalSessionProfitEO > 0) {
        ${profitCycles} = Number(${profitCycles} || 0) + 1;
        ${recoveryActive} = false;
        notifyEvenOdd('success', 'Hedge cycle closed in profit. Returning to parity analysis.');
    } else if (hedgeProfitLossEO > 0) {
        notifyEvenOdd('warn', 'Hedge recovered, but total session P/L is still ' + totalSessionProfitEO.toFixed(2) + '. Continuing recovery.');
        ${recoveryActive} = true;
    } else if (hedgeProfitLossEO < 0) {
        ${profitCycles} = 0;
        ${recoveryActive} = true;
        notifyEvenOdd('error', 'Hedge cycle closed in loss. Continuing Even/Odd recovery.');
    } else {
        ${recoveryActive} = true;
        notifyEvenOdd('info', 'Hedge cycle closed mixed. Continuing recovery until positive hedge.');
    }

    if (totalSessionProfitEO > 0 && Number(${profitCycles} || 0) >= Number(${cycleTarget} || 1)) {
        notifyEvenOdd('success', 'Profit cycle target achieved.');
        stopEvenOdd = true;
    }
    if (totalSessionProfitEO >= Number(${tpAmount} || 20)) {
        notifyEvenOdd('success', 'Take Profit reached.');
        stopEvenOdd = true;
    }
    if (${drawdown} >= Number(${slAmount} || 150)) {
        notifyEvenOdd('error', 'Stop Loss reached.');
        stopEvenOdd = true;
    }

    Bot.resetHedgeResult();
    if (stopEvenOdd) {
        notifyEvenOdd('error', 'Bot Stopped.');
        Bot.isTradeAgain(false);
        return false;
    }
    Bot.isTradeAgain(true);
    return true;
}
`;
};

window.Blockly.Blocks.outer_zone_over_under_recovery_startup = {
    init() {
        this.jsonInit({
            message0: localize('Outer-zone Over/Under recovery startup'),
            message1: localize('base stake %1 multiplier %2 max steps %3'),
            message2: localize('take profit %1 stop loss %2 profit cycles %3'),
            message3: localize('barriers OVER %1 UNDER %2'),
            args1: [
                { type: 'input_value', name: 'BASE_STAKE', check: 'Number' },
                { type: 'input_value', name: 'MULTIPLIER', check: 'Number' },
                { type: 'input_value', name: 'MAX_STEPS', check: 'Number' },
            ],
            args2: [
                { type: 'input_value', name: 'TP_AMOUNT', check: 'Number' },
                { type: 'input_value', name: 'SL_AMOUNT', check: 'Number' },
                { type: 'input_value', name: 'CYCLE_TARGET', check: 'Number' },
            ],
            args3: [
                { type: 'input_value', name: 'OVER_BARRIER', check: 'Number' },
                { type: 'input_value', name: 'UNDER_BARRIER', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Initializes the outer-zone Over/Under hedge variables.'),
            category: window.Blockly.Categories.After_Purchase,
        });
        this.setInputsInline(false);
    },
    getRequiredValueInputs() {
        return {
            BASE_STAKE: null,
            MULTIPLIER: null,
            MAX_STEPS: null,
            TP_AMOUNT: null,
            SL_AMOUNT: null,
            CYCLE_TARGET: null,
            OVER_BARRIER: null,
            UNDER_BARRIER: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.outer_zone_over_under_recovery_startup = block => {
    const baseStake = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'BASE_STAKE',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '0.35';
    const multiplier = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'MULTIPLIER',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '2';
    const maxSteps = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'MAX_STEPS',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '6';
    const tpAmount = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'TP_AMOUNT',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '20';
    const slAmount = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'SL_AMOUNT',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '150';
    const cycleTarget = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'CYCLE_TARGET',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '1';
    const overBarrier = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'OVER_BARRIER',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '1';
    const underBarrier = window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        'UNDER_BARRIER',
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || '8';

    return `outer_base_stake = Math.max(0.35, Number(${baseStake} || 0.35));
outer_multiplier = Math.max(1, Number(${multiplier} || 2));
outer_max_steps = Math.max(1, Number(${maxSteps} || 6));
outer_take_profit = Math.max(0, Number(${tpAmount} || 20));
outer_stop_loss = Math.max(0, Number(${slAmount} || 150));
outer_profit_cycle_target = Math.max(1, Number(${cycleTarget} || 1));
outer_over_barrier = Number(${overBarrier} || 1);
outer_under_barrier = Number(${underBarrier} || 8);
outer_under_stage = 0;
outer_over_stage = 0;
outer_under_stake = outer_base_stake;
outer_over_stake = outer_base_stake;
outer_session_pl = 0;
outer_profit_cycles = 0;
outer_force_switch = true;
Bot.notify({ className: 'journal__text--info', message: 'Outer-zone Over/Under hedge initialized. Scanner will lock the best 0/1/8/9 distribution market.', sound: 'silent', block_id: '${block.id}' });\n`;
};

window.Blockly.Blocks.outer_zone_over_under_recovery_accounting = {
    init() {
        this.jsonInit({
            message0: localize('Outer-zone Over/Under staged recovery accounting'),
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Applies adaptive recovery: first loss boosts the winning leg, then only the leg that loses advances until total recovery is positive.'
            ),
            category: window.Blockly.Categories.After_Purchase,
        });
    },
    ...afterPurchaseOnly,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.outer_zone_over_under_recovery_accounting = block => `
if (Bot.isHedgePartiallyPlaced()) {
    Bot.notify({ className: 'journal__text--error', message: 'Outer-zone hedge partially placed. Bot stopped for safety.', sound: 'silent', block_id: '${block.id}' });
    Bot.resetHedgeResult();
    Bot.isTradeAgain(false);
    return false;
}
if (Bot.isHedgeCompleted()) {
    var outerUnderPl = Number(Bot.getHedgeLegProfit('under') || 0);
    var outerOverPl = Number(Bot.getHedgeLegProfit('over') || 0);
    var outerHedgePl = Number(Bot.getHedgeProfit() || 0);
    outer_session_pl = Number((Number(outer_session_pl || 0) + outerHedgePl).toFixed(2));
    var outerStop = false;
    var outerBothProfit = outerUnderPl > 0 && outerOverPl > 0;
    var outerUnderLost = outerUnderPl < 0;
    var outerOverLost = outerOverPl < 0;
    var outerUnderWon = outerUnderPl > 0;
    var outerOverWon = outerOverPl > 0;
    var outerWasRecovery = Number(outer_under_stage || 0) > 0 || Number(outer_over_stage || 0) > 0;
    var outerNotify = function(type, text) {
        Bot.notify({ className: 'journal__text--' + type, message: text, sound: 'silent', block_id: '${block.id}' });
    };

    outerNotify('info', 'Outer-zone hedge settled | UNDER P/L ' + outerUnderPl.toFixed(2) + ' | OVER P/L ' + outerOverPl.toFixed(2) + ' | session P/L ' + outer_session_pl.toFixed(2) + '.');

    if (outerBothProfit) {
        if (outer_session_pl > 0) {
            outer_under_stage = 0;
            outer_over_stage = 0;
            outer_under_stake = outer_base_stake;
            outer_over_stake = outer_base_stake;
            outer_force_switch = true;
            outer_profit_cycles = Number(outer_profit_cycles || 0) + 1;
            outerNotify('success', 'Both hedge legs closed in profit and total recovery is positive. Stakes reset and scanner will switch to the next best market.');
        } else {
            outer_force_switch = false;
            outer_profit_cycles = 0;
            outerNotify('success', 'Both hedge legs closed in profit, but total recovery is not positive yet. Current stakes are held for the next hedge.');
        }
    } else if (outerUnderLost && outerOverWon) {
        if (!outerWasRecovery) {
            outer_over_stage = 1;
            outer_under_stage = 0;
            outerNotify('warn', 'UNDER lost, OVER won. First recovery boosts the winning OVER leg only.');
        } else {
            outer_under_stage = Number(outer_under_stage || 0) + 1;
            outerNotify('warn', 'UNDER lost during recovery. Only the UNDER leg advances; OVER keeps its current stake.');
        }
        outer_under_stake = Number((outer_base_stake * Math.pow(outer_multiplier, Number(outer_under_stage || 0))).toFixed(2));
        outer_over_stake = Number((outer_base_stake * Math.pow(outer_multiplier, Number(outer_over_stage || 0))).toFixed(2));
        outer_force_switch = false;
        outer_profit_cycles = 0;
    } else if (outerOverLost && outerUnderWon) {
        if (!outerWasRecovery) {
            outer_under_stage = 1;
            outer_over_stage = 0;
            outerNotify('warn', 'OVER lost, UNDER won. First recovery boosts the winning UNDER leg only.');
        } else {
            outer_over_stage = Number(outer_over_stage || 0) + 1;
            outerNotify('warn', 'OVER lost during recovery. Only the OVER leg advances; UNDER keeps its current stake.');
        }
        outer_under_stake = Number((outer_base_stake * Math.pow(outer_multiplier, Number(outer_under_stage || 0))).toFixed(2));
        outer_over_stake = Number((outer_base_stake * Math.pow(outer_multiplier, Number(outer_over_stage || 0))).toFixed(2));
        outer_force_switch = false;
        outer_profit_cycles = 0;
    } else {
        outer_under_stage = Math.max(1, Number(outer_under_stage || 0) + 1);
        outer_over_stage = Math.max(1, Number(outer_over_stage || 0) + 1);
        outer_under_stake = Number((outer_base_stake * Math.pow(outer_multiplier, Number(outer_under_stage || 0))).toFixed(2));
        outer_over_stake = Number((outer_base_stake * Math.pow(outer_multiplier, Number(outer_over_stage || 0))).toFixed(2));
        outer_force_switch = false;
        outer_profit_cycles = 0;
        outerNotify('warn', 'Both hedge legs lost or mixed without a winning recovery leg. Advancing both recovery stages.');
    }

    outer_under_stake = Math.max(0.35, Number(outer_under_stake || outer_base_stake || 0.35));
    outer_over_stake = Math.max(0.35, Number(outer_over_stake || outer_base_stake || 0.35));
    outerNotify('info', 'Next stakes | UNDER ' + outer_under_stake.toFixed(2) + ' stage ' + Number(outer_under_stage || 0) + ' | OVER ' + outer_over_stake.toFixed(2) + ' stage ' + Number(outer_over_stage || 0) + '.');

    if (Number(outer_under_stage || 0) > Number(outer_max_steps || 6) || Number(outer_over_stage || 0) > Number(outer_max_steps || 6)) {
        outerNotify('error', 'Maximum martingale stage reached. Bot stopped.');
        outerStop = true;
    }
    if (outer_session_pl >= Number(outer_take_profit || 20)) {
        outerNotify('success', 'Take Profit reached.');
        outerStop = true;
    }
    if (Math.abs(Math.min(0, outer_session_pl)) >= Number(outer_stop_loss || 150)) {
        outerNotify('error', 'Stop Loss reached.');
        outerStop = true;
    }
    if (Number(outer_profit_cycles || 0) >= Number(outer_profit_cycle_target || 1)) {
        outerNotify('success', 'Profit cycle target achieved.');
        outerStop = true;
    }

    Bot.resetHedgeResult();
    if (outerStop) {
        outerNotify('error', 'Bot Stopped.');
        Bot.isTradeAgain(false);
        return false;
    }
    Bot.isTradeAgain(true);
    return true;
}
`;

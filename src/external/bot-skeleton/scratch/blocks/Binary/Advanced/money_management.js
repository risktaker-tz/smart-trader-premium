import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const numberCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const variableName = (block, fieldName = 'VAR') =>
    window.Blockly.JavaScript.variableDB_.getName(
        block.getFieldValue(fieldName),
        window.Blockly.Variables.CATEGORY_NAME
    );

const makeMoneyMeta =
    (displayName, description, keyWords = '') =>
    () => ({
        display_name: localize(displayName),
        description: localize(description),
        key_words: localize(keyWords),
    });

const moneyBlockColours = {
    colour: window.Blockly.Colours.Special2.colour,
    colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
};

window.Blockly.Blocks.money_stake_module = {
    init() {
        this.jsonInit({
            message0: localize('Stake %1'),
            message1: localize('Fixed stake %1'),
            message2: localize('Balance percentage %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'MODE',
                    options: [
                        [localize('Fixed stake'), 'fixed'],
                        [localize('Percentage of balance'), 'percentage'],
                    ],
                },
            ],
            args1: [{ type: 'field_number', name: 'FIXED_STAKE', value: 1, min: 0.01, precision: 0.01 }],
            args2: [{ type: 'field_number', name: 'BALANCE_PERCENT', value: 10, min: 0.01, max: 100, precision: 0.01 }],
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...moneyBlockColours,
            tooltip: localize(
                'Caches either a fixed stake or a percentage of the current balance for trade execution.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.getField('MODE').setValidator(value => {
            this.updateVisibleFields(value);
            return value;
        });
        this.updateVisibleFields('fixed');
    },
    updateVisibleFields(mode) {
        this.getField('FIXED_STAKE')?.setVisible(mode !== 'percentage');
        this.getField('BALANCE_PERCENT')?.setVisible(mode === 'percentage');
        if (this.rendered) this.render();
    },
    onchange(event) {
        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids?.includes(this.id)) {
            this.updateVisibleFields(this.getFieldValue('MODE'));
        }
    },
    meta: makeMoneyMeta(
        'Stake module',
        'Select a fixed stake or a percentage of account balance. The resolved stake is cached for trade blocks.',
        'stake, fixed, percentage, balance'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_stake_module = block => [
    `Bot.configureManagedStakeModule('${block.getFieldValue('MODE') || 'fixed'}', ${
        Number(block.getFieldValue('FIXED_STAKE')) || 1
    }, ${Number(block.getFieldValue('BALANCE_PERCENT')) || 10})`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.money_management_config = {
    init() {
        this.appendDummyInput('SYSTEM_ROW')
            .appendField(localize('Money management'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('None'), 'none'],
                    [localize('Martingale X'), 'martingale'],
                    [localize('Percentage X'), 'percentage'],
                    [localize('Add X'), 'add'],
                    [localize('Compound win'), 'compound_win'],
                    [localize('Compound loss'), 'compound_loss'],
                    [localize('Compound win + recovery reset'), 'cwr'],
                ]),
                'SYSTEM'
            );
        this.appendDummyInput('TRIGGER_ROW')
            .appendField(localize('Apply after'))
            .appendField(new window.Blockly.FieldNumber(1, 1, undefined, 1), 'TRIGGER_COUNT')
            .appendField(localize('consecutive'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('win(s)'), 'win'],
                    [localize('loss(es)'), 'loss'],
                    [localize('recovery win(s)'), 'recovery_win'],
                ]),
                'TRIGGER'
            );
        this.appendDummyInput('PARAMETER_ROW')
            .appendField(localize('Value X'), 'PARAMETER_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 0.01, undefined, 0.01), 'PARAMETER');
        this.appendDummyInput('RECOVERY_ROW')
            .appendField(localize('Recovery method'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Martingale from base'), 'martingale'],
                    [localize('Add from base'), 'add'],
                    [localize('Percentage of balance'), 'percentage'],
                ]),
                'RECOVERY_MODE'
            )
            .appendField(localize('value'))
            .appendField(new window.Blockly.FieldNumber(2, 0.01, undefined, 0.01), 'RECOVERY_PARAMETER');
        this.setPreviousStatement(true);
        this.setNextStatement(true);
        this.setColour(moneyBlockColours.colour);
        this.setTooltip(localize('Optional managed stake policy. None preserves the original fixed-stake behavior.'));
        this.getField('SYSTEM').setValidator(value => {
            window.setTimeout(() => this.updateVisibleFields(value), 0);
            return value;
        });
        this.updateVisibleFields('none');
    },
    updateVisibleFields(system) {
        const enabled = system !== 'none';
        const parameterLabels = {
            martingale: localize('Multiplier X'),
            percentage: localize('Balance percentage X'),
            add: localize('Addition X'),
        };
        this.getInput('TRIGGER_ROW')?.setVisible(enabled);
        const showParameter = Object.prototype.hasOwnProperty.call(parameterLabels, system);
        this.getField('PARAMETER_LABEL')?.setValue(parameterLabels[system] || localize('Value X'));
        this.getInput('PARAMETER_ROW')?.setVisible(showParameter);
        this.getInput('RECOVERY_ROW')?.setVisible(system === 'cwr');
        if (this.rendered) this.render();
    },
    onchange(event) {
        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids?.includes(this.id)) {
            this.updateVisibleFields(this.getFieldValue('SYSTEM'));
        }
    },
    meta: makeMoneyMeta(
        'Money management setup',
        'Configure optional managed stake behavior and its win/loss activation trigger.',
        'money, martingale, percentage, compound, recovery, trigger'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_management_config = block => {
    const config = {
        system: block.getFieldValue('SYSTEM') || 'none',
        trigger: block.getFieldValue('TRIGGER') || 'loss',
        count: Math.max(1, Number(block.getFieldValue('TRIGGER_COUNT')) || 1),
        parameter: Math.max(0.01, Number(block.getFieldValue('PARAMETER')) || 2),
        recoveryMode: block.getFieldValue('RECOVERY_MODE') || 'martingale',
        recoveryParameter: Math.max(0.01, Number(block.getFieldValue('RECOVERY_PARAMETER')) || 2),
    };
    return `Bot.configureManagedMoneyManagement(${JSON.stringify(config)});\n`;
};

window.Blockly.Blocks.money_set_base_stake = {
    init() {
        this.jsonInit({
            message0: localize('Set base stake to %1'),
            args0: [{ type: 'input_value', name: 'AMOUNT', check: 'Number' }],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Sets the normal stake used by later money-management and purchase blocks.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Set base stake',
        'Sets the starting stake for money-management logic. Use a number or a variable.',
        'money, stake, base'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { AMOUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_set_base_stake = block =>
    `Bot.setManagedBaseStake(${numberCode(block, 'AMOUNT', '0.35')});\n`;

window.Blockly.Blocks.money_set_stake_variable = {
    init() {
        this.jsonInit({
            message0: localize('Set stake variable %1 to %2'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VAR',
                    variable: localize('stake'),
                },
                { type: 'input_value', name: 'AMOUNT', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Sets a stake variable and syncs the same value into managed stake.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Set stake variable',
        'Sets a user stake variable and makes purchase/hedge blocks able to reuse that value.',
        'money, stake, variable, set'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { AMOUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_set_stake_variable = block => {
    const stakeVar = variableName(block);
    const amount = numberCode(block, 'AMOUNT', '0.35');

    return `${stakeVar} = Bot.setManagedBaseStake(${amount});\n`;
};

window.Blockly.Blocks.money_apply_martingale = {
    init() {
        this.jsonInit({
            message0: localize('Multiply managed stake by %1'),
            args0: [{ type: 'input_value', name: 'FACTOR', check: 'Number' }],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize(
                'Multiplies the current managed stake by the factor. Place it anywhere your bot logic needs it.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Multiply managed stake',
        'Multiplies the current managed stake. The factor can be a number or variable.',
        'money, martingale, multiply, stake, factor'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { FACTOR: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_apply_martingale = block =>
    `Bot.applyManagedMartingale(${numberCode(block, 'FACTOR', '2')});\n`;

window.Blockly.Blocks.money_multiply_stake_variable = {
    init() {
        this.jsonInit({
            message0: localize('Multiply stake variable %1 by %2'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VAR',
                    variable: localize('stake'),
                },
                { type: 'input_value', name: 'FACTOR', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Multiplies a stake variable and syncs the result into managed stake.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Multiply stake variable',
        'Multiplies a chosen stake variable by a factor. Useful for martingale or any custom stake progression.',
        'money, stake, variable, martingale, multiply'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { FACTOR: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_multiply_stake_variable = block => {
    const stakeVar = variableName(block);
    const factor = numberCode(block, 'FACTOR', '2');

    return `${stakeVar} = Bot.applyManagedStake((Number(${stakeVar}) || Bot.getManagedStake()) * (${factor}));\n`;
};

window.Blockly.Blocks.money_stake_from_balance_percent = {
    init() {
        this.jsonInit({
            message0: localize('Set stake from balance % %1'),
            args0: [{ type: 'input_value', name: 'PERCENT', check: 'Number' }],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Sets stake from account balance percentage. Example: 10 means 10% of balance.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Stake from balance percent',
        'Calculates stake from account balance. The percent can be a number or variable.',
        'money, balance, percent, stake'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { PERCENT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_stake_from_balance_percent = block =>
    `Bot.setManagedStakeFromBalancePercent(${numberCode(block, 'PERCENT', '10')});\n`;

window.Blockly.Blocks.money_set_stake_variable_from_balance_percent = {
    init() {
        this.jsonInit({
            message0: localize('Set stake variable %1 from balance % %2'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VAR',
                    variable: localize('stake'),
                },
                { type: 'input_value', name: 'PERCENT', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize(
                'Calculates stake from balance percentage, saves it to a variable, and syncs managed stake.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Set stake variable from balance percent',
        'Calculates a stake from account balance and stores it in the chosen variable.',
        'money, balance, percent, stake, variable'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { PERCENT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_set_stake_variable_from_balance_percent = block => {
    const stakeVar = variableName(block);
    const percent = numberCode(block, 'PERCENT', '10');

    return `${stakeVar} = Bot.setManagedStakeFromBalancePercent(${percent});\n`;
};

window.Blockly.Blocks.money_reset_stake_to_base = {
    init() {
        this.jsonInit({
            message0: localize('Reset stake to base'),
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Returns current stake to the base stake after recovery or target logic.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Reset stake to base',
        'Resets the current managed stake to the saved base stake.',
        'money, reset, stake, base'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_reset_stake_to_base = () => 'Bot.resetManagedStake();\n';

window.Blockly.Blocks.money_reset_stake_variable_to_base = {
    init() {
        this.jsonInit({
            message0: localize('Reset stake variable %1 to base'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VAR',
                    variable: localize('stake'),
                },
            ],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Resets managed stake to base and saves the value into the chosen stake variable.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Reset stake variable to base',
        'Resets the chosen stake variable back to the saved base stake.',
        'money, stake, variable, reset, base'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_reset_stake_variable_to_base = block => {
    const stakeVar = variableName(block);

    return `${stakeVar} = Bot.resetManagedStake();\n`;
};

window.Blockly.Blocks.money_limit_max_stake = {
    init() {
        this.jsonInit({
            message0: localize('Limit max stake to %1'),
            args0: [{ type: 'input_value', name: 'MAX_STAKE', check: 'Number' }],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Caps the current stake and future managed stake calculations.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Limit max stake',
        'Sets the maximum stake allowed by money-management blocks.',
        'money, max, cap, stake'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { MAX_STAKE: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_limit_max_stake = block =>
    `Bot.limitManagedStake(${numberCode(block, 'MAX_STAKE', '10')});\n`;

window.Blockly.Blocks.money_limit_stake_variable = {
    init() {
        this.jsonInit({
            message0: localize('Limit stake variable %1 max to %2'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VAR',
                    variable: localize('stake'),
                },
                { type: 'input_value', name: 'MAX_STAKE', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Caps the chosen stake variable and syncs the capped value into managed stake.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Limit stake variable',
        'Caps a stake variable at a maximum value.',
        'money, stake, variable, max, cap'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { MAX_STAKE: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_limit_stake_variable = block => {
    const stakeVar = variableName(block);
    const maxStake = numberCode(block, 'MAX_STAKE', '10');

    return `Bot.limitManagedStake(${maxStake});\n${stakeVar} = Bot.applyManagedStake(Number(${stakeVar}) || Bot.getManagedStake());\n`;
};

window.Blockly.Blocks.money_stake_variable_value = {
    init() {
        this.jsonInit({
            message0: localize('stake variable %1'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VAR',
                    variable: localize('stake'),
                },
            ],
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...moneyBlockColours,
            tooltip: localize(
                'Use this round value block inside stake inputs. It reads the selected stake variable and falls back to managed stake.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Stake variable',
        'Round stake value block for purchase and hedge stake inputs. Defaults to the stake variable.',
        'money, stake, variable, round, amount'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_stake_variable_value = block => {
    const stakeVar = variableName(block);

    return [
        `(Number(${stakeVar}) || Bot.getManagedStake())`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.money_current_stake = {
    init() {
        this.jsonInit({
            message0: localize('current managed stake'),
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...moneyBlockColours,
            tooltip: localize('Returns the current stake after money-management rules.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Current managed stake',
        'Use this value in purchase or hedge stake inputs.',
        'money, current, stake, variable'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_current_stake = () => [
    'Bot.getManagedStake()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.money_save_current_stake_to_variable = {
    init() {
        this.jsonInit({
            message0: localize('Save current managed stake to %1'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VAR',
                    variable: localize('stake'),
                },
            ],
            previousStatement: null,
            nextStatement: null,
            ...moneyBlockColours,
            tooltip: localize('Copies the current managed stake into a variable so other blocks can use it.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'Save current managed stake to variable',
        'Copies current managed stake into a chosen variable.',
        'money, stake, variable, current'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_save_current_stake_to_variable = block => {
    const stakeVar = variableName(block);

    return `${stakeVar} = Bot.getManagedStake();\n`;
};

window.Blockly.Blocks.money_session_profit_check = {
    init() {
        this.jsonInit({
            message0: localize('session %1 reached at %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'MODE',
                    options: [
                        [localize('profit'), 'take_profit'],
                        [localize('loss'), 'stop_loss'],
                    ],
                },
                { type: 'input_value', name: 'AMOUNT', check: 'Number' },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...moneyBlockColours,
            tooltip: localize('Use in if blocks to check take-profit or stop-loss style session P/L thresholds.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'If session profit/loss reached',
        'Boolean condition for take-profit and stop-loss style logic.',
        'money, profit, loss, take profit, stop loss'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return { AMOUNT: null };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_session_profit_check = block => {
    const mode = block.getFieldValue('MODE') || 'take_profit';
    const amount = numberCode(block, 'AMOUNT', '10');

    return [
        `Bot.isSessionProfitTargetReached('${mode}', ${amount})`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.money_last_result_is = {
    init() {
        this.jsonInit({
            message0: localize('last result is %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'RESULT',
                    options: [
                        [localize('win'), 'win'],
                        [localize('loss'), 'loss'],
                    ],
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            ...moneyBlockColours,
            tooltip: localize('Use in if blocks to check whether the latest settled contract result was win or loss.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta: makeMoneyMeta(
        'If last result is win/loss',
        'Boolean condition for checking the latest settled contract result.',
        'money, result, win, loss, condition'
    ),
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.money_last_result_is = block => {
    const result = block.getFieldValue('RESULT') || 'win';

    return [`Bot.isLastContractResult('${result}')`, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

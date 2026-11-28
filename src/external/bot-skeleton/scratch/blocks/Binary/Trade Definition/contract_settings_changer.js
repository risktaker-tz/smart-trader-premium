import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import { excludeOptionFromContextMenu, modifyContextMenu } from '../../../utils';

/* eslint-disable */
const commonBlock = {
    colour: window.Blockly.Colours.Special1.colour,
    colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
    previousStatement: null,
    nextStatement: null,
    category: window.Blockly.Categories.Trade_Definition,
};

const numberCode = (block, input_name, fallback = '0') =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        input_name,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const withMenu = block => {
    block.customContextMenu = menu => {
        const menu_items = [localize('Enable Block'), localize('Disable Block')];
        excludeOptionFromContextMenu(menu, menu_items);
        modifyContextMenu(menu);
    };
    return block;
};

const setOptionCode = (key, value) => `
    window.BinaryBotDynamicTradeOptions = window.BinaryBotDynamicTradeOptions || {};
    window.BinaryBotDynamicTradeOptions.${key} = ${value};
`;

const setBarrierCode = (key, barrier_type, value) => `
    window.BinaryBotDynamicTradeOptions = window.BinaryBotDynamicTradeOptions || {};
    window.BinaryBotDynamicTradeOptions.${key} = '${barrier_type}' === 'absolute'
        ? String(${value})
        : '${barrier_type}' + String(${value});
`;

window.Blockly.Blocks.contract_settings_reset = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Reset dynamic contract settings'),
            ...commonBlock,
            tooltip: localize('Clears dynamic contract settings before applying a new contract setup.'),
        });
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Reset dynamic contract settings'),
            description: localize('Clears contract settings set by changer blocks.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_settings_reset = () => `
    window.BinaryBotDynamicTradeOptions = {};
    window.BinaryBotDynamicPurchaseContract = undefined;
`;

window.Blockly.Blocks.contract_duration_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set duration to: %1 %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'DURATIONTYPE_LIST',
                    options: config().DEFAULT_DURATION_DROPDOWN_OPTIONS,
                },
                {
                    type: 'input_value',
                    name: 'DURATION',
                    check: 'Number',
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets the duration used by the next dynamic contract purchase.'),
        });
        this.setInputsInline(true);
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set duration'),
            description: localize('Changes duration unit and value for dynamic contract switching.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_duration_changer = block => `
    ${setOptionCode('duration', `Number(${numberCode(block, 'DURATION', '1')})`)}
    ${setOptionCode('duration_unit', `'${block.getFieldValue('DURATIONTYPE_LIST') || 't'}'`)}
`;

window.Blockly.Blocks.contract_stake_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set stake to: %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'AMOUNT',
                    check: 'Number',
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets the stake amount used by the next dynamic contract purchase.'),
        });
        this.setInputsInline(true);
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set stake'),
            description: localize('Changes the stake for dynamic contract switching.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_stake_changer = block =>
    setOptionCode('amount', `Number(${numberCode(block, 'AMOUNT', '1')})`);

window.Blockly.Blocks.contract_prediction_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set prediction to: %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'PREDICTION',
                    check: 'Number',
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets the prediction/barrier digit used by digit contracts.'),
        });
        this.setInputsInline(true);
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set prediction'),
            description: localize('Required by digit contracts such as Matches, Differs, Over, Under, High Tick, and Low Tick.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_prediction_changer = block =>
    setOptionCode('prediction', `Number(${numberCode(block, 'PREDICTION', '5')})`);

window.Blockly.Blocks.contract_barrier_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set barrier to: %1 %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'BARRIEROFFSETTYPE_LIST',
                    options: [...config().BARRIER_TYPES, ...config().ABSOLUTE_BARRIER_DROPDOWN_OPTION],
                },
                {
                    type: 'input_value',
                    name: 'BARRIER',
                    check: 'Number',
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets one barrier for contracts that require a barrier.'),
        });
        this.setInputsInline(true);
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set barrier'),
            description: localize('Required by barrier contracts such as Higher/Lower and Touch/No Touch.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_barrier_changer = block =>
    setBarrierCode(
        'barrierOffset',
        block.getFieldValue('BARRIEROFFSETTYPE_LIST') || '+',
        numberCode(block, 'BARRIER', '1')
    );

window.Blockly.Blocks.contract_two_barriers_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set barriers to: %1 %2 and %3 %4'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'BARRIEROFFSETTYPE_LIST',
                    options: [...config().BARRIER_TYPES, ...config().ABSOLUTE_BARRIER_DROPDOWN_OPTION],
                },
                {
                    type: 'input_value',
                    name: 'BARRIER',
                    check: 'Number',
                },
                {
                    type: 'field_dropdown',
                    name: 'SECONDBARRIEROFFSETTYPE_LIST',
                    options: [...config().BARRIER_TYPES, ...config().ABSOLUTE_BARRIER_DROPDOWN_OPTION],
                },
                {
                    type: 'input_value',
                    name: 'SECOND_BARRIER',
                    check: 'Number',
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets two barriers for between/outside contracts.'),
        });
        this.setInputsInline(true);
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set two barriers'),
            description: localize('Required by contracts that use high and low barriers.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_two_barriers_changer = block => `
    ${setBarrierCode(
        'barrierOffset',
        block.getFieldValue('BARRIEROFFSETTYPE_LIST') || '+',
        numberCode(block, 'BARRIER', '1')
    )}
    ${setBarrierCode(
        'secondBarrierOffset',
        block.getFieldValue('SECONDBARRIEROFFSETTYPE_LIST') || '-',
        numberCode(block, 'SECOND_BARRIER', '1')
    )}
`;

window.Blockly.Blocks.contract_multiplier_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set multiplier to: %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'MULTIPLIER',
                    check: 'Number',
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets multiplier value for multiplier contracts.'),
        });
        this.setInputsInline(true);
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set multiplier'),
            description: localize('Required by multiplier contracts.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_multiplier_changer = block =>
    setOptionCode('multiplier', `Number(${numberCode(block, 'MULTIPLIER', '100')})`);

window.Blockly.Blocks.contract_accumulator_growth_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set accumulator growth rate to: %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'GROWTH_RATE',
                    check: 'Number',
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets growth rate for accumulator contracts.'),
        });
        this.setInputsInline(true);
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set accumulator growth rate'),
            description: localize('Required by accumulator contracts.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_accumulator_growth_changer = block =>
    setOptionCode('growth_rate', `Number(${numberCode(block, 'GROWTH_RATE', '0.01')})`);

window.Blockly.Blocks.contract_basis_changer = withMenu({
    init() {
        this.jsonInit({
            message0: localize('Set amount basis to: %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'BASIS',
                    options: [
                        [localize('Stake'), 'stake'],
                        [localize('Payout'), 'payout'],
                    ],
                },
            ],
            ...commonBlock,
            tooltip: localize('Sets whether amount is interpreted as stake or payout.'),
        });
        this.setMovable(true);
        this.setDeletable(true);
    },
    meta() {
        return {
            display_name: localize('Set amount basis'),
            description: localize('Switches the amount basis between stake and payout.'),
        };
    },
});

window.Blockly.JavaScript.javascriptGenerator.forBlock.contract_basis_changer = block =>
    setOptionCode('basis', `'${block.getFieldValue('BASIS') || 'stake'}'`);

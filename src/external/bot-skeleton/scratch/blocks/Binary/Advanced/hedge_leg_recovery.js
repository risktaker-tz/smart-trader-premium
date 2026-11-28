import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const numberCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const recoveryColours = {
    colour: window.Blockly.Colours.Special2.colour,
    colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
    colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
};

window.Blockly.Blocks.advanced_independent_hedge_leg_recovery = {
    init() {
        this.jsonInit({
            message0: localize('Independent hedge leg recovery %1'),
            message1: localize('Base stake %1 Martingale factor %2'),
            message2: localize('Apply recovery to winning leg %1'),
            args0: [
                {
                    type: 'field_checkbox',
                    name: 'ENABLED',
                    checked: false,
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'BASE_STAKE',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'FACTOR',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'field_checkbox',
                    name: 'RECOVER_WINNING_LEG',
                    checked: false,
                },
            ],
            previousStatement: null,
            nextStatement: null,
            ...recoveryColours,
            tooltip: localize(
                'When enabled, simultaneous configured-contract hedges use independent leg stakes. Losing-leg recovery is default; the optional toggle moves recovery to the winning leg instead.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta() {
        return {
            display_name: localize('Independent hedge leg recovery'),
            description: localize(
                'Overrides normal money-management for simultaneous configured-contract hedges and applies martingale independently to each hedge leg until the combined hedge returns to profit.'
            ),
            key_words: localize('hedge, leg recovery, martingale, losing leg, winning leg, simultaneous contracts'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            BASE_STAKE: null,
            FACTOR: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_independent_hedge_leg_recovery = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    const recoverWinningLeg = block.getFieldValue('RECOVER_WINNING_LEG') === 'TRUE';
    const baseStake = numberCode(block, 'BASE_STAKE', 'Bot.getManagedStake()');
    const factor = numberCode(block, 'FACTOR', '2');

    return `Bot.configureConfiguredHedgeLegRecovery({ enabled: ${enabled}, baseStake: ${baseStake}, factor: ${factor}, recoverWinningLeg: ${recoverWinningLeg} });\n`;
};

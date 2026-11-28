import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import { modifyContextMenu } from '../../../utils';

const contractOptions = () => {
    const seen = new Set();
    return Object.values(config().opposites)
        .flat()
        .flatMap(contract => Object.entries(contract))
        .filter(([value]) => {
            if (seen.has(value)) return false;
            seen.add(value);
            return true;
        })
        .map(([value, label]) => [label, value]);
};

const moneyManagementOptions = () => [
    [localize('Martingale X'), 'martingale'],
    [localize('Percentage X'), 'percentage'],
    [localize('Add X'), 'add'],
    [localize('Compound win'), 'compound_win'],
    [localize('Compound loss'), 'compound_loss'],
    [localize('Compound recovery set'), 'cwr'],
];

window.Blockly.Blocks.trade_definition_prediction_mode = {
    init() {
        this.jsonInit({
            message0: localize('Prediction mode: %1'),
            message1: localize('Hedging configuration: %1'),
            message2: localize('First leg %1 prediction %2'),
            message3: localize('Second leg %1 prediction %2'),
            message4: localize('First leg money management %1 value X %2'),
            message5: localize('Second leg money management %1 value X %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'PREDICTION_MODE',
                    options: [
                        [localize('Standard prediction'), 'standard'],
                        [localize('Hedging prediction'), 'hedging'],
                    ],
                },
            ],
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'HEDGE_MODE',
                    options: [
                        [localize('None'), 'none'],
                        [localize('Mirror hedge'), 'mirror'],
                        [localize('Custom hedge'), 'custom'],
                    ],
                },
            ],
            args2: [
                { type: 'field_dropdown', name: 'LEG_A_CONTRACT', options: contractOptions() },
                { type: 'field_number', name: 'LEG_A_PREDICTION', value: 5, min: 0, max: 9, precision: 1 },
            ],
            args3: [
                { type: 'field_dropdown', name: 'LEG_B_CONTRACT', options: contractOptions() },
                { type: 'field_number', name: 'LEG_B_PREDICTION', value: 4, min: 0, max: 9, precision: 1 },
            ],
            args4: [
                { type: 'field_dropdown', name: 'LEG_A_MM', options: moneyManagementOptions() },
                { type: 'field_number', name: 'LEG_A_MM_VALUE', value: 2, min: 0.01, precision: 0.01 },
            ],
            args5: [
                { type: 'field_dropdown', name: 'LEG_B_MM', options: moneyManagementOptions() },
                { type: 'field_number', name: 'LEG_B_MM_VALUE', value: 2, min: 0.01, precision: 0.01 },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Standard prediction preserves normal trading. Hedging prediction can mirror the selected contract or synchronize two custom compatible contracts.'
            ),
            category: window.Blockly.Categories.Trade_Definition,
        });
        this.getField('PREDICTION_MODE').setValidator(value => {
            this.updateVisibleFields(value, this.getFieldValue('HEDGE_MODE'));
            return value;
        });
        this.getField('HEDGE_MODE').setValidator(value => {
            this.updateVisibleFields(this.getFieldValue('PREDICTION_MODE'), value);
            return value;
        });
        this.updateVisibleFields('standard', 'none');
    },
    updateVisibleFields(predictionMode, hedgeMode) {
        const hedging = predictionMode === 'hedging';
        const enabled = hedging && hedgeMode !== 'none';
        const custom = enabled && hedgeMode === 'custom';

        this.getField('HEDGE_MODE')?.setVisible(hedging);
        this.getField('LEG_A_CONTRACT')?.setVisible(custom);
        this.getField('LEG_A_PREDICTION')?.setVisible(custom);
        this.getField('LEG_B_CONTRACT')?.setVisible(custom);
        this.getField('LEG_B_PREDICTION')?.setVisible(custom);
        this.getField('LEG_A_MM')?.setVisible(enabled);
        this.getField('LEG_A_MM_VALUE')?.setVisible(enabled);
        this.getField('LEG_B_MM')?.setVisible(enabled);
        this.getField('LEG_B_MM_VALUE')?.setVisible(enabled);
        if (this.rendered) this.render();
    },
    onchange(event) {
        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids?.includes(this.id)) {
            this.updateVisibleFields(this.getFieldValue('PREDICTION_MODE'), this.getFieldValue('HEDGE_MODE'));
        }
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_prediction_mode = () => '';

import { localize } from '@deriv-com/translations';
import { excludeOptionFromContextMenu, modifyContextMenu } from '../../../utils';

window.Blockly.Blocks.trade_definition_stake = {
    init() {
        this.jsonInit({
            message0: localize('Stake: %1 %2 %3'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'MODE',
                    options: [
                        [localize('Fixed stake'), 'fixed'],
                        [localize('Percentage of balance'), 'percentage'],
                    ],
                },
                {
                    type: 'field_number',
                    name: 'VALUE',
                    value: 1,
                    min: 0.01,
                    max: 100,
                    precision: 0.01,
                },
                {
                    type: 'field_label',
                    name: 'UNIT',
                    text: '',
                },
            ],
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Use a fixed stake or calculate each stake from the current account balance.'),
            previousStatement: null,
            nextStatement: null,
        });
        this.setMovable(false);
        this.setDeletable(false);
        this.getField('MODE').setValidator(mode => {
            this.updateMode(mode);
            return mode;
        });
        this.updateMode('fixed');
    },
    updateMode(mode) {
        const valueField = this.getField('VALUE');
        valueField?.setConstraints(0.01, mode === 'percentage' ? 100 : Infinity, 0.01);
        this.getField('UNIT')?.setValue(mode === 'percentage' ? '%' : '');
        if (this.rendered) this.render();
    },
    onchange(event) {
        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids?.includes(this.id)) {
            this.updateMode(this.getFieldValue('MODE'));
        }
    },
    customContextMenu(menu) {
        const menuItems = [localize('Enable Block'), localize('Disable Block')];
        excludeOptionFromContextMenu(menu, menuItems);
        modifyContextMenu(menu);
    },
    enforceLimitations: window.Blockly.Blocks.trade_definition_market.enforceLimitations,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_stake = () => '';

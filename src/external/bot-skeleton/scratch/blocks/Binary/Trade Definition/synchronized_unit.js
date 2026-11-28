import { localize } from '@deriv-com/translations';

window.Blockly.Blocks.synchronized_unit_dropdown = {
    init() {
        this.jsonInit({
            message0: '%1',
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'SYNC_UNIT',
                    options: [
                        [localize('ticks'), 'ticks'],
                        [localize('seconds'), 'seconds'],
                        [localize('minutes'), 'minutes'],
                        [localize('hours'), 'hours'],
                        [localize('days'), 'days'],
                    ],
                },
            ],
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
        });
    },
    meta() {
        return {
            display_name: localize('Synchronized unit'),
            description: localize('Dropdown selection of ticks, seconds, minutes, hours, or days.'),
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.synchronized_unit_dropdown = block => {
    const unit = block.getFieldValue('SYNC_UNIT') || 'ticks';
    return [`'${unit}'`, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

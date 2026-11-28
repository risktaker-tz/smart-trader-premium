import { localize } from '@deriv-com/translations';
import { modifyContextMenu, runGroupedEvents } from '../../../utils';
import { minusIconDark, plusIconDark } from '../../images';

const valueCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const rankOptions = [
    [localize('top'), 'top'],
    [localize('least'), 'least'],
];

const matchOptions = [
    [localize('are'), 'is'],
    [localize('are not'), 'is_not'],
];

const breakoutModeOptions = [
    [localize('any outside monitored'), 'any'],
    [localize('only if in list'), 'list'],
];

const digitZoneNotificationXml = {
    ON_MONITORING: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">info</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="hedge_digit_zone_event_details" />
            </value>
        </block>`,
    ON_ARMED: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">info</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="hedge_digit_zone_event_details" />
            </value>
        </block>`,
    ON_BREAKOUT: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">success</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="hedge_digit_zone_event_details" />
            </value>
        </block>`,
    ON_IGNORED: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">warn</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="hedge_digit_zone_event_details" />
            </value>
        </block>`,
};

const getBlockNodeFromXml = blockXml => {
    const dom = window.Blockly.utils.xml.textToDom(blockXml);
    return dom.nodeName === 'block' ? dom : dom.querySelector?.('block') || dom.firstElementChild || dom.firstChild;
};

const addDigitZoneReplaceKey = (code, eventName, blockId) =>
    code.replace(
        /Bot\.notify\(\{([^}]*block_id:\s*'([^']+)'[^}]*)\}\);/g,
        `Bot.notify({$1, replace_key: 'digit-zone:${eventName}:${blockId}' });`
    );

const MIN_DIGIT_LIST_ITEMS = 1;
const MAX_DIGIT_LIST_ITEMS = 10;

const appendDigitListInput = (block, index) => {
    block.appendValueInput(`DIGIT${index}`).appendField(index === 0 ? localize('digits') : localize('or'));
};

const appendDigitListControls = block => {
    if (block.getInput('DIGIT_LIST_CONTROLS')) {
        block.removeInput('DIGIT_LIST_CONTROLS');
    }

    const add_image = new window.Blockly.FieldImage(plusIconDark, 25, 25, '+', block.addDigitInput.bind(block));
    const remove_image = new window.Blockly.FieldImage(
        minusIconDark,
        25,
        25,
        '-',
        block.removeLastDigitInput.bind(block)
    );

    block
        .appendDummyInput('DIGIT_LIST_CONTROLS')
        .appendField(add_image)
        .appendField(remove_image)
        .appendField(localize('add/remove digit'));
};

window.Blockly.Blocks.hedge_digit_list = {
    init() {
        this.itemCount_ = 2;
        this.jsonInit({
            message0: localize('digit list'),
            output: 'Array',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Creates a digit list from numbers, variables, prompts, or calculated values.'),
            category: window.Blockly.Categories.Hedging,
        });

        for (let i = 0; i < this.itemCount_; i++) {
            appendDigitListInput(this, i);
        }
        appendDigitListControls(this);
    },
    mutationToDom() {
        const container = document.createElement('mutation');
        container.setAttribute('items', this.itemCount_);
        return container;
    },
    domToMutation(xmlElement) {
        const items = Math.min(
            MAX_DIGIT_LIST_ITEMS,
            Math.max(MIN_DIGIT_LIST_ITEMS, Number(xmlElement.getAttribute('items')) || 2)
        );

        if (this.getInput('DIGIT_LIST_CONTROLS')) {
            this.removeInput('DIGIT_LIST_CONTROLS');
        }
        for (let i = 0; this.getInput(`DIGIT${i}`); i++) {
            this.removeInput(`DIGIT${i}`);
        }

        this.itemCount_ = items;
        for (let i = 0; i < this.itemCount_; i++) {
            appendDigitListInput(this, i);
        }
        appendDigitListControls(this);
    },
    addDigitInput() {
        if (this.workspace.options.readOnly || window.Blockly.derivWorkspace.isFlyoutVisible) {
            return;
        }
        if (this.itemCount_ >= MAX_DIGIT_LIST_ITEMS) {
            return;
        }

        runGroupedEvents(false, () => {
            if (this.getInput('DIGIT_LIST_CONTROLS')) {
                this.removeInput('DIGIT_LIST_CONTROLS');
            }
            appendDigitListInput(this, this.itemCount_);
            this.itemCount_ += 1;
            appendDigitListControls(this);
            this.renderEfficiently();
        });
    },
    removeLastDigitInput() {
        if (this.workspace.options.readOnly || window.Blockly.derivWorkspace.isFlyoutVisible) {
            return;
        }
        if (this.itemCount_ <= MIN_DIGIT_LIST_ITEMS) {
            return;
        }

        runGroupedEvents(false, () => {
            if (this.getInput('DIGIT_LIST_CONTROLS')) {
                this.removeInput('DIGIT_LIST_CONTROLS');
            }
            this.itemCount_ -= 1;
            this.removeInput(`DIGIT${this.itemCount_}`);
            appendDigitListControls(this);
            this.renderEfficiently();
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta() {
        return {
            display_name: localize('Digit list'),
            description: localize('Builds a reusable digit list from direct numbers or variables.'),
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_list = block => {
    const digits = [];

    for (let i = 0; i < block.itemCount_; i++) {
        digits.push(valueCode(block, `DIGIT${i}`, '0'));
    }

    return [`[${digits.join(', ')}]`, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

window.Blockly.Blocks.hedge_last_digits_in_list = {
    init() {
        this.jsonInit({
            message0: localize('if last %1 digit(s) are only from %2'),
            args0: [
                {
                    type: 'input_value',
                    name: 'COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'DIGITS',
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize(
                'Checks whether the latest user-defined number of digits all belong to the editable watched digit list.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Repeated Digit Zone'),
            description: localize(
                'Detects a configurable repeated or mixed digit zone, for example last 2 digits only from 4 or 5.'
            ),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            COUNT: null,
            DIGITS: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_last_digits_in_list = block => {
    const count = valueCode(block, 'COUNT', '2');
    const digits = valueCode(block, 'DIGITS', '[4, 5]');

    return [`Bot.areLastDigitsInList(${count}, ${digits})`, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

window.Blockly.Blocks.hedge_digit_breakout_from_list = {
    init() {
        this.jsonInit({
            message0: localize('after last %1 digit(s) stayed inside %2 wait for breakout %3 %4'),
            args0: [
                {
                    type: 'input_value',
                    name: 'COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'WATCHED_DIGITS',
                },
                {
                    type: 'field_dropdown',
                    name: 'BREAKOUT_MODE',
                    options: breakoutModeOptions,
                },
                {
                    type: 'input_value',
                    name: 'BREAKOUT_DIGITS',
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize(
                'Arms when the latest user-defined digits are inside the watched list, then returns true only when the next qualifying breakout digit appears.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Breakout After Digit Zone'),
            description: localize(
                'Waits for a watched digit zone first, then confirms the first valid breakout digit for entry.'
            ),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            COUNT: null,
            WATCHED_DIGITS: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_breakout_from_list = block => {
    const count = valueCode(block, 'COUNT', '2');
    const watchedDigits = valueCode(block, 'WATCHED_DIGITS', '[4, 5]');
    const breakoutDigits =
        block.getFieldValue('BREAKOUT_MODE') === 'list' ? valueCode(block, 'BREAKOUT_DIGITS', '[3, 6]') : '[]';

    return [
        `Bot.isDigitBreakoutFromList(${count}, ${watchedDigits}, ${breakoutDigits})`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.hedge_distinct_digit_breakout_from_list = {
    init() {
        this.jsonInit({
            message0: localize('after %1 different digit(s) from %2 wait for breakout %3 %4'),
            args0: [
                {
                    type: 'input_value',
                    name: 'COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'WATCHED_DIGITS',
                },
                {
                    type: 'field_dropdown',
                    name: 'BREAKOUT_MODE',
                    options: breakoutModeOptions,
                },
                {
                    type: 'input_value',
                    name: 'BREAKOUT_DIGITS',
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize(
                'Arms only after the live setup contains the required number of different digits. Repeated identical digits count as one.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Distinct Digit Breakout'),
            description: localize(
                'Requires different setup digits before breakout. Example: 0,0,0 counts as one, but 0,2,1 counts as three.'
            ),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            COUNT: null,
            WATCHED_DIGITS: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_distinct_digit_breakout_from_list = block => {
    const count = valueCode(block, 'COUNT', '3');
    const watchedDigits = valueCode(block, 'WATCHED_DIGITS', '[0, 1, 2, 8, 9]');
    const breakoutDigits =
        block.getFieldValue('BREAKOUT_MODE') === 'list' ? valueCode(block, 'BREAKOUT_DIGITS', '[3, 4, 5, 6, 7]') : '[]';

    return [
        `Bot.isDistinctDigitBreakoutFromList(${count}, ${watchedDigits}, ${breakoutDigits})`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.hedge_digit_zone_notifications = {
    init() {
        this.jsonInit({
            message0: localize('Digit zone notifications'),
            message1: localize('while monitoring latest digits %1'),
            message2: localize('when zone is armed %1'),
            message3: localize('when breakout is confirmed %1'),
            message4: localize('when breakout is ignored %1'),
            args1: [
                {
                    type: 'input_statement',
                    name: 'ON_MONITORING',
                },
            ],
            args2: [
                {
                    type: 'input_statement',
                    name: 'ON_ARMED',
                },
            ],
            args3: [
                {
                    type: 'input_statement',
                    name: 'ON_BREAKOUT',
                },
            ],
            args4: [
                {
                    type: 'input_statement',
                    name: 'ON_IGNORED',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize(
                'Runs editable notification blocks for the latest digit-zone event. Place it after a digit-zone condition block has checked the live ticks.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Digit zone notifications'),
            description: localize(
                'Editable notifications for repeated digit zones, confirmed breakouts, and ignored breakout digits.'
            ),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (
            !this.workspace ||
            this.workspace.options.readOnly ||
            window.Blockly.derivWorkspace.isFlyoutVisible ||
            this.has_loaded_default_notifications
        ) {
            return;
        }

        if (event.type !== window.Blockly.Events.BLOCK_CREATE || !event.ids?.includes(this.id)) {
            return;
        }

        this.has_loaded_default_notifications = true;
        window.setTimeout(() => this.loadDefaultNotifications(), 0);
    },
    loadDefaultNotifications() {
        if (!this.workspace || this.isDisposed?.()) {
            return;
        }

        runGroupedEvents(false, () => {
            Object.entries(digitZoneNotificationXml).forEach(([inputName, blockXml]) => {
                const input = this.getInput(inputName);

                if (!input?.connection || input.connection.targetBlock()) {
                    return;
                }

                const blockNode = getBlockNodeFromXml(blockXml);
                const block = window.Blockly.Xml.domToBlock(blockNode, this.workspace);

                input.connection.connect(block.previousConnection);
                block.initSvg();
                block.renderEfficiently();
            });
        });
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_notifications = block => {
    const monitoringCode = addDigitZoneReplaceKey(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_MONITORING'),
        'monitoring',
        block.id
    );
    const armedCode = addDigitZoneReplaceKey(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ARMED'),
        'armed',
        block.id
    );
    const breakoutCode = addDigitZoneReplaceKey(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_BREAKOUT'),
        'breakout',
        block.id
    );
    const ignoredCode = addDigitZoneReplaceKey(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_IGNORED'),
        'ignored',
        block.id
    );
    const eventVar = `digit_zone_event_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;

    return `var ${eventVar} = Bot.consumeDigitZoneEvent();
if (${eventVar} === 'monitoring') {
${monitoringCode}}
if (${eventVar} === 'armed') {
${armedCode}}
if (${eventVar} === 'breakout') {
${breakoutCode}}
if (${eventVar} === 'ignored') {
${ignoredCode}}\n`;
};

window.Blockly.Blocks.hedge_notify_latest_digit_chain = {
    init() {
        this.jsonInit({
            message0: localize('notify latest digit chain %1 title %2'),
            args0: [
                {
                    type: 'input_value',
                    name: 'COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'TITLE',
                    check: 'String',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Shows an updating Journal notification with the latest live digit chain.'),
            category: window.Blockly.Categories.Hedging,
        });
        this.setInputsInline(true);
    },
    meta() {
        return {
            display_name: localize('Notify latest digit chain'),
            description: localize(
                'Use in purchase conditions to show the latest live digits the bot is monitoring. The notification updates instead of filling the Journal with repeated rows.'
            ),
            key_words: localize('digit, chain, latest, journal, notification'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            COUNT: null,
            TITLE: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_notify_latest_digit_chain = block => {
    const count = valueCode(block, 'COUNT', '10');
    const title = valueCode(block, 'TITLE', "'Monitoring digit pattern'");
    const blockId = block.id;

    return `Bot.notify({
    className: 'journal__text--info journal__text--live-chain',
    message: String(${title}) + ' | Latest ' + ${count} + ' digits: ' + Bot.getLatestDigitChain(${count}),
    sound: 'silent',
    block_id: '${blockId}',
    replace_key: 'digit-chain:${blockId}'
});\n`;
};

window.Blockly.Blocks.hedge_digit_zone_event_title = {
    init() {
        this.jsonInit({
            message0: localize('digit zone event title'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest repeated digit zone event title.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digit zone event title'),
            description: localize('Use inside notification/text blocks to show the latest digit-zone event title.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_event_title = () => [
    'Bot.getDigitZoneEventTitle()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_digit_zone_event_details = {
    init() {
        this.jsonInit({
            message0: localize('digit zone event details'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest setup digits, watched zone, or breakout digit details.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digit zone event details'),
            description: localize('Use inside notification/text blocks to show exactly which digits triggered the event.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_event_details = () => [
    'Bot.getDigitZoneEventDetails()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_digit_zone_setup_digits = {
    init() {
        this.jsonInit({
            message0: localize('digit zone setup digits'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest matched setup digits, for example 4,5.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digit zone setup digits'),
            description: localize('Use inside custom notifications to show the last matched watched digits.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_setup_digits = () => [
    'Bot.getDigitZoneSetupDigits()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_digit_zone_latest_digits = {
    init() {
        this.jsonInit({
            message0: localize('digit zone latest digits'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest live digit list used by the digit-zone monitor.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digit zone latest digits'),
            description: localize('Use inside custom notifications to show the latest live digits being monitored.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_latest_digits = () => [
    'Bot.getDigitZoneLatestDigits()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_digit_zone_watched_digits = {
    init() {
        this.jsonInit({
            message0: localize('digit zone watched digits'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the watched digit list used by the latest digit-zone event.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digit zone watched digits'),
            description: localize('Use inside custom notifications to show the configured watched digit zone.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_watched_digits = () => [
    'Bot.getDigitZoneWatchedDigits()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_digit_zone_breakout_digit = {
    init() {
        this.jsonInit({
            message0: localize('digit zone breakout digit'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest breakout digit.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digit zone breakout digit'),
            description: localize('Use inside custom notifications to show which digit confirmed or ignored breakout.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_breakout_digit = () => [
    'Bot.getDigitZoneBreakoutDigit()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_digit_zone_allowed_breakout_digits = {
    init() {
        this.jsonInit({
            message0: localize('digit zone allowed breakout digits'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the custom allowed breakout digits, or blank when any outside digit is allowed.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digit zone allowed breakout digits'),
            description: localize('Use inside custom notifications to show the allowed breakout digit list.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digit_zone_allowed_breakout_digits = () => [
    'Bot.getDigitZoneAllowedBreakoutDigits()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_breakout_digit_in_list = {
    init() {
        this.jsonInit({
            message0: localize('breakout digit is in %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'DIGITS',
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks the latest confirmed breakout digit against a custom digit list.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Breakout digit is in list'),
            description: localize('Use after the breakout block when only selected breakout digits should be traded.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_breakout_digit_in_list = block => {
    const digits = valueCode(block, 'DIGITS', '[3, 6]');

    return [
        `Bot.isLastDigitBreakoutInList(${digits})`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.hedge_digits_in_distribution_rank = {
    init() {
        this.jsonInit({
            message0: localize('digits %1 %2 in %3 %4 distribution'),
            args0: [
                {
                    type: 'input_value',
                    name: 'DIGITS',
                },
                {
                    type: 'field_dropdown',
                    name: 'MATCH_MODE',
                    options: matchOptions,
                },
                {
                    type: 'field_dropdown',
                    name: 'RANK_MODE',
                    options: rankOptions,
                },
                {
                    type: 'input_value',
                    name: 'RANK_COUNT',
                    check: 'Number',
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks whether any selected digit is inside the top or least X digit distribution.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Digits in top/least distribution'),
            description: localize('Use with a NOT block to ignore signals when watched digits are too common or too rare.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_digits_in_distribution_rank = block => {
    const digits = valueCode(block, 'DIGITS', '[4, 5]');
    const count = valueCode(block, 'RANK_COUNT', '3');
    const mode = block.getFieldValue('RANK_MODE');
    const isNot = block.getFieldValue('MATCH_MODE') === 'is_not';

    return [
        `${isNot ? '!' : ''}Bot.areDigitsInDistributionRank(${digits}, ${count}, '${mode}')`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.hedge_breakout_in_distribution_rank = {
    init() {
        this.jsonInit({
            message0: localize('breakout digit %1 in %2 %3 distribution'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'MATCH_MODE',
                    options: matchOptions,
                },
                {
                    type: 'field_dropdown',
                    name: 'RANK_MODE',
                    options: rankOptions,
                },
                {
                    type: 'input_value',
                    name: 'RANK_COUNT',
                    check: 'Number',
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Checks whether the confirmed breakout digit is inside the top or least X digits.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Breakout digit in top/least distribution'),
            description: localize('Filters a breakout by where its digit ranks in the recent digit distribution.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_breakout_in_distribution_rank = block => {
    const count = valueCode(block, 'RANK_COUNT', '3');
    const mode = block.getFieldValue('RANK_MODE');
    const isNot = block.getFieldValue('MATCH_MODE') === 'is_not';

    const code = `Bot.isLastDigitBreakoutInDistributionRank(${count}, '${mode}')`;

    return [isNot ? `!(${code})` : code, window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC];
};

window.Blockly.Blocks.hedge_reset_digit_breakout = {
    init() {
        this.jsonInit({
            message0: localize('reset digit breakout state'),
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Clears the armed digit breakout memory before a fresh analysis cycle.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Reset digit breakout state'),
            description: localize('Clears the saved digit breakout state.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_reset_digit_breakout = () =>
    'Bot.resetDigitBreakoutState();\n';

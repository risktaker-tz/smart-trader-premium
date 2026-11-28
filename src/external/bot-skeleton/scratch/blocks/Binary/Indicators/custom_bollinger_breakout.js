import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import { modifyContextMenu, runGroupedEvents } from '../../../utils';

/* eslint-disable */
const timeframeOptions = [[localize('Default'), 'default'], ...config().candleIntervals.slice(1)];

const applyToOptions = [
    [localize('Close'), 'close'],
    [localize('Open'), 'open'],
    [localize('High'), 'high'],
    [localize('Low'), 'low'],
];

const breakoutOptions = [
    [localize('Closed candle above upper band'), 'above_upper'],
    [localize('Closed candle below lower band'), 'below_lower'],
    [localize('Closed candle above middle band'), 'above_middle'],
    [localize('Closed candle below middle band'), 'below_middle'],
    [localize('Closed above upper band from below'), 'above_upper_from_below'],
    [localize('Closed below upper band from above'), 'below_upper_from_above'],
    [localize('Closed above middle band from below'), 'above_middle_from_below'],
    [localize('Closed below middle band from above'), 'below_middle_from_above'],
    [localize('Closed above lower band from below'), 'above_lower_from_below'],
    [localize('Closed below lower band from above'), 'below_lower_from_above'],
];

const conditionModeOptions = [
    [localize('None'), 'none'],
    [localize('AND'), 'and'],
    [localize('OR'), 'or'],
];

const directionOptions = [
    [localize('Both'), 'both'],
    [localize('Rise'), 'rise'],
    [localize('Fall'), 'fall'],
];

const numberCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const getBlockNodeFromXml = blockXml => {
    const dom = window.Blockly.utils.xml.textToDom(blockXml);
    return dom.nodeName === 'block' ? dom : dom.querySelector?.('block') || dom.firstElementChild || dom.firstChild;
};

const runsHedgeSignalNotificationXml = {
    ON_ANALYSIS: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">info</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="bollinger_ma_runs_hedge_event_title" />
            </value>
        </block>`,
    ON_ARMED: `
        <block type="text_join">
            <field name="VARIABLE">only_runs_hedge_message</field>
            <statement name="STACK">
                <block type="text_statement">
                    <value name="TEXT">
                        <block type="bollinger_ma_runs_hedge_event_title" />
                    </value>
                    <next>
                        <block type="text_statement">
                            <value name="TEXT">
                                <shadow type="text">
                                    <field name="TEXT">Latest ticks:</field>
                                </shadow>
                            </value>
                            <next>
                                <block type="text_statement">
                                    <value name="TEXT">
                                        <block type="bollinger_ma_runs_hedge_latest_ticks" />
                                    </value>
                                </block>
                            </next>
                        </block>
                    </next>
                </block>
            </statement>
            <next>
                <block type="notify">
                    <field name="NOTIFICATION_TYPE">info</field>
                    <field name="NOTIFICATION_SOUND">silent</field>
                    <value name="MESSAGE">
                        <block type="variables_get">
                            <field name="VAR">only_runs_hedge_message</field>
                        </block>
                    </value>
                </block>
            </next>
        </block>`,
    ON_PULLBACK: `
        <block type="text_join">
            <field name="VARIABLE">only_runs_hedge_message</field>
            <statement name="STACK">
                <block type="text_statement">
                    <value name="TEXT">
                        <block type="bollinger_ma_runs_hedge_event_title" />
                    </value>
                    <next>
                        <block type="text_statement">
                            <value name="TEXT">
                                <shadow type="text">
                                    <field name="TEXT">Latest ticks:</field>
                                </shadow>
                            </value>
                            <next>
                                <block type="text_statement">
                                    <value name="TEXT">
                                        <block type="bollinger_ma_runs_hedge_latest_ticks" />
                                    </value>
                                </block>
                            </next>
                        </block>
                    </next>
                </block>
            </statement>
            <next>
                <block type="notify">
                    <field name="NOTIFICATION_TYPE">info</field>
                    <field name="NOTIFICATION_SOUND">silent</field>
                    <value name="MESSAGE">
                        <block type="variables_get">
                            <field name="VAR">only_runs_hedge_message</field>
                        </block>
                    </value>
                </block>
            </next>
        </block>`,
    ON_ENTRY: `
        <block type="text_join">
            <field name="VARIABLE">only_runs_hedge_message</field>
            <statement name="STACK">
                <block type="text_statement">
                    <value name="TEXT">
                        <block type="bollinger_ma_runs_hedge_event_title" />
                    </value>
                    <next>
                        <block type="text_statement">
                            <value name="TEXT">
                                <shadow type="text">
                                    <field name="TEXT">Latest ticks:</field>
                                </shadow>
                            </value>
                            <next>
                                <block type="text_statement">
                                    <value name="TEXT">
                                        <block type="bollinger_ma_runs_hedge_latest_ticks" />
                                    </value>
                                </block>
                            </next>
                        </block>
                    </next>
                </block>
            </statement>
            <next>
                <block type="notify">
                    <field name="NOTIFICATION_TYPE">success</field>
                    <field name="NOTIFICATION_SOUND">silent</field>
                    <value name="MESSAGE">
                        <block type="variables_get">
                            <field name="VAR">only_runs_hedge_message</field>
                        </block>
                    </value>
                </block>
            </next>
        </block>`,
    ON_INVALIDATED: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">warn</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="bollinger_ma_runs_hedge_event_title" />
            </value>
        </block>`,
};

const bollingerConfigCode = block => `{
    direction: '${block.getFieldValue('DIRECTION') || 'both'}',
    breakoutRule: '${block.getFieldValue('BREAKOUT_RULE') || 'above_upper'}',
    conditionMode: '${block.getFieldValue('CONDITION_MODE') || 'none'}',
    extraBreakoutRule: '${block.getFieldValue('EXTRA_BREAKOUT_RULE') || 'above_middle'}',
    timeframe: '${block.getFieldValue('TIMEFRAME') || 'default'}',
    applyTo: '${block.getFieldValue('APPLY_TO') || 'close'}',
    period: ${numberCode(block, 'PERIOD', '10')},
    deviation: ${numberCode(block, 'DEVIATION', '0.9')},
    shift: ${numberCode(block, 'SHIFT', '0')},
    pullbackTicks: ${numberCode(block, 'PULLBACK_TICKS', '3')},
    entryDirection: '${block.getFieldValue('ENTRY_DIRECTION') || 'rise'}',
    recoveryTrades: ${numberCode(block, 'RECOVERY_TRADES', '1')},
    maxWinsThreshold: ${numberCode(block, 'MAX_WINS_THRESHOLD', '3')},
}`;

const bollingerRequiredValueInputs = () => ({
    PERIOD: null,
    DEVIATION: null,
    SHIFT: null,
    PULLBACK_TICKS: null,
    RECOVERY_TRADES: null,
    MAX_WINS_THRESHOLD: null,
});

const upgradeBreakoutNotificationCode = code =>
    code
        .replace(
            /message:\s*(['"])Bollinger: breakout confirmed, waiting for entry ticks\1/g,
            "message: [Bot.getBollingerBreakoutRecoveryEventTitle(), '\\nLatest 20 ticks:', Bot.getBollingerBreakoutRecoveryLatestTicks()].join(' ')"
        )
        .replace(
            /Bot\.notify\(\{([^}]*block_id:\s*'([^']+)'[^}]*)\}\);/g,
            "Bot.notify({$1, replace_key: 'bollinger-breakout:$2' });"
        );

const stabilizeRunsHedgeNotificationCode = code =>
    code.replace(
        /Bot\.notify\(\{([^}]*block_id:\s*'([^']+)'[^}]*)\}\);/g,
        "Bot.notify({$1, replace_key: 'bollinger-ma-runs:$2' });"
    );

window.Blockly.Blocks.custom_bollinger_breakout_statement = {
    init() {
        this.jsonInit({
            message0: localize('set {{ variable }} to CUSTOM BOLLINGER BAND signal', {
                variable: '%1',
            }),
            message1: localize('Direction mode: %1'),
            message2: localize('Primary candle condition: %1'),
            message3: localize('Extra condition: %1 %2'),
            message4: localize('Timeframe: %1 Apply to: %2'),
            message5: localize('Period: %1 Deviation: %2 Shift: %3'),
            message6: localize('Pullback ticks or more: %1 Entry tick: %2 Recovery trades: %3 Max wins threshold: %4'),
            message7: localize('when analysing market %1'),
            message8: localize('when breakout is confirmed %1'),
            message9: localize('when entry signal is confirmed %1'),
            message10: localize('when recovery starts after loss %1'),
            message11: localize('when recovery wins and resets %1'),
            message12: localize('if signal is true then %1'),
            args0: [
                {
                    type: 'field_variable',
                    name: 'VARIABLE',
                    variable: 'bollinger_signal',
                },
            ],
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'DIRECTION',
                    options: directionOptions,
                },
            ],
            args2: [
                {
                    type: 'field_dropdown',
                    name: 'BREAKOUT_RULE',
                    options: breakoutOptions,
                },
            ],
            args3: [
                {
                    type: 'field_dropdown',
                    name: 'CONDITION_MODE',
                    options: conditionModeOptions,
                },
                {
                    type: 'field_dropdown',
                    name: 'EXTRA_BREAKOUT_RULE',
                    options: breakoutOptions,
                },
            ],
            args4: [
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME',
                    options: timeframeOptions,
                },
                {
                    type: 'field_dropdown',
                    name: 'APPLY_TO',
                    options: applyToOptions,
                },
            ],
            args5: [
                {
                    type: 'input_value',
                    name: 'PERIOD',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'DEVIATION',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'SHIFT',
                    check: 'Number',
                },
            ],
            args6: [
                {
                    type: 'input_value',
                    name: 'PULLBACK_TICKS',
                    check: 'Number',
                },
                {
                    type: 'field_dropdown',
                    name: 'ENTRY_DIRECTION',
                    options: directionOptions,
                },
                {
                    type: 'input_value',
                    name: 'RECOVERY_TRADES',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'MAX_WINS_THRESHOLD',
                    check: 'Number',
                },
            ],
            args7: [
                {
                    type: 'input_statement',
                    name: 'ON_ANALYSIS',
                },
            ],
            args8: [
                {
                    type: 'input_statement',
                    name: 'ON_BREAKOUT',
                },
            ],
            args9: [
                {
                    type: 'input_statement',
                    name: 'ON_ENTRY',
                },
            ],
            args10: [
                {
                    type: 'input_statement',
                    name: 'ON_RECOVERY',
                },
            ],
            args11: [
                {
                    type: 'input_statement',
                    name: 'ON_RESET',
                },
            ],
            args12: [
                {
                    type: 'input_statement',
                    name: 'DO',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize(
                'Calculates the custom Bollinger breakout recovery signal, stores true or false in a variable, and can run nested blocks when the signal is true.'
            ),
            category: window.Blockly.Categories.Indicators,
        });
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('CUSTOM BOLLINGER BAND'),
            description: localize(
                'Self-contained Bollinger breakout and recovery indicator with editable event sub-blocks for notifications, variables, logic, purchase, and restart actions.'
            ),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs: bollingerRequiredValueInputs,
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.custom_bollinger_breakout_statement = block => {
    // eslint-disable-next-line no-underscore-dangle
    const varName = window.Blockly.JavaScript.variableDB_.getName(
        block.getFieldValue('VARIABLE'),
        window.Blockly.Variables.CATEGORY_NAME
    );
    const configVar = `bollinger_config_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;
    const eventVar = `bollinger_event_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;
    const analysisCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ANALYSIS');
    const breakoutCode = upgradeBreakoutNotificationCode(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_BREAKOUT')
    );
    const entryCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ENTRY');
    const recoveryCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_RECOVERY');
    const resetCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_RESET');
    const nestedCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'DO');

    return `var ${configVar} = ${bollingerConfigCode(block)};
${varName} = Bot.bollingerBreakoutRecoverySignal(${configVar});
var ${eventVar} = Bot.consumeBollingerBreakoutRecoveryEvent();
if (${eventVar} === 'analysis') {
${analysisCode}}
if (${eventVar} === 'breakout') {
${breakoutCode}}
if (${eventVar} === 'entry') {
${entryCode}}
if (${eventVar} === 'recovery') {
${recoveryCode}}
if (${eventVar} === 'reset') {
${resetCode}}
if (${varName}) {
${nestedCode}}\n`;
};

window.Blockly.Blocks.custom_bollinger_reset = {
    init() {
        this.jsonInit({
            message0: localize('Reset custom Bollinger cycle'),
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Clears the saved state of the custom Bollinger breakout recovery signal.'),
            category: window.Blockly.Categories.Indicators,
        });
    },
    meta() {
        return {
            display_name: localize('Reset custom Bollinger cycle'),
            description: localize('Clears the custom Bollinger signal state.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.custom_bollinger_reset = () =>
    'Bot.resetBollingerBreakoutRecovery();\n';

window.Blockly.Blocks.custom_bollinger_event_title = {
    init() {
        this.jsonInit({
            message0: localize('CUSTOM BOLLINGER BAND event title'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest editable CUSTOM BOLLINGER BAND event title for notifications.'),
            category: window.Blockly.Categories.Indicators,
        });
    },
    meta() {
        return {
            display_name: localize('CUSTOM BOLLINGER BAND event title'),
            description: localize('Use inside text or notification blocks to show the current Bollinger event title.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.custom_bollinger_event_title = () => [
    'Bot.getBollingerBreakoutRecoveryEventTitle()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.custom_bollinger_latest_ticks = {
    init() {
        this.jsonInit({
            message0: localize('CUSTOM BOLLINGER BAND latest 20 R/F ticks'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest 20 Rise/Fall tick directions as R and F.'),
            category: window.Blockly.Categories.Indicators,
        });
    },
    meta() {
        return {
            display_name: localize('CUSTOM BOLLINGER BAND latest 20 R/F ticks'),
            description: localize('Use inside text or notification blocks to show the live latest 20 R/F ticks.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.custom_bollinger_latest_ticks = () => [
    'Bot.getBollingerBreakoutRecoveryLatestTicks()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

const runsHedgeModeOptions = [
    [localize('Both'), 'both'],
    [localize('Upper breakout'), 'upper'],
    [localize('Lower breakout'), 'lower'],
];

const runsHedgeSignalConfigCode = block => `{
    mode: '${block.getFieldValue('MODE') || 'both'}',
    timeframe: '${block.getFieldValue('TIMEFRAME') || 'default'}',
    applyTo: '${block.getFieldValue('APPLY_TO') || 'close'}',
    period: ${numberCode(block, 'PERIOD', '10')},
    deviation: ${numberCode(block, 'DEVIATION', '0.9')},
    shift: ${numberCode(block, 'SHIFT', '0')},
    maPeriod: ${numberCode(block, 'MA_PERIOD', '14')},
    maApplyTo: '${block.getFieldValue('MA_APPLY_TO') || 'close'}',
    pullbackTicks: ${numberCode(block, 'PULLBACK_TICKS', '3')},
}`;

window.Blockly.Blocks.bollinger_ma_runs_hedge_signal = {
    init() {
        this.jsonInit({
            message0: localize('set {{ variable }} to BOLLINGER MA ONLY UPS/DOWNS hedge signal', {
                variable: '%1',
            }),
            message1: localize('Signal side: %1'),
            message2: localize('Timeframe: %1 Apply to: %2'),
            message3: localize('Bollinger Period: %1 Deviation: %2 Shift: %3'),
            message4: localize('Moving average Period: %1 Apply to: %2'),
            message5: localize('Pullback ticks or more before opposite entry tick: %1'),
            message6: localize('when analysing conditions %1'),
            message7: localize('when breakout and MA are confirmed %1'),
            message8: localize('when pullback ticks are ready %1'),
            message9: localize('when entry tick is confirmed %1'),
            message10: localize('when setup is invalidated %1'),
            message11: localize('if hedge signal is true then %1'),
            args0: [{ type: 'field_variable', name: 'VARIABLE', variable: 'only_runs_hedge_signal' }],
            args1: [{ type: 'field_dropdown', name: 'MODE', options: runsHedgeModeOptions }],
            args2: [
                { type: 'field_dropdown', name: 'TIMEFRAME', options: timeframeOptions },
                { type: 'field_dropdown', name: 'APPLY_TO', options: applyToOptions },
            ],
            args3: [
                { type: 'input_value', name: 'PERIOD', check: 'Number' },
                { type: 'input_value', name: 'DEVIATION', check: 'Number' },
                { type: 'input_value', name: 'SHIFT', check: 'Number' },
            ],
            args4: [
                { type: 'input_value', name: 'MA_PERIOD', check: 'Number' },
                { type: 'field_dropdown', name: 'MA_APPLY_TO', options: applyToOptions },
            ],
            args5: [{ type: 'input_value', name: 'PULLBACK_TICKS', check: 'Number' }],
            args6: [{ type: 'input_statement', name: 'ON_ANALYSIS' }],
            args7: [{ type: 'input_statement', name: 'ON_ARMED' }],
            args8: [{ type: 'input_statement', name: 'ON_PULLBACK' }],
            args9: [{ type: 'input_statement', name: 'ON_ENTRY' }],
            args10: [{ type: 'input_statement', name: 'ON_INVALIDATED' }],
            args11: [{ type: 'input_statement', name: 'DO' }],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize(
                'Confirms a Bollinger breakout with simple moving-average slope, waits for pullback ticks, then fires on the opposite entry tick for an Only Ups/Only Downs hedge.'
            ),
            category: window.Blockly.Categories.Indicators,
        });
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Bollinger MA Only Ups/Downs hedge signal'),
            description: localize(
                'Self-contained Bollinger plus moving-average hedge signal with editable notification sub-blocks.'
            ),
            key_words: localize('bollinger, moving average, ma, only ups, only downs, hedge'),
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

        if (event.type !== window.Blockly.Events.BLOCK_CREATE || !event.ids?.includes(this.id)) return;

        this.has_loaded_default_notifications = true;
        window.setTimeout(() => this.loadDefaultNotifications(), 0);
    },
    loadDefaultNotifications() {
        if (!this.workspace || this.isDisposed?.()) return;

        runGroupedEvents(false, () => {
            Object.entries(runsHedgeSignalNotificationXml).forEach(([inputName, blockXml]) => {
                const input = this.getInput(inputName);
                if (!input?.connection || input.connection.targetBlock()) return;

                const blockNode = getBlockNodeFromXml(blockXml);
                const block = window.Blockly.Xml.domToBlock(blockNode, this.workspace);
                input.connection.connect(block.previousConnection);
                block.initSvg();
                block.renderEfficiently();
            });
        });
    },
    getRequiredValueInputs() {
        return {
            PERIOD: null,
            DEVIATION: null,
            SHIFT: null,
            MA_PERIOD: null,
            PULLBACK_TICKS: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.bollinger_ma_runs_hedge_signal = block => {
    // eslint-disable-next-line no-underscore-dangle
    const varName = window.Blockly.JavaScript.variableDB_.getName(
        block.getFieldValue('VARIABLE'),
        window.Blockly.Variables.CATEGORY_NAME
    );
    const id = block.id.replace(/[^a-zA-Z0-9_$]/g, '_');
    const configVar = `bollinger_ma_runs_config_${id}`;
    const eventVar = `bollinger_ma_runs_event_${id}`;
    const analysisCode = stabilizeRunsHedgeNotificationCode(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ANALYSIS')
    );
    const armedCode = stabilizeRunsHedgeNotificationCode(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ARMED')
    );
    const pullbackCode = stabilizeRunsHedgeNotificationCode(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_PULLBACK')
    );
    const entryCode = stabilizeRunsHedgeNotificationCode(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ENTRY')
    );
    const invalidatedCode = stabilizeRunsHedgeNotificationCode(
        window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_INVALIDATED')
    );
    const nestedCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'DO');

    return `var ${configVar} = ${runsHedgeSignalConfigCode(block)};
${varName} = Bot.bollingerMaRunsHedgeSignal(${configVar});
var ${eventVar} = Bot.consumeBollingerMaRunsHedgeEvent();
if (${eventVar} === 'analysis') {
${analysisCode}}
if (${eventVar} === 'upper_armed' || ${eventVar} === 'lower_armed') {
${armedCode}}
if (${eventVar} === 'pullback') {
${pullbackCode}}
if (${eventVar} === 'entry') {
${entryCode}}
if (${eventVar} === 'invalidated') {
${invalidatedCode}}
if (${varName}) {
${nestedCode}}\n`;
};

window.Blockly.Blocks.bollinger_ma_runs_hedge_event_title = {
    init() {
        this.jsonInit({
            message0: localize('Bollinger MA hedge event title'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest Bollinger MA hedge event title.'),
            category: window.Blockly.Categories.Indicators,
        });
    },
    meta() {
        return {
            display_name: localize('Bollinger MA hedge event title'),
            description: localize('Use inside notification or text blocks for the Bollinger MA hedge event title.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.bollinger_ma_runs_hedge_event_title = () => [
    'Bot.getBollingerMaRunsHedgeEventTitle()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.bollinger_ma_runs_hedge_latest_ticks = {
    init() {
        this.jsonInit({
            message0: localize('Bollinger MA hedge latest 20 R/F ticks'),
            output: 'String',
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest 20 Rise/Fall ticks for the Bollinger MA hedge signal.'),
            category: window.Blockly.Categories.Indicators,
        });
    },
    meta() {
        return {
            display_name: localize('Bollinger MA hedge latest 20 R/F ticks'),
            description: localize('Use inside notifications to show live R/F pullback and entry tracking.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.bollinger_ma_runs_hedge_latest_ticks = () => [
    'Bot.getBollingerMaRunsHedgeLatestTicks()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

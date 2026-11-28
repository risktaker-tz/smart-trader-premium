import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import { modifyContextMenu, runGroupedEvents } from '../../../utils';
import { minusIconDark, plusIconDark } from '../../images';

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

const getBlockNodeFromXml = blockXml => {
    const dom = window.Blockly.utils.xml.textToDom(blockXml);
    return dom.nodeName === 'block' ? dom : dom.querySelector?.('block') || dom.firstElementChild || dom.firstChild;
};

const hedgeNotificationXml = {
    ON_REQUEST: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">info</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">Hedge pair: sending UNDER + OVER together</field>
                </shadow>
            </value>
        </block>`,
    ON_SUCCESS: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">success</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="hedge_pair_event_title" />
            </value>
        </block>`,
    ON_PARTIAL: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">warn</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="hedge_pair_event_title" />
            </value>
        </block>`,
    ON_ERROR: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">error</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <block type="hedge_pair_event_title" />
            </value>
        </block>`,
};

const runsHedgeNotificationXml = {
    ON_REQUEST: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">info</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">Only Ups/Downs hedge: sending both legs together</field>
                </shadow>
            </value>
        </block>`,
    ON_SUCCESS: hedgeNotificationXml.ON_SUCCESS,
    ON_PARTIAL: hedgeNotificationXml.ON_PARTIAL,
    ON_ERROR: hedgeNotificationXml.ON_ERROR,
};

const dualHedgeNotificationXml = {
    ON_REQUEST: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">info</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">Dual hedge: sending both contracts together</field>
                </shadow>
            </value>
        </block>`,
    ON_SUCCESS: hedgeNotificationXml.ON_SUCCESS,
    ON_PARTIAL: hedgeNotificationXml.ON_PARTIAL,
    ON_ERROR: hedgeNotificationXml.ON_ERROR,
};

const digitSingleNotificationXml = {
    ON_REQUEST: `
        <block type="notify">
            <field name="NOTIFICATION_TYPE">info</field>
            <field name="NOTIFICATION_SOUND">silent</field>
            <value name="MESSAGE">
                <shadow type="text">
                    <field name="TEXT">Digit signal qualified. Sending selected Over/Under contract.</field>
                </shadow>
            </value>
        </block>`,
    ON_SUCCESS: hedgeNotificationXml.ON_SUCCESS,
    ON_ERROR: hedgeNotificationXml.ON_ERROR,
};

const timedHedgeContractOptions = [
    [localize('Rise'), 'CALL'],
    [localize('Fall'), 'PUT'],
    [localize('Only Ups'), 'RUNHIGH'],
    [localize('Only Downs'), 'RUNLOW'],
    [localize('High Tick'), 'TICKHIGH'],
    [localize('Low Tick'), 'TICKLOW'],
    [localize('Asian Up'), 'ASIANU'],
    [localize('Asian Down'), 'ASIAND'],
];

const singleBarrierHedgeContractOptions = [
    [localize('Digit Over'), 'DIGITOVER'],
    [localize('Digit Under'), 'DIGITUNDER'],
    [localize('Digit Matches'), 'DIGITMATCH'],
    [localize('Digit Differs'), 'DIGITDIFF'],
    [localize('Touch'), 'ONETOUCH'],
    [localize('No Touch'), 'NOTOUCH'],
    [localize('Higher'), 'CALL'],
    [localize('Lower'), 'PUT'],
    [localize('Reset Call'), 'RESETCALL'],
    [localize('Reset Put'), 'RESETPUT'],
];

const doubleBarrierHedgeContractOptions = [
    [localize('Ends Between'), 'EXPIRYRANGE'],
    [localize('Ends Outside'), 'EXPIRYMISS'],
    [localize('Stays Between'), 'RANGE'],
    [localize('Goes Outside'), 'UPORDOWN'],
];

const durationUnitOptions = config().DEFAULT_DURATION_DROPDOWN_OPTIONS;
const MIN_MATCH_PREDICTIONS = 1;
const MAX_MATCH_PREDICTIONS = 10;

const hedgeTradeTypeOptions = Object.entries(config().TRADE_TYPE_CATEGORY_NAMES).map(([value, label]) => [label, value]);

const getContractsForTradeType = tradeType => {
    const { TRADE_TYPE_CATEGORIES, opposites, NOT_AVAILABLE_DROPDOWN_OPTIONS } = config();
    const categories = TRADE_TYPE_CATEGORIES[tradeType] || [];
    const options = categories.flatMap(category =>
        (opposites[category.toUpperCase()] || []).map(contract => Object.entries(contract)[0].reverse())
    );

    return options.length ? options : NOT_AVAILABLE_DROPDOWN_OPTIONS;
};

const getAllHedgeContractOptions = () => {
    const { TRADE_TYPE_CATEGORIES, opposites } = config();
    const seen = new Set();
    return Object.values(TRADE_TYPE_CATEGORIES)
        .flat()
        .flatMap(category => opposites[category.toUpperCase()] || [])
        .map(contract => Object.entries(contract)[0].reverse())
        .filter(option => {
            if (seen.has(option[1])) return false;
            seen.add(option[1]);
            return true;
        });
};

const updateContractTypeDropdown = block => {
    const tradeType = block.getFieldValue('TRADE_TYPE') || hedgeTradeTypeOptions[0]?.[1];
    const contractField = block.getField('CONTRACT_TYPE');
    const currentContract = contractField?.getValue();
    const options = getContractsForTradeType(tradeType);
    const hasCurrent = options.some(option => option[1] === currentContract);

    contractField?.updateOptions(options, {
        default_value: hasCurrent ? currentContract : options[0]?.[1],
        should_pretend_empty: true,
    });
};

const shouldLoadDefaultNotifications = (block, event) =>
    block.workspace &&
    !block.workspace.options.readOnly &&
    !window.Blockly.derivWorkspace.isFlyoutVisible &&
    !block.has_loaded_default_notifications &&
    event.type === window.Blockly.Events.BLOCK_CREATE &&
    event.ids?.includes(block.id);

const loadDefaultNotificationsForBlock = (block, notificationXml) => {
    if (!block.workspace || block.isDisposed?.()) {
        return;
    }

    runGroupedEvents(false, () => {
        Object.entries(notificationXml).forEach(([inputName, blockXml]) => {
            const input = block.getInput(inputName);

            if (!input?.connection || input.connection.targetBlock()) {
                return;
            }

            const blockNode = getBlockNodeFromXml(blockXml);
            const notificationBlock = window.Blockly.Xml.domToBlock(blockNode, block.workspace);

            input.connection.connect(notificationBlock.previousConnection);
            notificationBlock.initSvg();
            notificationBlock.renderEfficiently();
        });
    });
};

const appendMatchPredictionInput = (block, index) => {
    block
        .appendValueInput(`PREDICTION${index}`)
        .setCheck('Number')
        .appendField(index === 0 ? localize('prediction') : localize('or prediction'));
};

const appendMatchPredictionControls = block => {
    if (block.getInput('MATCH_PREDICTION_CONTROLS')) {
        block.removeInput('MATCH_PREDICTION_CONTROLS');
    }

    const addImage = new window.Blockly.FieldImage(plusIconDark, 25, 25, '+', block.addPredictionInput.bind(block));
    const removeImage = new window.Blockly.FieldImage(
        minusIconDark,
        25,
        25,
        '-',
        block.removeLastPredictionInput.bind(block)
    );

    block
        .appendDummyInput('MATCH_PREDICTION_CONTROLS')
        .appendField(addImage)
        .appendField(removeImage)
        .appendField(localize('add/remove prediction'));
};

const dualHedgeGenerator = ({ block, configCode, statusPrefix, purchaseMethod = 'purchaseDualContractHedge' }) => {
    const requestCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_REQUEST');
    const successCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_SUCCESS');
    const partialCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_PARTIAL');
    const errorCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ERROR');
    const statusVar = `${statusPrefix}_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;

    return `Bot.highlightBlock('${block.id}');
${requestCode}
Bot.${purchaseMethod}(${configCode});
var ${statusVar} = Bot.getHedgePairEventStatus();
if (${statusVar} === 'success') {
${successCode}}
if (${statusVar} === 'partial') {
${partialCode}}
if (${statusVar} === 'blocked' || ${statusVar} === 'error') {
${errorCode}}
Bot.consumeHedgePairEvent();\n`;
};

window.Blockly.Blocks.purchase_over_under_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase hedge pair UNDER %1 and OVER %2'),
            message1: localize('Total hedge stake, auto minimum 0.35 each leg: %1'),
            message2: localize('before hedge request %1'),
            message3: localize('when hedge pair is placed %1'),
            message4: localize('when hedge is partial %1'),
            message5: localize('when hedge is blocked or failed %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'UNDER_BARRIER',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'OVER_BARRIER',
                    check: 'Number',
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'TOTAL_STAKE',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'input_statement',
                    name: 'ON_REQUEST',
                },
            ],
            args3: [
                {
                    type: 'input_statement',
                    name: 'ON_SUCCESS',
                },
            ],
            args4: [
                {
                    type: 'input_statement',
                    name: 'ON_PARTIAL',
                },
            ],
            args5: [
                {
                    type: 'input_statement',
                    name: 'ON_ERROR',
                },
            ],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places UNDER and OVER digit contracts together as one hedge pair. The total stake is split equally, and each leg uses at least 0.35.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Purchase hedge pair'),
            description: localize(
                'Buys DIGITUNDER and DIGITOVER at the same signal moment with editable barriers and editable notifications.'
            ),
            key_words: localize('hedge, over, under, pair, digit'),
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
            Object.entries(hedgeNotificationXml).forEach(([inputName, blockXml]) => {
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
    getRequiredValueInputs() {
        return {
            UNDER_BARRIER: null,
            OVER_BARRIER: null,
            TOTAL_STAKE: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_over_under_hedge = block => {
    const underBarrier = numberCode(block, 'UNDER_BARRIER', '4');
    const overBarrier = numberCode(block, 'OVER_BARRIER', '5');
    const totalStake = numberCode(block, 'TOTAL_STAKE', 'Bot.getHedgePairDefaultStake()');
    const requestCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_REQUEST');
    const successCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_SUCCESS');
    const partialCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_PARTIAL');
    const errorCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ERROR');
    const statusVar = `hedge_status_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;

    return `Bot.highlightBlock('${block.id}');
${requestCode}
Bot.purchaseOverUnderHedge({
    underBarrier: ${underBarrier},
    overBarrier: ${overBarrier},
    totalStake: ${totalStake}
});
var ${statusVar} = Bot.getHedgePairEventStatus();
if (${statusVar} === 'success') {
${successCode}}
if (${statusVar} === 'partial') {
${partialCode}}
if (${statusVar} === 'blocked' || ${statusVar} === 'error') {
${errorCode}}
Bot.consumeHedgePairEvent();\n`;
};

window.Blockly.Blocks.purchase_digit_over_under = {
    init() {
        this.jsonInit({
            message0: localize('Purchase digit %1 barrier %2'),
            message1: localize('Stake, auto minimum 0.35: %1'),
            message2: localize('before purchase request %1'),
            message3: localize('when purchase is placed %1'),
            message4: localize('when purchase is blocked or failed %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'CONTRACT_TYPE',
                    options: [
                        [localize('Under'), 'DIGITUNDER'],
                        [localize('Over'), 'DIGITOVER'],
                    ],
                },
                {
                    type: 'input_value',
                    name: 'BARRIER',
                    check: 'Number',
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'STAKE',
                    check: 'Number',
                },
            ],
            args2: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args3: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args4: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Buys one Digit Over or Digit Under contract with an editable prediction barrier.'),
            category: window.Blockly.Categories.Hedging,
        });
        this.restricted_parents = ['before_purchase'];
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Purchase digit Over/Under'),
            description: localize(
                'Buys a single Digit Over or Digit Under contract from custom logic, with editable barrier, stake, and notifications.'
            ),
            key_words: localize('digit, over, under, prediction, barrier'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, digitSingleNotificationXml), 0);
    },
    getRequiredValueInputs() {
        return {
            BARRIER: null,
            STAKE: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_digit_over_under = block => {
    const contractType = block.getFieldValue('CONTRACT_TYPE') || 'DIGITUNDER';
    const barrier = numberCode(block, 'BARRIER', contractType === 'DIGITOVER' ? '2' : '7');
    const stake = numberCode(block, 'STAKE', 'Bot.getHedgePairDefaultStake()');
    const requestCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_REQUEST');
    const successCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_SUCCESS');
    const errorCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ERROR');
    const statusVar = `digit_ou_status_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;

    return `Bot.highlightBlock('${block.id}');
${requestCode}
Bot.purchaseDigitOverUnder({
    contractType: '${contractType}',
    barrier: ${barrier},
    stake: ${stake}
});
var ${statusVar} = Bot.getHedgePairEventStatus();
if (${statusVar} === 'success') {
${successCode}}
if (${statusVar} === 'blocked' || ${statusVar} === 'error') {
${errorCode}}
Bot.consumeHedgePairEvent();\n`;
};

window.Blockly.Blocks.purchase_digit_match_hedge = {
    init() {
        this.itemCount_ = 1;
        this.jsonInit({
            message0: localize('Purchase multi-prediction hedge entry'),
            message1: localize('Stake per prediction, auto minimum 0.35: %1'),
            message2: localize('Duration: %1 %2'),
            message3: localize('before hedge request %1'),
            message4: localize('when hedge is placed %1'),
            message5: localize('when hedge is partial %1'),
            message6: localize('when hedge is blocked or failed %1'),
            args1: [{ type: 'input_value', name: 'STAKE_PER_PREDICTION', check: 'Number' }],
            args2: [
                { type: 'input_value', name: 'DURATION', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT', options: durationUnitOptions },
            ],
            args3: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args4: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args5: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args6: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Buys multiple DIGITMATCH predictions at the same entry. Use + or - to add/remove prediction barriers. Each prediction uses the same editable stake.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        appendMatchPredictionInput(this, 0);
        appendMatchPredictionControls(this);
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    mutationToDom() {
        const container = document.createElement('mutation');
        container.setAttribute('items', this.itemCount_);
        return container;
    },
    domToMutation(xmlElement) {
        const items = Math.min(
            MAX_MATCH_PREDICTIONS,
            Math.max(MIN_MATCH_PREDICTIONS, Number(xmlElement.getAttribute('items')) || 1)
        );

        if (this.getInput('MATCH_PREDICTION_CONTROLS')) {
            this.removeInput('MATCH_PREDICTION_CONTROLS');
        }
        for (let i = 0; this.getInput(`PREDICTION${i}`); i++) {
            this.removeInput(`PREDICTION${i}`);
        }

        this.itemCount_ = items;
        for (let i = 0; i < this.itemCount_; i++) {
            appendMatchPredictionInput(this, i);
        }
        appendMatchPredictionControls(this);
    },
    addPredictionInput() {
        if (this.workspace.options.readOnly || window.Blockly.derivWorkspace.isFlyoutVisible) {
            return;
        }
        if (this.itemCount_ >= MAX_MATCH_PREDICTIONS) {
            return;
        }

        runGroupedEvents(false, () => {
            if (this.getInput('MATCH_PREDICTION_CONTROLS')) {
                this.removeInput('MATCH_PREDICTION_CONTROLS');
            }
            appendMatchPredictionInput(this, this.itemCount_);
            this.itemCount_ += 1;
            appendMatchPredictionControls(this);
            this.renderEfficiently();
        });
    },
    removeLastPredictionInput() {
        if (this.workspace.options.readOnly || window.Blockly.derivWorkspace.isFlyoutVisible) {
            return;
        }
        if (this.itemCount_ <= MIN_MATCH_PREDICTIONS) {
            return;
        }

        runGroupedEvents(false, () => {
            if (this.getInput('MATCH_PREDICTION_CONTROLS')) {
                this.removeInput('MATCH_PREDICTION_CONTROLS');
            }
            this.itemCount_ -= 1;
            this.removeInput(`PREDICTION${this.itemCount_}`);
            appendMatchPredictionControls(this);
            this.renderEfficiently();
        });
    },
    meta() {
        return {
            display_name: localize('Multi-prediction hedge entry'),
            description: localize(
                'Buys multiple prediction legs together at one entry, treating the set as one hedge cycle.'
            ),
            key_words: localize('hedge, prediction, multi prediction, match, digit'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, dualHedgeNotificationXml), 0);
    },
    getRequiredValueInputs() {
        const inputs = {
            STAKE_PER_PREDICTION: null,
            DURATION: null,
        };
        for (let i = 0; i < this.itemCount_; i++) {
            inputs[`PREDICTION${i}`] = null;
        }
        return inputs;
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_digit_match_hedge = block => {
    const predictions = [];
    for (let i = 0; i < block.itemCount_; i++) {
        predictions.push(valueCode(block, `PREDICTION${i}`, '0'));
    }

    const stakePerPrediction = numberCode(block, 'STAKE_PER_PREDICTION', 'Bot.getHedgePairDefaultStake()');
    const duration = numberCode(block, 'DURATION', '1');
    const durationUnit = block.getFieldValue('DURATION_UNIT') || 't';

    return dualHedgeGenerator({
        block,
        statusPrefix: 'digit_match_hedge_status',
        purchaseMethod: 'purchaseDigitMatchHedge',
        configCode: `{
    predictions: [${predictions.join(', ')}],
    stakePerPrediction: ${stakePerPrediction},
    duration: ${duration},
    durationUnit: '${durationUnit}'
}`,
    });
};

window.Blockly.Blocks.purchase_only_runs_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase Only Ups/Only Downs hedge'),
            message1: localize('Duration ticks: %1'),
            message2: localize('Total hedge stake, auto minimum 0.35 each leg: %1'),
            message3: localize('before hedge request %1'),
            message4: localize('when hedge pair is placed %1'),
            message5: localize('when hedge is partial %1'),
            message6: localize('when hedge is blocked or failed %1'),
            args0: [],
            args1: [{ type: 'input_value', name: 'DURATION_TICKS', check: 'Number' }],
            args2: [{ type: 'input_value', name: 'TOTAL_STAKE', check: 'Number' }],
            args3: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args4: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args5: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args6: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places Only Ups and Only Downs together as one hedge pair. Duration defaults to 2 ticks, the total stake is split equally, and each leg uses at least 0.35.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Purchase Only Ups/Downs hedge'),
            description: localize(
                'Buys RUNHIGH and RUNLOW together at one signal moment with editable duration, stake, and notifications.'
            ),
            key_words: localize('hedge, only ups, only downs, runhigh, runlow'),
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
        if (!this.workspace || this.isDisposed?.()) return;

        runGroupedEvents(false, () => {
            Object.entries(runsHedgeNotificationXml).forEach(([inputName, blockXml]) => {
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
            DURATION_TICKS: null,
            TOTAL_STAKE: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_only_runs_hedge = block => {
    const durationTicks = numberCode(block, 'DURATION_TICKS', '2');
    const totalStake = numberCode(block, 'TOTAL_STAKE', 'Bot.getHedgePairDefaultStake()');
    const requestCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_REQUEST');
    const successCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_SUCCESS');
    const partialCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_PARTIAL');
    const errorCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ERROR');
    const statusVar = `runs_hedge_status_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;

    return `Bot.highlightBlock('${block.id}');
${requestCode}
Bot.purchaseOnlyRunsHedge({
    durationTicks: ${durationTicks},
    totalStake: ${totalStake}
});
var ${statusVar} = Bot.getHedgePairEventStatus();
if (${statusVar} === 'success') {
${successCode}}
if (${statusVar} === 'partial') {
${partialCode}}
if (${statusVar} === 'blocked' || ${statusVar} === 'error') {
${errorCode}}
Bot.consumeHedgePairEvent();\n`;
};

window.Blockly.Blocks.purchase_digit_zone_hedge_strategy = {
    init() {
        this.jsonInit({
            message0: localize('Digit-zone hedge after last %1 digit(s) inside %2'),
            message1: localize('breakout %1 %2'),
            message2: localize('ignore when watched digits are in top %1 distribution'),
            message3: localize('buy UNDER %1 and OVER %2'),
            message4: localize('total hedge stake %1'),
            message5: localize('while monitoring %1'),
            message6: localize('when zone is armed %1'),
            message7: localize('when breakout is confirmed %1'),
            message8: localize('when breakout is ignored %1'),
            message9: localize('before hedge request %1'),
            message10: localize('when hedge pair is placed %1'),
            message11: localize('when hedge is partial %1'),
            message12: localize('when hedge is blocked or failed %1'),
            args0: [
                { type: 'input_value', name: 'COUNT', check: 'Number' },
                { type: 'input_value', name: 'WATCHED_DIGITS' },
            ],
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'BREAKOUT_MODE',
                    options: [
                        [localize('any outside watched'), 'any'],
                        [localize('only into list'), 'list'],
                    ],
                },
                { type: 'input_value', name: 'BREAKOUT_DIGITS' },
            ],
            args2: [{ type: 'input_value', name: 'RANK_COUNT', check: 'Number' }],
            args3: [
                { type: 'input_value', name: 'UNDER_BARRIER', check: 'Number' },
                { type: 'input_value', name: 'OVER_BARRIER', check: 'Number' },
            ],
            args4: [{ type: 'input_value', name: 'TOTAL_STAKE', check: 'Number' }],
            args5: [{ type: 'input_statement', name: 'ON_MONITORING' }],
            args6: [{ type: 'input_statement', name: 'ON_ARMED' }],
            args7: [{ type: 'input_statement', name: 'ON_BREAKOUT' }],
            args8: [{ type: 'input_statement', name: 'ON_IGNORED' }],
            args9: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args10: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args11: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args12: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Monitors a repeated digit zone, reports live Journal updates, filters distribution quality, then places one UNDER/OVER hedge pair on breakout.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Digit-zone hedge strategy'),
            description: localize(
                'A complete editable purchase-condition block for repeated digit-zone breakout hedging.'
            ),
            key_words: localize('digit, zone, breakout, hedge, under, over'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            COUNT: null,
            WATCHED_DIGITS: null,
            RANK_COUNT: null,
            UNDER_BARRIER: null,
            OVER_BARRIER: null,
            TOTAL_STAKE: null,
        };
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_digit_zone_hedge_strategy = block => {
    const count = valueCode(block, 'COUNT', '2');
    const watchedDigits = valueCode(block, 'WATCHED_DIGITS', '[4, 5]');
    const breakoutDigits =
        block.getFieldValue('BREAKOUT_MODE') === 'list' ? valueCode(block, 'BREAKOUT_DIGITS', '[3, 6]') : '[]';
    const rankCount = valueCode(block, 'RANK_COUNT', '3');
    const underBarrier = numberCode(block, 'UNDER_BARRIER', '4');
    const overBarrier = numberCode(block, 'OVER_BARRIER', '5');
    const totalStake = numberCode(block, 'TOTAL_STAKE', '1');
    const monitoringCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_MONITORING');
    const armedCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ARMED');
    const breakoutCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_BREAKOUT');
    const ignoredCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_IGNORED');
    const requestCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_REQUEST');
    const successCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_SUCCESS');
    const partialCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_PARTIAL');
    const errorCode = window.Blockly.JavaScript.javascriptGenerator.statementToCode(block, 'ON_ERROR');
    const id = block.id.replace(/[^a-zA-Z0-9_$]/g, '_');

    return `Bot.highlightBlock('${block.id}');
var digit_zone_ready_${id} = Bot.isDigitBreakoutFromList(${count}, ${watchedDigits}, ${breakoutDigits});
var digit_zone_event_${id} = Bot.consumeDigitZoneEvent();
if (digit_zone_event_${id} === 'monitoring') {
${monitoringCode}}
if (digit_zone_event_${id} === 'armed') {
${armedCode}}
if (digit_zone_event_${id} === 'breakout') {
${breakoutCode}}
if (digit_zone_event_${id} === 'ignored') {
${ignoredCode}}
if (digit_zone_ready_${id}) {
    if (Bot.areDigitsInDistributionRank(${watchedDigits}, ${rankCount}, 'top')) {
        Bot.notify({ className: 'journal__text--warn', message: 'Signal ignored: watched digits are in top ' + ${rankCount} + ' distribution.', sound: 'silent', block_id: '${block.id}', replace_key: 'digit-zone:rank-filter:${block.id}' });
    } else {
${requestCode}
        Bot.purchaseOverUnderHedge({
            underBarrier: ${underBarrier},
            overBarrier: ${overBarrier},
            totalStake: ${totalStake}
        });
        var hedge_status_${id} = Bot.getHedgePairEventStatus();
        if (hedge_status_${id} === 'success') {
${successCode}        }
        if (hedge_status_${id} === 'partial') {
${partialCode}        }
        if (hedge_status_${id} === 'blocked' || hedge_status_${id} === 'error') {
${errorCode}        }
        Bot.consumeHedgePairEvent();
    }
}\n`;
};

window.Blockly.Blocks.hedge_trade_type_value = {
    init() {
        this.jsonInit({
            message0: localize('trade type %1'),
            args0: [{ type: 'field_dropdown', name: 'TRADE_TYPE', options: hedgeTradeTypeOptions }],
            output: 'String',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Outputs a Deriv trade type family such as Up/Down, Digits, or Only Ups/Only Downs.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge trade type'),
            description: localize('A connectable value block for selecting a Deriv trade type family.'),
            key_words: localize('hedge, trade type, family, up down, digits'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_trade_type_value = block => [
    `'${block.getFieldValue('TRADE_TYPE') || 'callput'}'`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_contract_type_value = {
    init() {
        this.jsonInit({
            message0: localize('contract type %1 %2'),
            args0: [
                { type: 'field_dropdown', name: 'TRADE_TYPE', options: hedgeTradeTypeOptions },
                { type: 'field_dropdown', name: 'CONTRACT_TYPE', options: getAllHedgeContractOptions() },
            ],
            output: 'String',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Outputs one contract type from the selected trade type family.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    onchange(event) {
        if (event?.blockId === this.id && event.name === 'TRADE_TYPE') {
            updateContractTypeDropdown(this);
        }
    },
    meta() {
        return {
            display_name: localize('Hedge contract type'),
            description: localize('A connectable contract-type value, for example Up/Down > Rise or Digits > Over.'),
            key_words: localize('hedge, contract, rise, fall, over, under, match'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_contract_type_value = block => [
    `'${block.getFieldValue('CONTRACT_TYPE') || 'CALL'}'`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_contract_type_is = {
    init() {
        this.jsonInit({
            message0: localize('contract %1 is %2 %3'),
            args0: [
                { type: 'input_value', name: 'CONTRACT', check: 'String' },
                { type: 'field_dropdown', name: 'TRADE_TYPE', options: hedgeTradeTypeOptions },
                { type: 'field_dropdown', name: 'CONTRACT_TYPE', options: getAllHedgeContractOptions() },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Special2.colour,
            colourSecondary: window.Blockly.Colours.Special2.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special2.colourTertiary,
            tooltip: localize('Use inside if blocks to check whether a connected contract type matches the selected contract.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    onchange(event) {
        if (event?.blockId === this.id && event.name === 'TRADE_TYPE') {
            updateContractTypeDropdown(this);
        }
    },
    meta() {
        return {
            display_name: localize('If hedge contract type is'),
            description: localize('Boolean block for placing hedge contract logic inside if conditions.'),
            key_words: localize('if, hedge, contract, condition'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            CONTRACT: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_contract_type_is = block => {
    const contractCode = valueCode(block, 'CONTRACT', "''");
    const contractType = block.getFieldValue('CONTRACT_TYPE') || 'CALL';

    return [
        `String(${contractCode}) === '${contractType}'`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.purchase_dual_timed_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase timed hedge %1 for %2 %3 and %4 for %5 %6'),
            message1: localize('Total hedge stake, auto minimum 0.35 each leg: %1'),
            message2: localize('before hedge request %1'),
            message3: localize('when hedge pair is placed %1'),
            message4: localize('when hedge is partial %1'),
            message5: localize('when hedge is blocked or failed %1'),
            args0: [
                { type: 'input_value', name: 'CONTRACT_A', check: 'String' },
                { type: 'input_value', name: 'DURATION_A', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT_A', options: durationUnitOptions },
                { type: 'input_value', name: 'CONTRACT_B', check: 'String' },
                { type: 'input_value', name: 'DURATION_B', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT_B', options: durationUnitOptions },
            ],
            args1: [{ type: 'input_value', name: 'TOTAL_STAKE', check: 'Number' }],
            args2: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args3: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args4: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args5: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places two no-barrier contracts at the same entry. Contract type blocks plug into each leg, and each leg can use ticks, seconds, minutes, hours, or days.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Timed dual hedge'),
            description: localize(
                'Buys two duration-only contracts together. Use Hedge contract type blocks to choose Rise, Fall, Only Ups, Only Downs, High Tick, Low Tick, or other supported no-barrier contracts.'
            ),
            key_words: localize('hedge, rise, fall, only ups, only downs, high tick, low tick'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, dualHedgeNotificationXml), 0);
    },
    getRequiredValueInputs() {
        return {
            DURATION_A: null,
            CONTRACT_A: null,
            CONTRACT_B: null,
            DURATION_B: null,
            TOTAL_STAKE: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_dual_timed_hedge = block => {
    const contractA = valueCode(block, 'CONTRACT_A', "'CALL'");
    const contractB = valueCode(block, 'CONTRACT_B', "'PUT'");
    const durationA = numberCode(block, 'DURATION_A', '1');
    const durationB = numberCode(block, 'DURATION_B', '1');
    const durationUnitA = block.getFieldValue('DURATION_UNIT_A') || 't';
    const durationUnitB = block.getFieldValue('DURATION_UNIT_B') || 't';
    const totalStake = numberCode(block, 'TOTAL_STAKE', 'Bot.getHedgePairDefaultStake()');

    return dualHedgeGenerator({
        block,
        statusPrefix: 'timed_dual_hedge_status',
        configCode: `{
    labelA: ${contractA},
    contractTypeA: ${contractA},
    durationA: ${durationA},
    durationUnitA: '${durationUnitA}',
    labelB: ${contractB},
    contractTypeB: ${contractB},
    durationB: ${durationB},
    durationUnitB: '${durationUnitB}',
    totalStake: ${totalStake}
}`,
    });
};

window.Blockly.Blocks.purchase_independent_rise_fall_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase independent Rise/Fall hedge trend %1'),
            message1: localize('Rise stake %1 duration %2 %3'),
            message2: localize('Fall stake %1 duration %2 %3'),
            message3: localize('before hedge request %1'),
            message4: localize('when hedge pair is placed %1'),
            message5: localize('when hedge is partial %1'),
            message6: localize('when hedge is blocked or failed %1'),
            args0: [{ type: 'input_value', name: 'TREND', check: 'String' }],
            args1: [
                { type: 'input_value', name: 'RISE_STAKE', check: 'Number' },
                { type: 'input_value', name: 'RISE_DURATION', check: 'Number' },
                { type: 'field_dropdown', name: 'RISE_DURATION_UNIT', options: durationUnitOptions },
            ],
            args2: [
                { type: 'input_value', name: 'FALL_STAKE', check: 'Number' },
                { type: 'input_value', name: 'FALL_DURATION', check: 'Number' },
                { type: 'field_dropdown', name: 'FALL_DURATION_UNIT', options: durationUnitOptions },
            ],
            args3: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args4: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args5: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args6: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places Rise and Fall together at the same entry while keeping separate stake, duration, and recovery tracking for each side.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Independent Rise/Fall hedge'),
            description: localize(
                'Buys Rise and Fall at the same entry with independent Rise stake and Fall stake. Use this for separate martingale engines.'
            ),
            key_words: localize('hedge, rise, fall, independent, martingale, recovery'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, dualHedgeNotificationXml), 0);
    },
    getRequiredValueInputs() {
        return {
            TREND: null,
            RISE_STAKE: null,
            RISE_DURATION: null,
            FALL_STAKE: null,
            FALL_DURATION: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_independent_rise_fall_hedge = block => {
    const trend = valueCode(block, 'TREND', "'uptrend'");
    const riseStake = numberCode(block, 'RISE_STAKE', 'Bot.getHedgePairDefaultStake()');
    const fallStake = numberCode(block, 'FALL_STAKE', 'Bot.getHedgePairDefaultStake()');
    const riseDuration = numberCode(block, 'RISE_DURATION', '1');
    const fallDuration = numberCode(block, 'FALL_DURATION', '2');
    const riseDurationUnit = block.getFieldValue('RISE_DURATION_UNIT') || 't';
    const fallDurationUnit = block.getFieldValue('FALL_DURATION_UNIT') || 't';

    return dualHedgeGenerator({
        block,
        purchaseMethod: 'purchaseIndependentRiseFallHedge',
        statusPrefix: 'independent_rise_fall_hedge_status',
        configCode: `{
    trend: ${trend},
    riseStake: ${riseStake},
    fallStake: ${fallStake},
    riseDuration: ${riseDuration},
    riseDurationUnit: '${riseDurationUnit}',
    fallDuration: ${fallDuration},
    fallDurationUnit: '${fallDurationUnit}'
}`,
    });
};

window.Blockly.Blocks.purchase_independent_even_odd_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase independent Even/Odd hedge'),
            message1: localize('Even stake %1 Odd stake %2'),
            message2: localize('Duration %1 %2'),
            message3: localize('before hedge request %1'),
            message4: localize('when hedge pair is placed %1'),
            message5: localize('when hedge is partial %1'),
            message6: localize('when hedge is blocked or failed %1'),
            args1: [
                { type: 'input_value', name: 'EVEN_STAKE', check: 'Number' },
                { type: 'input_value', name: 'ODD_STAKE', check: 'Number' },
            ],
            args2: [
                { type: 'input_value', name: 'DURATION', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT', options: durationUnitOptions },
            ],
            args3: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args4: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args5: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args6: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places DIGITEVEN and DIGITODD together at the same entry while keeping separate recovery tracking for each side.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Independent Even/Odd hedge'),
            description: localize(
                'Buys Even and Odd at the same entry with independent stake control for each side.'
            ),
            key_words: localize('hedge, even, odd, digit, independent, martingale'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, dualHedgeNotificationXml), 0);
    },
    getRequiredValueInputs() {
        return {
            EVEN_STAKE: null,
            ODD_STAKE: null,
            DURATION: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_independent_even_odd_hedge = block => {
    const evenStake = numberCode(block, 'EVEN_STAKE', 'Bot.getHedgePairDefaultStake()');
    const oddStake = numberCode(block, 'ODD_STAKE', 'Bot.getHedgePairDefaultStake()');
    const duration = numberCode(block, 'DURATION', '1');
    const durationUnit = block.getFieldValue('DURATION_UNIT') || 't';

    return dualHedgeGenerator({
        block,
        purchaseMethod: 'purchaseIndependentEvenOddHedge',
        statusPrefix: 'independent_even_odd_hedge_status',
        configCode: `{
    evenStake: ${evenStake},
    oddStake: ${oddStake},
    duration: ${duration},
    durationUnit: '${durationUnit}'
}`,
    });
};

window.Blockly.Blocks.purchase_independent_over_even_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase independent digit hybrid hedge'),
            message1: localize('Barrier leg %1 prediction %2'),
            message2: localize('Parity leg %1'),
            message3: localize('Barrier stake %1 Parity stake %2'),
            message4: localize('Martingale factors Barrier %1 Parity %2'),
            message5: localize('Duration %1 %2'),
            message6: localize('before hedge request %1'),
            message7: localize('when hedge pair is placed %1'),
            message8: localize('when hedge is partial %1'),
            message9: localize('when hedge is blocked or failed %1'),
            args1: [
                {
                    type: 'field_dropdown',
                    name: 'BARRIER_CONTRACT_TYPE',
                    options: [
                        [localize('Over'), 'DIGITOVER'],
                        [localize('Under'), 'DIGITUNDER'],
                    ],
                },
                { type: 'input_value', name: 'OVER_BARRIER', check: 'Number' },
            ],
            args2: [
                {
                    type: 'field_dropdown',
                    name: 'PARITY_CONTRACT_TYPE',
                    options: [
                        [localize('Even'), 'DIGITEVEN'],
                        [localize('Odd'), 'DIGITODD'],
                    ],
                },
            ],
            args3: [
                { type: 'input_value', name: 'OVER_STAKE', check: 'Number' },
                { type: 'input_value', name: 'EVEN_STAKE', check: 'Number' },
            ],
            args4: [
                { type: 'input_value', name: 'OVER_FACTOR', check: 'Number' },
                { type: 'input_value', name: 'EVEN_FACTOR', check: 'Number' },
            ],
            args5: [
                { type: 'input_value', name: 'DURATION', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT', options: durationUnitOptions },
            ],
            args6: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args7: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args8: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args9: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places an Over/Under digit prediction and an Even/Odd digit contract together while tracking each leg independently.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Independent Over/Even hedge'),
            description: localize(
                'Buys a configurable Over/Under prediction leg and an Even/Odd parity leg together with independent martingale recovery for each side.'
            ),
            key_words: localize('hedge, over, under, even, odd, digit, prediction, independent, martingale'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, dualHedgeNotificationXml), 0);
    },
    getRequiredValueInputs() {
        return {
            OVER_BARRIER: null,
            DURATION: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_independent_over_even_hedge = block => {
    const barrierContractType = block.getFieldValue('BARRIER_CONTRACT_TYPE') || 'DIGITOVER';
    const parityContractType = block.getFieldValue('PARITY_CONTRACT_TYPE') || 'DIGITEVEN';
    const overBarrier = numberCode(block, 'OVER_BARRIER', '0');
    const overStake = numberCode(
        block,
        'OVER_STAKE',
        `Bot.getIndependentPositionStake('${barrierContractType}', 0) || Bot.getHedgePairDefaultStake()`
    );
    const evenStake = numberCode(
        block,
        'EVEN_STAKE',
        `Bot.getIndependentPositionStake('${parityContractType}', 1) || Bot.getHedgePairDefaultStake()`
    );
    const overFactor = numberCode(block, 'OVER_FACTOR', '3');
    const evenFactor = numberCode(block, 'EVEN_FACTOR', '2');
    const duration = numberCode(block, 'DURATION', '1');
    const durationUnit = block.getFieldValue('DURATION_UNIT') || 't';

    return dualHedgeGenerator({
        block,
        purchaseMethod: 'purchaseIndependentOverEvenHedge',
        statusPrefix: 'independent_over_even_hedge_status',
        configCode: `{
    barrierContractType: '${barrierContractType}',
    parityContractType: '${parityContractType}',
    overBarrier: ${overBarrier},
    overStake: ${overStake},
    evenStake: ${evenStake},
    overFactor: ${overFactor},
    evenFactor: ${evenFactor},
    duration: ${duration},
    durationUnit: '${durationUnit}'
}`,
    });
};

window.Blockly.Blocks.purchase_independent_rise_fall_recovery_v2_strategy = {
    init() {
        this.jsonInit({
            message0: localize('Independent Rise/Fall V2 strategy'),
            message1: localize('stakes Rise %1 Fall %2 recovery leg %3'),
            message2: localize('scan group %1 markets %2 history %3 batch %4'),
            message3: localize('Bollinger period %1 deviation %2 shift %3 timeframe %4'),
            message4: localize('MA fast %1 slow %2'),
            args1: [
                { type: 'input_value', name: 'RISE_STAKE', check: 'Number' },
                { type: 'input_value', name: 'FALL_STAKE', check: 'Number' },
                { type: 'field_variable', name: 'RECOVERY_LEG', variable: 'recovery_leg' },
            ],
            args2: [
                { type: 'input_value', name: 'GROUP' },
                { type: 'input_value', name: 'MAX_MARKETS', check: 'Number' },
                { type: 'input_value', name: 'HISTORY_COUNT', check: 'Number' },
                { type: 'input_value', name: 'BATCH_SIZE', check: 'Number' },
            ],
            args3: [
                { type: 'input_value', name: 'PERIOD', check: 'Number' },
                { type: 'input_value', name: 'DEVIATION', check: 'Number' },
                { type: 'input_value', name: 'SHIFT', check: 'Number' },
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME',
                    options: [
                        [localize('default'), 'default'],
                        [localize('1 minute'), '60'],
                        [localize('2 minutes'), '120'],
                        [localize('3 minutes'), '180'],
                        [localize('5 minutes'), '300'],
                        [localize('10 minutes'), '600'],
                        [localize('15 minutes'), '900'],
                    ],
                },
            ],
            args4: [
                { type: 'input_value', name: 'FAST_MA', check: 'Number' },
                { type: 'input_value', name: 'SLOW_MA', check: 'Number' },
            ],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'V2 Rise/Fall dual hedge: first entry scans MA+Bollinger markets, recovery entries wait for two matching R/F ticks from the losing leg. Both legs use 1 tick.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Independent Rise/Fall V2 strategy'),
            description: localize(
                'Scans for a qualified Rise/Fall hedge entry, then recovery waits for two live ticks matching the side that lost.'
            ),
            key_words: localize('rise fall, hedge, recovery, bollinger, ma, v2'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            RISE_STAKE: null,
            FALL_STAKE: null,
            GROUP: null,
            MAX_MARKETS: null,
            HISTORY_COUNT: null,
            BATCH_SIZE: null,
            PERIOD: null,
            DEVIATION: null,
            SHIFT: null,
            FAST_MA: null,
            SLOW_MA: null,
        };
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_independent_rise_fall_recovery_v2_strategy = block => {
    const riseStake = numberCode(block, 'RISE_STAKE', 'rise_current_stake');
    const fallStake = numberCode(block, 'FALL_STAKE', 'fall_current_stake');
    const recoveryLeg = window.Blockly.JavaScript.variableDB_.getName(
        block.getFieldValue('RECOVERY_LEG'),
        window.Blockly.Variables.CATEGORY_NAME
    );
    const group = valueCode(block, 'GROUP', "'continuous_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '64');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '120');
    const batchSize = numberCode(block, 'BATCH_SIZE', '4');
    const period = numberCode(block, 'PERIOD', '10');
    const deviation = numberCode(block, 'DEVIATION', '0.9');
    const shift = numberCode(block, 'SHIFT', '0');
    const fastMa = numberCode(block, 'FAST_MA', '14');
    const slowMa = numberCode(block, 'SLOW_MA', '50');
    const timeframe = block.getFieldValue('TIMEFRAME') || 'default';
    const id = block.id.replace(/[^a-zA-Z0-9_$]/g, '_');

    return `Bot.highlightBlock('${block.id}');
if (Bot.isHedgeStrategyStopped()) {
    Bot.notify({
        className: 'journal__text--warn',
        message: 'Independent Rise/Fall V2 is stopped. No new scan or hedge will be placed.',
        sound: 'silent',
        block_id: '${block.id}',
        replace_key: 'rise-fall-v2:stopped:${block.id}'
    });
} else {
var recovery_leg_${id} = String(${recoveryLeg} || '');
if (recovery_leg_${id} === 'rise' || recovery_leg_${id} === 'fall') {
    Bot.notify({
        className: 'journal__text--info',
        message: 'Recovery monitor: waiting for ' + recovery_leg_${id}.toUpperCase() + ' tick chain | Latest R/F: ' + Bot.getLatestRfTicks(20),
        sound: 'silent',
        block_id: '${block.id}',
        replace_key: 'rise-fall-v2:recovery:${block.id}'
    });
    if (Bot.areLatestRfTicks(recovery_leg_${id}, 2)) {
        Bot.notify({
            className: 'journal__text--success',
            message: 'Recovery entry confirmed by ' + recovery_leg_${id}.toUpperCase() + ' tick chain. Buying 1t Rise/Fall hedge.',
            sound: 'silent',
            block_id: '${block.id}'
        });
        Bot.purchaseIndependentRiseFallHedge({
            trend: recovery_leg_${id} === 'fall' ? 'downtrend' : 'uptrend',
            riseStake: ${riseStake},
            fallStake: ${fallStake},
            riseDuration: 1,
            riseDurationUnit: 't',
            fallDuration: 1,
            fallDurationUnit: 't'
        });
    }
} else {
    Bot.advancedScanIndependentDualHedgeMarkets({
        group: ${group},
        maxMarkets: ${maxMarkets},
        historyCount: ${historyCount},
        batchSize: ${batchSize},
        period: ${period},
        deviation: ${deviation},
        shift: ${shift},
        timeframe: '${timeframe}',
        applyTo: 'close',
        fastMaPeriod: ${fastMa},
        slowMaPeriod: ${slowMa}
    });
    Bot.notify({
        className: 'journal__text--info',
        message: Bot.getAdvancedQualityScanDetails(),
        sound: 'silent',
        block_id: '${block.id}',
        replace_key: 'rise-fall-v2:scan:${block.id}'
    });
    if (Bot.getAdvancedBestMarketFound()) {
        Bot.switchToAdvancedBestMarket();
        var v2_trend_${id} = Bot.getAdvancedBestMarketTrend();
        Bot.notify({
            className: 'journal__text--success',
            message: 'Market locked for Independent Rise/Fall V2: ' + Bot.getAdvancedQualityScanDetails(),
            sound: 'silent',
            block_id: '${block.id}'
        });
        Bot.purchaseIndependentRiseFallHedge({
            trend: v2_trend_${id},
            riseStake: ${riseStake},
            fallStake: ${fallStake},
            riseDuration: 1,
            riseDurationUnit: 't',
            fallDuration: 1,
            fallDurationUnit: 't'
        });
    }
}
}
var v2_status_${id} = Bot.getHedgePairEventStatus();
if (v2_status_${id} === 'success') {
    Bot.notify({ className: 'journal__text--success', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
if (v2_status_${id} === 'partial') {
    Bot.notify({ className: 'journal__text--warn', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
if (v2_status_${id} === 'blocked' || v2_status_${id} === 'error') {
    Bot.notify({ className: 'journal__text--error', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
Bot.consumeHedgePairEvent();\n`;
};

window.Blockly.Blocks.purchase_outer_zone_over_under_recovery_strategy = {
    init() {
        this.jsonInit({
            message0: localize('Outer-zone Over/Under recovery hedge'),
            message1: localize('UNDER barrier %1 stake %2 OVER barrier %3 stake %4'),
            message2: localize('scan group %1 max markets %2 history ticks %3 rank filter top %4 batch %5'),
            message3: localize('force next-market scan variable %1'),
            args1: [
                { type: 'input_value', name: 'UNDER_BARRIER', check: 'Number' },
                { type: 'input_value', name: 'UNDER_STAKE', check: 'Number' },
                { type: 'input_value', name: 'OVER_BARRIER', check: 'Number' },
                { type: 'input_value', name: 'OVER_STAKE', check: 'Number' },
            ],
            args2: [
                { type: 'input_value', name: 'GROUP' },
                { type: 'input_value', name: 'MAX_MARKETS', check: 'Number' },
                { type: 'input_value', name: 'HISTORY_COUNT', check: 'Number' },
                { type: 'input_value', name: 'RANK_COUNT', check: 'Number' },
                { type: 'input_value', name: 'BATCH_SIZE', check: 'Number' },
            ],
            args3: [{ type: 'field_variable', name: 'FORCE_SWITCH', variable: 'outer_force_switch' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Scans digit-compatible markets for outer-zone quality, then buys UNDER and OVER together with independent staged recovery stakes.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Outer-zone Over/Under recovery hedge'),
            description: localize(
                'Locks the best market where outer digits are not top-ranked and are losing percentage, then buys UNDER/OVER together.'
            ),
            key_words: localize('over under, hedge, outer zone, recovery, martingale, market scan'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            UNDER_BARRIER: null,
            UNDER_STAKE: null,
            OVER_BARRIER: null,
            OVER_STAKE: null,
            GROUP: null,
            MAX_MARKETS: null,
            HISTORY_COUNT: null,
            RANK_COUNT: null,
            BATCH_SIZE: null,
        };
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_outer_zone_over_under_recovery_strategy = block => {
    const underBarrier = numberCode(block, 'UNDER_BARRIER', '8');
    const underStake = numberCode(block, 'UNDER_STAKE', 'outer_under_stake');
    const overBarrier = numberCode(block, 'OVER_BARRIER', '1');
    const overStake = numberCode(block, 'OVER_STAKE', 'outer_over_stake');
    const group = valueCode(block, 'GROUP', "'digit_supported_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '64');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '1000');
    const rankCount = numberCode(block, 'RANK_COUNT', '3');
    const batchSize = numberCode(block, 'BATCH_SIZE', '64');
    const forceSwitch = window.Blockly.JavaScript.variableDB_.getName(
        block.getFieldValue('FORCE_SWITCH'),
        window.Blockly.Variables.CATEGORY_NAME
    );
    const id = block.id.replace(/[^a-zA-Z0-9_$]/g, '_');

    return `Bot.highlightBlock('${block.id}');
var outer_should_scan_${id} = Boolean(${forceSwitch}) || !Bot.getAdvancedBestMarketFound();
if (outer_should_scan_${id}) {
    Bot.advancedScanOuterZoneHedgeMarkets({
        group: ${group},
        maxMarkets: ${maxMarkets},
        historyCount: ${historyCount},
        batchSize: ${batchSize},
        rankCount: ${rankCount},
        watchedDigits: '0,1,8,9',
        preferredDigits: '0,9',
        parallelAllMarkets: true
    });
    Bot.notify({
        className: 'journal__text--info',
        message: 'Outer-zone scanner | ' + Bot.getAdvancedQualityScanDetails(),
        sound: 'silent',
        block_id: '${block.id}',
        replace_key: 'outer-zone:scan:${block.id}'
    });
    if (Bot.getAdvancedBestMarketFound()) {
        Bot.switchToAdvancedBestMarket();
        ${forceSwitch} = false;
        Bot.notify({
            className: 'journal__text--success',
            message: 'Outer-zone market locked | ' + Bot.getAdvancedQualityScanDetails(),
            sound: 'silent',
            block_id: '${block.id}'
        });
    }
} else {
    Bot.notify({
        className: 'journal__text--info',
        message: 'Outer-zone hedge active | ' + Bot.getAdvancedBestMarketName() + ' | digit chain: ' + Bot.getAdvancedLatestDigits(20),
        sound: 'silent',
        block_id: '${block.id}',
        replace_key: 'outer-zone:active:${block.id}'
    });
}
if (Bot.getAdvancedBestMarketFound()) {
    Bot.purchaseOverUnderHedge({
        underBarrier: ${underBarrier},
        overBarrier: ${overBarrier},
        underStake: ${underStake},
        overStake: ${overStake}
    });
}
var outer_status_${id} = Bot.getHedgePairEventStatus();
if (outer_status_${id} === 'success') {
    Bot.notify({ className: 'journal__text--success', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
if (outer_status_${id} === 'partial') {
    Bot.notify({ className: 'journal__text--warn', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
if (outer_status_${id} === 'blocked' || outer_status_${id} === 'error') {
    Bot.notify({ className: 'journal__text--error', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
Bot.consumeHedgePairEvent();\n`;
};

window.Blockly.Blocks.purchase_even_odd_streak_hedge_strategy = {
    init() {
        this.jsonInit({
            message0: localize('Even/Odd streak breakout hedge strategy'),
            message1: localize('last %1 one-sided parity digits before breakout'),
            message2: localize('Even stake %1 Odd stake %2 duration %3 %4'),
            message3: localize('recovery active variable %1'),
            args1: [{ type: 'input_value', name: 'STREAK_COUNT', check: 'Number' }],
            args2: [
                { type: 'input_value', name: 'EVEN_STAKE', check: 'Number' },
                { type: 'input_value', name: 'ODD_STAKE', check: 'Number' },
                { type: 'input_value', name: 'DURATION', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT', options: durationUnitOptions },
            ],
            args3: [{ type: 'field_variable', name: 'RECOVERY_ACTIVE', variable: 'even_odd_recovery_active' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Watches for a one-sided even/odd digit streak, waits for opposite parity breakout, then buys Even and Odd together. Recovery keeps buying until hedge P/L is positive.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
    },
    meta() {
        return {
            display_name: localize('Even/Odd streak hedge strategy'),
            description: localize(
                'Professional Even/Odd streak breakout hedge with stable Journal monitoring and independent per-leg recovery.'
            ),
            key_words: localize('even, odd, hedge, streak, breakout, martingale'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    getRequiredValueInputs() {
        return {
            STREAK_COUNT: null,
            EVEN_STAKE: null,
            ODD_STAKE: null,
            DURATION: null,
        };
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_even_odd_streak_hedge_strategy = block => {
    const streakCount = numberCode(block, 'STREAK_COUNT', '5');
    const evenStake = numberCode(block, 'EVEN_STAKE', 'even_current_stake');
    const oddStake = numberCode(block, 'ODD_STAKE', 'odd_current_stake');
    const duration = numberCode(block, 'DURATION', '1');
    const durationUnit = block.getFieldValue('DURATION_UNIT') || 't';
    const recoveryActive = window.Blockly.JavaScript.variableDB_.getName(
        block.getFieldValue('RECOVERY_ACTIVE'),
        window.Blockly.Variables.CATEGORY_NAME
    );
    const id = block.id.replace(/[^a-zA-Z0-9_$]/g, '_');

    return `Bot.highlightBlock('${block.id}');
var even_odd_ready_${id} = Boolean(${recoveryActive});
if (even_odd_ready_${id}) {
    Bot.notify({
        className: 'journal__text--info',
        message: 'Even/Odd recovery active | Chain: ' + Bot.getEvenOddLatestParityChain(),
        sound: 'silent',
        block_id: '${block.id}',
        replace_key: 'even-odd-streak:recovery:${block.id}'
    });
} else {
    even_odd_ready_${id} = Bot.isEvenOddStreakBreakout(${streakCount});
    var even_odd_event_${id} = Bot.consumeEvenOddStreakEvent();
    if (even_odd_event_${id}) {
        Bot.notify({
            className: even_odd_event_${id} === 'breakout' ? 'journal__text--success' : 'journal__text--info',
            message: Bot.getEvenOddStreakEventDetails(),
            sound: 'silent',
            block_id: '${block.id}',
            replace_key: 'even-odd-streak:monitor:${block.id}'
        });
    }
}
if (even_odd_ready_${id}) {
    ${recoveryActive} = true;
    Bot.purchaseIndependentEvenOddHedge({
        evenStake: ${evenStake},
        oddStake: ${oddStake},
        duration: ${duration},
        durationUnit: '${durationUnit}'
    });
}
var even_odd_status_${id} = Bot.getHedgePairEventStatus();
if (even_odd_status_${id} === 'success') {
    Bot.notify({ className: 'journal__text--success', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
if (even_odd_status_${id} === 'partial') {
    Bot.notify({ className: 'journal__text--warn', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
if (even_odd_status_${id} === 'blocked' || even_odd_status_${id} === 'error') {
    Bot.notify({ className: 'journal__text--error', message: Bot.getHedgePairEventTitle(), sound: 'silent', block_id: '${block.id}' });
}
Bot.consumeHedgePairEvent();\n`;
};

window.Blockly.Blocks.purchase_dual_single_barrier_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase barrier hedge %1 barrier %2 for %3 %4 and %5 barrier %6 for %7 %8'),
            message1: localize('Total hedge stake, auto minimum 0.35 each leg: %1'),
            message2: localize('before hedge request %1'),
            message3: localize('when hedge pair is placed %1'),
            message4: localize('when hedge is partial %1'),
            message5: localize('when hedge is blocked or failed %1'),
            args0: [
                { type: 'input_value', name: 'CONTRACT_A', check: 'String' },
                { type: 'input_value', name: 'BARRIER_A' },
                { type: 'input_value', name: 'DURATION_A', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT_A', options: durationUnitOptions },
                { type: 'input_value', name: 'CONTRACT_B', check: 'String' },
                { type: 'input_value', name: 'BARRIER_B' },
                { type: 'input_value', name: 'DURATION_B', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT_B', options: durationUnitOptions },
            ],
            args1: [{ type: 'input_value', name: 'TOTAL_STAKE', check: 'Number' }],
            args2: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args3: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args4: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args5: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places two single-barrier or prediction contracts at the same entry. Plug contract type blocks into each leg, then set barriers/predictions and duration units.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Single-barrier dual hedge'),
            description: localize(
                'Buys two contracts together where each leg has one editable barrier or prediction value and its own duration unit.'
            ),
            key_words: localize('hedge, barrier, prediction, match, differs, touch, over, under'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, dualHedgeNotificationXml), 0);
    },
    getRequiredValueInputs() {
        return {
            BARRIER_A: null,
            CONTRACT_A: null,
            DURATION_A: null,
            CONTRACT_B: null,
            BARRIER_B: null,
            DURATION_B: null,
            TOTAL_STAKE: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_dual_single_barrier_hedge = block => {
    const contractA = valueCode(block, 'CONTRACT_A', "'DIGITUNDER'");
    const contractB = valueCode(block, 'CONTRACT_B', "'DIGITOVER'");
    const barrierA = valueCode(block, 'BARRIER_A', '4');
    const barrierB = valueCode(block, 'BARRIER_B', '5');
    const durationA = numberCode(block, 'DURATION_A', '1');
    const durationB = numberCode(block, 'DURATION_B', '1');
    const durationUnitA = block.getFieldValue('DURATION_UNIT_A') || 't';
    const durationUnitB = block.getFieldValue('DURATION_UNIT_B') || 't';
    const totalStake = numberCode(block, 'TOTAL_STAKE', 'Bot.getHedgePairDefaultStake()');

    return dualHedgeGenerator({
        block,
        statusPrefix: 'single_barrier_dual_hedge_status',
        configCode: `{
    labelA: ${contractA},
    contractTypeA: ${contractA},
    barrierA: ${barrierA},
    durationA: ${durationA},
    durationUnitA: '${durationUnitA}',
    labelB: ${contractB},
    contractTypeB: ${contractB},
    barrierB: ${barrierB},
    durationB: ${durationB},
    durationUnitB: '${durationUnitB}',
    totalStake: ${totalStake}
}`,
    });
};

window.Blockly.Blocks.purchase_dual_symmetric_barrier_hedge = {
    init() {
        this.jsonInit({
            message0: localize('Purchase +/- barrier hedge %1 and %2 with positive barrier %3'),
            message1: localize('Duration: %1 %2 and %3 %4'),
            message2: localize('Total hedge stake, auto minimum 0.35 each leg: %1'),
            message3: localize('before hedge request %1'),
            message4: localize('when hedge pair is placed %1'),
            message5: localize('when hedge is partial %1'),
            message6: localize('when hedge is blocked or failed %1'),
            args0: [
                { type: 'input_value', name: 'CONTRACT_A', check: 'String' },
                { type: 'input_value', name: 'CONTRACT_B', check: 'String' },
                { type: 'input_value', name: 'POSITIVE_BARRIER' },
            ],
            args1: [
                { type: 'input_value', name: 'DURATION_A', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT_A', options: durationUnitOptions },
                { type: 'input_value', name: 'DURATION_B', check: 'Number' },
                { type: 'field_dropdown', name: 'DURATION_UNIT_B', options: durationUnitOptions },
            ],
            args2: [{ type: 'input_value', name: 'TOTAL_STAKE', check: 'Number' }],
            args3: [{ type: 'input_statement', name: 'ON_REQUEST' }],
            args4: [{ type: 'input_statement', name: 'ON_SUCCESS' }],
            args5: [{ type: 'input_statement', name: 'ON_PARTIAL' }],
            args6: [{ type: 'input_statement', name: 'ON_ERROR' }],
            previousStatement: 'Purchase',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Places two double-barrier contracts at the same entry. Enter one positive barrier; the opposite barrier is generated automatically as the negative value.'
            ),
            category: window.Blockly.Categories.Hedging,
        });
        this.setNextStatement(false);
        this.setInputsInline(false);
        this.has_loaded_default_notifications = false;
    },
    meta() {
        return {
            display_name: localize('Symmetric +/- barrier hedge'),
            description: localize(
                'Buys two double-barrier contracts together using +barrier and -barrier automatically.'
            ),
            key_words: localize('hedge, ends between, ends outside, stays between, goes outside, barrier2'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (!shouldLoadDefaultNotifications(this, event)) return;
        this.has_loaded_default_notifications = true;
        window.setTimeout(() => loadDefaultNotificationsForBlock(this, dualHedgeNotificationXml), 0);
    },
    getRequiredValueInputs() {
        return {
            POSITIVE_BARRIER: null,
            CONTRACT_A: null,
            CONTRACT_B: null,
            DURATION_A: null,
            DURATION_B: null,
            TOTAL_STAKE: null,
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_dual_symmetric_barrier_hedge = block => {
    const contractA = valueCode(block, 'CONTRACT_A', "'EXPIRYRANGE'");
    const contractB = valueCode(block, 'CONTRACT_B', "'EXPIRYMISS'");
    const positiveBarrier = valueCode(block, 'POSITIVE_BARRIER', '1');
    const durationA = numberCode(block, 'DURATION_A', '5');
    const durationB = numberCode(block, 'DURATION_B', '5');
    const durationUnitA = block.getFieldValue('DURATION_UNIT_A') || 't';
    const durationUnitB = block.getFieldValue('DURATION_UNIT_B') || 't';
    const totalStake = numberCode(block, 'TOTAL_STAKE', 'Bot.getHedgePairDefaultStake()');
    const barrierVar = `dual_symmetric_barrier_${block.id.replace(/[^a-zA-Z0-9_$]/g, '_')}`;

    return `var ${barrierVar} = Math.abs(Number(${positiveBarrier}) || 0);
${dualHedgeGenerator({
    block,
    statusPrefix: 'symmetric_dual_hedge_status',
    configCode: `{
    labelA: ${contractA},
    contractTypeA: ${contractA},
    barrierA: '+' + ${barrierVar},
    barrier2A: '-' + ${barrierVar},
    durationA: ${durationA},
    durationUnitA: '${durationUnitA}',
    labelB: ${contractB},
    contractTypeB: ${contractB},
    barrierB: '+' + ${barrierVar},
    barrier2B: '-' + ${barrierVar},
    durationB: ${durationB},
    durationUnitB: '${durationUnitB}',
    totalStake: ${totalStake}
}`,
})}`;
};

window.Blockly.Blocks.hedge_pair_event_title = {
    init() {
        this.jsonInit({
            message0: localize('hedge pair event title'),
            output: 'String',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Returns the latest hedge pair event title for custom notifications.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge pair event title'),
            description: localize('Use inside notification or text blocks to show the current hedge pair event title.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_pair_event_title = () => [
    'Bot.getHedgePairEventTitle()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.Blocks.hedge_pair_event_details = {
    init() {
        this.jsonInit({
            message0: localize('hedge pair event details'),
            output: 'String',
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Returns the latest hedge pair event details for custom notifications.'),
            category: window.Blockly.Categories.Hedging,
        });
    },
    meta() {
        return {
            display_name: localize('Hedge pair event details'),
            description: localize('Use inside notification or text blocks to show hedge leg and failure details.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.hedge_pair_event_details = () => [
    'Bot.getHedgePairEventDetails()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

import { getCurrencyDisplayCode, getDecimalPlaces } from '@/components/shared';
import { isAuthorizing$ } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { localize } from '@deriv-com/translations';
import { DURATIONS } from '../../../../../../components/shared/utils/common-data';
import { config } from '../../../../constants/config';
import ApiHelpers from '../../../../services/api/api-helpers';
import DBotStore from '../../../dbot-store';
import {
    excludeOptionFromContextMenu,
    modifyContextMenu,
    runGroupedEvents,
    runIrreversibleEvents,
    setCurrency,
} from '../../../utils';
import { minusIconDark, plusIconDark } from '../../images';
import { serializeNormalEntryTrigger } from './trade_definition_entry_trigger';
import { ensureDefaultStrategyTree, serializeStrategyPaths } from './trade_definition_strategy_builder';

const MIN_CUSTOM_HEDGE_LEGS = 2;
const MAX_CUSTOM_HEDGE_LEGS = 10;
const MAX_HEDGE_ENTRY_CONDITIONS = 20;
const DIGIT_PREDICTION_CONTRACTS = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']);
const SELECTED_TICK_CONTRACTS = new Set(['TICKHIGH', 'TICKLOW']);
const TICK_DURATION_CONTRACTS = new Set(['TICKHIGH', 'TICKLOW', 'RUNHIGH', 'RUNLOW']);
const SINGLE_BARRIER_CONTRACTS = new Set(['HIGHER', 'LOWER', 'ONETOUCH', 'NOTOUCH']);
const DOUBLE_BARRIER_CONTRACTS = new Set(['EXPIRYRANGE', 'EXPIRYMISS', 'RANGE', 'UPORDOWN']);
const HEDGE_ENTRY_VALUE_OPERATORS = new Set(['equal', 'not_equal', 'over', 'under', 'above_barrier', 'below_barrier']);
const DEFAULT_HEDGE_ENTRY_DIGIT_GROUP = '0,1,2,3,4';
const BARRIER_VALUE_TYPES = [
    [localize('Offset +'), '+'],
    [localize('Offset -'), '-'],
    [localize('Absolute'), 'absolute'],
];
const SYNCHRONIZED_ENTRY_TIMEFRAMES = [
    [localize('Use default candle interval'), 'DEFAULT'],
    [localize('1 minute'), '60'],
    [localize('2 minutes'), '120'],
    [localize('3 minutes'), '180'],
    [localize('5 minutes'), '300'],
    [localize('10 minutes'), '600'],
    [localize('15 minutes'), '900'],
    [localize('20 minutes'), '1200'],
    [localize('30 minutes'), '1800'],
    [localize('45 minutes'), '2700'],
    [localize('1 hour'), '3600'],
    [localize('2 hours'), '7200'],
    [localize('3 hours'), '10800'],
    [localize('4 hours'), '14400'],
    [localize('6 hours'), '21600'],
    [localize('10 hours'), '36000'],
    [localize('12 hours'), '43200'],
    [localize('18 hours'), '64800'],
    [localize('1 day'), '86400'],
    [localize('1 week'), '604800'],
    [localize('1 month'), '2592000'],
    [localize('1 year'), '31536000'],
    [localize('Custom seconds'), 'CUSTOM'],
];
const SYNCHRONIZED_SNIPER_TIMINGS = [
    [localize('At timeframe start'), 'beginning'],
    [localize('During first seconds'), 'beginning_seconds'],
    [localize('During first minutes'), 'beginning_minutes'],
    [localize('During first ticks'), 'beginning_ticks'],
    [localize('During last seconds'), 'end_seconds'],
    [localize('During last minutes'), 'end_minutes'],
    [localize('During final tick-confirmed seconds'), 'end_final_tick_window'],
];
const SYNCHRONIZED_SNIPER_VALUE_LABELS = {
    beginning_seconds: localize('Seconds'),
    beginning_minutes: localize('Minutes'),
    beginning_ticks: localize('Ticks'),
    end_seconds: localize('Seconds'),
    end_minutes: localize('Minutes'),
    end_final_tick_window: localize('Seconds'),
};
const AUTO_MARKET_GROUP_OPTIONS = [
    ['continuous_indices', localize('Continuous Indices')],
    ['daily_reset_indices', localize('Daily Reset Indices')],
    ['crash_boom', localize('Crash & Boom')],
    ['jump_indices', localize('Jump Indices')],
    ['range_break_indices', localize('Range Break Indices')],
    ['step_indices', localize('Step Indices')],
    ['forex_basket', localize('Forex Basket')],
    ['commodity_basket', localize('Commodity Basket')],
];

const autoMarketGroupField = (prefix, key) => `${prefix}_AUTO_MARKET_GROUP_${key.toUpperCase()}`;
const autoMarketGroupInput = (prefix, key) => `${prefix}_AUTO_MARKET_GROUP_INPUT_${key.toUpperCase()}`;
const serializeAutoMarketGroups = (block, prefix) => ({
    ...Object.fromEntries(
        AUTO_MARKET_GROUP_OPTIONS.map(([key]) => [key, block.getFieldValue(autoMarketGroupField(prefix, key)) !== 'FALSE'])
    ),
    include_1s_indices: block.getFieldValue(`${prefix}_AUTO_MARKET_INCLUDE_1S`) !== 'FALSE',
});

const normalizeCustomDigitGroupText = value =>
    Array.from(
        new Set(
            String(value ?? '')
                .split(/[\s,]+/)
                .filter(item => item.trim() !== '')
                .map(item => Number(item))
                .filter(item => Number.isInteger(item) && item >= 0 && item <= 9)
        )
    )
        .sort((left, right) => left - right)
        .join(',');

const validateCustomDigitGroup = value => normalizeCustomDigitGroupText(value) || null;

const getAdditionalHedgeConditionNames = index => {
    const prefix = `HEDGE_ENTRY_EXTRA_${index}`;
    return {
        prefix,
        header: `${prefix}_HEADER`,
        source: `${prefix}_SOURCE`,
        digit: `${prefix}_DIGIT`,
        value: `${prefix}_VALUE_INPUT`,
        group: `${prefix}_GROUP_INPUT`,
        match: `${prefix}_MATCH_INPUT`,
        percentage: `${prefix}_PERCENTAGE`,
        percentageValue: `${prefix}_PERCENTAGE_VALUE_INPUT`,
        percentageTarget: `${prefix}_PERCENTAGE_TARGET_INPUT`,
        percentageLastDigit: `${prefix}_PERCENTAGE_LAST_DIGIT`,
        percentageLastDigitRule: `${prefix}_PERCENTAGE_LAST_DIGIT_RULE`,
        confirmation: `${prefix}_CONFIRMATION`,
        confirmationLimits: `${prefix}_CONFIRMATION_LIMITS`,
        breakoutToggle: `${prefix}_BREAKOUT_TOGGLE`,
        breakoutRule: `${prefix}_BREAKOUT_RULE`,
        reappearanceToggle: `${prefix}_REAPPEARANCE_TOGGLE`,
        reappearanceRule: `${prefix}_REAPPEARANCE_RULE`,
    };
};

const serializeAdditionalPredictionHedgeCondition = (block, index) => {
    const prefix = `HEDGE_ENTRY_EXTRA_${index}_`;
    const value = suffix => block.getFieldValue(`${prefix}${suffix}`);
    const digit = suffix => Math.max(0, Math.min(9, Number(value(suffix)) || 0));
    const lookback = (suffix, fallback = 1000) =>
        Math.max(10, Math.min(20000, Number(value(suffix)) || fallback));
    const groupSize = suffix => Math.max(1, Math.min(10, Number(value(suffix)) || 2));
    const landing = stage => ({
        type: value(`${stage}_LANDING_TYPE`) || 'any',
        value: digit(`${stage}_LANDING_VALUE`),
        rank: value(`${stage}_LANDING_RANK`) || 'most_1',
        lookback: lookback(`${stage}_LANDING_LOOKBACK`),
        groupSize: groupSize(`${stage}_LANDING_GROUP_SIZE`),
    });

    return {
        source: value('SOURCE') || 'digits',
        count: Math.max(1, Math.min(20000, Number(value('COUNT')) || 2)),
        countMode: value('COUNT_MODE') || 'exact',
        operator: value('OPERATOR') || 'equal',
        value: digit('VALUE'),
        groupPreset: 'custom',
        customGroup: normalizeCustomDigitGroupText(value('CUSTOM_GROUP')) || DEFAULT_HEDGE_ENTRY_DIGIT_GROUP,
        matchTarget: value('MATCH_TARGET') || 'custom',
        matchDigit: digit('MATCH_DIGIT'),
        matchLookback: lookback('MATCH_LOOKBACK'),
        matchGroupSize: groupSize('MATCH_GROUP_SIZE'),
        percentageLookback: lookback('PERCENTAGE_LOOKBACK'),
        percentageOrder: value('PERCENTAGE_ORDER') || 'most',
        percentageRank: Math.max(1, Math.min(10, Number(value('PERCENTAGE_RANK')) || 1)),
        percentageOperator: value('PERCENTAGE_OPERATOR') || 'equal',
        percentageValue: digit('PERCENTAGE_VALUE'),
        percentageTarget: value('PERCENTAGE_TARGET') || 'custom',
        percentageTargetDigit: digit('PERCENTAGE_TARGET_DIGIT'),
        percentageTargetGroupSize: groupSize('PERCENTAGE_TARGET_GROUP_SIZE'),
        percentageTolerance: Math.max(0, Math.min(100, Number(value('PERCENTAGE_TOLERANCE')) || 0.2)),
        percentageLastDigitEnabled: value('PERCENTAGE_LAST_DIGIT_ENABLED') === 'TRUE',
        percentageLastDigitTarget: value('PERCENTAGE_LAST_DIGIT_TARGET') || 'custom',
        percentageLastDigitValue: digit('PERCENTAGE_LAST_DIGIT_VALUE'),
        percentageLastDigitGroupSize: groupSize('PERCENTAGE_LAST_DIGIT_GROUP_SIZE'),
        confirmation: value('CONFIRMATION') || 'none',
        breakoutTicks: Math.max(1, Math.min(20, Number(value('BREAKOUT_TICKS')) || 1)),
        reappearanceTicks: Math.max(1, Math.min(20, Number(value('REAPPEARANCE_TICKS')) || 1)),
        breakoutLandingEnabled: value('BREAKOUT_LANDING_ENABLED') === 'TRUE',
        breakoutLanding: landing('BREAKOUT'),
        reappearanceLandingEnabled: value('REAPPEARANCE_LANDING_ENABLED') === 'TRUE',
        reappearanceLanding: landing('REAPPEARANCE'),
    };
};

const predictionContractOptions = () => {
    const seen = new Set();
    const options = [
        [localize('None'), 'NONE'],
        ...Object.values(config().opposites)
            .flat()
            .flatMap(contract => Object.entries(contract))
            .filter(([value]) => {
                if (seen.has(value)) return false;
                seen.add(value);
                return true;
            })
            .map(([value, label]) => [label, value]),
    ];
    if (!seen.has('HIGHER')) options.push([localize('Higher'), 'HIGHER']);
    if (!seen.has('LOWER')) options.push([localize('Lower'), 'LOWER']);
    return options;
};

const hedgeMoneyManagementOptions = () => [
    [localize('Martingale X'), 'martingale'],
    [localize('Percentage X'), 'percentage'],
    [localize('Add X'), 'add'],
    [localize('Compound win'), 'compound_win'],
    [localize('Compound loss'), 'compound_loss'],
    [localize('Compound recovery set'), 'cwr'],
];

const DIGIT_RANK_ORDINALS = [
    localize('First'),
    localize('Second'),
    localize('Third'),
    localize('Fourth'),
    localize('Fifth'),
    localize('Sixth'),
    localize('Seventh'),
    localize('Eighth'),
    localize('Ninth'),
    localize('10th'),
];
const MOST_APPEARING_RANK_LABELS = [
    localize('First most appearing'),
    localize('Second most appearing'),
    localize('Third most appearing'),
    localize('Fourth most appearing'),
    localize('Fifth most appearing'),
    localize('Sixth most appearing'),
    localize('Seventh most appearing'),
    localize('Eighth most appearing'),
    localize('Ninth most appearing'),
    localize('10th most appearing'),
];
const LEAST_APPEARING_RANK_LABELS = [
    localize('First least appearing'),
    localize('Second least appearing'),
    localize('Third least appearing'),
    localize('Fourth least appearing'),
    localize('Fifth least appearing'),
    localize('Sixth least appearing'),
    localize('Seventh least appearing'),
    localize('Eighth least appearing'),
    localize('Ninth least appearing'),
    localize('10th least appearing'),
];

const digitRankOrdinalOptions = () => DIGIT_RANK_ORDINALS.map((label, index) => [label, String(index + 1)]);

const rankedDigitMatchOptions = () => [
    [localize('Custom digit'), 'custom'],
    ...MOST_APPEARING_RANK_LABELS.map((label, index) => [label, `most_${index + 1}`]),
    ...LEAST_APPEARING_RANK_LABELS.map((label, index) => [label, `least_${index + 1}`]),
    [localize('Top X group'), 'top_group'],
    [localize('Bottom X group'), 'bottom_group'],
];

const rankedPredictionOptions = () => [
    [localize('Custom digit'), 'custom'],
    ...MOST_APPEARING_RANK_LABELS.map((label, index) => [label, `most_${index + 1}`]),
    ...LEAST_APPEARING_RANK_LABELS.map((label, index) => [label, `least_${index + 1}`]),
];

const hedgeLandingRuleOptions = () => [
    [localize('Any digit'), 'any'],
    [localize('Specific digit'), 'exact'],
    [localize('Even'), 'even'],
    [localize('Odd'), 'odd'],
    [localize('Over X'), 'over'],
    [localize('Under X'), 'under'],
    [localize('Matches X'), 'matches'],
    [localize('Differs from X'), 'differs'],
    [localize('Most / least appearing rank'), 'ranked'],
];

const contractsRequiringPrediction = new Set([...DIGIT_PREDICTION_CONTRACTS, ...SELECTED_TICK_CONTRACTS]);

const getMirrorContract = contractType => {
    const group = Object.values(config().opposites)
        .map(contracts => contracts.map(contract => Object.keys(contract)[0]))
        .find(contracts => contracts.includes(contractType));

    return group?.find(contract => contract !== contractType) || contractType;
};

const formatHedgeBarrierValue = (type, value) => {
    const numericValue = Math.max(0, Number(value) || 0);
    return type === 'absolute' ? String(numericValue) : `${type === '-' ? '-' : '+'}${numericValue}`;
};

const getCustomHedgeLegFieldNames = index => {
    if (index === 0) {
        return {
            input: 'HEDGE_LEG_A',
            contract: 'HEDGE_LEG_A_CONTRACT',
            predictionLabel: 'HEDGE_LEG_A_PREDICTION_LABEL',
            predictionSource: 'HEDGE_LEG_A_PREDICTION_SOURCE',
            prediction: 'HEDGE_LEG_A_PREDICTION',
            predictionLookbackLabel: 'HEDGE_LEG_A_PREDICTION_LOOKBACK_LABEL',
            predictionLookback: 'HEDGE_LEG_A_PREDICTION_LOOKBACK',
            optionsInput: 'HEDGE_LEG_A_OPTIONS',
            durationLabel: 'HEDGE_LEG_A_DURATION_LABEL',
            duration: 'HEDGE_LEG_A_DURATION',
            durationUnit: 'HEDGE_LEG_A_DURATION_UNIT',
            barrierLabel: 'HEDGE_LEG_A_BARRIER_LABEL',
            barrierType: 'HEDGE_LEG_A_BARRIER_TYPE',
            barrier: 'HEDGE_LEG_A_BARRIER',
            secondBarrierLabel: 'HEDGE_LEG_A_SECOND_BARRIER_LABEL',
            secondBarrierType: 'HEDGE_LEG_A_SECOND_BARRIER_TYPE',
            secondBarrier: 'HEDGE_LEG_A_SECOND_BARRIER',
            moneyInput: 'HEDGE_LEG_A_MM',
            recoveryInput: 'HEDGE_LEG_A_CWR',
            money: 'HEDGE_LEG_A_MM',
            moneyValueLabel: 'HEDGE_LEG_A_MM_VALUE_LABEL',
            moneyValue: 'HEDGE_LEG_A_MM_VALUE',
            recoveryModeLabel: 'HEDGE_LEG_A_RECOVERY_MODE_LABEL',
            recoveryMode: 'HEDGE_LEG_A_RECOVERY_MODE',
        };
    }
    if (index === 1) {
        return {
            input: 'HEDGE_LEG_B',
            contract: 'HEDGE_LEG_B_CONTRACT',
            predictionLabel: 'HEDGE_LEG_B_PREDICTION_LABEL',
            predictionSource: 'HEDGE_LEG_B_PREDICTION_SOURCE',
            prediction: 'HEDGE_LEG_B_PREDICTION',
            predictionLookbackLabel: 'HEDGE_LEG_B_PREDICTION_LOOKBACK_LABEL',
            predictionLookback: 'HEDGE_LEG_B_PREDICTION_LOOKBACK',
            optionsInput: 'HEDGE_LEG_B_OPTIONS',
            durationLabel: 'HEDGE_LEG_B_DURATION_LABEL',
            duration: 'HEDGE_LEG_B_DURATION',
            durationUnit: 'HEDGE_LEG_B_DURATION_UNIT',
            barrierLabel: 'HEDGE_LEG_B_BARRIER_LABEL',
            barrierType: 'HEDGE_LEG_B_BARRIER_TYPE',
            barrier: 'HEDGE_LEG_B_BARRIER',
            secondBarrierLabel: 'HEDGE_LEG_B_SECOND_BARRIER_LABEL',
            secondBarrierType: 'HEDGE_LEG_B_SECOND_BARRIER_TYPE',
            secondBarrier: 'HEDGE_LEG_B_SECOND_BARRIER',
            moneyInput: 'HEDGE_LEG_B_MM',
            recoveryInput: 'HEDGE_LEG_B_CWR',
            money: 'HEDGE_LEG_B_MM',
            moneyValueLabel: 'HEDGE_LEG_B_MM_VALUE_LABEL',
            moneyValue: 'HEDGE_LEG_B_MM_VALUE',
            recoveryModeLabel: 'HEDGE_LEG_B_RECOVERY_MODE_LABEL',
            recoveryMode: 'HEDGE_LEG_B_RECOVERY_MODE',
        };
    }
    return {
        input: `HEDGE_LEG_${index}`,
        contract: `HEDGE_LEG_${index}_CONTRACT`,
        predictionLabel: `HEDGE_LEG_${index}_PREDICTION_LABEL`,
        predictionSource: `HEDGE_LEG_${index}_PREDICTION_SOURCE`,
        prediction: `HEDGE_LEG_${index}_PREDICTION`,
        predictionLookbackLabel: `HEDGE_LEG_${index}_PREDICTION_LOOKBACK_LABEL`,
        predictionLookback: `HEDGE_LEG_${index}_PREDICTION_LOOKBACK`,
        optionsInput: `HEDGE_LEG_${index}_OPTIONS`,
        moneyInput: `HEDGE_LEG_${index}_MM_INPUT`,
        recoveryInput: `HEDGE_LEG_${index}_CWR_INPUT`,
        money: `HEDGE_LEG_${index}_MM`,
        moneyValueLabel: `HEDGE_LEG_${index}_MM_VALUE_LABEL`,
        moneyValue: `HEDGE_LEG_${index}_MM_VALUE`,
        recoveryModeLabel: `HEDGE_LEG_${index}_RECOVERY_MODE_LABEL`,
        recoveryMode: `HEDGE_LEG_${index}_RECOVERY_MODE`,
        durationLabel: `HEDGE_LEG_${index}_DURATION_LABEL`,
        duration: `HEDGE_LEG_${index}_DURATION`,
        durationUnit: `HEDGE_LEG_${index}_DURATION_UNIT`,
        barrierLabel: `HEDGE_LEG_${index}_BARRIER_LABEL`,
        barrierType: `HEDGE_LEG_${index}_BARRIER_TYPE`,
        barrier: `HEDGE_LEG_${index}_BARRIER`,
        secondBarrierLabel: `HEDGE_LEG_${index}_SECOND_BARRIER_LABEL`,
        secondBarrierType: `HEDGE_LEG_${index}_SECOND_BARRIER_TYPE`,
        secondBarrier: `HEDGE_LEG_${index}_SECOND_BARRIER`,
    };
};

window.Blockly.Blocks.trade_definition_tradeoptions = {
    durations: [],
    init() {
        this.jsonInit(this.definition());
        this.setInputsInline(true);

        // Ensure one of this type per statement-stack
        this.setNextStatement(false);
    },
    definition() {
        const is_stake = this.type === 'trade_definition_tradeoptions';
        return {
            message0: localize('Duration: {{ duration_unit }} {{ duration_value }}', {
                duration_unit: '%1',
                duration_value: '%2',
            }),
            message1: `${is_stake ? localize('Stake') : localize('Payout')}: %1 %2 %3`,
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'DURATIONTYPE_LIST',
                    options: [['', '']],
                },
                {
                    type: 'input_value',
                    name: 'DURATION',
                    check: 'Number',
                },
            ],
            args1: [
                {
                    type: 'field_label',
                    name: 'CURRENCY_LIST',
                    text: getCurrencyDisplayCode(config().lists.CURRENCY[0]),
                },
                {
                    type: 'input_value',
                    name: 'AMOUNT',
                    check: 'Number',
                },
                {
                    type: 'field_label',
                    name: 'AMOUNT_LIMITS',
                    text: '',
                },
            ],
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            previousStatement: null,
            nextStatement: null,
            tooltip: localize('Define your trade options such as duration and stake.'),
            category: window.Blockly.Categories.Trade_Definition,
        };
    },
    meta() {
        return {
            display_name: localize('Trade options'),
            description: localize(
                'Define your trade options such as duration and stake. Some options are only applicable for certain trade types.'
            ),
        };
    },
    customContextMenu(menu) {
        const menu_items = [localize('Enable Block'), localize('Disable Block')];
        excludeOptionFromContextMenu(menu, menu_items);
        modifyContextMenu(menu);
    },
    onchange(event) {
        if (event.type === 'change') {
            const selected_block = this.workspace.getBlockById(event.blockId);
            selected_block?.parentBlock_?.inputList
                .filter(item => ['DURATION', 'AMOUNT'].includes(item.name))
                .forEach(input => {
                    const input_target = input.connection.targetBlock();
                    const value = input_target?.getFieldValue('NUM')?.toString();
                    if (value?.startsWith('0')) {
                        const new_value = value.includes('.') ? parseFloat(`${value}`) : parseInt(`${value}`);
                        input_target.setFieldValue(new_value.toString(), 'NUM');
                    }
                });
        }

        if (!this.workspace || this.workspace.isDragging() || window.Blockly.derivWorkspace.isFlyoutVisible) {
            return;
        }

        const trade_definition_block = this.workspace
            .getAllBlocks(true)
            .find(block => block.type === 'trade_definition');
        if (!trade_definition_block) {
            return;
        }

        const market_block = trade_definition_block.getChildByType('trade_definition_market');
        const trade_type_block = trade_definition_block.getChildByType('trade_definition_tradetype');

        if (!market_block || !trade_type_block) {
            return;
        }

        this.selected_symbol = market_block.getFieldValue('SYMBOL_LIST');
        this.selected_market = market_block.getFieldValue('MARKET_LIST');
        this.selected_trade_type_category = trade_type_block.getFieldValue('TRADETYPECAT_LIST');
        this.selected_trade_type = trade_type_block.getFieldValue('TRADETYPE_LIST');
        this.selected_duration = this.getFieldValue('DURATIONTYPE_LIST');
        this.selected_barrier_types = [
            this.getFieldValue('BARRIEROFFSETTYPE_LIST') || config().BARRIER_TYPES[0][1],
            this.getFieldValue('SECONDBARRIEROFFSETTYPE_LIST') || config().BARRIER_TYPES[1][1],
        ];

        if (
            (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) ||
            (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart)
        ) {
            setCurrency(this);
            this.updateAmountLimits();
        }

        const is_load_event = /^dbot-load/.test(event.group);

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            if (is_load_event) {
                // Do NOT touch any values when a strategy is being loaded.
                this.updateBarrierInputs(false, false);
                this.updateDurationInput(false, false);
                this.updatePredictionInput(false);
                this.updateAmountLimits();
            } else {
                this.updateBarrierInputs(true, true);
                this.enforceSingleBarrierType('BARRIEROFFSETTYPE_LIST', true);
                this.updateDurationInput(true, true);
                this.updatePredictionInput(true);
            }
        } else if (event.type === window.Blockly.Events.BLOCK_CHANGE) {
            if (is_load_event) {
                if (event.name === 'TRADETYPE_LIST') {
                    this.updateBarrierInputs(false, false);
                    this.enforceSingleBarrierType(event.name, true);
                    this.updateDurationInput(false, false);
                    this.updatePredictionInput(false);
                }
            } else if (event.blockId === this.id) {
                switch (event.name) {
                    case 'DURATIONTYPE_LIST': {
                        this.updateBarrierInputs(true, true);
                        this.enforceSingleBarrierType('BARRIEROFFSETTYPE_LIST', true);
                        this.updateDurationInput(false, true);
                        break;
                    }
                    case 'BARRIEROFFSETTYPE_LIST':
                    case 'SECONDBARRIEROFFSETTYPE_LIST': {
                        this.updateBarrierInputs(false, true);
                        this.enforceSingleBarrierType(event.name, false);
                        break;
                    }
                    case 'PREDICTION_MODE':
                    case 'HEDGE_MODE': {
                        this.updatePredictionMode(
                            this.getFieldValue('PREDICTION_MODE') || 'normal',
                            this.getFieldValue('HEDGE_MODE') || 'standard'
                        );
                        break;
                    }
                    default:
                        break;
                }
            } else if (event.name === 'SYMBOL_LIST' || event.name === 'TRADETYPE_LIST') {
                this.updateBarrierInputs(true, true);
                this.enforceSingleBarrierType(event.name, true);
                this.updateDurationInput(true, true);
                this.updatePredictionInput(true);
                this.updateAmountLimits();
            }
        } else if (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id) {
            // Ensure this block is populated after initial drag from flyout.
            if (!this.selected_duration) {
                const fake_creation_event = new window.Blockly.Events.BlockCreate(this);
                fake_creation_event.recordUndo = false;
                window.Blockly.Events.fire(fake_creation_event);
            } else if (this.selected_trade_type === 'multiplier') {
                this.updateDurationInput(false, false);
            }
        }
    },
    createPredictionInput(prediction_range) {
        if (this.volatilityRotationOwnsPrediction_) return;
        runIrreversibleEvents(() => {
            const has_prediction = prediction_range.length > 0;
            if (!this.getInput('PREDICTION_LABEL')) {
                this.appendDummyInput('PREDICTION_LABEL').appendField(
                    new window.Blockly.FieldDropdown(
                        [
                            [localize('Normal Trade'), 'normal'],
                            [localize('Hedging Trade'), 'hedging'],
                            [localize('Synchronized Entry'), 'synchronized'],
                            [localize('Strategy Builder'), 'strategy_builder'],
                            [localize('Advanced Synchronized Entry'), 'advanced_synchronized'],
                        ],
                        value => {
                            window.setTimeout(
                                () =>
                                    this.updatePredictionMode(
                                        this.getFieldValue('PREDICTION_MODE') || value,
                                        this.getFieldValue('HEDGE_MODE') || 'standard'
                                    ),
                                0
                            );
                            return value;
                        }
                    ),
                    'PREDICTION_MODE'
                );
                if (this.getInput('DURATION')) {
                    this.moveInputBefore('PREDICTION_LABEL', 'DURATION');
                }
            }
            this.getField('PREDICTION_MODE')?.updateOptions(
                has_prediction
                    ? [
                          [localize('Normal Prediction'), 'normal'],
                          [localize('Hedging Prediction'), 'hedging'],
                          [localize('Synchronized Entry'), 'synchronized'],
                          [localize('Strategy Builder'), 'strategy_builder'],
                          [localize('Advanced Synchronized Entry'), 'advanced_synchronized'],
                      ]
                    : [
                          [localize('Normal Trade'), 'normal'],
                          [localize('Hedging Trade'), 'hedging'],
                          [localize('Synchronized Entry'), 'synchronized'],
                          [localize('Strategy Builder'), 'strategy_builder'],
                          [localize('Advanced Synchronized Entry'), 'advanced_synchronized'],
                      ],
                { default_value: this.pendingPredictionMode_ || this.getFieldValue('PREDICTION_MODE') || 'normal' }
            );

            if (has_prediction && !this.getInput('PREDICTION')) {
                const prediction_input = this.appendValueInput('PREDICTION');
                const shadow_block = this.workspace.newBlock('math_number_positive');

                shadow_block.setInputsInline(true);
                shadow_block.setShadow(true);
                shadow_block.setFieldValue(prediction_range[0], 'NUM');
                shadow_block.outputConnection.connect(prediction_input.connection);
                shadow_block.initSvg();
                shadow_block.renderEfficiently();
            } else if (!has_prediction) {
                this.removeInput('PREDICTION', true);
            }

            this.createPredictionHedgeInputs();
            this.createSynchronizedEntryInputs();
            this.createDefaultStrategyInputs();
            if (this.pendingPredictionMode_) {
                this.setFieldValue(this.pendingPredictionMode_, 'PREDICTION_MODE');
                this.setFieldValue(this.pendingHedgeMode_ || 'standard', 'HEDGE_MODE');
                this.pendingPredictionMode_ = null;
                this.pendingHedgeMode_ = null;
            }
            this.updatePredictionMode(
                this.getFieldValue('PREDICTION_MODE') || 'normal',
                this.getFieldValue('HEDGE_MODE') || 'standard'
            );
        });
    },
    createSynchronizedEntryInputs() {
        if (this.getInput('SYNCHRONIZED_ENTRY_CONFIGURATION')) return;

        this.appendDummyInput('SYNCHRONIZED_ENTRY_CONFIGURATION')
            .appendField(localize('Synchronize each entry at'))
            .appendField(
                new window.Blockly.FieldDropdown(SYNCHRONIZED_ENTRY_TIMEFRAMES, value => {
                    window.setTimeout(() => this.updateSynchronizedEntryFields(value), 0);
                    return value;
                }),
                'SYNCHRONIZED_ENTRY_TIMEFRAME'
            )
            .appendField(localize('custom seconds'), 'SYNCHRONIZED_ENTRY_CUSTOM_SECONDS_LABEL')
            .appendField(new window.Blockly.FieldNumber(60, 1, 31536000, 1), 'SYNCHRONIZED_ENTRY_CUSTOM_SECONDS');

        this.appendDummyInput('SYNCHRONIZED_SNIPER_TOGGLE')
            .appendField(localize('Sniper Entry Window'))
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    window.setTimeout(() => this.updateSynchronizedSniperFields(value), 0);
                    return value;
                }),
                'SYNCHRONIZED_SNIPER_ENABLED'
            );

        this.appendDummyInput('SYNCHRONIZED_SNIPER_CONFIGURATION')
            .appendField(localize('Entry window'))
            .appendField(
                new window.Blockly.FieldDropdown(SYNCHRONIZED_SNIPER_TIMINGS, value => {
                    window.setTimeout(() => this.updateSynchronizedSniperFields(undefined, value), 0);
                    return value;
                }),
                'SYNCHRONIZED_SNIPER_TIMING'
            )
            .appendField(localize('Seconds'), 'SYNCHRONIZED_SNIPER_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(5, 1, 31536000, 1), 'SYNCHRONIZED_SNIPER_VALUE');
    },
    createDefaultStrategyInputs() {
        if (!this.getInput('DEFAULT_STRATEGY_PATHS')) {
            this.appendStatementInput('DEFAULT_STRATEGY_PATHS')
                .setCheck('BinaryBotStrategyPath')
                .appendField(localize('Strategy Builder'));
        }
        if (!this.getInput('ADVANCED_SYNCHRONIZED_PATHS')) {
            this.appendStatementInput('ADVANCED_SYNCHRONIZED_PATHS')
                .setCheck('BinaryBotStrategyPath')
                .appendField(localize('Advanced synchronized confirmations'));
        }
        const executionControlModes = ['SYNCHRONIZED', 'STRATEGY', 'ADVANCED_SYNCHRONIZED'];
        executionControlModes.forEach(prefix => {
            if (!this.getInput(`${prefix}_CHECK_CONDITIONS`)) {
                this.appendDummyInput(`${prefix}_CHECK_CONDITIONS`)
                    .appendField(new window.Blockly.FieldCheckbox('TRUE'), `${prefix}_CHECK_CONDITIONS_EACH_TRADE`)
                    .appendField(localize('Check entry condition for each trade'));
            }
            if (!this.getInput(`${prefix}_RECOVER_FIRST`)) {
                this.appendDummyInput(`${prefix}_RECOVER_FIRST`)
                    .appendField(new window.Blockly.FieldCheckbox('FALSE'), `${prefix}_RECOVER_FIRST_ENABLED`)
                    .appendField(localize('Recover First Before Rechecking Entry'));
            }
        });
        if (!this.getInput('DEFAULT_AUTO_MARKET_MONITOR')) {
            this.appendDummyInput('DEFAULT_AUTO_MARKET_MONITOR')
                .appendField(
                    new window.Blockly.FieldCheckbox('FALSE', value => {
                        window.setTimeout(() => this.updateAutoMarketGroupFields('DEFAULT', value === 'TRUE'), 0);
                        return value;
                    }),
                    'DEFAULT_AUTO_MARKET_MONITOR_ENABLED'
                )
                .appendField(localize('Auto-Market Monitor'));
        }
        this.createAutoMarketGroupInputs('DEFAULT');
    },
    createAutoMarketGroupInputs(prefix) {
        AUTO_MARKET_GROUP_OPTIONS.forEach(([key, label]) => {
            const inputName = autoMarketGroupInput(prefix, key);
            if (this.getInput(inputName)) return;
            const input = this.appendDummyInput(inputName)
                .appendField(new window.Blockly.FieldCheckbox('TRUE'), autoMarketGroupField(prefix, key))
                .appendField(label);
            if (key === 'continuous_indices') {
                input
                    .appendField(new window.Blockly.FieldCheckbox('TRUE'), `${prefix}_AUTO_MARKET_INCLUDE_1S`)
                    .appendField(localize('Include 1s Indices'));
            }
            input.setVisible(false);
        });
    },
    updateAutoMarketGroupFields(prefix, enabled) {
        AUTO_MARKET_GROUP_OPTIONS.forEach(([key]) => {
            this.getInput(autoMarketGroupInput(prefix, key))?.setVisible(Boolean(enabled));
        });
        if (this.rendered) this.render();
    },
    createPredictionHedgeInputs() {
        if (this.getInput('HEDGE_CONFIGURATION')) return;
        this.customHedgeLegCount_ = Math.max(MIN_CUSTOM_HEDGE_LEGS, Number(this.customHedgeLegCount_) || 2);

        this.appendDummyInput('HEDGE_CONFIGURATION')
            .appendField(localize('Hedge type'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('Standard Hedging'), 'standard'],
                        [localize('Mirror Hedging'), 'mirror'],
                        [localize('Custom Hedging'), 'custom'],
                    ],
                    value => {
                        window.setTimeout(
                            () =>
                                this.updatePredictionMode(
                                    this.getFieldValue('PREDICTION_MODE') || 'normal',
                                    this.getFieldValue('HEDGE_MODE') || value
                                ),
                            0
                        );
                        return value;
                    }
                ),
                'HEDGE_MODE'
            );
        this.appendDummyInput('HEDGE_STANDARD_PREDICTION')
            .appendField(localize('Shared hedge prediction'))
            .appendField(new window.Blockly.FieldNumber(5, 0, 9, 1), 'HEDGE_STANDARD_PREDICTION_VALUE');
        this.appendDummyInput('HEDGE_LEG_A')
            .appendField(localize('First leg'))
            .appendField(
                new window.Blockly.FieldDropdown(predictionContractOptions(), value => {
                    if ((this.getFieldValue('HEDGE_MODE') || 'standard') === 'mirror') {
                        this.setFieldValue(getMirrorContract(value), 'HEDGE_LEG_B_CONTRACT');
                    }
                    window.setTimeout(() => this.updateAllHedgeLegPredictionFields(), 0);
                    return value;
                }),
                'HEDGE_LEG_A_CONTRACT'
            )
            .appendField(localize('prediction'), 'HEDGE_LEG_A_PREDICTION_LABEL')
            .appendField(
                new window.Blockly.FieldDropdown(rankedPredictionOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegPredictionFields(), 0);
                    return value;
                }),
                'HEDGE_LEG_A_PREDICTION_SOURCE'
            )
            .appendField(new window.Blockly.FieldNumber(5, 0, 9, 1), 'HEDGE_LEG_A_PREDICTION')
            .appendField(localize('last ticks'), 'HEDGE_LEG_A_PREDICTION_LOOKBACK_LABEL')
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'HEDGE_LEG_A_PREDICTION_LOOKBACK');
        this.appendDummyInput('HEDGE_LEG_B')
            .appendField(localize('Second leg'))
            .appendField(
                new window.Blockly.FieldDropdown(predictionContractOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegPredictionFields(), 0);
                    return value;
                }),
                'HEDGE_LEG_B_CONTRACT'
            )
            .appendField(localize('prediction'), 'HEDGE_LEG_B_PREDICTION_LABEL')
            .appendField(
                new window.Blockly.FieldDropdown(rankedPredictionOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegPredictionFields(), 0);
                    return value;
                }),
                'HEDGE_LEG_B_PREDICTION_SOURCE'
            )
            .appendField(new window.Blockly.FieldNumber(4, 0, 9, 1), 'HEDGE_LEG_B_PREDICTION')
            .appendField(localize('last ticks'), 'HEDGE_LEG_B_PREDICTION_LOOKBACK_LABEL')
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'HEDGE_LEG_B_PREDICTION_LOOKBACK')
            .appendField(
                new window.Blockly.FieldImage(plusIconDark, 25, 25, '+', this.addCustomHedgeLeg.bind(this)),
                'HEDGE_LEG_B_ADD'
            );
        this.createCustomHedgeLegOptions(0);
        this.createCustomHedgeLegOptions(1);
        this.appendDummyInput('HEDGE_LEG_A_MM')
            .appendField(localize('First leg money management'))
            .appendField(
                new window.Blockly.FieldDropdown(hedgeMoneyManagementOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegMoneyManagementFields(), 0);
                    return value;
                }),
                'HEDGE_LEG_A_MM'
            )
            .appendField(localize('Multiplier X'), 'HEDGE_LEG_A_MM_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 0.01, Infinity, 0.01), 'HEDGE_LEG_A_MM_VALUE');
        this.appendDummyInput('HEDGE_LEG_A_CWR')
            .appendField(localize('Recovery method'), 'HEDGE_LEG_A_RECOVERY_MODE_LABEL')
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Martingale from base'), 'martingale'],
                    [localize('Add from base'), 'add'],
                    [localize('Percentage of balance'), 'percentage'],
                ]),
                'HEDGE_LEG_A_RECOVERY_MODE'
            );
        this.appendDummyInput('HEDGE_LEG_B_MM')
            .appendField(localize('Second leg money management'))
            .appendField(
                new window.Blockly.FieldDropdown(hedgeMoneyManagementOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegMoneyManagementFields(), 0);
                    return value;
                }),
                'HEDGE_LEG_B_MM'
            )
            .appendField(localize('Multiplier X'), 'HEDGE_LEG_B_MM_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 0.01, Infinity, 0.01), 'HEDGE_LEG_B_MM_VALUE');
        this.appendDummyInput('HEDGE_LEG_B_CWR')
            .appendField(localize('Recovery method'), 'HEDGE_LEG_B_RECOVERY_MODE_LABEL')
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Martingale from base'), 'martingale'],
                    [localize('Add from base'), 'add'],
                    [localize('Percentage of balance'), 'percentage'],
                ]),
                'HEDGE_LEG_B_RECOVERY_MODE'
            );
        this.appendDummyInput('HEDGE_ENTRY_TRIGGER')
            .appendField(localize('Entry trigger'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('None'), 'none'],
                        [localize('Last digit equals X'), 'last_digit_equals'],
                        [localize('Most / least appearing digit'), 'distribution_rank'],
                        [localize('Ranked top / bottom group'), 'ranked_group'],
                        [localize('Custom IF condition'), 'strategy_condition'],
                    ],
                    value => {
                        this.updateEntryTriggerFields(value);
                        return value;
                    }
                ),
                'HEDGE_ENTRY_TRIGGER_MODE'
            );
        this.appendDummyInput('HEDGE_ENTRY_DIGIT')
            .appendField(localize('Trigger digit'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_DIGIT_VALUE');
        this.appendDummyInput('HEDGE_ENTRY_RANK')
            .appendField(localize('Use last'))
            .appendField(new window.Blockly.FieldNumber(1000, 1, 20000, 1), 'HEDGE_ENTRY_RANK_LOOKBACK')
            .appendField(localize('ticks'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Most'), 'most'],
                    [localize('Least'), 'least'],
                ]),
                'HEDGE_ENTRY_RANK_ORDER'
            )
            .appendField(localize('rank'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 10, 1), 'HEDGE_ENTRY_RANK_INDEX');
        this.appendDummyInput('HEDGE_ENTRY_GROUP')
            .appendField(localize('Use last'))
            .appendField(new window.Blockly.FieldNumber(1000, 1, 20000, 1), 'HEDGE_ENTRY_GROUP_LOOKBACK')
            .appendField(localize('ticks'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Top'), 'top'],
                    [localize('Bottom'), 'bottom'],
                ]),
                'HEDGE_ENTRY_GROUP_ORDER'
            )
            .appendField(localize('group size'))
            .appendField(new window.Blockly.FieldNumber(2, 2, 10, 1), 'HEDGE_ENTRY_GROUP_SIZE');
        this.appendDummyInput('HEDGE_ENTRY_CONDITION_SOURCE')
            .appendField(localize('IF source'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('Digits'), 'digits'],
                        [localize('Digit percentage'), 'percentage'],
                    ],
                    value => {
                        this.updateEntryTriggerFields('strategy_condition', value);
                        return value;
                    }
                ),
                'HEDGE_ENTRY_CONDITION_SOURCE_VALUE'
            );
        this.appendDummyInput('HEDGE_ENTRY_DIGIT_CONDITION')
            .appendField(localize('IF LAST'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 20000, 1), 'HEDGE_ENTRY_CONDITION_COUNT')
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Exact'), 'exact'],
                    [localize('or More'), 'at_least'],
                ]),
                'HEDGE_ENTRY_CONDITION_COUNT_MODE'
            )
            .appendField(localize('digits ARE'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('Equal to X'), 'equal'],
                        [localize('Not equal to X'), 'not_equal'],
                        [localize('Even'), 'even'],
                        [localize('Odd'), 'odd'],
                        [localize('Over X'), 'over'],
                        [localize('Under X'), 'under'],
                        [localize('Above barrier X'), 'above_barrier'],
                        [localize('Below barrier X'), 'below_barrier'],
                        [localize('Match'), 'match'],
                        [localize('Within group'), 'within_group'],
                    ],
                    value => {
                        window.setTimeout(() => this.updateEntryConditionFields(value), 0);
                        return value;
                    }
                ),
                'HEDGE_ENTRY_CONDITION_OPERATOR'
            );
        this.appendDummyInput('HEDGE_ENTRY_DIGIT_VALUE')
            .appendField(localize('X'), 'HEDGE_ENTRY_CONDITION_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_CONDITION_VALUE');
        this.appendDummyInput('HEDGE_ENTRY_DIGIT_GROUP')
            .appendField(localize('digits'), 'HEDGE_ENTRY_CONDITION_GROUP_LABEL')
            .appendField(
                new window.Blockly.FieldTextInput(DEFAULT_HEDGE_ENTRY_DIGIT_GROUP, validateCustomDigitGroup),
                'HEDGE_ENTRY_CONDITION_CUSTOM_GROUP'
            );
        this.appendDummyInput('HEDGE_ENTRY_MATCH_TARGET')
            .appendField(localize('Match'))
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    window.setTimeout(() => this.updateEntryConditionFields('match', value), 0);
                    return value;
                }),
                'HEDGE_ENTRY_MATCH_TARGET_VALUE'
            )
            .appendField(localize('digit'), 'HEDGE_ENTRY_MATCH_DIGIT_LABEL')
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_MATCH_DIGIT')
            .appendField(localize('using last'), 'HEDGE_ENTRY_MATCH_LOOKBACK_LABEL')
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'HEDGE_ENTRY_MATCH_LOOKBACK')
            .appendField(localize('ticks'), 'HEDGE_ENTRY_MATCH_TICKS_LABEL')
            .appendField(localize('group size'), 'HEDGE_ENTRY_MATCH_GROUP_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), 'HEDGE_ENTRY_MATCH_GROUP_SIZE');
        this.appendDummyInput('HEDGE_ENTRY_PERCENTAGE_CONDITION')
            .appendField(localize('IF in last'))
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'HEDGE_ENTRY_PERCENTAGE_LOOKBACK')
            .appendField(localize('ticks'))
            .appendField(new window.Blockly.FieldDropdown(digitRankOrdinalOptions()), 'HEDGE_ENTRY_PERCENTAGE_RANK')
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('most appearing'), 'most'],
                    [localize('least appearing'), 'least'],
                ]),
                'HEDGE_ENTRY_PERCENTAGE_ORDER'
            )
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('is equal to'), 'equal'],
                        [localize('is not equal to'), 'not_equal'],
                        [localize('is even'), 'even'],
                        [localize('is odd'), 'odd'],
                        [localize('is over'), 'over'],
                        [localize('is under'), 'under'],
                        [localize('matches digit / ranked digits'), 'match'],
                        [localize('frequency is within X% of ranked digit'), 'frequency_within'],
                    ],
                    value => {
                        window.setTimeout(() => this.updatePercentageConditionFields(value), 0);
                        return value;
                    }
                ),
                'HEDGE_ENTRY_PERCENTAGE_OPERATOR'
            );
        this.appendDummyInput('HEDGE_ENTRY_PERCENTAGE_VALUE')
            .appendField(localize('digit'), 'HEDGE_ENTRY_PERCENTAGE_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_PERCENTAGE_VALUE');
        this.appendDummyInput('HEDGE_ENTRY_PERCENTAGE_TARGET')
            .appendField(localize('Compare with'))
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    window.setTimeout(
                        () =>
                            this.updatePercentageConditionFields(
                                this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_OPERATOR') || 'equal',
                                value
                            ),
                        0
                    );
                    return value;
                }),
                'HEDGE_ENTRY_PERCENTAGE_TARGET_VALUE'
            )
            .appendField(localize('digit'), 'HEDGE_ENTRY_PERCENTAGE_TARGET_DIGIT_LABEL')
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_PERCENTAGE_TARGET_DIGIT')
            .appendField(localize('group size'), 'HEDGE_ENTRY_PERCENTAGE_TARGET_GROUP_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), 'HEDGE_ENTRY_PERCENTAGE_TARGET_GROUP_SIZE')
            .appendField(localize('tolerance %'), 'HEDGE_ENTRY_PERCENTAGE_TOLERANCE_LABEL')
            .appendField(new window.Blockly.FieldNumber(0.2, 0, 100, 0.01), 'HEDGE_ENTRY_PERCENTAGE_TOLERANCE');
        this.appendDummyInput('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT')
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    window.setTimeout(() => this.updatePercentageLastDigitFields(value), 0);
                    return value;
                }),
                'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_ENABLED'
            )
            .appendField(localize('and last digit matches'));
        this.appendDummyInput('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_RULE')
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    window.setTimeout(
                        () =>
                            this.updatePercentageLastDigitFields(
                                this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_ENABLED') || 'FALSE',
                                value
                            ),
                        0
                    );
                    return value;
                }),
                'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_TARGET'
            )
            .appendField(localize('custom digit'), 'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_VALUE')
            .appendField(localize('group size'), 'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_GROUP_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), 'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_GROUP_SIZE');
        this.appendDummyInput('HEDGE_ENTRY_CONFIRMATION')
            .appendField(localize('Then confirm'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('No confirmation'), 'none'],
                        [localize('Breakout from condition'), 'breakout'],
                        [localize('Breakout and reappearance'), 'breakout_reappearance'],
                    ],
                    value => {
                        this.updateEntryConfirmationFields(value);
                        return value;
                    }
                ),
                'HEDGE_ENTRY_CONFIRMATION_MODE'
            );
        this.appendDummyInput('HEDGE_ENTRY_CONFIRMATION_LIMITS')
            .appendField(localize('Breakout within'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 20, 1), 'HEDGE_ENTRY_BREAKOUT_TICKS')
            .appendField(localize('tick(s)'))
            .appendField(localize('reappearance within'), 'HEDGE_ENTRY_REAPPEARANCE_LABEL')
            .appendField(new window.Blockly.FieldNumber(1, 1, 20, 1), 'HEDGE_ENTRY_REAPPEARANCE_TICKS')
            .appendField(localize('tick(s)'), 'HEDGE_ENTRY_REAPPEARANCE_TICKS_LABEL');
        this.appendDummyInput('HEDGE_ENTRY_BREAKOUT_LANDING_TOGGLE')
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    window.setTimeout(() => this.updateEntryConfirmationFields(), 0);
                    return value;
                }),
                'HEDGE_ENTRY_BREAKOUT_LANDING_ENABLED'
            )
            .appendField(localize('Enable breakout landing confirmation'));
        this.appendDummyInput('HEDGE_ENTRY_BREAKOUT_LANDING_RULE')
            .appendField(localize('Breakout lands on'))
            .appendField(
                new window.Blockly.FieldDropdown(hedgeLandingRuleOptions(), value => {
                    window.setTimeout(() => this.updateEntryLandingRuleFields('BREAKOUT', value), 0);
                    return value;
                }),
                'HEDGE_ENTRY_BREAKOUT_LANDING_TYPE'
            )
            .appendField(localize('X'), 'HEDGE_ENTRY_BREAKOUT_LANDING_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_BREAKOUT_LANDING_VALUE')
            .appendField(localize('rank'), 'HEDGE_ENTRY_BREAKOUT_LANDING_RANK_LABEL')
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    window.setTimeout(
                        () =>
                            this.updateEntryLandingRuleFields(
                                'BREAKOUT',
                                this.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_TYPE') || 'ranked'
                            ),
                        0
                    );
                    return value;
                }),
                'HEDGE_ENTRY_BREAKOUT_LANDING_RANK'
            )
            .appendField(localize('using last'), 'HEDGE_ENTRY_BREAKOUT_LANDING_LOOKBACK_LABEL')
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'HEDGE_ENTRY_BREAKOUT_LANDING_LOOKBACK')
            .appendField(localize('ticks'), 'HEDGE_ENTRY_BREAKOUT_LANDING_TICKS_LABEL')
            .appendField(localize('group size'), 'HEDGE_ENTRY_BREAKOUT_LANDING_GROUP_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), 'HEDGE_ENTRY_BREAKOUT_LANDING_GROUP_SIZE');
        this.appendDummyInput('HEDGE_ENTRY_REAPPEARANCE_LANDING_TOGGLE')
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    window.setTimeout(() => this.updateEntryConfirmationFields(), 0);
                    return value;
                }),
                'HEDGE_ENTRY_REAPPEARANCE_LANDING_ENABLED'
            )
            .appendField(localize('Enable reappearance landing confirmation'));
        this.appendDummyInput('HEDGE_ENTRY_REAPPEARANCE_LANDING_RULE')
            .appendField(localize('Reappearance lands on'))
            .appendField(
                new window.Blockly.FieldDropdown(hedgeLandingRuleOptions(), value => {
                    window.setTimeout(() => this.updateEntryLandingRuleFields('REAPPEARANCE', value), 0);
                    return value;
                }),
                'HEDGE_ENTRY_REAPPEARANCE_LANDING_TYPE'
            )
            .appendField(localize('X'), 'HEDGE_ENTRY_REAPPEARANCE_LANDING_VALUE_LABEL')
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'HEDGE_ENTRY_REAPPEARANCE_LANDING_VALUE')
            .appendField(localize('rank'), 'HEDGE_ENTRY_REAPPEARANCE_LANDING_RANK_LABEL')
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    window.setTimeout(
                        () =>
                            this.updateEntryLandingRuleFields(
                                'REAPPEARANCE',
                                this.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_TYPE') || 'ranked'
                            ),
                        0
                    );
                    return value;
                }),
                'HEDGE_ENTRY_REAPPEARANCE_LANDING_RANK'
            )
            .appendField(localize('using last'), 'HEDGE_ENTRY_REAPPEARANCE_LANDING_LOOKBACK_LABEL')
            .appendField(
                new window.Blockly.FieldNumber(1000, 10, 20000, 1),
                'HEDGE_ENTRY_REAPPEARANCE_LANDING_LOOKBACK'
            )
            .appendField(localize('ticks'), 'HEDGE_ENTRY_REAPPEARANCE_LANDING_TICKS_LABEL')
            .appendField(localize('group size'), 'HEDGE_ENTRY_REAPPEARANCE_LANDING_GROUP_LABEL')
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), 'HEDGE_ENTRY_REAPPEARANCE_LANDING_GROUP_SIZE');
        this.appendDummyInput('HEDGE_ENTRY_CONDITION_CONTROLS')
            .appendField(localize('Combine conditions with'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('ALL'), 'all'],
                        [localize('ANY'), 'any'],
                    ],
                    value => {
                        window.setTimeout(() => this.updateAdditionalHedgeConditionLabels(value), 0);
                        return value;
                    }
                ),
                'HEDGE_ENTRY_CONDITION_LOGIC'
            )
            .appendField(
                new window.Blockly.FieldImage(
                    plusIconDark,
                    25,
                    25,
                    '+',
                    this.addPredictionHedgeCondition.bind(this)
                ),
                'HEDGE_ENTRY_CONDITION_ADD'
            );
        this.appendDummyInput('HEDGE_CHECK_CONDITIONS')
            .appendField(new window.Blockly.FieldCheckbox('TRUE'), 'HEDGE_CHECK_CONDITIONS_EACH_TRADE')
            .appendField(localize('Check entry conditions for each trade'));
        this.appendDummyInput('HEDGE_RECOVER_FIRST')
            .appendField(new window.Blockly.FieldCheckbox('FALSE'), 'HEDGE_RECOVER_FIRST_ENABLED')
            .appendField(localize('Recover First Before Rechecking Entry'));
        this.appendDummyInput('HEDGE_AUTO_MARKET_MONITOR')
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    window.setTimeout(() => this.updateAutoMarketGroupFields('HEDGE', value === 'TRUE'), 0);
                    return value;
                }),
                'HEDGE_AUTO_MARKET_MONITOR_ENABLED'
            )
            .appendField(localize('Auto-Market Monitor'));
        this.createAutoMarketGroupInputs('HEDGE');

        for (let index = MIN_CUSTOM_HEDGE_LEGS; index < this.customHedgeLegCount_; index++) {
            this.appendCustomHedgeLeg(index);
        }
        this.predictionHedgeConditionCount_ = Math.max(1, Number(this.predictionHedgeConditionCount_) || 1);
        for (let index = 1; index < this.predictionHedgeConditionCount_; index++) {
            this.appendAdditionalHedgeCondition(index);
        }
        this.alignAdditionalHedgeConditionInputs();
        this.alignCustomHedgeLegInputs();
        this.updateAllHedgeLegMoneyManagementFields();
    },
    appendAdditionalHedgeCondition(index, values = {}) {
        const names = getAdditionalHedgeConditionNames(index);
        if (this.getInput(names.header)) return;
        const field = suffix => `${names.prefix}_${suffix}`;
        const refresh = () => window.setTimeout(() => this.updateAdditionalHedgeConditionFields(index), 0);

        this.appendDummyInput(names.header)
            .appendField(localize('AND IF'), field('LOGIC_LABEL'))
            .appendField(localize('Condition {{number}}', { number: index + 1 }))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('Digits'), 'digits'],
                        [localize('Digit percentage'), 'percentage'],
                    ],
                    value => {
                        window.setTimeout(() => this.updateAdditionalHedgeConditionFields(index, value), 0);
                        return value;
                    }
                ),
                field('SOURCE')
            )
            .appendField(
                new window.Blockly.FieldImage(plusIconDark, 25, 25, '+', this.addPredictionHedgeCondition.bind(this)),
                field('ADD')
            )
            .appendField(
                new window.Blockly.FieldImage(
                    minusIconDark,
                    25,
                    25,
                    '-',
                    this.removePredictionHedgeCondition.bind(this, index)
                ),
                field('REMOVE')
            );
        this.appendDummyInput(names.digit)
            .appendField(localize('LAST'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 20000, 1), field('COUNT'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Exact'), 'exact'],
                    [localize('or More'), 'at_least'],
                ]),
                field('COUNT_MODE')
            )
            .appendField(localize('digits ARE'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('Equal to X'), 'equal'],
                        [localize('Not equal to X'), 'not_equal'],
                        [localize('Even'), 'even'],
                        [localize('Odd'), 'odd'],
                        [localize('Over X'), 'over'],
                        [localize('Under X'), 'under'],
                        [localize('Above barrier X'), 'above_barrier'],
                        [localize('Below barrier X'), 'below_barrier'],
                        [localize('Match'), 'match'],
                        [localize('Within group'), 'within_group'],
                    ],
                    value => {
                        refresh();
                        return value;
                    }
                ),
                field('OPERATOR')
            );
        this.appendDummyInput(names.value)
            .appendField(localize('X'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), field('VALUE'));
        this.appendDummyInput(names.group)
            .appendField(localize('digits'))
            .appendField(
                new window.Blockly.FieldTextInput(DEFAULT_HEDGE_ENTRY_DIGIT_GROUP, validateCustomDigitGroup),
                field('CUSTOM_GROUP')
            );
        this.appendDummyInput(names.match)
            .appendField(localize('Match'))
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    refresh();
                    return value;
                }),
                field('MATCH_TARGET')
            )
            .appendField(localize('digit'), field('MATCH_DIGIT_LABEL'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), field('MATCH_DIGIT'))
            .appendField(localize('using last'), field('MATCH_LOOKBACK_LABEL'))
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), field('MATCH_LOOKBACK'))
            .appendField(localize('ticks'), field('MATCH_TICKS_LABEL'))
            .appendField(localize('group size'), field('MATCH_GROUP_LABEL'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), field('MATCH_GROUP_SIZE'));
        this.appendDummyInput(names.percentage)
            .appendField(localize('In last'))
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), field('PERCENTAGE_LOOKBACK'))
            .appendField(localize('ticks'))
            .appendField(new window.Blockly.FieldDropdown(digitRankOrdinalOptions()), field('PERCENTAGE_RANK'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('most appearing'), 'most'],
                    [localize('least appearing'), 'least'],
                ]),
                field('PERCENTAGE_ORDER')
            )
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('is equal to'), 'equal'],
                        [localize('is not equal to'), 'not_equal'],
                        [localize('is even'), 'even'],
                        [localize('is odd'), 'odd'],
                        [localize('is over'), 'over'],
                        [localize('is under'), 'under'],
                        [localize('matches digit / ranked digits'), 'match'],
                        [localize('frequency is within X% of ranked digit'), 'frequency_within'],
                    ],
                    value => {
                        refresh();
                        return value;
                    }
                ),
                field('PERCENTAGE_OPERATOR')
            );
        this.appendDummyInput(names.percentageValue)
            .appendField(localize('digit'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), field('PERCENTAGE_VALUE'));
        this.appendDummyInput(names.percentageTarget)
            .appendField(localize('Compare with'))
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    refresh();
                    return value;
                }),
                field('PERCENTAGE_TARGET')
            )
            .appendField(localize('digit'), field('PERCENTAGE_TARGET_DIGIT_LABEL'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), field('PERCENTAGE_TARGET_DIGIT'))
            .appendField(localize('group size'), field('PERCENTAGE_TARGET_GROUP_LABEL'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), field('PERCENTAGE_TARGET_GROUP_SIZE'))
            .appendField(localize('tolerance %'), field('PERCENTAGE_TOLERANCE_LABEL'))
            .appendField(new window.Blockly.FieldNumber(0.2, 0, 100, 0.01), field('PERCENTAGE_TOLERANCE'));
        this.appendDummyInput(names.percentageLastDigit)
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    refresh();
                    return value;
                }),
                field('PERCENTAGE_LAST_DIGIT_ENABLED')
            )
            .appendField(localize('and last digit matches'));
        this.appendDummyInput(names.percentageLastDigitRule)
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    refresh();
                    return value;
                }),
                field('PERCENTAGE_LAST_DIGIT_TARGET')
            )
            .appendField(localize('custom digit'), field('PERCENTAGE_LAST_DIGIT_VALUE_LABEL'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), field('PERCENTAGE_LAST_DIGIT_VALUE'))
            .appendField(localize('group size'), field('PERCENTAGE_LAST_DIGIT_GROUP_LABEL'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), field('PERCENTAGE_LAST_DIGIT_GROUP_SIZE'));
        this.appendDummyInput(names.confirmation)
            .appendField(localize('Then confirm'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('No confirmation'), 'none'],
                        [localize('Breakout from condition'), 'breakout'],
                        [localize('Breakout and reappearance'), 'breakout_reappearance'],
                    ],
                    value => {
                        refresh();
                        return value;
                    }
                ),
                field('CONFIRMATION')
            );
        this.appendDummyInput(names.confirmationLimits)
            .appendField(localize('Breakout within'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 20, 1), field('BREAKOUT_TICKS'))
            .appendField(localize('tick(s)'))
            .appendField(localize('reappearance within'), field('REAPPEARANCE_LABEL'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 20, 1), field('REAPPEARANCE_TICKS'))
            .appendField(localize('tick(s)'), field('REAPPEARANCE_TICKS_LABEL'));
        this.appendDummyInput(names.breakoutToggle)
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    refresh();
                    return value;
                }),
                field('BREAKOUT_LANDING_ENABLED')
            )
            .appendField(localize('Enable breakout landing confirmation'));
        this.appendAdditionalHedgeLandingRule(index, 'BREAKOUT', names.breakoutRule, refresh);
        this.appendDummyInput(names.reappearanceToggle)
            .appendField(
                new window.Blockly.FieldCheckbox('FALSE', value => {
                    refresh();
                    return value;
                }),
                field('REAPPEARANCE_LANDING_ENABLED')
            )
            .appendField(localize('Enable reappearance landing confirmation'));
        this.appendAdditionalHedgeLandingRule(index, 'REAPPEARANCE', names.reappearanceRule, refresh);

        Object.entries(values).forEach(([suffix, value]) => {
            if (value !== undefined && this.getField(field(suffix))) this.setFieldValue(String(value), field(suffix));
        });
        this.alignAdditionalHedgeConditionInputs();
        this.updateAdditionalHedgeConditionFields(index);
    },
    appendAdditionalHedgeLandingRule(index, stage, inputName, refresh) {
        const prefix = `HEDGE_ENTRY_EXTRA_${index}_${stage}_LANDING`;
        this.appendDummyInput(inputName)
            .appendField(localize(stage === 'BREAKOUT' ? 'Breakout lands on' : 'Reappearance lands on'))
            .appendField(
                new window.Blockly.FieldDropdown(hedgeLandingRuleOptions(), value => {
                    refresh();
                    return value;
                }),
                `${prefix}_TYPE`
            )
            .appendField(localize('X'), `${prefix}_VALUE_LABEL`)
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), `${prefix}_VALUE`)
            .appendField(localize('rank'), `${prefix}_RANK_LABEL`)
            .appendField(
                new window.Blockly.FieldDropdown(rankedDigitMatchOptions(), value => {
                    refresh();
                    return value;
                }),
                `${prefix}_RANK`
            )
            .appendField(localize('using last'), `${prefix}_LOOKBACK_LABEL`)
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), `${prefix}_LOOKBACK`)
            .appendField(localize('ticks'), `${prefix}_TICKS_LABEL`)
            .appendField(localize('group size'), `${prefix}_GROUP_LABEL`)
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), `${prefix}_GROUP_SIZE`);
    },
    alignAdditionalHedgeConditionInputs() {
        if (!this.getInput('HEDGE_CHECK_CONDITIONS')) return;
        for (let index = 1; index < (this.predictionHedgeConditionCount_ || 1); index++) {
            Object.values(getAdditionalHedgeConditionNames(index)).forEach(inputName => {
                if (inputName.endsWith(`_${index}`)) return;
                if (this.getInput(inputName)) this.moveInputBefore(inputName, 'HEDGE_CHECK_CONDITIONS');
            });
        }
    },
    addPredictionHedgeCondition() {
        if (
            this.workspace.options.readOnly ||
            window.Blockly.derivWorkspace.isFlyoutVisible ||
            (this.predictionHedgeConditionCount_ || 1) >= MAX_HEDGE_ENTRY_CONDITIONS
        ) {
            return;
        }
        runGroupedEvents(false, () => {
            const index = this.predictionHedgeConditionCount_ || 1;
            this.predictionHedgeConditionCount_ = index + 1;
            this.appendAdditionalHedgeCondition(index);
            this.updateEntryTriggerFields('strategy_condition');
            this.renderEfficiently();
        });
    },
    getAdditionalHedgeConditionValues(index) {
        const prefix = `HEDGE_ENTRY_EXTRA_${index}_`;
        const values = {};
        this.inputList.forEach(input =>
            input.fieldRow.forEach(currentField => {
                const name = currentField.name;
                if (name?.startsWith(prefix)) values[name.slice(prefix.length)] = currentField.getValue();
            })
        );
        return values;
    },
    removePredictionHedgeCondition(index) {
        if (this.workspace.options.readOnly || window.Blockly.derivWorkspace.isFlyoutVisible || index < 1) return;
        runGroupedEvents(false, () => {
            const remaining = [];
            for (let current = 1; current < (this.predictionHedgeConditionCount_ || 1); current++) {
                if (current !== index) remaining.push(this.getAdditionalHedgeConditionValues(current));
                Object.values(getAdditionalHedgeConditionNames(current)).forEach(name => this.removeInput(name, true));
            }
            this.predictionHedgeConditionCount_ = 1 + remaining.length;
            remaining.forEach((values, offset) => this.appendAdditionalHedgeCondition(offset + 1, values));
            this.updateEntryTriggerFields('strategy_condition');
            this.renderEfficiently();
        });
    },
    updateAdditionalHedgeConditionLabels(logic = this.getFieldValue('HEDGE_ENTRY_CONDITION_LOGIC') || 'all') {
        for (let index = 1; index < (this.predictionHedgeConditionCount_ || 1); index++) {
            this.getField(`HEDGE_ENTRY_EXTRA_${index}_LOGIC_LABEL`)?.setValue(
                localize(logic === 'any' ? 'OR IF' : 'AND IF')
            );
        }
        if (this.rendered) this.render();
    },
    updateAdditionalHedgeConditionFields(index, selectedSource) {
        const names = getAdditionalHedgeConditionNames(index);
        const field = suffix => `${names.prefix}_${suffix}`;
        const active =
            (this.getFieldValue('PREDICTION_MODE') || 'normal') === 'hedging' &&
            (this.getFieldValue('HEDGE_ENTRY_TRIGGER_MODE') || 'none') === 'strategy_condition';
        const source = selectedSource || this.getFieldValue(field('SOURCE')) || 'digits';
        const operator = this.getFieldValue(field('OPERATOR')) || 'equal';
        const matchTarget = this.getFieldValue(field('MATCH_TARGET')) || 'custom';
        const percentageOperator = this.getFieldValue(field('PERCENTAGE_OPERATOR')) || 'equal';
        const percentageTarget = this.getFieldValue(field('PERCENTAGE_TARGET')) || 'custom';
        const lastDigitEnabled = this.getFieldValue(field('PERCENTAGE_LAST_DIGIT_ENABLED')) === 'TRUE';
        const lastDigitTarget = this.getFieldValue(field('PERCENTAGE_LAST_DIGIT_TARGET')) || 'custom';
        const confirmation = this.getFieldValue(field('CONFIRMATION')) || 'none';
        const hasBreakout = confirmation === 'breakout' || confirmation === 'breakout_reappearance';
        const hasReappearance = confirmation === 'breakout_reappearance';
        const breakoutLanding = this.getFieldValue(field('BREAKOUT_LANDING_ENABLED')) === 'TRUE';
        const reappearanceLanding = this.getFieldValue(field('REAPPEARANCE_LANDING_ENABLED')) === 'TRUE';

        this.getInput(names.header)?.setVisible(active);
        this.getInput(names.digit)?.setVisible(active && source === 'digits');
        this.getInput(names.value)?.setVisible(active && source === 'digits' && HEDGE_ENTRY_VALUE_OPERATORS.has(operator));
        this.getInput(names.group)?.setVisible(active && source === 'digits' && operator === 'within_group');
        this.getInput(names.match)?.setVisible(active && source === 'digits' && operator === 'match');
        this.getField(field('MATCH_DIGIT_LABEL'))?.setVisible(matchTarget === 'custom');
        this.getField(field('MATCH_DIGIT'))?.setVisible(matchTarget === 'custom');
        this.getField(field('MATCH_LOOKBACK_LABEL'))?.setVisible(matchTarget !== 'custom');
        this.getField(field('MATCH_LOOKBACK'))?.setVisible(matchTarget !== 'custom');
        this.getField(field('MATCH_TICKS_LABEL'))?.setVisible(matchTarget !== 'custom');
        this.getField(field('MATCH_GROUP_LABEL'))?.setVisible(['top_group', 'bottom_group'].includes(matchTarget));
        this.getField(field('MATCH_GROUP_SIZE'))?.setVisible(['top_group', 'bottom_group'].includes(matchTarget));
        this.getInput(names.percentage)?.setVisible(active && source === 'percentage');
        this.getInput(names.percentageValue)?.setVisible(
            active && source === 'percentage' && ['equal', 'not_equal', 'over', 'under'].includes(percentageOperator)
        );
        const usesPercentageTarget = ['match', 'frequency_within'].includes(percentageOperator);
        this.getInput(names.percentageTarget)?.setVisible(active && source === 'percentage' && usesPercentageTarget);
        this.getField(field('PERCENTAGE_TARGET_DIGIT_LABEL'))?.setVisible(
            percentageOperator === 'match' && percentageTarget === 'custom'
        );
        this.getField(field('PERCENTAGE_TARGET_DIGIT'))?.setVisible(
            percentageOperator === 'match' && percentageTarget === 'custom'
        );
        this.getField(field('PERCENTAGE_TARGET_GROUP_LABEL'))?.setVisible(
            percentageOperator === 'match' && ['top_group', 'bottom_group'].includes(percentageTarget)
        );
        this.getField(field('PERCENTAGE_TARGET_GROUP_SIZE'))?.setVisible(
            percentageOperator === 'match' && ['top_group', 'bottom_group'].includes(percentageTarget)
        );
        this.getField(field('PERCENTAGE_TOLERANCE_LABEL'))?.setVisible(percentageOperator === 'frequency_within');
        this.getField(field('PERCENTAGE_TOLERANCE'))?.setVisible(percentageOperator === 'frequency_within');
        this.getInput(names.percentageLastDigit)?.setVisible(active && source === 'percentage');
        this.getInput(names.percentageLastDigitRule)?.setVisible(active && source === 'percentage' && lastDigitEnabled);
        this.getField(field('PERCENTAGE_LAST_DIGIT_VALUE_LABEL'))?.setVisible(lastDigitTarget === 'custom');
        this.getField(field('PERCENTAGE_LAST_DIGIT_VALUE'))?.setVisible(lastDigitTarget === 'custom');
        this.getField(field('PERCENTAGE_LAST_DIGIT_GROUP_LABEL'))?.setVisible(
            ['top_group', 'bottom_group'].includes(lastDigitTarget)
        );
        this.getField(field('PERCENTAGE_LAST_DIGIT_GROUP_SIZE'))?.setVisible(
            ['top_group', 'bottom_group'].includes(lastDigitTarget)
        );
        this.getInput(names.confirmation)?.setVisible(active);
        this.getInput(names.confirmationLimits)?.setVisible(active && hasBreakout);
        this.getField(field('REAPPEARANCE_LABEL'))?.setVisible(hasReappearance);
        this.getField(field('REAPPEARANCE_TICKS'))?.setVisible(hasReappearance);
        this.getField(field('REAPPEARANCE_TICKS_LABEL'))?.setVisible(hasReappearance);
        this.getInput(names.breakoutToggle)?.setVisible(active && hasBreakout);
        this.getInput(names.breakoutRule)?.setVisible(active && hasBreakout && breakoutLanding);
        this.getInput(names.reappearanceToggle)?.setVisible(active && hasReappearance);
        this.getInput(names.reappearanceRule)?.setVisible(active && hasReappearance && reappearanceLanding);
        ['BREAKOUT', 'REAPPEARANCE'].forEach(stage => {
            const type = this.getFieldValue(field(`${stage}_LANDING_TYPE`)) || 'any';
            const rank = this.getFieldValue(field(`${stage}_LANDING_RANK`)) || 'most_1';
            const ruleVisible = Boolean(this.getInput(stage === 'BREAKOUT' ? names.breakoutRule : names.reappearanceRule)?.isVisible());
            const usesValue = ['exact', 'over', 'under', 'matches', 'differs'].includes(type);
            const usesRank = type === 'ranked';
            this.getField(field(`${stage}_LANDING_VALUE_LABEL`))?.setVisible(ruleVisible && usesValue);
            this.getField(field(`${stage}_LANDING_VALUE`))?.setVisible(ruleVisible && usesValue);
            this.getField(field(`${stage}_LANDING_RANK_LABEL`))?.setVisible(ruleVisible && usesRank);
            this.getField(field(`${stage}_LANDING_RANK`))?.setVisible(ruleVisible && usesRank);
            this.getField(field(`${stage}_LANDING_LOOKBACK_LABEL`))?.setVisible(ruleVisible && usesRank);
            this.getField(field(`${stage}_LANDING_LOOKBACK`))?.setVisible(ruleVisible && usesRank);
            this.getField(field(`${stage}_LANDING_TICKS_LABEL`))?.setVisible(ruleVisible && usesRank);
            this.getField(field(`${stage}_LANDING_GROUP_LABEL`))?.setVisible(
                ruleVisible && usesRank && ['top_group', 'bottom_group'].includes(rank)
            );
            this.getField(field(`${stage}_LANDING_GROUP_SIZE`))?.setVisible(
                ruleVisible && usesRank && ['top_group', 'bottom_group'].includes(rank)
            );
        });
        this.updateAdditionalHedgeConditionLabels();
        if (this.rendered) this.render();
    },
    alignCustomHedgeLegInputs() {
        if (!this.getInput('HEDGE_ENTRY_TRIGGER')) return;

        for (let index = 0; index < (this.customHedgeLegCount_ || MIN_CUSTOM_HEDGE_LEGS); index++) {
            const names = getCustomHedgeLegFieldNames(index);
            [names.input, names.optionsInput, names.moneyInput, names.recoveryInput].forEach(inputName => {
                if (this.getInput(inputName)) this.moveInputBefore(inputName, 'HEDGE_ENTRY_TRIGGER');
            });
        }
    },
    createCustomHedgeLegOptions(index, values = {}) {
        const names = getCustomHedgeLegFieldNames(index);
        if (this.getInput(names.optionsInput)) return;

        const optionsInput = this.appendDummyInput(names.optionsInput)
            .appendField(localize('Duration'), names.durationLabel)
            .appendField(new window.Blockly.FieldNumber(2, 1, 10, 1), names.duration)
            .appendField(new window.Blockly.FieldDropdown([[localize('ticks'), 't']]), names.durationUnit)
            .appendField(localize('Barrier'), names.barrierLabel)
            .appendField(new window.Blockly.FieldDropdown(BARRIER_VALUE_TYPES), names.barrierType)
            .appendField(new window.Blockly.FieldNumber(0.1, 0, Infinity, 0.01), names.barrier)
            .appendField(localize('Low barrier'), names.secondBarrierLabel)
            .appendField(new window.Blockly.FieldDropdown(BARRIER_VALUE_TYPES), names.secondBarrierType)
            .appendField(new window.Blockly.FieldNumber(0.1, 0, Infinity, 0.01), names.secondBarrier);

        if (this.getInput(names.moneyInput)) {
            this.moveInputBefore(names.optionsInput, names.moneyInput);
        } else if (this.getInput('HEDGE_ENTRY_TRIGGER')) {
            this.moveInputBefore(names.optionsInput, 'HEDGE_ENTRY_TRIGGER');
        }

        if (values.duration !== undefined) this.setFieldValue(String(values.duration), names.duration);
        if (values.durationUnit) this.setFieldValue(values.durationUnit, names.durationUnit);
        if (values.barrierType) this.setFieldValue(values.barrierType, names.barrierType);
        if (values.barrier !== undefined) this.setFieldValue(String(values.barrier), names.barrier);
        if (values.secondBarrierType) this.setFieldValue(values.secondBarrierType, names.secondBarrierType);
        if (values.secondBarrier !== undefined) this.setFieldValue(String(values.secondBarrier), names.secondBarrier);
        optionsInput.setVisible(false);
    },
    appendCustomHedgeLeg(index, values = {}) {
        const names = getCustomHedgeLegFieldNames(index);
        if (this.getInput(names.input)) return;

        const legInput = this.appendDummyInput(names.input)
            .appendField(localize('Leg {{number}}', { number: index + 1 }))
            .appendField(
                new window.Blockly.FieldDropdown(predictionContractOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegPredictionFields(), 0);
                    return value;
                }),
                names.contract
            )
            .appendField(localize('prediction'), names.predictionLabel)
            .appendField(
                new window.Blockly.FieldDropdown(rankedPredictionOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegPredictionFields(), 0);
                    return value;
                }),
                names.predictionSource
            )
            .appendField(new window.Blockly.FieldNumber(5, 0, 9, 1), names.prediction)
            .appendField(localize('last ticks'), names.predictionLookbackLabel)
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), names.predictionLookback)
            .appendField(
                new window.Blockly.FieldImage(plusIconDark, 25, 25, '+', this.addCustomHedgeLeg.bind(this)),
                `${names.input}_ADD`
            )
            .appendField(
                new window.Blockly.FieldImage(minusIconDark, 25, 25, '-', this.removeCustomHedgeLeg.bind(this, index)),
                `${names.input}_REMOVE`
            );
        const moneyInput = this.appendDummyInput(names.moneyInput)
            .appendField(localize('Leg {{number}} money management', { number: index + 1 }))
            .appendField(
                new window.Blockly.FieldDropdown(hedgeMoneyManagementOptions(), value => {
                    window.setTimeout(() => this.updateAllHedgeLegMoneyManagementFields(), 0);
                    return value;
                }),
                names.money
            )
            .appendField(localize('Multiplier X'), names.moneyValueLabel)
            .appendField(new window.Blockly.FieldNumber(2, 0.01, Infinity, 0.01), names.moneyValue);
        const recoveryInput = this.appendDummyInput(names.recoveryInput)
            .appendField(localize('Recovery method'), names.recoveryModeLabel)
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Martingale from base'), 'martingale'],
                    [localize('Add from base'), 'add'],
                    [localize('Percentage of balance'), 'percentage'],
                ]),
                names.recoveryMode
            );
        this.createCustomHedgeLegOptions(index, values);

        if (values.contract) this.setFieldValue(values.contract, names.contract);
        if (values.predictionSource) this.setFieldValue(values.predictionSource, names.predictionSource);
        if (values.prediction !== undefined) this.setFieldValue(String(values.prediction), names.prediction);
        if (values.predictionLookback !== undefined) {
            this.setFieldValue(String(values.predictionLookback), names.predictionLookback);
        }
        if (values.money) this.setFieldValue(values.money, names.money);
        if (values.moneyValue !== undefined) this.setFieldValue(String(values.moneyValue), names.moneyValue);
        if (values.recoveryMode) this.setFieldValue(values.recoveryMode, names.recoveryMode);
        legInput.setVisible((this.getFieldValue('HEDGE_MODE') || 'standard') === 'custom');
        moneyInput.setVisible((this.getFieldValue('HEDGE_MODE') || 'standard') === 'custom');
        recoveryInput.setVisible(false);
        this.updateAllHedgeLegPredictionFields();
        this.updateAllHedgeLegMoneyManagementFields();
    },
    addCustomHedgeLeg() {
        const now = Date.now();
        if (
            this.workspace.options.readOnly ||
            window.Blockly.derivWorkspace.isFlyoutVisible ||
            this.customHedgeLegCount_ >= MAX_CUSTOM_HEDGE_LEGS ||
            (this.lastCustomHedgeAddAt_ && now - this.lastCustomHedgeAddAt_ < 300)
        ) {
            return;
        }
        this.lastCustomHedgeAddAt_ = now;

        runGroupedEvents(false, () => {
            const newLegIndex = this.customHedgeLegCount_;
            this.customHedgeLegCount_ += 1;
            this.appendCustomHedgeLeg(newLegIndex);
            this.alignCustomHedgeLegInputs();
            this.updatePredictionMode('hedging', 'custom');
            this.renderEfficiently();
        });
    },
    removeCustomHedgeLeg(index) {
        if (
            this.workspace.options.readOnly ||
            window.Blockly.derivWorkspace.isFlyoutVisible ||
            this.customHedgeLegCount_ <= MIN_CUSTOM_HEDGE_LEGS ||
            index < MIN_CUSTOM_HEDGE_LEGS
        ) {
            return;
        }

        runGroupedEvents(false, () => {
            const remainingValues = [];
            for (let currentIndex = MIN_CUSTOM_HEDGE_LEGS; currentIndex < this.customHedgeLegCount_; currentIndex++) {
                const names = getCustomHedgeLegFieldNames(currentIndex);
                if (currentIndex !== index) {
                    remainingValues.push({
                        contract: this.getFieldValue(names.contract),
                        predictionSource: this.getFieldValue(names.predictionSource),
                        prediction: this.getFieldValue(names.prediction),
                        predictionLookback: this.getFieldValue(names.predictionLookback),
                        money: this.getFieldValue(names.money),
                        moneyValue: this.getFieldValue(names.moneyValue),
                        recoveryMode: this.getFieldValue(names.recoveryMode),
                        duration: this.getFieldValue(names.duration),
                        durationUnit: this.getFieldValue(names.durationUnit),
                        barrierType: this.getFieldValue(names.barrierType),
                        barrier: this.getFieldValue(names.barrier),
                        secondBarrierType: this.getFieldValue(names.secondBarrierType),
                        secondBarrier: this.getFieldValue(names.secondBarrier),
                    });
                }
                this.removeInput(names.input, true);
                this.removeInput(names.optionsInput, true);
                this.removeInput(names.moneyInput, true);
                this.removeInput(names.recoveryInput, true);
            }

            this.customHedgeLegCount_ = MIN_CUSTOM_HEDGE_LEGS + remainingValues.length;
            remainingValues.forEach((values, offset) =>
                this.appendCustomHedgeLeg(MIN_CUSTOM_HEDGE_LEGS + offset, values)
            );
            this.alignCustomHedgeLegInputs();
            this.updatePredictionMode('hedging', 'custom');
            this.renderEfficiently();
        });
    },
    removePredictionHedgeInputs() {
        const inputNames = [
            'HEDGE_CONFIGURATION',
            'HEDGE_STANDARD_PREDICTION',
            'HEDGE_LEG_A',
            'HEDGE_LEG_B',
            'HEDGE_LEG_A_OPTIONS',
            'HEDGE_LEG_B_OPTIONS',
            'HEDGE_LEG_A_MM',
            'HEDGE_LEG_B_MM',
            'HEDGE_LEG_A_CWR',
            'HEDGE_LEG_B_CWR',
            'HEDGE_ENTRY_TRIGGER',
            'HEDGE_ENTRY_DIGIT',
            'HEDGE_ENTRY_RANK',
            'HEDGE_ENTRY_GROUP',
            'HEDGE_ENTRY_CONDITION_SOURCE',
            'HEDGE_ENTRY_DIGIT_CONDITION',
            'HEDGE_ENTRY_DIGIT_VALUE',
            'HEDGE_ENTRY_DIGIT_GROUP',
            'HEDGE_ENTRY_MATCH_TARGET',
            'HEDGE_ENTRY_PERCENTAGE_CONDITION',
            'HEDGE_ENTRY_PERCENTAGE_VALUE',
            'HEDGE_ENTRY_PERCENTAGE_TARGET',
            'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT',
            'HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_RULE',
            'HEDGE_ENTRY_CONFIRMATION',
            'HEDGE_ENTRY_CONFIRMATION_LIMITS',
            'HEDGE_ENTRY_BREAKOUT_LANDING_TOGGLE',
            'HEDGE_ENTRY_BREAKOUT_LANDING_RULE',
            'HEDGE_ENTRY_REAPPEARANCE_LANDING_TOGGLE',
            'HEDGE_ENTRY_REAPPEARANCE_LANDING_RULE',
            'HEDGE_ENTRY_CONDITION_CONTROLS',
            'HEDGE_CHECK_CONDITIONS',
            'HEDGE_RECOVER_FIRST',
            'HEDGE_AUTO_MARKET_MONITOR',
            ...AUTO_MARKET_GROUP_OPTIONS.map(([key]) => autoMarketGroupInput('HEDGE', key)),
        ];
        for (let index = MIN_CUSTOM_HEDGE_LEGS; index < (this.customHedgeLegCount_ || 2); index++) {
            const names = getCustomHedgeLegFieldNames(index);
            inputNames.push(names.input, names.optionsInput, names.moneyInput, names.recoveryInput);
        }
        for (let index = 1; index < (this.predictionHedgeConditionCount_ || 1); index++) {
            Object.values(getAdditionalHedgeConditionNames(index)).forEach(name => inputNames.push(name));
        }
        inputNames.forEach(name => this.removeInput(name, true));
    },
    updatePredictionMode(predictionMode, hedgeMode) {
        const hedging = predictionMode === 'hedging';
        const synchronized = predictionMode === 'synchronized';
        const strategyBuilder = predictionMode === 'strategy_builder';
        const advancedSynchronized = predictionMode === 'advanced_synchronized';
        const structuredMode = strategyBuilder || advancedSynchronized;
        const standard = hedging && hedgeMode === 'standard';
        const custom = hedging && hedgeMode === 'custom';
        const mirror = hedging && hedgeMode === 'mirror';

        this.setInputsInline(!hedging && !synchronized && !structuredMode);
        this.getInput('PREDICTION')?.setVisible(!hedging && !structuredMode);
        this.getInput('HEDGE_CONFIGURATION')?.setVisible(hedging);
        this.getInput('HEDGE_STANDARD_PREDICTION')?.setVisible(standard && Boolean(this.getInput('PREDICTION')));
        this.getInput('HEDGE_LEG_A')?.setVisible(custom || mirror);
        this.getInput('HEDGE_LEG_B')?.setVisible(custom || mirror);
        this.getInput('HEDGE_LEG_A_MM')?.setVisible(hedging);
        this.getInput('HEDGE_LEG_B_MM')?.setVisible(hedging);
        this.getField('HEDGE_LEG_B_ADD')?.setVisible(custom);
        for (let index = MIN_CUSTOM_HEDGE_LEGS; index < (this.customHedgeLegCount_ || 2); index++) {
            const names = getCustomHedgeLegFieldNames(index);
            this.getInput(names.input)?.setVisible(custom);
            this.getInput(names.optionsInput)?.setVisible(custom);
            this.getInput(names.moneyInput)?.setVisible(custom);
            this.getInput(names.recoveryInput)?.setVisible(custom && this.getFieldValue(names.money) === 'cwr');
        }
        this.getInput('HEDGE_ENTRY_TRIGGER')?.setVisible(hedging);
        this.getInput('HEDGE_CHECK_CONDITIONS')?.setVisible(hedging);
        this.getInput('HEDGE_RECOVER_FIRST')?.setVisible(hedging);
        this.getInput('HEDGE_AUTO_MARKET_MONITOR')?.setVisible(hedging);
        const synchronizedFoundation = synchronized || advancedSynchronized;
        this.getInput('SYNCHRONIZED_ENTRY_CONFIGURATION')?.setVisible(synchronizedFoundation);
        this.getInput('SYNCHRONIZED_SNIPER_TOGGLE')?.setVisible(synchronizedFoundation);
        this.getInput('DEFAULT_STRATEGY_PATHS')?.setVisible(strategyBuilder);
        this.getInput('ADVANCED_SYNCHRONIZED_PATHS')?.setVisible(advancedSynchronized);
        this.getInput('SYNCHRONIZED_CHECK_CONDITIONS')?.setVisible(synchronized);
        this.getInput('SYNCHRONIZED_RECOVER_FIRST')?.setVisible(synchronized);
        this.getInput('STRATEGY_CHECK_CONDITIONS')?.setVisible(strategyBuilder);
        this.getInput('STRATEGY_RECOVER_FIRST')?.setVisible(strategyBuilder);
        this.getInput('ADVANCED_SYNCHRONIZED_CHECK_CONDITIONS')?.setVisible(advancedSynchronized);
        this.getInput('ADVANCED_SYNCHRONIZED_RECOVER_FIRST')?.setVisible(advancedSynchronized);
        const defaultAutoMarketSupported = synchronized || strategyBuilder || advancedSynchronized;
        this.getInput('DEFAULT_AUTO_MARKET_MONITOR')?.setVisible(defaultAutoMarketSupported);
        this.updateAutoMarketGroupFields(
            'DEFAULT',
            defaultAutoMarketSupported && this.getFieldValue('DEFAULT_AUTO_MARKET_MONITOR_ENABLED') === 'TRUE'
        );
        this.updateAutoMarketGroupFields(
            'HEDGE',
            hedging && this.getFieldValue('HEDGE_AUTO_MARKET_MONITOR_ENABLED') === 'TRUE'
        );
        if (strategyBuilder) ensureDefaultStrategyTree(this, 'DEFAULT_STRATEGY_PATHS');
        if (advancedSynchronized) ensureDefaultStrategyTree(this, 'ADVANCED_SYNCHRONIZED_PATHS', true);
        this.updateSynchronizedEntryFields(
            synchronizedFoundation ? this.getFieldValue('SYNCHRONIZED_ENTRY_TIMEFRAME') || 'DEFAULT' : 'DEFAULT'
        );
        this.updateAllHedgeLegPredictionFields();
        if (mirror) {
            const firstContract = this.getFieldValue('HEDGE_LEG_A_CONTRACT');
            const mirrorContract = getMirrorContract(firstContract);
            if (mirrorContract && this.getFieldValue('HEDGE_LEG_B_CONTRACT') !== mirrorContract) {
                this.setFieldValue(mirrorContract, 'HEDGE_LEG_B_CONTRACT');
            }
        }
        this.updateEntryTriggerFields(hedging ? this.getFieldValue('HEDGE_ENTRY_TRIGGER_MODE') || 'none' : 'none');
        if (this.rendered) this.render();
    },
    updateSynchronizedEntryFields(timeframeMode) {
        const predictionMode = this.getFieldValue('PREDICTION_MODE') || 'normal';
        const synchronized = predictionMode === 'synchronized' || predictionMode === 'advanced_synchronized';
        const custom = synchronized && timeframeMode === 'CUSTOM';

        this.getField('SYNCHRONIZED_ENTRY_CUSTOM_SECONDS_LABEL')?.setVisible(custom);
        this.getField('SYNCHRONIZED_ENTRY_CUSTOM_SECONDS')?.setVisible(custom);
        this.updateSynchronizedSniperFields();
        if (this.rendered) this.render();
    },
    updateSynchronizedSniperFields(enabledValue, timingValue) {
        const predictionMode = this.getFieldValue('PREDICTION_MODE') || 'normal';
        const synchronized = predictionMode === 'synchronized' || predictionMode === 'advanced_synchronized';
        const enabled = synchronized && (enabledValue || this.getFieldValue('SYNCHRONIZED_SNIPER_ENABLED')) === 'TRUE';
        const timing = timingValue || this.getFieldValue('SYNCHRONIZED_SNIPER_TIMING') || 'beginning';
        const needsValue = enabled && timing !== 'beginning';

        this.getInput('SYNCHRONIZED_SNIPER_CONFIGURATION')?.setVisible(enabled);
        this.getField('SYNCHRONIZED_SNIPER_VALUE_LABEL')?.setValue(
            SYNCHRONIZED_SNIPER_VALUE_LABELS[timing] || localize('Value')
        );
        this.getField('SYNCHRONIZED_SNIPER_VALUE_LABEL')?.setVisible(needsValue);
        this.getField('SYNCHRONIZED_SNIPER_VALUE')?.setVisible(needsValue);
        if (this.rendered) this.render();
    },
    updateHedgeLegPredictionFields(firstContract, secondContract) {
        const firstNeedsPrediction = contractsRequiringPrediction.has(firstContract);
        const secondNeedsPrediction = contractsRequiringPrediction.has(secondContract);

        this.getField('HEDGE_LEG_A_PREDICTION_LABEL')?.setVisible(firstNeedsPrediction);
        this.getField('HEDGE_LEG_A_PREDICTION')?.setVisible(firstNeedsPrediction);
        this.getField('HEDGE_LEG_B_PREDICTION_LABEL')?.setVisible(secondNeedsPrediction);
        this.getField('HEDGE_LEG_B_PREDICTION')?.setVisible(secondNeedsPrediction);
        if (this.rendered) this.render();
    },
    updateAllHedgeLegPredictionFields() {
        for (let index = 0; index < (this.customHedgeLegCount_ || 2); index++) {
            const names = getCustomHedgeLegFieldNames(index);
            const contract = this.getFieldValue(names.contract);
            const needsPrediction = contractsRequiringPrediction.has(contract);
            const needsTickDuration = TICK_DURATION_CONTRACTS.has(contract);
            const needsSingleBarrier = SINGLE_BARRIER_CONTRACTS.has(contract);
            const needsDoubleBarrier = DOUBLE_BARRIER_CONTRACTS.has(contract);
            const needsOptions = needsTickDuration || needsSingleBarrier || needsDoubleBarrier;
            const predictionField = this.getField(names.prediction);
            const predictionSource = this.getFieldValue(names.predictionSource) || 'custom';
            const usesRankedPrediction = predictionSource !== 'custom';

            this.getField(names.predictionLabel)?.setVisible(needsPrediction);
            this.getField(names.predictionSource)?.setVisible(needsPrediction);
            predictionField?.setVisible(needsPrediction && !usesRankedPrediction);
            this.getField(names.predictionLookbackLabel)?.setVisible(needsPrediction && usesRankedPrediction);
            this.getField(names.predictionLookback)?.setVisible(needsPrediction && usesRankedPrediction);
            this.getField(names.predictionLabel)?.setValue(
                SELECTED_TICK_CONTRACTS.has(contract) ? localize('selected tick') : localize('prediction')
            );
            if (predictionField?.setConstraints) {
                predictionField.setConstraints(
                    SELECTED_TICK_CONTRACTS.has(contract) ? 1 : 0,
                    SELECTED_TICK_CONTRACTS.has(contract) ? 10 : 9,
                    1
                );
            }
            const durationField = this.getField(names.duration);
            if (durationField?.setConstraints) {
                const onlyRuns = contract === 'RUNHIGH' || contract === 'RUNLOW';
                durationField.setConstraints(onlyRuns ? 2 : 1, onlyRuns ? 5 : 10, 1);
                const duration = Number(durationField.getValue());
                if (onlyRuns && (duration < 2 || duration > 5)) {
                    durationField.setValue(String(Math.max(2, Math.min(5, duration || 2))));
                }
            }

            this.getInput(names.optionsInput)?.setVisible(
                (this.getFieldValue('HEDGE_MODE') || 'standard') === 'custom' && needsOptions
            );
            this.getField(names.durationLabel)?.setVisible(needsTickDuration);
            this.getField(names.duration)?.setVisible(needsTickDuration);
            this.getField(names.durationUnit)?.setVisible(needsTickDuration);
            this.getField(names.barrierLabel)?.setVisible(needsSingleBarrier || needsDoubleBarrier);
            this.getField(names.barrierType)?.setVisible(needsSingleBarrier || needsDoubleBarrier);
            this.getField(names.barrier)?.setVisible(needsSingleBarrier || needsDoubleBarrier);
            this.getField(names.secondBarrierLabel)?.setVisible(needsDoubleBarrier);
            this.getField(names.secondBarrierType)?.setVisible(needsDoubleBarrier);
            this.getField(names.secondBarrier)?.setVisible(needsDoubleBarrier);
        }
        if (this.rendered) this.render();
    },
    updateAllHedgeLegMoneyManagementFields() {
        const valueLabels = {
            martingale: localize('Multiplier X'),
            percentage: localize('Balance percentage X'),
            add: localize('Addition X'),
            cwr: localize('Recovery value X'),
        };

        for (let index = 0; index < (this.customHedgeLegCount_ || 2); index++) {
            const names = getCustomHedgeLegFieldNames(index);
            const system = this.getFieldValue(names.money) || 'martingale';
            const showValue = Object.prototype.hasOwnProperty.call(valueLabels, system);
            const showRecoveryMode = system === 'cwr';

            this.getField(names.moneyValueLabel)?.setValue(valueLabels[system] || '');
            this.getField(names.moneyValueLabel)?.setVisible(showValue);
            this.getField(names.moneyValue)?.setVisible(showValue);
            this.getInput(names.recoveryInput)?.setVisible(
                showRecoveryMode &&
                    (this.getFieldValue('PREDICTION_MODE') || 'normal') === 'hedging' &&
                    ((this.getFieldValue('HEDGE_MODE') || 'standard') === 'custom' || index < 2)
            );
        }
        if (this.rendered) this.render();
    },
    updateEntryTriggerFields(mode, source = this.getFieldValue('HEDGE_ENTRY_CONDITION_SOURCE_VALUE') || 'digits') {
        const hedging = (this.getFieldValue('PREDICTION_MODE') || 'normal') === 'hedging';
        this.getInput('HEDGE_ENTRY_DIGIT')?.setVisible(hedging && mode === 'last_digit_equals');
        this.getInput('HEDGE_ENTRY_RANK')?.setVisible(hedging && mode === 'distribution_rank');
        this.getInput('HEDGE_ENTRY_GROUP')?.setVisible(hedging && mode === 'ranked_group');
        this.getInput('HEDGE_ENTRY_CONDITION_SOURCE')?.setVisible(hedging && mode === 'strategy_condition');
        this.getInput('HEDGE_ENTRY_DIGIT_CONDITION')?.setVisible(
            hedging && mode === 'strategy_condition' && source === 'digits'
        );
        this.updateEntryConditionFields(
            this.getFieldValue('HEDGE_ENTRY_CONDITION_OPERATOR') || 'equal',
            this.getFieldValue('HEDGE_ENTRY_MATCH_TARGET_VALUE') || 'custom'
        );
        this.getInput('HEDGE_ENTRY_PERCENTAGE_CONDITION')?.setVisible(
            hedging && mode === 'strategy_condition' && source === 'percentage'
        );
        this.updatePercentageConditionFields(
            this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_OPERATOR') || 'equal',
            this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_TARGET_VALUE') || 'custom'
        );
        this.getInput('HEDGE_ENTRY_CONFIRMATION')?.setVisible(hedging && mode === 'strategy_condition');
        this.getInput('HEDGE_ENTRY_CONDITION_CONTROLS')?.setVisible(hedging && mode === 'strategy_condition');
        this.updateEntryConfirmationFields(
            hedging && mode === 'strategy_condition'
                ? this.getFieldValue('HEDGE_ENTRY_CONFIRMATION_MODE') || 'none'
                : 'none'
        );
        for (let index = 1; index < (this.predictionHedgeConditionCount_ || 1); index++) {
            this.updateAdditionalHedgeConditionFields(index);
        }
        if (this.rendered) this.render();
    },
    updatePercentageConditionFields(
        operator,
        target = this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_TARGET_VALUE') || 'custom'
    ) {
        const visible =
            (this.getFieldValue('PREDICTION_MODE') || 'normal') === 'hedging' &&
            (this.getFieldValue('HEDGE_ENTRY_TRIGGER_MODE') || 'none') === 'strategy_condition' &&
            (this.getFieldValue('HEDGE_ENTRY_CONDITION_SOURCE_VALUE') || 'digits') === 'percentage';
        const usesDigitValue = ['equal', 'not_equal', 'over', 'under'].includes(operator);
        const usesTarget = operator === 'match' || operator === 'frequency_within';
        const customTarget = target === 'custom';
        const groupTarget = target === 'top_group' || target === 'bottom_group';
        this.getInput('HEDGE_ENTRY_PERCENTAGE_VALUE')?.setVisible(visible && usesDigitValue);
        this.getInput('HEDGE_ENTRY_PERCENTAGE_TARGET')?.setVisible(visible && usesTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_TARGET_DIGIT_LABEL')?.setVisible(operator === 'match' && customTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_TARGET_DIGIT')?.setVisible(operator === 'match' && customTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_TARGET_GROUP_LABEL')?.setVisible(operator === 'match' && groupTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_TARGET_GROUP_SIZE')?.setVisible(operator === 'match' && groupTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_TOLERANCE_LABEL')?.setVisible(operator === 'frequency_within');
        this.getField('HEDGE_ENTRY_PERCENTAGE_TOLERANCE')?.setVisible(operator === 'frequency_within');
        this.getInput('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT')?.setVisible(visible);
        this.updatePercentageLastDigitFields(
            this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_ENABLED') || 'FALSE',
            this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_TARGET') || 'custom'
        );
        if (this.rendered) this.render();
    },
    updatePercentageLastDigitFields(
        enabled,
        target = this.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_TARGET') || 'custom'
    ) {
        const percentageConditionVisible =
            (this.getFieldValue('PREDICTION_MODE') || 'normal') === 'hedging' &&
            (this.getFieldValue('HEDGE_ENTRY_TRIGGER_MODE') || 'none') === 'strategy_condition' &&
            (this.getFieldValue('HEDGE_ENTRY_CONDITION_SOURCE_VALUE') || 'digits') === 'percentage';
        const active = percentageConditionVisible && enabled === 'TRUE';
        const customTarget = target === 'custom';
        const groupTarget = target === 'top_group' || target === 'bottom_group';

        this.getField('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_TARGET')?.setVisible(active);
        this.getField('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_VALUE_LABEL')?.setVisible(active && customTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_VALUE')?.setVisible(active && customTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_GROUP_LABEL')?.setVisible(active && groupTarget);
        this.getField('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_GROUP_SIZE')?.setVisible(active && groupTarget);
        this.getInput('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_RULE')?.setVisible(active);
        if (this.rendered) this.render();
    },
    updateEntryConditionFields(
        operator,
        matchTarget = this.getFieldValue('HEDGE_ENTRY_MATCH_TARGET_VALUE') || 'custom'
    ) {
        const digitsConditionVisible =
            (this.getFieldValue('PREDICTION_MODE') || 'normal') === 'hedging' &&
            (this.getFieldValue('HEDGE_ENTRY_TRIGGER_MODE') || 'none') === 'strategy_condition' &&
            (this.getFieldValue('HEDGE_ENTRY_CONDITION_SOURCE_VALUE') || 'digits') === 'digits';
        const usesValue = HEDGE_ENTRY_VALUE_OPERATORS.has(operator);
        const usesCustomGroup = operator === 'within_group';
        const isMatch = operator === 'match';
        const customTarget = matchTarget === 'custom';
        const groupTarget = matchTarget === 'top_group' || matchTarget === 'bottom_group';

        this.getInput('HEDGE_ENTRY_DIGIT_VALUE')?.setVisible(digitsConditionVisible && usesValue);
        this.getInput('HEDGE_ENTRY_DIGIT_GROUP')?.setVisible(digitsConditionVisible && usesCustomGroup);
        this.getInput('HEDGE_ENTRY_MATCH_TARGET')?.setVisible(digitsConditionVisible && isMatch);
        this.getField('HEDGE_ENTRY_MATCH_DIGIT_LABEL')?.setVisible(customTarget);
        this.getField('HEDGE_ENTRY_MATCH_DIGIT')?.setVisible(customTarget);
        this.getField('HEDGE_ENTRY_MATCH_LOOKBACK_LABEL')?.setVisible(!customTarget);
        this.getField('HEDGE_ENTRY_MATCH_LOOKBACK')?.setVisible(!customTarget);
        this.getField('HEDGE_ENTRY_MATCH_TICKS_LABEL')?.setVisible(!customTarget);
        this.getField('HEDGE_ENTRY_MATCH_GROUP_LABEL')?.setVisible(groupTarget);
        this.getField('HEDGE_ENTRY_MATCH_GROUP_SIZE')?.setVisible(groupTarget);
        if (this.rendered) this.render();
    },
    updateEntryConfirmationFields(mode) {
        mode = mode || this.getFieldValue('HEDGE_ENTRY_CONFIRMATION_MODE') || 'none';
        const strategyConditionVisible =
            (this.getFieldValue('PREDICTION_MODE') || 'normal') === 'hedging' &&
            (this.getFieldValue('HEDGE_ENTRY_TRIGGER_MODE') || 'none') === 'strategy_condition';
        const hasBreakout = mode === 'breakout' || mode === 'breakout_reappearance';
        const hasReappearance = mode === 'breakout_reappearance';
        this.getInput('HEDGE_ENTRY_CONFIRMATION_LIMITS')?.setVisible(strategyConditionVisible && hasBreakout);
        this.getField('HEDGE_ENTRY_REAPPEARANCE_LABEL')?.setVisible(hasReappearance);
        this.getField('HEDGE_ENTRY_REAPPEARANCE_TICKS')?.setVisible(hasReappearance);
        this.getField('HEDGE_ENTRY_REAPPEARANCE_TICKS_LABEL')?.setVisible(hasReappearance);
        const breakoutLandingEnabled = this.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_ENABLED') === 'TRUE';
        const reappearanceLandingEnabled = this.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_ENABLED') === 'TRUE';
        this.getInput('HEDGE_ENTRY_BREAKOUT_LANDING_TOGGLE')?.setVisible(strategyConditionVisible && hasBreakout);
        this.getInput('HEDGE_ENTRY_REAPPEARANCE_LANDING_TOGGLE')?.setVisible(
            strategyConditionVisible && hasReappearance
        );
        this.getInput('HEDGE_ENTRY_BREAKOUT_LANDING_RULE')?.setVisible(
            strategyConditionVisible && hasBreakout && breakoutLandingEnabled
        );
        this.getInput('HEDGE_ENTRY_REAPPEARANCE_LANDING_RULE')?.setVisible(
            strategyConditionVisible && hasReappearance && reappearanceLandingEnabled
        );
        this.updateEntryLandingRuleFields('BREAKOUT', this.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_TYPE') || 'any');
        this.updateEntryLandingRuleFields(
            'REAPPEARANCE',
            this.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_TYPE') || 'any'
        );
        if (this.rendered) this.render();
    },
    updateEntryLandingRuleFields(stage, type) {
        const prefix = `HEDGE_ENTRY_${stage}_LANDING`;
        const ruleVisible = Boolean(this.getInput(`${prefix}_RULE`)?.isVisible());
        const usesValue = ['exact', 'over', 'under', 'matches', 'differs'].includes(type);
        const usesRank = type === 'ranked';
        const rankTarget = this.getFieldValue(`${prefix}_RANK`) || 'most_1';
        const usesGroupSize = usesRank && ['top_group', 'bottom_group'].includes(rankTarget);

        this.getField(`${prefix}_VALUE_LABEL`)?.setVisible(ruleVisible && usesValue);
        this.getField(`${prefix}_VALUE`)?.setVisible(ruleVisible && usesValue);
        this.getField(`${prefix}_RANK_LABEL`)?.setVisible(ruleVisible && usesRank);
        this.getField(`${prefix}_RANK`)?.setVisible(ruleVisible && usesRank);
        this.getField(`${prefix}_LOOKBACK_LABEL`)?.setVisible(ruleVisible && usesRank);
        this.getField(`${prefix}_LOOKBACK`)?.setVisible(ruleVisible && usesRank);
        this.getField(`${prefix}_TICKS_LABEL`)?.setVisible(ruleVisible && usesRank);
        this.getField(`${prefix}_GROUP_LABEL`)?.setVisible(ruleVisible && usesGroupSize);
        this.getField(`${prefix}_GROUP_SIZE`)?.setVisible(ruleVisible && usesGroupSize);
        if (this.rendered) this.render();
    },
    createBarrierInputs(barriers) {
        runIrreversibleEvents(() => {
            const input_names = ['BARRIEROFFSET', 'SECONDBARRIEROFFSET'];

            for (let i = 0; i < barriers.values.length; i++) {
                const label = barriers.values.length === 1 ? localize('Barrier') : config().BARRIER_LABELS[i];
                let input = this.getInput(input_names[i]);

                if (input) {
                    input.fieldRow[0].setText(label);
                } else {
                    input = this.appendValueInput(input_names[i])
                        .appendField(label, `${input_names[i]}_LABEL`)
                        .appendField(
                            new window.Blockly.FieldDropdown(config().BARRIER_TYPES),
                            `${input_names[i]}TYPE_LIST`
                        );

                    const shadow_block = this.workspace.newBlock('math_number_positive');

                    shadow_block.setInputsInline(true);
                    shadow_block.setShadow(true);
                    shadow_block.setFieldValue(barriers.values[i], 'NUM');
                    shadow_block.outputConnection.connect(input.connection);
                    shadow_block.initSvg();
                    shadow_block.renderEfficiently();
                }
            }

            // Remove any extra inputs (quietly) if not required
            for (let i = input_names.length; i > barriers.values.length; i--) {
                this.removeInput(input_names[i - 1], true);
            }
        });
    },
    updateAmountLimits() {
        const { account_limits } = ApiHelpers?.instance ?? {};
        if (!account_limits) return;
        const { currency } = DBotStore.instance.client;

        if (isAuthorizing$.getValue()) return;
        account_limits.getStakePayoutLimits(currency, undefined, this.selected_market).then(limits => {
            const unsupported_trade_types = ['multiplier', 'accumulator'];
            if (unsupported_trade_types.includes(this.selected_trade_type)) return;
            const currency_block = this.getField('CURRENCY_LIST')?.getSourceBlock();
            const currency_child_block = currency_block?.getChildren()?.[1]?.getField('NUM');
            if (!this.getField('AMOUNT_LIMITS') && !currency_block && !currency_child_block) return;
            this.amount_limits = limits;
            const { max_payout, min_stake } = limits;
            if (max_payout && min_stake) {
                runIrreversibleEvents(() => {
                    this.setFieldValue(
                        localize('(min: {{min_stake}} - max: {{max_payout}})', {
                            min_stake,
                            max_payout,
                        }),
                        'AMOUNT_LIMITS'
                    );
                });
                if (currency_block && currency_child_block) {
                    currency_child_block.setValue(this.amount_limits?.min_stake);
                }
            }
        });
    },
    updateDurationInput(should_use_default_unit, should_update_value) {
        const { contracts_for } = ApiHelpers?.instance ?? {};
        if (!contracts_for) return;

        if (this.selected_trade_type === 'accumulator' && this.isDescendantOf('trade_definition')) {
            runIrreversibleEvents(() => {
                runGroupedEvents(false, () => {
                    const accumulator_block = this.workspace.newBlock('trade_definition_accumulator');
                    accumulator_block.initSvg();
                    accumulator_block.render();

                    const trade_definition_block = this.workspace.getTradeDefinitionBlock();
                    const parent_connection = trade_definition_block.getInput('SUBMARKET').connection;

                    const child_connection = accumulator_block.previousConnection;
                    parent_connection.connect(child_connection);

                    const stake_input = accumulator_block.getInput('AMOUNT');
                    const stake_shadow_block = this.workspace.newBlock('math_number_positive');
                    stake_shadow_block.setShadow(true);
                    stake_shadow_block.setFieldValue(1, 'NUM');
                    stake_shadow_block.outputConnection.connect(stake_input.connection);
                    stake_shadow_block.initSvg();
                    stake_shadow_block.renderEfficiently();

                    const take_profit_block = this.workspace.newBlock('accumulator_take_profit');
                    const take_profit_input = take_profit_block.getInput('AMOUNT');

                    const take_profit_shadow_block = this.workspace.newBlock('math_number_positive');
                    take_profit_shadow_block.setShadow(true);
                    take_profit_shadow_block.setFieldValue(0, 'NUM');
                    take_profit_block.setDisabled(true);
                    take_profit_shadow_block.outputConnection.connect(take_profit_input.connection);
                    take_profit_shadow_block.initSvg();
                    take_profit_shadow_block.renderEfficiently();

                    accumulator_block
                        .getLastConnectionInStatement('ACCUMULATOR_PARAMS')
                        .connect(take_profit_block.previousConnection);
                    take_profit_block.initSvg();
                    take_profit_block.renderEfficiently();

                    this.dispose();
                });
            });
        } else if (this.selected_trade_type === 'multiplier' && this.isDescendantOf('trade_definition')) {
            runIrreversibleEvents(() => {
                runGroupedEvents(false, () => {
                    const multiplier_block = this.workspace.newBlock('trade_definition_multiplier');
                    multiplier_block.initSvg();
                    multiplier_block.renderEfficiently();

                    const trade_definition_block = this.workspace.getTradeDefinitionBlock();
                    const parent_connection = trade_definition_block.getInput('SUBMARKET').connection;
                    const child_connection = multiplier_block.previousConnection;
                    parent_connection.connect(child_connection);

                    const stake_input = multiplier_block.getInput('AMOUNT');

                    const stake_shadow_block = this.workspace.newBlock('math_number_positive');
                    stake_shadow_block.setInputsInline(true);
                    stake_shadow_block.setShadow(true);
                    stake_shadow_block.setFieldValue(1, 'NUM');
                    stake_shadow_block.outputConnection.connect(stake_input.connection);
                    stake_shadow_block.initSvg();
                    stake_shadow_block.renderEfficiently();

                    const take_profit_block = this.workspace.newBlock('multiplier_take_profit');
                    const take_profit_input = take_profit_block.getInput('AMOUNT');

                    const take_profit_shadow_block = this.workspace.newBlock('math_number_positive');
                    take_profit_shadow_block.setInputsInline(true);
                    take_profit_shadow_block.setShadow(true);
                    take_profit_shadow_block.setFieldValue(0, 'NUM');
                    take_profit_shadow_block.outputConnection.connect(take_profit_input.connection);
                    take_profit_shadow_block.initSvg();
                    take_profit_shadow_block.renderEfficiently();

                    take_profit_block.initSvg();
                    take_profit_block.renderEfficiently();
                    multiplier_block
                        .getLastConnectionInStatement('MULTIPLIER_PARAMS')
                        .connect(take_profit_block.previousConnection);

                    const stop_loss_block = this.workspace.newBlock('multiplier_stop_loss');
                    const stop_loss_input = stop_loss_block.getInput('AMOUNT');

                    const stop_loss_shadow_block = this.workspace.newBlock('math_number_positive');
                    stop_loss_shadow_block.setInputsInline(true);
                    stop_loss_shadow_block.setShadow(true);
                    stop_loss_shadow_block.setFieldValue(0, 'NUM');
                    stop_loss_shadow_block.outputConnection.connect(stop_loss_input.connection);
                    stop_loss_shadow_block.initSvg();
                    stop_loss_shadow_block.renderEfficiently();

                    stop_loss_block.initSvg();
                    stop_loss_block.renderEfficiently();
                    multiplier_block
                        .getLastConnectionInStatement('MULTIPLIER_PARAMS')
                        .connect(stop_loss_block.previousConnection);

                    this.dispose();
                });
            });
        } else {
            contracts_for
                .getDurations(this.selected_symbol, this.selected_trade_type)
                .then(durations => {
                    // Use fallback if no durations received
                    if (!durations || durations.length === 0) {
                        durations = DURATIONS;
                    }

                    // Keep duration in memory so we can later reference them for validation
                    this.durations = durations;

                    const duration_field_dropdown = this.getField('DURATIONTYPE_LIST');
                    const duration_input = this.getInput('DURATION');
                    const duration_options = durations.map(duration => [duration.display, duration.unit]);

                    duration_field_dropdown?.updateOptions(duration_options, {
                        default_value: should_use_default_unit ? undefined : duration_field_dropdown.getValue(),
                    });

                    if (should_update_value && duration_input && duration_input.connection) {
                        const target_block = duration_input.connection.targetBlock();

                        if (target_block && target_block.isShadow()) {
                            const min_duration = durations.find(duration => duration.unit === this.selected_duration);

                            if (min_duration) {
                                runIrreversibleEvents(() => {
                                    target_block.setFieldValue(min_duration.min, 'NUM');
                                });
                            }
                        }
                    }
                })
                .catch(error => {
                    // Use fallback on error
                    this.durations = DURATIONS;
                    const duration_field_dropdown = this.getField('DURATIONTYPE_LIST');
                    const duration_options = DURATIONS.map(duration => [duration.display, duration.unit]);

                    duration_field_dropdown?.updateOptions(duration_options, {
                        default_value: should_use_default_unit ? undefined : duration_field_dropdown.getValue(),
                    });
                    console.error('Error fetching durations:', error);
                });
        }
        const {
            workspaces: {
                indentWorkspace: { x, y },
            },
        } = config();
        setTimeout(() => {
            window.Blockly.getMainWorkspace().cleanUp(x, y);
        }, 10);
    },
    updateBarrierInputs(should_use_default_type, should_use_default_values) {
        const { contracts_for } = ApiHelpers?.instance ?? {};
        if (!contracts_for) return;

        const { BARRIER_TYPES } = config();

        contracts_for
            .getBarriers(
                this.selected_symbol,
                this.selected_trade_type,
                this.selected_duration,
                this.selected_barrier_types
            )
            .then(barriers => {
                this.createBarrierInputs(barriers);

                const input_names = ['BARRIEROFFSET', 'SECONDBARRIEROFFSET'];

                for (let i = 0; i < barriers.values.length; i++) {
                    const barrier_field_dropdown = this.getField(`${input_names[i]}TYPE_LIST`);
                    const { ABSOLUTE_BARRIER_DROPDOWN_OPTION } = config();
                    const barrier_field_value = should_use_default_type
                        ? BARRIER_TYPES[i][1]
                        : barrier_field_dropdown.getValue();

                    if (this.selected_duration === 'd') {
                        // Only absolute types are allowed.
                        barrier_field_dropdown.updateOptions(ABSOLUTE_BARRIER_DROPDOWN_OPTION, {
                            default_value: 'absolute',
                        });
                    } else if (barriers.allow_both_types || barriers.allow_absolute_type) {
                        // Both offset + absolute types are allowed.
                        const options = [].concat(BARRIER_TYPES, ABSOLUTE_BARRIER_DROPDOWN_OPTION);

                        barrier_field_dropdown.updateOptions(options, {
                            default_value: barrier_field_value,
                        });
                    } else {
                        // Only offset types are allowed.
                        barrier_field_dropdown.updateOptions(BARRIER_TYPES, {
                            default_value: barrier_field_value,
                        });
                    }

                    const { connection } = this.getInput(input_names[i]);

                    if (should_use_default_values && connection) {
                        const target_block = connection.targetBlock();

                        if (target_block && target_block.isShadow()) {
                            const barrier_value = barriers.values[i] !== false ? barriers.values[i] : '';

                            runIrreversibleEvents(() => {
                                target_block.setFieldValue(barrier_value, 'NUM');
                            });
                        }
                    }
                }
            });
    },
    updatePredictionInput(should_use_default_value) {
        if (this.volatilityRotationOwnsPrediction_) return;
        const { contracts_for } = ApiHelpers?.instance ?? {};
        if (!contracts_for) return;

        contracts_for.getPredictionRange(this.selected_symbol, this.selected_trade_type).then(prediction_range => {
            this.createPredictionInput(prediction_range);

            if (prediction_range.length > 0 && this.getInput('PREDICTION')) {
                const prediction_input = this.getInput('PREDICTION');
                const { connection } = prediction_input;

                if (should_use_default_value && connection) {
                    const target_block = connection.targetBlock();

                    if (target_block && target_block.isShadow()) {
                        const initial_prediction = Math.max(1, prediction_range[0]);

                        runIrreversibleEvents(() => {
                            target_block.setFieldValue(initial_prediction, 'NUM');
                        });
                    }
                }
            }
        });
    },
    enforceSingleBarrierType(barrier_input_name, should_force_distinct) {
        const new_value = this.getFieldValue(barrier_input_name || '');
        const other_barrier_input_name =
            barrier_input_name === 'BARRIEROFFSETTYPE_LIST' ? 'SECONDBARRIEROFFSETTYPE_LIST' : 'BARRIEROFFSETTYPE_LIST';
        const other_barrier_field = this.getField(other_barrier_input_name);
        const { BARRIER_TYPES } = config();

        if (other_barrier_field) {
            const has_other_barrier = BARRIER_TYPES.findIndex(type => type[1] === new_value) !== -1;
            const other_barrier_type = other_barrier_field.getValue();

            runIrreversibleEvents(() => {
                if (has_other_barrier && (other_barrier_type === 'absolute' || should_force_distinct)) {
                    const other_barrier_value = BARRIER_TYPES.find(type => type[1] !== new_value);
                    other_barrier_field.setValue(other_barrier_value[1]);
                } else if (new_value === 'absolute' && other_barrier_type !== 'absolute') {
                    other_barrier_field.setValue('absolute');
                }
            });
        }
    },
    domToMutation(xmlElement) {
        this.volatilityRotationOwnsPrediction_ = xmlElement.getAttribute('volatility_rotation_prediction') === 'true';
        const has_first_barrier = xmlElement.getAttribute('has_first_barrier') === 'true';
        const has_second_barrier = xmlElement.getAttribute('has_second_barrier') === 'true';
        const has_prediction = xmlElement.getAttribute('has_prediction') === 'true';
        const prediction_mode = xmlElement.getAttribute('prediction_mode') || 'normal';
        const hedge_mode = xmlElement.getAttribute('hedge_mode') || 'standard';
        this.pendingPredictionMode_ = prediction_mode;
        this.pendingHedgeMode_ = hedge_mode;
        this.customHedgeLegCount_ = Math.min(
            MAX_CUSTOM_HEDGE_LEGS,
            Math.max(MIN_CUSTOM_HEDGE_LEGS, Number(xmlElement.getAttribute('custom_hedge_legs')) || 2)
        );
        this.predictionHedgeConditionCount_ = Math.min(
            MAX_HEDGE_ENTRY_CONDITIONS,
            Math.max(1, Number(xmlElement.getAttribute('hedge_entry_conditions')) || 1)
        );

        if (has_first_barrier && has_second_barrier) {
            this.createBarrierInputs({ values: [1, -1] }); // These values are overwritten with XML values.
        } else if (has_first_barrier) {
            this.createBarrierInputs({ values: [1] });
        } else if (has_prediction) {
            this.createPredictionInput([1]);
            this.setFieldValue(prediction_mode, 'PREDICTION_MODE');
            this.setFieldValue(hedge_mode, 'HEDGE_MODE');
            this.updatePredictionMode(prediction_mode, hedge_mode);
        }
    },
    mutationToDom() {
        const container = document.createElement('mutation');

        if (this.volatilityRotationOwnsPrediction_) container.setAttribute('volatility_rotation_prediction', 'true');
        container.setAttribute('has_first_barrier', !!this.getInput('BARRIEROFFSET'));
        container.setAttribute('has_second_barrier', !!this.getInput('SECONDBARRIEROFFSET'));
        container.setAttribute('has_prediction', !!this.getInput('PREDICTION'));
        container.setAttribute('prediction_mode', this.getFieldValue('PREDICTION_MODE') || 'normal');
        container.setAttribute('hedge_mode', this.getFieldValue('HEDGE_MODE') || 'standard');
        container.setAttribute('custom_hedge_legs', this.customHedgeLegCount_ || 2);
        container.setAttribute('hedge_entry_conditions', this.predictionHedgeConditionCount_ || 1);

        return container;
    },
    restricted_parents: ['trade_definition'],
    getRequiredValueInputs() {
        return {
            AMOUNT: input => {
                const input_number = Number(input);
                const max_payout = this.amount_limits?.max_payout;
                const min_stake = this.amount_limits?.min_stake;
                if (min_stake && input_number < min_stake) {
                    this.error_message = localize("Please enter a stake amount that's at least {{min_stake}}.", {
                        min_stake,
                    });
                    return input_number < min_stake;
                }
                if (max_payout && input_number > max_payout) {
                    this.error_message = localize("Please enter a payout amount that's lower than {{max_payout}}.", {
                        max_payout,
                    });
                    return input_number > max_payout;
                }
                this.error_message = localize('Amount must be a positive number.');
                return !isNaN(input_number) && input_number <= 0;
            },
            DURATION: input => {
                const input_number = Number(input);

                if (isNaN(input_number) || !this.durations.length) {
                    return false;
                }

                const duration = this.durations.find(d => d.unit === this.selected_duration);

                if (duration) {
                    const { min, max } = duration;
                    const is_valid_duration = input_number >= min && input_number <= max;

                    if (min === max) {
                        this.error_message = localize(
                            'Duration value is not allowed. To run the bot, please enter {{min}}.',
                            { min }
                        );
                    } else {
                        this.error_message = localize(
                            'Duration value is not allowed. To run the bot, please enter a value between {{min}} to {{max}}.',
                            { min, max }
                        );
                    }

                    return !is_valid_duration;
                }

                return false;
            },
        };
    },
};

window.Blockly.Blocks.trade_definition_tradeoptions_payout = window.Blockly.Blocks.trade_definition_tradeoptions;

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_tradeoptions = block => {
    const amount =
        window.Blockly.JavaScript.javascriptGenerator.valueToCode(
            block,
            'AMOUNT',
            window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
        ) || '0';
    const { currency } = DBotStore.instance.client;
    const duration_type = block.getFieldValue('DURATIONTYPE_LIST') || '0';
    const duration_value =
        window.Blockly.JavaScript.javascriptGenerator.valueToCode(
            block,
            'DURATION',
            window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
        ) || '0';

    // Determine decimal places for rounding the stake, this is done so Martingale multipliers
    // are not affected by fractional values e.g. USD 12.232323 will become 12.23.
    const decimal_places = getDecimalPlaces(currency);
    const stake_amount = `+(Number(${amount}).toFixed(${decimal_places}))`;

    const getBarrierValue = (barrier_offset_type, value) => {
        // Variables should not be encapsulated in quotes
        if (/^(\d+(\.\d+)?)$/.test(value)) {
            return barrier_offset_type === 'absolute' ? `'${value}'` : `'${barrier_offset_type}${value}'`;
        }
        return barrier_offset_type === 'absolute' ? value : `'${barrier_offset_type}' + ${value}`;
    };

    let prediction_value, barrier_offset_value, second_barrier_offset_value;

    if (block.getInput('PREDICTION')) {
        prediction_value =
            window.Blockly.JavaScript.javascriptGenerator.valueToCode(
                block,
                'PREDICTION',
                window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
            ) || '-1';
    }

    if (block.getInput('BARRIEROFFSET')) {
        const barrier_offset_type = block.getFieldValue('BARRIEROFFSETTYPE_LIST');
        const value =
            window.Blockly.JavaScript.javascriptGenerator.valueToCode(
                block,
                'BARRIEROFFSET',
                window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
            ) || '0';
        barrier_offset_value = getBarrierValue(barrier_offset_type, value);
    }

    if (block.getInput('SECONDBARRIEROFFSET')) {
        const barrier_offset_type = block.getFieldValue('SECONDBARRIEROFFSETTYPE_LIST');
        const value =
            window.Blockly.JavaScript.javascriptGenerator.valueToCode(
                block,
                'SECONDBARRIEROFFSET',
                window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
            ) || '0';
        second_barrier_offset_value = getBarrierValue(barrier_offset_type, value);
    }

    const prediction_mode = block.getFieldValue('PREDICTION_MODE') || 'normal';
    const hedge_mode = block.getFieldValue('HEDGE_MODE') || 'standard';
    const hedge_enabled = prediction_mode === 'hedging';
    const strategy_builder_enabled = prediction_mode === 'strategy_builder';
    const advanced_synchronized_enabled = prediction_mode === 'advanced_synchronized';
    const structured_strategy_enabled = strategy_builder_enabled || advanced_synchronized_enabled;
    const default_auto_market_supported = prediction_mode === 'synchronized' || structured_strategy_enabled;
    const mode_execution_control_prefix =
        prediction_mode === 'synchronized'
            ? 'SYNCHRONIZED'
            : strategy_builder_enabled
              ? 'STRATEGY'
              : advanced_synchronized_enabled
                ? 'ADVANCED_SYNCHRONIZED'
                : '';
    const mode_check_conditions_each_trade = mode_execution_control_prefix
        ? block.getFieldValue(`${mode_execution_control_prefix}_CHECK_CONDITIONS_EACH_TRADE`) !== 'FALSE'
        : hedge_enabled
          ? block.getFieldValue('HEDGE_CHECK_CONDITIONS_EACH_TRADE') !== 'FALSE'
          : true;
    const mode_recover_first = mode_execution_control_prefix
        ? block.getFieldValue(`${mode_execution_control_prefix}_RECOVER_FIRST_ENABLED`) === 'TRUE'
        : hedge_enabled && block.getFieldValue('HEDGE_RECOVER_FIRST_ENABLED') === 'TRUE';
    const structured_strategy_input = strategy_builder_enabled
        ? 'DEFAULT_STRATEGY_PATHS'
        : 'ADVANCED_SYNCHRONIZED_PATHS';
    const structured_strategy_paths = structured_strategy_enabled
        ? serializeStrategyPaths(block, structured_strategy_input)
        : [];
    const default_strategy_config = {
        enabled: structured_strategy_enabled,
        mode: prediction_mode,
        blockId: block.id,
        autoMarketMonitor:
            structured_strategy_enabled && block.getFieldValue('DEFAULT_AUTO_MARKET_MONITOR_ENABLED') === 'TRUE',
        autoMarketGroups: serializeAutoMarketGroups(block, 'DEFAULT'),
        paths: structured_strategy_paths,
    };
    default_strategy_config.signature = JSON.stringify(default_strategy_config);
    const synchronized_entry_enabled = prediction_mode === 'synchronized' || advanced_synchronized_enabled;
    const synchronized_entry_config = {
        enabled: synchronized_entry_enabled,
        mode: block.getFieldValue('SYNCHRONIZED_ENTRY_TIMEFRAME') || 'DEFAULT',
        customInterval: Math.max(
            1,
            Math.min(31536000, Number(block.getFieldValue('SYNCHRONIZED_ENTRY_CUSTOM_SECONDS')) || 60)
        ),
        blockId: block.id,
        sniperWindow: {
            enabled: synchronized_entry_enabled && block.getFieldValue('SYNCHRONIZED_SNIPER_ENABLED') === 'TRUE',
            timing: block.getFieldValue('SYNCHRONIZED_SNIPER_TIMING') || 'beginning',
            value: Math.max(1, Math.floor(Number(block.getFieldValue('SYNCHRONIZED_SNIPER_VALUE')) || 5)),
        },
    };
    const trade_definition_block = block.workspace?.getTradeDefinitionBlock?.();
    const trade_type_block = trade_definition_block?.getChildByType?.('trade_definition_tradetype');
    const contract_type_block = trade_definition_block?.getChildByType?.('trade_definition_contracttype');
    const normal_entry_trigger_block = trade_definition_block?.getChildByType?.('trade_definition_entry_trigger');
    const normal_entry_trigger = serializeNormalEntryTrigger(normal_entry_trigger_block);
    const trade_type = trade_type_block?.getFieldValue?.('TRADETYPE_LIST') || 'risefall';
    const selected_contract = contract_type_block?.getFieldValue?.('TYPE_LIST') || 'both';
    const opposite_contracts = (config().opposites[trade_type.toUpperCase()] || config().opposites.CALLPUT || []).map(
        contract => Object.keys(contract)[0]
    );
    const standard_hedge_contracts =
        selected_contract === 'both'
            ? opposite_contracts.slice(0, 2)
            : [
                  selected_contract,
                  opposite_contracts.find(contract => contract !== selected_contract) || opposite_contracts[0],
              ].filter(Boolean);
    const mirror_first_contract = block.getFieldValue('HEDGE_LEG_A_CONTRACT') || standard_hedge_contracts[0] || 'CALL';
    const mirror_contract_group = Object.values(config().opposites)
        .map(group => group.map(contract => Object.keys(contract)[0]))
        .find(group => group.includes(mirror_first_contract));
    const mirror_second_contract =
        mirror_contract_group?.find(contract => contract !== mirror_first_contract) || mirror_first_contract;
    const shared_prediction = prediction_value || '0';
    const custom_hedge_legs = Array.from(
        { length: Math.max(MIN_CUSTOM_HEDGE_LEGS, Number(block.customHedgeLegCount_) || 2) },
        (_, index) => {
            const names = getCustomHedgeLegFieldNames(index);
            const contract = block.getFieldValue(names.contract) || (index === 0 ? 'DIGITOVER' : 'DIGITUNDER');
            const rawPrediction = Number(block.getFieldValue(names.prediction));
            return {
                contract,
                predictionSource: block.getFieldValue(names.predictionSource) || 'custom',
                prediction: SELECTED_TICK_CONTRACTS.has(contract)
                    ? Math.max(1, Math.min(10, rawPrediction || 1))
                    : Math.max(0, Math.min(9, rawPrediction || 0)),
                predictionLookback: Math.max(
                    10,
                    Math.min(20000, Number(block.getFieldValue(names.predictionLookback)) || 1000)
                ),
                tradeOptions: {
                    duration:
                        contract === 'RUNHIGH' || contract === 'RUNLOW'
                            ? Math.max(2, Math.min(5, Number(block.getFieldValue(names.duration)) || 2))
                            : Math.max(1, Math.min(10, Number(block.getFieldValue(names.duration)) || 2)),
                    duration_unit: 't',
                    barrierOffset: formatHedgeBarrierValue(
                        block.getFieldValue(names.barrierType) || '+',
                        block.getFieldValue(names.barrier)
                    ),
                    secondBarrierOffset: formatHedgeBarrierValue(
                        block.getFieldValue(names.secondBarrierType) || '+',
                        block.getFieldValue(names.secondBarrier)
                    ),
                },
                legConfig: {
                    system: block.getFieldValue(names.money) || 'martingale',
                    parameter: ['compound_win', 'compound_loss'].includes(block.getFieldValue(names.money))
                        ? 1
                        : Math.max(0.01, Number(block.getFieldValue(names.moneyValue)) || 2),
                    recoveryMode:
                        block.getFieldValue(names.money) === 'cwr'
                            ? block.getFieldValue(names.recoveryMode) || 'martingale'
                            : 'martingale',
                },
            };
        }
    );
    const active_custom_hedge_legs = custom_hedge_legs.filter(leg => leg.contract !== 'NONE');
    const hedge_contracts =
        hedge_mode === 'custom'
            ? active_custom_hedge_legs.map(leg => leg.contract)
            : hedge_mode === 'mirror'
              ? [mirror_first_contract, mirror_second_contract]
              : standard_hedge_contracts;
    const hedge_predictions =
        hedge_mode === 'custom'
            ? active_custom_hedge_legs.map(leg => leg.prediction)
            : hedge_mode === 'mirror'
              ? [
                    Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_LEG_A_PREDICTION')) || 0)),
                    Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_LEG_B_PREDICTION')) || 0)),
                ]
              : [
                    Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_STANDARD_PREDICTION_VALUE')) || 0)),
                    Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_STANDARD_PREDICTION_VALUE')) || 0)),
                ];
    const hedge_prediction_sources =
        hedge_mode === 'custom'
            ? active_custom_hedge_legs.map(leg => ({
                  target: leg.predictionSource,
                  lookback: leg.predictionLookback,
              }))
            : hedge_mode === 'mirror'
              ? [
                    {
                        target: block.getFieldValue('HEDGE_LEG_A_PREDICTION_SOURCE') || 'custom',
                        lookback: Math.max(
                            10,
                            Math.min(20000, Number(block.getFieldValue('HEDGE_LEG_A_PREDICTION_LOOKBACK')) || 1000)
                        ),
                    },
                    {
                        target: block.getFieldValue('HEDGE_LEG_B_PREDICTION_SOURCE') || 'custom',
                        lookback: Math.max(
                            10,
                            Math.min(20000, Number(block.getFieldValue('HEDGE_LEG_B_PREDICTION_LOOKBACK')) || 1000)
                        ),
                    },
                ]
              : hedge_predictions.map(() => ({ target: 'custom', lookback: 1000 }));
    const integrated_hedge_config = {
        enabled: hedge_enabled && hedge_contracts.length >= 1,
        mode: hedge_mode,
        contracts: hedge_contracts,
        predictionSources: hedge_prediction_sources,
        legTradeOptions: hedge_mode === 'custom' ? active_custom_hedge_legs.map(leg => leg.tradeOptions) : [],
        legConfigs:
            hedge_mode === 'custom'
                ? active_custom_hedge_legs.map(leg => leg.legConfig)
                : [
                      {
                          system: block.getFieldValue('HEDGE_LEG_A_MM') || 'martingale',
                          parameter: ['compound_win', 'compound_loss'].includes(block.getFieldValue('HEDGE_LEG_A_MM'))
                              ? 1
                              : Math.max(0.01, Number(block.getFieldValue('HEDGE_LEG_A_MM_VALUE')) || 2),
                          recoveryMode:
                              block.getFieldValue('HEDGE_LEG_A_MM') === 'cwr'
                                  ? block.getFieldValue('HEDGE_LEG_A_RECOVERY_MODE') || 'martingale'
                                  : 'martingale',
                      },
                      {
                          system: block.getFieldValue('HEDGE_LEG_B_MM') || 'martingale',
                          parameter: ['compound_win', 'compound_loss'].includes(block.getFieldValue('HEDGE_LEG_B_MM'))
                              ? 1
                              : Math.max(0.01, Number(block.getFieldValue('HEDGE_LEG_B_MM_VALUE')) || 2),
                          recoveryMode:
                              block.getFieldValue('HEDGE_LEG_B_MM') === 'cwr'
                                  ? block.getFieldValue('HEDGE_LEG_B_RECOVERY_MODE') || 'martingale'
                                  : 'martingale',
                      },
                  ],
        checkConditionsEachTrade: block.getFieldValue('HEDGE_CHECK_CONDITIONS_EACH_TRADE') !== 'FALSE',
        recoverFirstBeforeRecheckingEntry: block.getFieldValue('HEDGE_RECOVER_FIRST_ENABLED') === 'TRUE',
        autoMarketGroups: serializeAutoMarketGroups(block, 'HEDGE'),
    };
    const trigger_mode = block.getFieldValue('HEDGE_ENTRY_TRIGGER_MODE') || 'none';
    const integrated_entry_trigger = {
        mode: structured_strategy_enabled
            ? 'default_strategy'
            : hedge_enabled
              ? trigger_mode
              : prediction_mode === 'normal'
                ? normal_entry_trigger.mode
                : 'none',
        checkEachTrade:
            prediction_mode === 'normal' ? normal_entry_trigger.checkEachTrade : mode_check_conditions_each_trade,
        recoverFirstBeforeRecheckingEntry: mode_recover_first,
        digit:
            prediction_mode === 'normal'
                ? normal_entry_trigger.digit
                : Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_DIGIT_VALUE')) || 0)),
        lookback:
            prediction_mode === 'normal'
                ? normal_entry_trigger.lookback
                : Math.max(
                      1,
                      Math.min(
                          20000,
                          Number(
                              block.getFieldValue(
                                  trigger_mode === 'ranked_group'
                                      ? 'HEDGE_ENTRY_GROUP_LOOKBACK'
                                      : 'HEDGE_ENTRY_RANK_LOOKBACK'
                              )
                          ) || 1000
                      )
                  ),
        order:
            prediction_mode === 'normal'
                ? normal_entry_trigger.order
                : trigger_mode === 'ranked_group'
                  ? block.getFieldValue('HEDGE_ENTRY_GROUP_ORDER') || 'top'
                  : block.getFieldValue('HEDGE_ENTRY_RANK_ORDER') || 'most',
        rank:
            prediction_mode === 'normal'
                ? normal_entry_trigger.rank
                : Math.max(1, Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_RANK_INDEX')) || 1)),
        groupSize:
            prediction_mode === 'normal'
                ? normal_entry_trigger.groupSize
                : Math.max(2, Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_GROUP_SIZE')) || 2)),
        riseFallDirection: normal_entry_trigger.riseFallDirection,
        riseFallCount: normal_entry_trigger.riseFallCount,
        conditionLogic: block.getFieldValue('HEDGE_ENTRY_CONDITION_LOGIC') === 'any' ? 'any' : 'all',
        condition: {
            source: block.getFieldValue('HEDGE_ENTRY_CONDITION_SOURCE_VALUE') || 'digits',
            count: Math.max(1, Math.min(20000, Number(block.getFieldValue('HEDGE_ENTRY_CONDITION_COUNT')) || 2)),
            countMode: block.getFieldValue('HEDGE_ENTRY_CONDITION_COUNT_MODE') || 'exact',
            operator: block.getFieldValue('HEDGE_ENTRY_CONDITION_OPERATOR') || 'equal',
            value: Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_CONDITION_VALUE')) || 0)),
            groupPreset: 'custom',
            customGroup:
                normalizeCustomDigitGroupText(block.getFieldValue('HEDGE_ENTRY_CONDITION_CUSTOM_GROUP')) ||
                DEFAULT_HEDGE_ENTRY_DIGIT_GROUP,
            matchTarget: block.getFieldValue('HEDGE_ENTRY_MATCH_TARGET_VALUE') || 'custom',
            matchDigit: Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_MATCH_DIGIT')) || 0)),
            matchLookback: Math.max(
                10,
                Math.min(20000, Number(block.getFieldValue('HEDGE_ENTRY_MATCH_LOOKBACK')) || 1000)
            ),
            matchGroupSize: Math.max(1, Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_MATCH_GROUP_SIZE')) || 2)),
            percentageLookback: Math.max(
                10,
                Math.min(20000, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LOOKBACK')) || 1000)
            ),
            percentageOrder: block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_ORDER') || 'most',
            percentageRank: Math.max(1, Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_RANK')) || 1)),
            percentageOperator: block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_OPERATOR') || 'equal',
            percentageValue: Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_VALUE')) || 0)),
            percentageTarget: block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_TARGET_VALUE') || 'custom',
            percentageTargetDigit: Math.max(
                0,
                Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_TARGET_DIGIT')) || 0)
            ),
            percentageTargetGroupSize: Math.max(
                1,
                Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_TARGET_GROUP_SIZE')) || 2)
            ),
            percentageTolerance: Math.max(
                0,
                Math.min(100, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_TOLERANCE')) || 0.2)
            ),
            percentageLastDigitEnabled: block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_ENABLED') === 'TRUE',
            percentageLastDigitTarget: block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_TARGET') || 'custom',
            percentageLastDigitValue: Math.max(
                0,
                Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_VALUE')) || 0)
            ),
            percentageLastDigitGroupSize: Math.max(
                1,
                Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_PERCENTAGE_LAST_DIGIT_GROUP_SIZE')) || 2)
            ),
            confirmation: block.getFieldValue('HEDGE_ENTRY_CONFIRMATION_MODE') || 'none',
            breakoutTicks: Math.max(1, Math.min(20, Number(block.getFieldValue('HEDGE_ENTRY_BREAKOUT_TICKS')) || 1)),
            reappearanceTicks: Math.max(
                1,
                Math.min(20, Number(block.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_TICKS')) || 1)
            ),
            breakoutLandingEnabled: block.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_ENABLED') === 'TRUE',
            breakoutLanding: {
                type: block.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_TYPE') || 'any',
                value: Math.max(0, Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_VALUE')) || 0)),
                rank: block.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_RANK') || 'most_1',
                lookback: Math.max(
                    10,
                    Math.min(20000, Number(block.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_LOOKBACK')) || 1000)
                ),
                groupSize: Math.max(
                    1,
                    Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_BREAKOUT_LANDING_GROUP_SIZE')) || 2)
                ),
            },
            reappearanceLandingEnabled: block.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_ENABLED') === 'TRUE',
            reappearanceLanding: {
                type: block.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_TYPE') || 'any',
                value: Math.max(
                    0,
                    Math.min(9, Number(block.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_VALUE')) || 0)
                ),
                rank: block.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_RANK') || 'most_1',
                lookback: Math.max(
                    10,
                    Math.min(20000, Number(block.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_LOOKBACK')) || 1000)
                ),
                groupSize: Math.max(
                    1,
                    Math.min(10, Number(block.getFieldValue('HEDGE_ENTRY_REAPPEARANCE_LANDING_GROUP_SIZE')) || 2)
                ),
            },
        },
        autoMarketMonitor: hedge_enabled
            ? block.getFieldValue('HEDGE_AUTO_MARKET_MONITOR_ENABLED') === 'TRUE'
            : default_auto_market_supported && block.getFieldValue('DEFAULT_AUTO_MARKET_MONITOR_ENABLED') === 'TRUE',
        autoMarketGroups: hedge_enabled
            ? serializeAutoMarketGroups(block, 'HEDGE')
            : serializeAutoMarketGroups(block, 'DEFAULT'),
        strategyConfig: default_strategy_config,
    };
    integrated_entry_trigger.conditions = [
        integrated_entry_trigger.condition,
        ...Array.from(
            { length: Math.max(0, (block.predictionHedgeConditionCount_ || 1) - 1) },
            (_, offset) => serializeAdditionalPredictionHedgeCondition(block, offset + 1)
        ),
    ];
    synchronized_entry_config.strategySignature = JSON.stringify({
        entryTrigger: integrated_entry_trigger,
        selectedContract: selected_contract,
        tradeType: trade_type,
    });
    const default_execution_config = {
        enabled:
            structured_strategy_enabled ||
            integrated_entry_trigger.autoMarketMonitor ||
            (prediction_mode === 'normal' && integrated_entry_trigger.mode !== 'none'),
        predictionMode: prediction_mode,
        selectedContract: selected_contract,
        contracts: structured_strategy_enabled
            ? Array.from(
                  new Set(
                      structured_strategy_paths.flatMap(path =>
                          (path.actions || []).map(action => action.contract).filter(Boolean)
                      )
                  )
              )
            : hedge_enabled
              ? hedge_contracts
              : selected_contract === 'both'
                ? standard_hedge_contracts.slice(0, 1)
                : [selected_contract],
        autoMarketMonitor: integrated_entry_trigger.autoMarketMonitor,
        autoMarketGroups: integrated_entry_trigger.autoMarketGroups,
        entryTrigger: integrated_entry_trigger,
        strategy: default_strategy_config,
        synchronizedEntry: synchronized_entry_config,
        blockId: block.id,
    };
    default_execution_config.signature = JSON.stringify(default_execution_config);

    const code = `
        // Check for symbol override before starting the trade
        if (typeof window.BinaryBotOverrideSymbol !== 'undefined' && window.BinaryBotOverrideSymbol) {
            if (Bot._internal && Bot._internal.options) {
                Bot._internal.options.symbol = window.BinaryBotOverrideSymbol;
            }
            window.BinaryBotOverrideSymbol = undefined;
        }

        window.BinaryBotPredictionHedgeConfig = ${JSON.stringify(integrated_hedge_config)};
        window.BinaryBotPredictionHedgeConfig.predictions = ${
            hedge_enabled ? JSON.stringify(hedge_predictions) : `[${shared_prediction}, ${shared_prediction}]`
        };
        window.BinaryBotUniversalEntryTrigger = ${JSON.stringify(integrated_entry_trigger)};
        window.BinaryBotPredictionHedgeConfig.entryTrigger = window.BinaryBotUniversalEntryTrigger;
        window.BinaryBotPurchaseAllConfiguredContracts = ${integrated_hedge_config.enabled};
        window.BinaryBotDefaultStrategyConfig = ${JSON.stringify(default_strategy_config)};
        window.BinaryBotDefaultExecutionConfig = ${JSON.stringify(default_execution_config)};
        window.BinaryBotSynchronizedEntryConfig = ${JSON.stringify(synchronized_entry_config)};
        Bot.configureSynchronizedEntry(window.BinaryBotSynchronizedEntryConfig);
        Bot.configurePredictionHedge(window.BinaryBotPredictionHedgeConfig);
        Bot.configureDefaultBotExecution(window.BinaryBotDefaultExecutionConfig);

        var BinaryBotPrivateTradeOptions = {
            limitations        : BinaryBotPrivateLimitations,
            duration           : ${duration_value},
            duration_unit      : '${duration_type}',
            currency           : '${currency}',
            amount             : ${stake_amount},
            prediction         : ${prediction_value || 'undefined'},
            predictionsByContract: window.BinaryBotPredictionHedgeConfig &&
                window.BinaryBotPredictionHedgeConfig.mode === 'custom'
                ? window.BinaryBotPredictionHedgeConfig.predictions
                : undefined,
            barrierOffset      : ${barrier_offset_value || 'undefined'},
            secondBarrierOffset: ${second_barrier_offset_value || 'undefined'},
            basis              : '${block.type === 'trade_definition_tradeoptions_payout' ? 'payout' : 'stake'}',
        };

        if (window.BinaryBotDynamicTradeOptions) {
            Object.keys(window.BinaryBotDynamicTradeOptions).forEach(function(optionKey) {
                var optionValue = window.BinaryBotDynamicTradeOptions[optionKey];
                if (optionValue !== undefined && optionValue !== null && optionValue !== '') {
                    BinaryBotPrivateTradeOptions[optionKey] = optionValue;
                }
            });
        }

        Bot.start(BinaryBotPrivateTradeOptions);
        BinaryBotPrivateHasCalledTradeOptions = true;
    `;

    return code;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_tradeoptions_payout =
    window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_tradeoptions;

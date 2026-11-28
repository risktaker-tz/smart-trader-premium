import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import { plusIconDark } from '../../images';

const PATH_CHECK = 'BinaryBotStrategyPath';
const CONDITION_CHECK = 'BinaryBotStrategyCondition';
const ACTION_CHECK = 'BinaryBotStrategyAction';

const MANAGE_OPTIONS = [
    [localize('Manage'), 'keep'],
    [localize('Duplicate'), 'duplicate'],
    [localize('Move up'), 'move_up'],
    [localize('Move down'), 'move_down'],
    [localize('Delete'), 'delete'],
];

const CONDITION_SOURCE_OPTIONS = [
    [localize('Tick movements'), 'moves'],
    [localize('Candles'), 'candles'],
    [localize('Indicators'), 'indicator'],
    [localize('Digits'), 'digits'],
    [localize('Digit percentage'), 'percentage'],
];

const MOVEMENT_OPTIONS = [
    [localize('Rise'), 'rise'],
    [localize('Fall'), 'fall'],
];

const COUNT_MODE_OPTIONS = [
    [localize('Exactly'), 'exact'],
    [localize('Or more'), 'at_least'],
];

const DIGIT_OPERATOR_OPTIONS = [
    [localize('Even'), 'even'],
    [localize('Odd'), 'odd'],
    [localize('Over X'), 'over'],
    [localize('Under X'), 'under'],
    [localize('Equal to X'), 'equal'],
    [localize('Match X'), 'match'],
    [localize('Differs from X'), 'differs'],
    [localize('Above barrier X'), 'above_barrier'],
    [localize('Below barrier X'), 'below_barrier'],
    [localize('Less than or equal to X'), 'less_or_equal'],
    [localize('Greater than or equal to X'), 'greater_or_equal'],
    [localize('Between X and Y'), 'range'],
    [localize('Within group'), 'within_group'],
];

const ORDINAL_RANK_LABELS = [
    'First',
    'Second',
    'Third',
    'Fourth',
    'Fifth',
    'Sixth',
    'Seventh',
    'Eighth',
    'Ninth',
    'Tenth',
];

const PERCENTAGE_RANK_OPTIONS = [
    ...Array.from({ length: 10 }, (_, index) => [
        localize('{{rank}} most appearing', { rank: ORDINAL_RANK_LABELS[index] }),
        `most_${index + 1}`,
    ]),
    ...Array.from({ length: 10 }, (_, index) => [
        localize('{{rank}} least appearing', { rank: ORDINAL_RANK_LABELS[index] }),
        `least_${index + 1}`,
    ]),
    ...[2, 3, 4, 5].map(size => [localize('Top {{size}} appearing', { size }), `top_${size}`]),
    ...[2, 3, 4, 5].map(size => [localize('Bottom {{size}} appearing', { size }), `bottom_${size}`]),
];

const PERCENTAGE_TEST_OPTIONS = [
    [localize('Is even'), 'even'],
    [localize('Is odd'), 'odd'],
    [localize('Is above X'), 'above'],
    [localize('Is below X'), 'below'],
    [localize('Matches X'), 'exact'],
    [localize('Differs from X'), 'differs'],
    [localize('Is exact even X'), 'exact_even'],
    [localize('Is exact odd X'), 'exact_odd'],
    [localize('Is within group'), 'within_group'],
];

const PERCENTAGE_TARGET_MODE_OPTIONS = [
    [localize('Custom digit'), 'fixed'],
    [localize('Ranked digit'), 'ranked'],
];

const PERCENTAGE_SCOPE_OPTIONS = [
    [localize('Any ranked digit'), 'any'],
    [localize('All ranked digits'), 'all'],
];

const rankIsGroup = rank => /^(?:top|bottom)_[2-5]$/.test(String(rank || ''));

const CANDLE_REFERENCE_OPTIONS = [
    [localize('Last closed candle'), 'last'],
    [localize('Current live candle'), 'current'],
];

const TIMEFRAME_UNIT_OPTIONS = [
    [localize('seconds'), 's'],
    [localize('minutes'), 'm'],
    [localize('hours'), 'h'],
    [localize('days'), 'd'],
];

const CANDLE_DIRECTION_OPTIONS = [
    [localize('Bullish'), 'bullish'],
    [localize('Bearish'), 'bearish'],
];

const INDICATOR_OPERAND_OPTIONS = [
    [localize('Price'), 'price'],
    [localize('Moving Average'), 'moving_average'],
    [localize('Upper Bollinger Band'), 'bollinger_upper'],
    [localize('Middle Bollinger Band'), 'bollinger_middle'],
    [localize('Lower Bollinger Band'), 'bollinger_lower'],
];

const APPLIED_PRICE_OPTIONS = [
    [localize('Open'), 'open'],
    [localize('High'), 'high'],
    [localize('Low'), 'low'],
    [localize('Close'), 'close'],
    [localize('Median'), 'median'],
    [localize('Typical'), 'typical'],
    [localize('Weighted'), 'weighted'],
];

const MOVING_AVERAGE_METHOD_OPTIONS = [
    [localize('Simple'), 'simple'],
    [localize('Exponential'), 'exponential'],
    [localize('Smoothed'), 'smoothed'],
    [localize('Linear Weighted'), 'linear_weighted'],
];

const CONFIRMATION_OPTIONS = [
    [localize('No confirmation'), 'none'],
    [localize('Breakout'), 'breakout'],
    [localize('Reappearance'), 'reappearance'],
    [localize('Breakout and Reappearance'), 'breakout_reappearance'],
    [localize('Breakout, Reappearance and Second Breakout'), 'breakout_reappearance_second_breakout'],
];

const LANDING_DIRECTION_OPTIONS = [
    [localize('Any tick (no landing filter)'), 'any'],
    [localize('Rise'), 'rise'],
    [localize('Fall'), 'fall'],
    [localize('Any even digit'), 'even'],
    [localize('Any odd digit'), 'odd'],
    [localize('Equal to X'), 'equal'],
    [localize('Differs from X'), 'differs'],
    [localize('Above barrier X'), 'above'],
    [localize('Below barrier X'), 'below'],
    [localize('Within digit group'), 'within_group'],
    [localize('Ranked digit'), 'ranked'],
];

const landingRequiresValue = value => ['equal', 'differs', 'above', 'below'].includes(value);

const ACTION_RESULT_OPTIONS = [
    [localize('loss'), 'loss'],
    [localize('win'), 'win'],
    [localize('win or loss'), 'any'],
];

const ACTION_EXECUTION_OPTIONS = [
    [localize('Immediately'), 'immediate'],
    [localize('When conditions are met'), 'conditional'],
];

const ACTION_ROUTE_OPTIONS = [
    [localize('Return to primary action'), 'primary'],
    [localize('Stay on this action'), 'stay'],
    [localize('Go to action X'), 'goto'],
];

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

const predictionContracts = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF', 'TICKHIGH', 'TICKLOW']);

const copyFields = (source, target) => {
    source.inputList.forEach(input =>
        input.fieldRow.forEach(field => {
            if (!field.name || !target.getField(field.name)) return;
            try {
                target.setFieldValue(source.getFieldValue(field.name), field.name);
            } catch {
                // A dynamic field may be temporarily hidden while its source selector is copied.
            }
        })
    );
    target.updateVisibleFields?.();
};

const insertAfter = (block, newBlock) => {
    const next = block.getNextBlock();
    block.nextConnection?.disconnect();
    block.nextConnection?.connect(newBlock.previousConnection);
    if (next) newBlock.nextConnection?.connect(next.previousConnection);
};

const cloneStatementChain = (source, targetConnection) => {
    let currentSource = source;
    let previousClone = null;
    while (currentSource) {
        const clone = currentSource.workspace.newBlock(currentSource.type);
        clone.initSvg();
        copyFields(currentSource, clone);
        if (previousClone) previousClone.nextConnection?.connect(clone.previousConnection);
        else targetConnection?.connect(clone.previousConnection);
        if (currentSource.type === 'default_bot_strategy_path') {
            cloneStatementChain(
                currentSource.getInputTargetBlock('CONDITIONS'),
                clone.getInput('CONDITIONS')?.connection
            );
            cloneStatementChain(currentSource.getInputTargetBlock('ACTIONS'), clone.getInput('ACTIONS')?.connection);
        }
        clone.renderEfficiently?.();
        previousClone = clone;
        currentSource = currentSource.getNextBlock();
    }
    return previousClone;
};

const duplicateBlock = block => {
    const clone = block.workspace.newBlock(block.type);
    clone.initSvg();
    copyFields(block, clone);
    if (block.type === 'default_bot_strategy_path') {
        cloneStatementChain(block.getInputTargetBlock('CONDITIONS'), clone.getInput('CONDITIONS')?.connection);
        cloneStatementChain(block.getInputTargetBlock('ACTIONS'), clone.getInput('ACTIONS')?.connection);
    }
    insertAfter(block, clone);
    clone.renderEfficiently?.();
    refreshStrategyLabels(clone);
};

const moveBlockUp = block => {
    const previous = block.getPreviousBlock();
    if (!previous) return;
    const before = previous.previousConnection?.targetConnection;
    const after = block.getNextBlock();
    previous.previousConnection?.disconnect();
    previous.nextConnection?.disconnect();
    block.nextConnection?.disconnect();
    before?.connect(block.previousConnection);
    block.nextConnection?.connect(previous.previousConnection);
    if (after) previous.nextConnection?.connect(after.previousConnection);
    refreshStrategyLabels(block);
};

const getPathActions = path => {
    const actions = [];
    let action = path?.getInputTargetBlock?.('ACTIONS');
    while (action) {
        actions.push(action);
        action = action.getNextBlock();
    }
    return actions;
};

const findStrategyPath = block => {
    const visited = new Set();
    let current = block;
    while (current && !visited.has(current)) {
        if (current.type === 'default_bot_strategy_path') return current;
        visited.add(current);
        current = current.getParent?.() || current.getSurroundParent?.() || null;
    }
    return null;
};

const setBlockFieldValue = (block, fieldName, value) => {
    const field = block?.getField?.(fieldName);
    if (!field || field.getValue?.() === value) return;
    try {
        block.setFieldValue(value, fieldName);
    } catch {
        field.setValue?.(value);
    }
};

const clampActionNumber = (value, actionCount, fallback = 1) =>
    Math.min(Math.max(1, Math.floor(Number(value) || fallback)), Math.max(1, actionCount));

const captureActionRouteTargets = path => {
    const actions = getPathActions(path);
    const targetAt = value => actions[Math.max(0, Number(value || 1) - 1)] || null;
    return new Map(
        actions.map(action => [
            action,
            {
                activation: targetAt(action.getFieldValue('ACTIVATE_AFTER_ACTION')),
                win:
                    action.getFieldValue('ON_WIN_ROUTE') === 'goto'
                        ? targetAt(action.getFieldValue('ON_WIN_TARGET'))
                        : null,
                loss:
                    action.getFieldValue('ON_LOSS_ROUTE') === 'goto'
                        ? targetAt(action.getFieldValue('ON_LOSS_TARGET'))
                        : null,
            },
        ])
    );
};

const restoreActionRouteTargets = (path, targets) => {
    const actions = getPathActions(path);
    const numberOf = target => actions.indexOf(target) + 1;
    actions.forEach((action, index) => {
        const saved = targets.get(action);
        if (!saved) return;
        const activationNumber = numberOf(saved.activation);
        action.setFieldValue(
            String(activationNumber > 0 ? activationNumber : Math.max(1, index)),
            'ACTIVATE_AFTER_ACTION'
        );
        ['win', 'loss'].forEach(result => {
            const fieldPrefix = result === 'win' ? 'ON_WIN' : 'ON_LOSS';
            const targetNumber = numberOf(saved[result]);
            if (saved[result] && targetNumber > 0) {
                action.setFieldValue('goto', `${fieldPrefix}_ROUTE`);
                action.setFieldValue(String(targetNumber), `${fieldPrefix}_TARGET`);
            } else if (saved[result]) {
                action.setFieldValue('primary', `${fieldPrefix}_ROUTE`);
            }
        });
    });
};

const manageBlock = (block, action) => {
    if (!block || action === 'keep') return;
    const path = block.type === 'default_bot_strategy_action' ? findStrategyPath(block) : null;
    const routeTargets = path ? captureActionRouteTargets(path) : null;
    if (action === 'duplicate') duplicateBlock(block);
    if (action === 'move_up') moveBlockUp(block);
    if (action === 'move_down' && block.getNextBlock()) moveBlockUp(block.getNextBlock());
    if (action === 'delete') block.dispose(true);
    if (path && routeTargets) restoreActionRouteTargets(path, routeTargets);
    refreshStrategyLabels(path || block.getSurroundParent?.() || block.getPreviousBlock?.());
};

const createManageField = block =>
    new window.Blockly.FieldDropdown(MANAGE_OPTIONS, value => {
        if (value !== 'keep') window.setTimeout(() => manageBlock(block, value), 0);
        return 'keep';
    });

const appendSibling = block => {
    const path = block.type === 'default_bot_strategy_action' ? findStrategyPath(block) : null;
    const routeTargets = path ? captureActionRouteTargets(path) : null;
    const sibling = block.workspace.newBlock(block.type);
    sibling.initSvg();
    if (block.type === 'default_bot_strategy_condition') sibling.setFieldValue('moves', 'SOURCE');
    if (block.type === 'default_bot_strategy_action') sibling.setFieldValue('CALL', 'CONTRACT');
    insertAfter(block, sibling);
    sibling.updateVisibleFields?.();
    sibling.renderEfficiently?.();
    if (path && routeTargets) restoreActionRouteTargets(path, routeTargets);
    // A newly added trade action chains to the PREVIOUS action in series by
    // default (#1 → #2 → #3 …) instead of always referencing action #1. The
    // field stays fully user-editable; only the default changes. The sibling's
    // 1-based position equals the 1-based number of the action before it.
    if (block.type === 'default_bot_strategy_action' && path) {
        const siblingIndex = getPathActions(path).indexOf(sibling);
        if (siblingIndex > 0) sibling.setFieldValue(String(siblingIndex), 'ACTIVATE_AFTER_ACTION');
    }
    refreshStrategyLabels(path || sibling);
};

const getChainFirst = block => {
    let current = block;
    while (current?.getPreviousBlock()) current = current.getPreviousBlock();
    return current;
};

export const refreshStrategyLabels = block => {
    const surroundingPath = findStrategyPath(block);
    const firstPath = getChainFirst(surroundingPath?.type === 'default_bot_strategy_path' ? surroundingPath : null);
    let path = firstPath;
    let pathIndex = 0;
    while (path) {
        setBlockFieldValue(path, 'PATH_PREFIX', pathIndex === 0 ? localize('IF PATH') : localize('OR IF PATH'));
        let condition = path.getInputTargetBlock('CONDITIONS');
        let conditionIndex = 0;
        while (condition) {
            setBlockFieldValue(
                condition,
                'CONDITION_PREFIX',
                conditionIndex === 0 ? localize('IF') : localize('AND IF')
            );
            condition = condition.getNextBlock();
            conditionIndex += 1;
        }
        let action = path.getInputTargetBlock('ACTIONS');
        let actionIndex = 0;
        const actionCount = (() => {
            let count = 0;
            let item = action;
            while (item) {
                count += 1;
                item = item.getNextBlock();
            }
            return count;
        })();
        while (action) {
            setBlockFieldValue(
                action,
                'ACTION_PREFIX',
                actionIndex === 0 ? localize('THEN execute') : localize('NEXT execute')
            );
            setBlockFieldValue(
                action,
                'ACTION_BADGE',
                localize('Trade Action {{number}}', { number: actionIndex + 1 })
            );
            action.updateChainFields?.(actionIndex, actionCount);
            action = action.getNextBlock();
            actionIndex += 1;
        }
        path = path.getNextBlock();
        pathIndex += 1;
    }
};

window.Blockly.Blocks.default_bot_strategy_path = {
    init() {
        this.appendDummyInput('HEADER')
            .appendField(localize('IF PATH'), 'PATH_PREFIX')
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Follow block to block'), 'sequential'],
                    [localize('Custom confirmation route'), 'custom'],
                ]),
                'CHAIN_MODE'
            )
            .appendField(createManageField(this), 'MANAGE')
            .appendField(
                new window.Blockly.FieldImage(plusIconDark, 24, 24, '+', () => appendSibling(this)),
                'ADD_PATH'
            );
        this.appendStatementInput('CONDITIONS').setCheck(CONDITION_CHECK).appendField(localize('Setup conditions'));
        this.appendStatementInput('ACTIONS').setCheck(ACTION_CHECK).appendField(localize('Trade actions'));
        this.setPreviousStatement(true, PATH_CHECK);
        this.setNextStatement(true, PATH_CHECK);
        this.setInputsInline(false);
        this.setColour(175);
        this.setTooltip(localize('A complete IF or OR IF strategy path.'));
    },
    onchange(event) {
        if (event?.type === window.Blockly.Events.BLOCK_CHANGE && event.blockId === this.id) {
            let condition = this.getInputTargetBlock('CONDITIONS');
            while (condition) {
                condition.updateVisibleFields?.();
                condition = condition.getNextBlock();
            }
        }
        if (!this.workspace?.isDragging?.()) refreshStrategyLabels(this);
    },
};

window.Blockly.Blocks.default_bot_strategy_condition = {
    init() {
        this.appendDummyInput('HEADER')
            .appendField(localize('IF'), 'CONDITION_PREFIX')
            .appendField(
                new window.Blockly.FieldDropdown(CONDITION_SOURCE_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(value), 0);
                    return value;
                }),
                'SOURCE'
            )
            .appendField(createManageField(this), 'MANAGE')
            .appendField(
                new window.Blockly.FieldImage(plusIconDark, 24, 24, '+', () => appendSibling(this)),
                'ADD_CONDITION'
            );
        this.appendDummyInput('MOVEMENT_RULE')
            .appendField(localize('LAST'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 20000, 1), 'LOOKBACK')
            .appendField(new window.Blockly.FieldDropdown(COUNT_MODE_OPTIONS), 'COUNT_MODE')
            .appendField(localize('ticks are'))
            .appendField(new window.Blockly.FieldDropdown(MOVEMENT_OPTIONS), 'MOVEMENT');
        this.appendDummyInput('DIGIT_RULE')
            .appendField(localize('LAST'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 20000, 1), 'DIGIT_LOOKBACK')
            .appendField(new window.Blockly.FieldDropdown(COUNT_MODE_OPTIONS), 'DIGIT_COUNT_MODE')
            .appendField(localize('digits are'))
            .appendField(
                new window.Blockly.FieldDropdown(DIGIT_OPERATOR_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(undefined, value), 0);
                    return value;
                }),
                'DIGIT_OPERATOR'
            );
        this.appendDummyInput('DIGIT_VALUE')
            .appendField(localize('X'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'DIGIT_VALUE_NUMBER');
        this.appendDummyInput('DIGIT_RANGE')
            .appendField(localize('Y'))
            .appendField(new window.Blockly.FieldNumber(9, 0, 9, 1), 'DIGIT_VALUE_MAX');
        this.appendDummyInput('DIGIT_GROUP')
            .appendField(localize('Group'))
            .appendField(new window.Blockly.FieldTextInput('0,1,2,3,4'), 'DIGIT_GROUP_VALUE');
        this.appendDummyInput('PERCENTAGE_RULE')
            .appendField(localize('In last'))
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'PERCENTAGE_LOOKBACK')
            .appendField(localize('ticks'))
            .appendField(
                new window.Blockly.FieldDropdown(PERCENTAGE_RANK_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'PERCENTAGE_RANK'
            )
            .appendField(
                new window.Blockly.FieldDropdown(PERCENTAGE_TEST_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'PERCENTAGE_TEST'
            );
        this.appendDummyInput('PERCENTAGE_SCOPE')
            .appendField(localize('Match'))
            .appendField(new window.Blockly.FieldDropdown(PERCENTAGE_SCOPE_OPTIONS), 'PERCENTAGE_SCOPE');
        this.appendDummyInput('PERCENTAGE_VALUE')
            .appendField(localize('X'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'PERCENTAGE_VALUE_NUMBER');
        this.appendDummyInput('PERCENTAGE_TARGET_MODE')
            .appendField(localize('X source'))
            .appendField(
                new window.Blockly.FieldDropdown(PERCENTAGE_TARGET_MODE_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'PERCENTAGE_TARGET_MODE_VALUE'
            );
        this.appendDummyInput('PERCENTAGE_TARGET_RANK')
            .appendField(localize('X ranked digit'))
            .appendField(new window.Blockly.FieldDropdown(PERCENTAGE_RANK_OPTIONS), 'PERCENTAGE_TARGET_RANK_VALUE');
        this.appendDummyInput('PERCENTAGE_GROUP')
            .appendField(localize('Digit group'))
            .appendField(new window.Blockly.FieldTextInput('0,1,2,3,4'), 'PERCENTAGE_GROUP_VALUE');
        this.appendDummyInput('CANDLE_REFERENCE_RULE').appendField(
            new window.Blockly.FieldDropdown(CANDLE_REFERENCE_OPTIONS, value => {
                window.setTimeout(() => this.updateVisibleFields(), 0);
                return value;
            }),
            'CANDLE_REFERENCE'
        );
        this.appendDummyInput('CANDLE_CLOSED_COUNT')
            .appendField(localize('LAST'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 500, 1), 'CANDLE_COUNT')
            .appendField(new window.Blockly.FieldDropdown(COUNT_MODE_OPTIONS), 'CANDLE_COUNT_MODE')
            .appendField(localize('closed candles'));
        this.appendDummyInput('CANDLE_RULE')
            .appendField(localize('on'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 9999, 1), 'CANDLE_TIMEFRAME')
            .appendField(new window.Blockly.FieldDropdown(TIMEFRAME_UNIT_OPTIONS), 'CANDLE_TIMEFRAME_UNIT')
            .appendField(localize('direction'))
            .appendField(new window.Blockly.FieldDropdown(CANDLE_DIRECTION_OPTIONS), 'CANDLE_DIRECTION');
        this.appendDummyInput('INDICATOR_RULE')
            .appendField(
                new window.Blockly.FieldDropdown(INDICATOR_OPERAND_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'INDICATOR_LEFT'
            )
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('is above'), 'above'],
                    [localize('is below'), 'below'],
                ]),
                'INDICATOR_COMPARISON'
            )
            .appendField(
                new window.Blockly.FieldDropdown(INDICATOR_OPERAND_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'INDICATOR_RIGHT'
            );
        this.appendDummyInput('INDICATOR_TIMEFRAME')
            .appendField(localize('on'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 9999, 1), 'INDICATOR_TIMEFRAME_VALUE')
            .appendField(new window.Blockly.FieldDropdown(TIMEFRAME_UNIT_OPTIONS), 'INDICATOR_TIMEFRAME_UNIT')
            .appendField(localize('using price'))
            .appendField(new window.Blockly.FieldDropdown(APPLIED_PRICE_OPTIONS), 'INDICATOR_PRICE_APPLIED');
        this.appendDummyInput('BOLLINGER_SETTINGS')
            .appendField(localize('Bollinger period'))
            .appendField(new window.Blockly.FieldNumber(20, 2, 500, 1), 'BOLLINGER_PERIOD')
            .appendField(localize('deviation'))
            .appendField(new window.Blockly.FieldNumber(2, 0.001, 100, 0.001), 'BOLLINGER_DEVIATION')
            .appendField(localize('shift'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 500, 1), 'BOLLINGER_SHIFT')
            .appendField(localize('applied to'))
            .appendField(new window.Blockly.FieldDropdown(APPLIED_PRICE_OPTIONS), 'BOLLINGER_APPLIED_PRICE');
        this.appendDummyInput('MOVING_AVERAGE_SETTINGS')
            .appendField(localize('Moving average period'))
            .appendField(new window.Blockly.FieldNumber(50, 2, 500, 1), 'MOVING_AVERAGE_PERIOD')
            .appendField(localize('shift'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 500, 1), 'MOVING_AVERAGE_SHIFT')
            .appendField(new window.Blockly.FieldDropdown(MOVING_AVERAGE_METHOD_OPTIONS), 'MOVING_AVERAGE_METHOD')
            .appendField(localize('applied to'))
            .appendField(new window.Blockly.FieldDropdown(APPLIED_PRICE_OPTIONS), 'MOVING_AVERAGE_APPLIED_PRICE');
        this.appendDummyInput('CONFIRMATION')
            .appendField(localize('Then'))
            .appendField(
                new window.Blockly.FieldDropdown(CONFIRMATION_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(undefined, undefined, value), 0);
                    return value;
                }),
                'CONFIRMATION_MODE'
            );
        this.appendDummyInput('BREAKOUT_RULE')
            .appendField(localize('Breakout lands on'))
            .appendField(
                new window.Blockly.FieldDropdown(LANDING_DIRECTION_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'BREAKOUT_LANDING'
            )
            .appendField(localize('within'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 20000, 1), 'BREAKOUT_TIMEOUT')
            .appendField(localize('ticks'));
        this.appendDummyInput('BREAKOUT_VALUE')
            .appendField(localize('Breakout landing X'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'BREAKOUT_LANDING_VALUE');
        this.appendDummyInput('BREAKOUT_GROUP')
            .appendField(localize('Breakout landing group'))
            .appendField(new window.Blockly.FieldTextInput('0,1,2,3,4'), 'BREAKOUT_LANDING_GROUP');
        this.appendDummyInput('BREAKOUT_RANK')
            .appendField(localize('Breakout landing rank'))
            .appendField(new window.Blockly.FieldDropdown(PERCENTAGE_RANK_OPTIONS), 'BREAKOUT_LANDING_RANK')
            .appendField(localize('from last'))
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'BREAKOUT_LANDING_LOOKBACK')
            .appendField(localize('ticks'));
        this.appendDummyInput('REAPPEARANCE_RULE')
            .appendField(localize('Reappearance lands on'))
            .appendField(
                new window.Blockly.FieldDropdown(LANDING_DIRECTION_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'REAPPEARANCE_LANDING'
            )
            .appendField(localize('within'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 20000, 1), 'REAPPEARANCE_TIMEOUT')
            .appendField(localize('ticks'));
        this.appendDummyInput('REAPPEARANCE_VALUE')
            .appendField(localize('Reappearance landing X'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'REAPPEARANCE_LANDING_VALUE');
        this.appendDummyInput('REAPPEARANCE_GROUP')
            .appendField(localize('Reappearance landing group'))
            .appendField(new window.Blockly.FieldTextInput('0,1,2,3,4'), 'REAPPEARANCE_LANDING_GROUP');
        this.appendDummyInput('REAPPEARANCE_RANK')
            .appendField(localize('Reappearance landing rank'))
            .appendField(new window.Blockly.FieldDropdown(PERCENTAGE_RANK_OPTIONS), 'REAPPEARANCE_LANDING_RANK')
            .appendField(localize('from last'))
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'REAPPEARANCE_LANDING_LOOKBACK')
            .appendField(localize('ticks'));
        this.appendDummyInput('SECOND_BREAKOUT_RULE')
            .appendField(localize('Second breakout lands on'))
            .appendField(
                new window.Blockly.FieldDropdown(LANDING_DIRECTION_OPTIONS, value => {
                    window.setTimeout(() => this.updateVisibleFields(), 0);
                    return value;
                }),
                'SECOND_BREAKOUT_LANDING'
            )
            .appendField(localize('within'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 20000, 1), 'SECOND_BREAKOUT_TIMEOUT')
            .appendField(localize('ticks'));
        this.appendDummyInput('SECOND_BREAKOUT_VALUE')
            .appendField(localize('Second breakout landing X'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'SECOND_BREAKOUT_LANDING_VALUE');
        this.appendDummyInput('SECOND_BREAKOUT_GROUP')
            .appendField(localize('Second breakout landing group'))
            .appendField(new window.Blockly.FieldTextInput('0,1,2,3,4'), 'SECOND_BREAKOUT_LANDING_GROUP');
        this.appendDummyInput('SECOND_BREAKOUT_RANK')
            .appendField(localize('Second breakout landing rank'))
            .appendField(new window.Blockly.FieldDropdown(PERCENTAGE_RANK_OPTIONS), 'SECOND_BREAKOUT_LANDING_RANK')
            .appendField(localize('from last'))
            .appendField(new window.Blockly.FieldNumber(1000, 10, 20000, 1), 'SECOND_BREAKOUT_LANDING_LOOKBACK')
            .appendField(localize('ticks'));
        this.appendDummyInput('CUSTOM_ROUTE')
            .appendField(localize('When confirmed'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Continue to next block'), 'next'],
                    [localize('Execute trade actions'), 'execute'],
                    [localize('Reset this path'), 'reset'],
                ]),
                'CONFIRMED_ROUTE'
            )
            .appendField(localize('when expired'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Reset this path'), 'reset'],
                    [localize('Continue to next block'), 'next'],
                ]),
                'EXPIRED_ROUTE'
            );
        this.setPreviousStatement(true, CONDITION_CHECK);
        this.setNextStatement(true, CONDITION_CHECK);
        this.setInputsInline(false);
        this.setColour(180);
        this.setFieldValue('bollinger_upper', 'INDICATOR_RIGHT');
        this.updateVisibleFields();
    },
    updateVisibleFields(sourceValue, digitOperatorValue, confirmationValue) {
        const source = sourceValue || this.getFieldValue('SOURCE') || 'moves';
        const digitOperator = digitOperatorValue || this.getFieldValue('DIGIT_OPERATOR') || 'even';
        const confirmation = confirmationValue || this.getFieldValue('CONFIRMATION_MODE') || 'none';
        const breakoutLanding = this.getFieldValue('BREAKOUT_LANDING') || 'any';
        const reappearanceLanding = this.getFieldValue('REAPPEARANCE_LANDING') || 'any';
        const secondBreakoutLanding = this.getFieldValue('SECOND_BREAKOUT_LANDING') || 'any';
        const parentPath = this.getSurroundParent?.();
        this.getInput('MOVEMENT_RULE')?.setVisible(source === 'moves');
        this.getInput('DIGIT_RULE')?.setVisible(source === 'digits');
        this.getInput('DIGIT_VALUE')?.setVisible(
            source === 'digits' &&
                [
                    'over',
                    'under',
                    'equal',
                    'match',
                    'differs',
                    'above_barrier',
                    'below_barrier',
                    'less_or_equal',
                    'greater_or_equal',
                    'range',
                ].includes(digitOperator)
        );
        this.getInput('DIGIT_RANGE')?.setVisible(source === 'digits' && digitOperator === 'range');
        this.getInput('DIGIT_GROUP')?.setVisible(source === 'digits' && digitOperator === 'within_group');
        this.getInput('PERCENTAGE_RULE')?.setVisible(source === 'percentage');
        const percentageTest = this.getFieldValue('PERCENTAGE_TEST') || 'even';
        const percentageTargetMode = this.getFieldValue('PERCENTAGE_TARGET_MODE_VALUE') || 'fixed';
        const percentageUsesTarget = ['exact', 'differs', 'exact_even', 'exact_odd'].includes(percentageTest);
        const percentageUsesFixedValue =
            ['above', 'below'].includes(percentageTest) || (percentageUsesTarget && percentageTargetMode === 'fixed');
        this.getInput('PERCENTAGE_SCOPE')?.setVisible(
            source === 'percentage' && rankIsGroup(this.getFieldValue('PERCENTAGE_RANK'))
        );
        this.getInput('PERCENTAGE_VALUE')?.setVisible(source === 'percentage' && percentageUsesFixedValue);
        this.getInput('PERCENTAGE_TARGET_MODE')?.setVisible(source === 'percentage' && percentageUsesTarget);
        this.getInput('PERCENTAGE_TARGET_RANK')?.setVisible(
            source === 'percentage' && percentageUsesTarget && percentageTargetMode === 'ranked'
        );
        this.getInput('PERCENTAGE_GROUP')?.setVisible(source === 'percentage' && percentageTest === 'within_group');
        this.getInput('CANDLE_REFERENCE_RULE')?.setVisible(source === 'candles');
        this.getInput('CANDLE_RULE')?.setVisible(source === 'candles');
        this.getInput('CANDLE_CLOSED_COUNT')?.setVisible(
            source === 'candles' && (this.getFieldValue('CANDLE_REFERENCE') || 'last') === 'last'
        );
        const indicatorLeft = this.getFieldValue('INDICATOR_LEFT') || 'price';
        const indicatorRight = this.getFieldValue('INDICATOR_RIGHT') || 'bollinger_upper';
        const indicatorOperands = [indicatorLeft, indicatorRight];
        this.getInput('INDICATOR_RULE')?.setVisible(source === 'indicator');
        this.getInput('INDICATOR_TIMEFRAME')?.setVisible(source === 'indicator');
        this.getInput('BOLLINGER_SETTINGS')?.setVisible(
            source === 'indicator' && indicatorOperands.some(value => String(value).startsWith('bollinger_'))
        );
        this.getInput('MOVING_AVERAGE_SETTINGS')?.setVisible(
            source === 'indicator' && indicatorOperands.includes('moving_average')
        );
        const usesBreakout = confirmation !== 'none' && confirmation !== 'reappearance';
        this.getInput('BREAKOUT_RULE')?.setVisible(usesBreakout);
        this.getInput('BREAKOUT_VALUE')?.setVisible(usesBreakout && landingRequiresValue(breakoutLanding));
        this.getInput('BREAKOUT_GROUP')?.setVisible(usesBreakout && breakoutLanding === 'within_group');
        this.getInput('BREAKOUT_RANK')?.setVisible(usesBreakout && breakoutLanding === 'ranked');
        const usesReappearance = [
            'reappearance',
            'breakout_reappearance',
            'digit_breakout_reappearance',
            'breakout_reappearance_second_breakout',
        ].includes(confirmation);
        this.getInput('REAPPEARANCE_RULE')?.setVisible(usesReappearance);
        this.getInput('REAPPEARANCE_VALUE')?.setVisible(usesReappearance && landingRequiresValue(reappearanceLanding));
        this.getInput('REAPPEARANCE_GROUP')?.setVisible(usesReappearance && reappearanceLanding === 'within_group');
        this.getInput('REAPPEARANCE_RANK')?.setVisible(usesReappearance && reappearanceLanding === 'ranked');
        const usesSecondBreakout = confirmation === 'breakout_reappearance_second_breakout';
        this.getInput('SECOND_BREAKOUT_RULE')?.setVisible(usesSecondBreakout);
        this.getInput('SECOND_BREAKOUT_VALUE')?.setVisible(
            usesSecondBreakout && landingRequiresValue(secondBreakoutLanding)
        );
        this.getInput('SECOND_BREAKOUT_GROUP')?.setVisible(
            usesSecondBreakout && secondBreakoutLanding === 'within_group'
        );
        this.getInput('SECOND_BREAKOUT_RANK')?.setVisible(usesSecondBreakout && secondBreakoutLanding === 'ranked');
        this.getInput('CUSTOM_ROUTE')?.setVisible(parentPath?.getFieldValue?.('CHAIN_MODE') === 'custom');
        if (this.rendered) this.render();
    },
    onchange(event) {
        if (event?.type === window.Blockly.Events.BLOCK_CHANGE && event.blockId === this.id) {
            this.updateVisibleFields();
        }
        if (!this.workspace?.isDragging?.()) refreshStrategyLabels(this);
    },
};

window.Blockly.Blocks.default_bot_strategy_action = {
    init() {
        this.appendDummyInput('HEADER')
            .appendField(localize('THEN execute'), 'ACTION_PREFIX')
            .appendField(localize('Trade Action 1'), 'ACTION_BADGE')
            .appendField(
                new window.Blockly.FieldDropdown(contractOptions(), value => {
                    window.setTimeout(() => this.updateVisibleFields(value), 0);
                    return value;
                }),
                'CONTRACT'
            )
            .appendField(createManageField(this), 'MANAGE')
            .appendField(
                new window.Blockly.FieldImage(plusIconDark, 24, 24, '+', () => appendSibling(this)),
                'ADD_ACTION'
            );
        this.appendDummyInput('PREDICTION')
            .appendField(localize('Prediction X'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'PREDICTION_VALUE');
        this.appendDummyInput('CHAIN_TRIGGER')
            .appendField(localize('Activate after action #'))
            .appendField(new window.Blockly.FieldNumber(1, 1, 9999, 1), 'ACTIVATE_AFTER_ACTION')
            .appendField(localize('has'))
            .appendField(new window.Blockly.FieldDropdown(ACTION_RESULT_OPTIONS), 'ACTIVATE_ON_RESULT')
            .appendField(new window.Blockly.FieldNumber(1, 1, 1000, 1), 'ACTIVATE_ON_COUNT')
            .appendField(localize('time(s)'))
            .appendField(new window.Blockly.FieldDropdown(ACTION_EXECUTION_OPTIONS), 'ACTION_EXECUTION_MODE');
        this.appendDummyInput('WIN_ROUTE')
            .appendField(localize('After win'))
            .appendField(
                new window.Blockly.FieldDropdown(ACTION_ROUTE_OPTIONS, value => {
                    window.setTimeout(() => this.updateChainFields(undefined, undefined, value), 0);
                    return value;
                }),
                'ON_WIN_ROUTE'
            )
            .appendField(localize('#'), 'ON_WIN_TARGET_LABEL')
            .appendField(new window.Blockly.FieldNumber(1, 1, 9999, 1), 'ON_WIN_TARGET');
        this.appendDummyInput('LOSS_ROUTE')
            .appendField(localize('After loss'))
            .appendField(
                new window.Blockly.FieldDropdown(ACTION_ROUTE_OPTIONS, value => {
                    window.setTimeout(() => this.updateChainFields(undefined, undefined, undefined, value), 0);
                    return value;
                }),
                'ON_LOSS_ROUTE'
            )
            .appendField(localize('#'), 'ON_LOSS_TARGET_LABEL')
            .appendField(new window.Blockly.FieldNumber(1, 1, 9999, 1), 'ON_LOSS_TARGET');
        this.appendDummyInput('DURATION_NOTE').appendField(localize('Use the Trade Options duration above'));
        this.setPreviousStatement(true, ACTION_CHECK);
        this.setNextStatement(true, ACTION_CHECK);
        this.setInputsInline(false);
        this.setColour(185);
        this.updateVisibleFields();
    },
    updateVisibleFields(contractValue) {
        const contract = contractValue || this.getFieldValue('CONTRACT') || 'CALL';
        this.getInput('PREDICTION')?.setVisible(predictionContracts.has(contract));
        this.updateChainFields();
        if (this.rendered) this.render();
    },
    updateChainFields(actionIndex, actionCount, winRouteValue, lossRouteValue) {
        const parentPath = findStrategyPath(this);
        let current = parentPath?.getInputTargetBlock?.('ACTIONS');
        let resolvedIndex = 0;
        let resolvedCount = 0;
        while (current) {
            if (current === this) resolvedIndex = resolvedCount;
            resolvedCount += 1;
            current = current.getNextBlock();
        }
        const index = Number.isInteger(actionIndex) ? actionIndex : resolvedIndex;
        const count = Number.isInteger(actionCount) ? actionCount : resolvedCount;
        const chained = index > 0;
        setBlockFieldValue(this, 'ACTION_PREFIX', chained ? localize('NEXT execute') : localize('THEN execute'));
        setBlockFieldValue(this, 'ACTION_BADGE', localize('Trade Action {{number}}', { number: index + 1 }));
        const winRoute = winRouteValue || this.getFieldValue('ON_WIN_ROUTE') || 'primary';
        const lossRoute = lossRouteValue || this.getFieldValue('ON_LOSS_ROUTE') || 'primary';
        this.getInput('CHAIN_TRIGGER')?.setVisible(chained);
        this.getInput('WIN_ROUTE')?.setVisible(chained);
        this.getInput('LOSS_ROUTE')?.setVisible(chained);
        this.getField('ON_WIN_TARGET_LABEL')?.setVisible(chained && winRoute === 'goto');
        this.getField('ON_WIN_TARGET')?.setVisible(chained && winRoute === 'goto');
        this.getField('ON_LOSS_TARGET_LABEL')?.setVisible(chained && lossRoute === 'goto');
        this.getField('ON_LOSS_TARGET')?.setVisible(chained && lossRoute === 'goto');
        if (chained) {
            // Only earlier actions are referenceable (the engine clamps any
            // forward/self reference to the previous action), so the field is
            // capped at the previous action's number. The default stays the
            // previous action in series for newly added actions. Win/loss goto
            // targets may still point at any action, so they keep the full
            // 1..count range.
            const maximum = Math.max(1, count);
            const previous = Math.max(1, index);
            const activationTarget = clampActionNumber(
                this.getFieldValue('ACTIVATE_AFTER_ACTION'),
                previous,
                previous
            );
            if (Number(this.getFieldValue('ACTIVATE_AFTER_ACTION')) !== activationTarget) {
                this.setFieldValue(String(activationTarget), 'ACTIVATE_AFTER_ACTION');
            }
            if (winRoute === 'goto') {
                const winTarget = clampActionNumber(this.getFieldValue('ON_WIN_TARGET'), maximum);
                if (Number(this.getFieldValue('ON_WIN_TARGET')) !== winTarget) {
                    this.setFieldValue(String(winTarget), 'ON_WIN_TARGET');
                }
            }
            if (lossRoute === 'goto') {
                const lossTarget = clampActionNumber(this.getFieldValue('ON_LOSS_TARGET'), maximum);
                if (Number(this.getFieldValue('ON_LOSS_TARGET')) !== lossTarget) {
                    this.setFieldValue(String(lossTarget), 'ON_LOSS_TARGET');
                }
            }
        }
        if (this.rendered) this.render();
    },
    onchange() {
        if (!this.workspace?.isDragging?.()) {
            refreshStrategyLabels(this);
            this.updateVisibleFields();
        }
    },
};

const serializeCondition = block => ({
    id: block.id,
    source: block.getFieldValue('SOURCE') || 'moves',
    lookback: Math.max(1, Math.floor(Number(block.getFieldValue('LOOKBACK')) || 2)),
    countMode: block.getFieldValue('COUNT_MODE') || 'exact',
    movement: block.getFieldValue('MOVEMENT') || 'rise',
    digitLookback: Math.max(1, Math.floor(Number(block.getFieldValue('DIGIT_LOOKBACK')) || 2)),
    digitCountMode: block.getFieldValue('DIGIT_COUNT_MODE') || 'exact',
    digitOperator: block.getFieldValue('DIGIT_OPERATOR') || 'even',
    digitValue: Math.max(0, Math.min(9, Number(block.getFieldValue('DIGIT_VALUE_NUMBER')) || 0)),
    digitValueMax: Math.max(0, Math.min(9, Number(block.getFieldValue('DIGIT_VALUE_MAX')) || 9)),
    digitGroup: block.getFieldValue('DIGIT_GROUP_VALUE') || '0,1,2,3,4',
    percentageLookback: Math.max(
        10,
        Math.min(20000, Math.floor(Number(block.getFieldValue('PERCENTAGE_LOOKBACK')) || 1000))
    ),
    percentageRank: block.getFieldValue('PERCENTAGE_RANK') || 'most_1',
    percentageTest: block.getFieldValue('PERCENTAGE_TEST') || 'even',
    percentageScope: block.getFieldValue('PERCENTAGE_SCOPE') || 'any',
    percentageValue: Math.max(0, Math.min(9, Number(block.getFieldValue('PERCENTAGE_VALUE_NUMBER')) || 0)),
    percentageTargetMode: block.getFieldValue('PERCENTAGE_TARGET_MODE_VALUE') || 'fixed',
    percentageTargetRank: block.getFieldValue('PERCENTAGE_TARGET_RANK_VALUE') || 'most_1',
    percentageGroup: block.getFieldValue('PERCENTAGE_GROUP_VALUE') || '0,1,2,3,4',
    candleReference: block.getFieldValue('CANDLE_REFERENCE') || 'last',
    candleCount: Math.max(1, Math.min(500, Math.floor(Number(block.getFieldValue('CANDLE_COUNT')) || 1))),
    candleCountMode: block.getFieldValue('CANDLE_COUNT_MODE') || 'exact',
    candleTimeframe: Math.max(1, Math.floor(Number(block.getFieldValue('CANDLE_TIMEFRAME')) || 1)),
    candleTimeframeUnit: block.getFieldValue('CANDLE_TIMEFRAME_UNIT') || 'm',
    candleDirection: block.getFieldValue('CANDLE_DIRECTION') || 'bullish',
    indicatorLeft: block.getFieldValue('INDICATOR_LEFT') || 'price',
    indicatorComparison: block.getFieldValue('INDICATOR_COMPARISON') || 'above',
    indicatorRight: block.getFieldValue('INDICATOR_RIGHT') || 'bollinger_upper',
    indicatorTimeframe: Math.max(1, Math.floor(Number(block.getFieldValue('INDICATOR_TIMEFRAME_VALUE')) || 1)),
    indicatorTimeframeUnit: block.getFieldValue('INDICATOR_TIMEFRAME_UNIT') || 'm',
    indicatorPriceApplied: block.getFieldValue('INDICATOR_PRICE_APPLIED') || 'close',
    bollingerPeriod: Math.max(2, Math.min(500, Math.floor(Number(block.getFieldValue('BOLLINGER_PERIOD')) || 20))),
    bollingerDeviation: Math.max(0.001, Math.min(100, Number(block.getFieldValue('BOLLINGER_DEVIATION')) || 2)),
    bollingerShift: Math.max(0, Math.min(500, Math.floor(Number(block.getFieldValue('BOLLINGER_SHIFT')) || 0))),
    bollingerAppliedPrice: block.getFieldValue('BOLLINGER_APPLIED_PRICE') || 'close',
    movingAveragePeriod: Math.max(
        2,
        Math.min(500, Math.floor(Number(block.getFieldValue('MOVING_AVERAGE_PERIOD')) || 50))
    ),
    movingAverageShift: Math.max(
        0,
        Math.min(500, Math.floor(Number(block.getFieldValue('MOVING_AVERAGE_SHIFT')) || 0))
    ),
    movingAverageMethod: block.getFieldValue('MOVING_AVERAGE_METHOD') || 'simple',
    movingAverageAppliedPrice: block.getFieldValue('MOVING_AVERAGE_APPLIED_PRICE') || 'close',
    confirmation: {
        mode: block.getFieldValue('CONFIRMATION_MODE') || 'none',
        breakoutLanding: block.getFieldValue('BREAKOUT_LANDING') || 'any',
        breakoutLandingValue: Math.max(0, Math.min(9, Number(block.getFieldValue('BREAKOUT_LANDING_VALUE')) || 0)),
        breakoutLandingGroup: block.getFieldValue('BREAKOUT_LANDING_GROUP') || '0,1,2,3,4',
        breakoutLandingRank: block.getFieldValue('BREAKOUT_LANDING_RANK') || 'most_1',
        breakoutLandingLookback: Math.max(
            10,
            Math.min(20000, Math.floor(Number(block.getFieldValue('BREAKOUT_LANDING_LOOKBACK')) || 1000))
        ),
        breakoutTimeout: Math.max(1, Math.floor(Number(block.getFieldValue('BREAKOUT_TIMEOUT')) || 1)),
        reappearanceLanding: block.getFieldValue('REAPPEARANCE_LANDING') || 'any',
        reappearanceLandingValue: Math.max(
            0,
            Math.min(9, Number(block.getFieldValue('REAPPEARANCE_LANDING_VALUE')) || 0)
        ),
        reappearanceLandingGroup: block.getFieldValue('REAPPEARANCE_LANDING_GROUP') || '0,1,2,3,4',
        reappearanceLandingRank: block.getFieldValue('REAPPEARANCE_LANDING_RANK') || 'most_1',
        reappearanceLandingLookback: Math.max(
            10,
            Math.min(20000, Math.floor(Number(block.getFieldValue('REAPPEARANCE_LANDING_LOOKBACK')) || 1000))
        ),
        reappearanceTimeout: Math.max(1, Math.floor(Number(block.getFieldValue('REAPPEARANCE_TIMEOUT')) || 1)),
        secondBreakoutLanding: block.getFieldValue('SECOND_BREAKOUT_LANDING') || 'any',
        secondBreakoutLandingValue: Math.max(
            0,
            Math.min(9, Number(block.getFieldValue('SECOND_BREAKOUT_LANDING_VALUE')) || 0)
        ),
        secondBreakoutLandingGroup: block.getFieldValue('SECOND_BREAKOUT_LANDING_GROUP') || '0,1,2,3,4',
        secondBreakoutLandingRank: block.getFieldValue('SECOND_BREAKOUT_LANDING_RANK') || 'most_1',
        secondBreakoutLandingLookback: Math.max(
            10,
            Math.min(20000, Math.floor(Number(block.getFieldValue('SECOND_BREAKOUT_LANDING_LOOKBACK')) || 1000))
        ),
        secondBreakoutTimeout: Math.max(1, Math.floor(Number(block.getFieldValue('SECOND_BREAKOUT_TIMEOUT')) || 1)),
    },
    routes: {
        confirmed: block.getFieldValue('CONFIRMED_ROUTE') || 'next',
        expired: block.getFieldValue('EXPIRED_ROUTE') || 'reset',
    },
});

const serializeActionRoute = (mode, target, actionCount) =>
    mode === 'goto'
        ? { goto: clampActionNumber(target, actionCount) - 1 }
        : mode === 'stay'
          ? 'stay'
          : 'primary';

const serializeAction = (block, index, actionCount) => ({
    id: block.id,
    contract: block.getFieldValue('CONTRACT') || 'CALL',
    prediction: Math.max(0, Math.min(9, Number(block.getFieldValue('PREDICTION_VALUE')) || 0)),
    activateAfterAction:
        index > 0 ? clampActionNumber(block.getFieldValue('ACTIVATE_AFTER_ACTION'), actionCount) - 1 : 0,
    activateOnResult: block.getFieldValue('ACTIVATE_ON_RESULT') || 'loss',
    activateOnCount: Math.max(1, Math.floor(Number(block.getFieldValue('ACTIVATE_ON_COUNT')) || 1)),
    executionMode: block.getFieldValue('ACTION_EXECUTION_MODE') || 'immediate',
    onWinRoute: serializeActionRoute(
        block.getFieldValue('ON_WIN_ROUTE'),
        block.getFieldValue('ON_WIN_TARGET'),
        actionCount
    ),
    onLossRoute: serializeActionRoute(
        block.getFieldValue('ON_LOSS_ROUTE'),
        block.getFieldValue('ON_LOSS_TARGET'),
        actionCount
    ),
});

export const serializeStrategyPaths = (parentBlock, inputName) => {
    const paths = [];
    let pathBlock = parentBlock.getInputTargetBlock(inputName);
    while (pathBlock) {
        const conditions = [];
        let conditionBlock = pathBlock.getInputTargetBlock('CONDITIONS');
        while (conditionBlock) {
            conditions.push(serializeCondition(conditionBlock));
            conditionBlock = conditionBlock.getNextBlock();
        }
        const actionBlocks = getPathActions(pathBlock);
        const actions = actionBlocks.map((actionBlock, index) =>
            serializeAction(actionBlock, index, actionBlocks.length)
        );
        paths.push({
            id: pathBlock.id,
            chainMode: pathBlock.getFieldValue('CHAIN_MODE') || 'sequential',
            conditions,
            actions,
        });
        pathBlock = pathBlock.getNextBlock();
    }
    return paths;
};

export const ensureDefaultStrategyTree = (parentBlock, inputName, advanced = false) => {
    const input = parentBlock.getInput(inputName);
    if (!input?.connection || input.connection.targetBlock()) return;
    const path = parentBlock.workspace.newBlock('default_bot_strategy_path');
    const condition = parentBlock.workspace.newBlock('default_bot_strategy_condition');
    const action = parentBlock.workspace.newBlock('default_bot_strategy_action');
    path.initSvg();
    condition.initSvg();
    action.initSvg();
    condition.setFieldValue('moves', 'SOURCE');
    action.setFieldValue('CALL', 'CONTRACT');
    input.connection.connect(path.previousConnection);
    path.getInput('CONDITIONS')?.connection.connect(condition.previousConnection);
    path.getInput('ACTIONS')?.connection.connect(action.previousConnection);
    condition.updateVisibleFields();
    action.updateVisibleFields();
    path.renderEfficiently?.();
    condition.renderEfficiently?.();
    action.renderEfficiently?.();
    if (advanced) path.setFieldValue('sequential', 'CHAIN_MODE');
    refreshStrategyLabels(path);
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.default_bot_strategy_path = () => '';
window.Blockly.JavaScript.javascriptGenerator.forBlock.default_bot_strategy_condition = () => '';
window.Blockly.JavaScript.javascriptGenerator.forBlock.default_bot_strategy_action = () => '';

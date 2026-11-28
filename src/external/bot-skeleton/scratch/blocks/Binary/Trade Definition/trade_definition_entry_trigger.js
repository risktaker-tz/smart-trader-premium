import { localize } from '@deriv-com/translations';
import { modifyContextMenu } from '../../../utils';

const NORMAL_ENTRY_RANK_LOOKBACK = 1000;
const RANK_ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

const rankedDigitOptions = () => [
    ...RANK_ORDINALS.map((ordinal, index) => [localize(`${ordinal} most appearing`), `most_${index + 1}`]),
    ...RANK_ORDINALS.map((ordinal, index) => [localize(`${ordinal} least appearing`), `least_${index + 1}`]),
];

const clampInteger = (value, minimum, maximum, fallback) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(minimum, Math.min(maximum, Math.floor(parsed)));
};

export const serializeNormalEntryTrigger = block => {
    if (!block) {
        return {
            mode: 'none',
            checkEachTrade: true,
            recoverFirstBeforeRecheckingEntry: false,
            digit: 0,
            lookback: NORMAL_ENTRY_RANK_LOOKBACK,
            order: 'most',
            rank: 1,
            groupSize: 2,
            riseFallDirection: 'rise',
            riseFallCount: 2,
        };
    }

    const getField = (name, fallback) => block.getFieldValue?.(name) ?? fallback;
    const mode = String(getField('MODE', 'none'));
    const legacyOrder = getField('RANK_ORDER', 'most') === 'least' ? 'least' : 'most';
    const legacyRank = clampInteger(getField('RANK_INDEX', 1), 1, 10, 1);
    const rankTarget = String(getField('RANK_TARGET', `${legacyOrder}_${legacyRank}`));
    const rankMatch = /^(most|least)_(10|[1-9])$/.exec(rankTarget);

    return {
        mode,
        checkEachTrade: getField('CHECK_EACH_TRADE', 'TRUE') !== 'FALSE',
        recoverFirstBeforeRecheckingEntry: false,
        digit: clampInteger(getField('DIGIT', 0), 0, 9, 0),
        lookback: NORMAL_ENTRY_RANK_LOOKBACK,
        order: rankMatch?.[1] || legacyOrder,
        rank: clampInteger(rankMatch?.[2] || legacyRank, 1, 10, 1),
        groupSize: clampInteger(getField('GROUP_SIZE', 2), 2, 10, 2),
        riseFallDirection: getField('RISE_FALL_DIRECTION', 'rise') === 'fall' ? 'fall' : 'rise',
        riseFallCount: clampInteger(getField('RISE_FALL_COUNT', 2), 1, 20, 2),
    };
};

window.Blockly.Blocks.trade_definition_entry_trigger = {
    init() {
        this.appendDummyInput('MODE_ROW')
            .appendField(localize('Entry trigger'))
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('None'), 'none'],
                        [localize('Manual digit'), 'last_digit_equals'],
                        [localize('Ranked digit'), 'distribution_rank'],
                        [localize('Rise / Fall tick streak'), 'rise_fall_streak'],
                        [localize('Ranked digit group'), 'ranked_group'],
                    ],
                    value => {
                        window.setTimeout(() => this.updateVisibleFields(value), 0);
                        return value;
                    }
                ),
                'MODE'
            );

        this.appendDummyInput('MANUAL_ROW')
            .appendField(localize('Trigger when last digit is'))
            .appendField(new window.Blockly.FieldNumber(0, 0, 9, 1), 'DIGIT');

        const rankTargetField = new window.Blockly.FieldDropdown(rankedDigitOptions(), value => {
            window.setTimeout(() => {
                if (this.isMigratingLegacyRank_) return;
                const match = /^(most|least)_(10|[1-9])$/.exec(String(value));
                if (!match) return;
                this.isMigratingLegacyRank_ = true;
                this.getField('RANK_ORDER')?.setValue(match[1]);
                this.getField('RANK_INDEX')?.setValue(match[2]);
                this.isMigratingLegacyRank_ = false;
            }, 0);
            return value;
        });
        this.appendDummyInput('RANK_ROW')
            .appendField(localize('Trigger when last digit is'))
            .appendField(rankTargetField, 'RANK_TARGET')
            .appendField(localize('in the latest 1000 ticks'));

        const migrateLegacyRank = () => {
            if (this.isMigratingLegacyRank_) return;
            this.isMigratingLegacyRank_ = true;
            const order = this.getFieldValue('RANK_ORDER') === 'least' ? 'least' : 'most';
            const rank = clampInteger(this.getFieldValue('RANK_INDEX'), 1, 10, 1);
            this.getField('RANK_TARGET')?.setValue(`${order}_${rank}`);
            this.isMigratingLegacyRank_ = false;
        };
        this.appendDummyInput('LEGACY_RANK_ROW')
            .appendField(new window.Blockly.FieldNumber(1000, 1, 20000, 1), 'RANK_LOOKBACK')
            .appendField(
                new window.Blockly.FieldDropdown(
                    [
                        [localize('Most'), 'most'],
                        [localize('Least'), 'least'],
                    ],
                    value => {
                        window.setTimeout(migrateLegacyRank, 0);
                        return value;
                    }
                ),
                'RANK_ORDER'
            )
            .appendField(
                new window.Blockly.FieldNumber(1, 1, 10, 1, value => {
                    window.setTimeout(migrateLegacyRank, 0);
                    return value;
                }),
                'RANK_INDEX'
            )
            .setVisible(false);

        this.appendDummyInput('RISE_FALL_ROW')
            .appendField(localize('Trigger after'))
            .appendField(new window.Blockly.FieldNumber(2, 1, 20, 1), 'RISE_FALL_COUNT')
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('rise ticks'), 'rise'],
                    [localize('fall ticks'), 'fall'],
                ]),
                'RISE_FALL_DIRECTION'
            );

        this.appendDummyInput('GROUP_ROW')
            .appendField(localize('Use last'))
            .appendField(new window.Blockly.FieldNumber(1000, 1, 20000, 1), 'GROUP_LOOKBACK')
            .appendField(localize('ticks'))
            .appendField(
                new window.Blockly.FieldDropdown([
                    [localize('Top'), 'top'],
                    [localize('Bottom'), 'bottom'],
                ]),
                'GROUP_ORDER'
            )
            .appendField(localize('group size'))
            .appendField(new window.Blockly.FieldNumber(2, 2, 10, 1), 'GROUP_SIZE');

        this.appendDummyInput('CHECK_EACH_ROW')
            .appendField(new window.Blockly.FieldCheckbox('TRUE'), 'CHECK_EACH_TRADE')
            .appendField(localize('Check entry trigger for each trade'));

        this.setPreviousStatement(true);
        this.setNextStatement(true);
        this.setColour(window.Blockly.Colours.Special1.colour);
        this.setTooltip(localize('Optionally gate normal trades with a live market entry trigger.'));
        this.setInputsInline(false);
        this.category = window.Blockly.Categories.Trade_Definition;
        this.updateVisibleFields('none');
    },
    updateVisibleFields(mode) {
        this.getInput('MANUAL_ROW')?.setVisible(mode === 'last_digit_equals');
        this.getInput('RANK_ROW')?.setVisible(mode === 'distribution_rank');
        this.getInput('RISE_FALL_ROW')?.setVisible(mode === 'rise_fall_streak');
        this.getInput('GROUP_ROW')?.setVisible(mode === 'ranked_group');
        this.getInput('CHECK_EACH_ROW')?.setVisible(mode !== 'none');
        if (this.rendered) this.render();
    },
    onchange(event) {
        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids?.includes(this.id)) {
            this.updateVisibleFields(this.getFieldValue('MODE') || 'none');
        }
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_entry_trigger = () => '';

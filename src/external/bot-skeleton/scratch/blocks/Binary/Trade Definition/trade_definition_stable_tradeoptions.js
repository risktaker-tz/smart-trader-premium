import { getCurrencyDisplayCode } from '@/components/shared';
import { localize } from '@deriv-com/translations';
import { DURATIONS } from '../../../../../../components/shared/utils/common-data';
import { config } from '../../../../constants/config';
import ApiHelpers from '../../../../services/api/api-helpers';
import { excludeOptionFromContextMenu, modifyContextMenu, runIrreversibleEvents, setCurrency } from '../../../utils';

const stableDurationOptions = () => DURATIONS.map(duration => [localize(duration.display), duration.unit]);

window.Blockly.Blocks.trade_definition_stable_tradeoptions = {
    durations: DURATIONS,
    init() {
        this.jsonInit(this.definition());
        this.setInputsInline(true);
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('Stable duration: {{ duration_unit }} {{ duration_value }}', {
                duration_unit: '%1',
                duration_value: '%2',
            }),
            message1: `${localize('Stable stake')}: %1 %2 %3`,
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'DURATIONTYPE_LIST',
                    options: stableDurationOptions(),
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
            tooltip: localize('Define duration and stake without automatic market-change resets.'),
            category: window.Blockly.Categories.Advanced_Market,
        };
    },
    meta() {
        return {
            display_name: localize('Stable trade options'),
            description: localize(
                'Define duration and stake that stay fixed when the market, refresh, or trade type changes.'
            ),
            key_words: localize('stable, trade options, duration, stake, seconds, ticks'),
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

        const market_block = trade_definition_block?.getChildByType('trade_definition_market');
        const trade_type_block = trade_definition_block?.getChildByType('trade_definition_tradetype');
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
            this.updateAmountLimits?.();
        }

        const is_load_event = /^dbot-load/.test(event.group);

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            this.updateDurationInput(false, false);
            this.updateBarrierInputs(!is_load_event, !is_load_event);
            this.enforceSingleBarrierType('BARRIEROFFSETTYPE_LIST', true);
            this.updatePredictionInput(!is_load_event);
            this.updateAmountLimits?.();
        } else if (event.type === window.Blockly.Events.BLOCK_CHANGE) {
            if (is_load_event) {
                if (event.name === 'TRADETYPE_LIST') {
                    this.updateDurationInput(false, false);
                    this.updateBarrierInputs(false, false);
                    this.enforceSingleBarrierType(event.name, true);
                    this.updatePredictionInput(false);
                }
            } else if (event.blockId === this.id) {
                switch (event.name) {
                    case 'DURATIONTYPE_LIST':
                        this.updateBarrierInputs(true, true);
                        this.enforceSingleBarrierType('BARRIEROFFSETTYPE_LIST', true);
                        this.updateDurationInput(false, false);
                        break;
                    case 'BARRIEROFFSETTYPE_LIST':
                    case 'SECONDBARRIEROFFSETTYPE_LIST':
                        this.updateBarrierInputs(false, true);
                        this.enforceSingleBarrierType(event.name, false);
                        break;
                    default:
                        break;
                }
            } else if (event.name === 'SYMBOL_LIST' || event.name === 'TRADETYPE_LIST') {
                this.updateDurationInput(false, false);
                this.updateBarrierInputs(true, true);
                this.enforceSingleBarrierType(event.name, true);
                this.updatePredictionInput(true);
                this.updateAmountLimits?.();
            }
        } else if (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id) {
            if (!this.selected_duration) {
                const fake_creation_event = new window.Blockly.Events.BlockCreate(this);
                fake_creation_event.recordUndo = false;
                window.Blockly.Events.fire(fake_creation_event);
            }
        }
    },
    createPredictionInput: window.Blockly.Blocks.trade_definition_tradeoptions.createPredictionInput,
    createBarrierInputs: window.Blockly.Blocks.trade_definition_tradeoptions.createBarrierInputs,
    updateAmountLimits: window.Blockly.Blocks.trade_definition_tradeoptions.updateAmountLimits,
    updateDurationInput(should_use_default_unit, should_update_value) {
        if (['accumulator', 'multiplier'].includes(this.selected_trade_type)) {
            window.Blockly.Blocks.trade_definition_tradeoptions.updateDurationInput.call(
                this,
                should_use_default_unit,
                should_update_value
            );
            return;
        }

        const { contracts_for } = ApiHelpers?.instance ?? {};
        if (!contracts_for) return;

        contracts_for
            .getDurations(this.selected_symbol, this.selected_trade_type)
            .then(durations => {
                const available_durations = durations?.length ? durations : DURATIONS;
                this.durations = available_durations;

                const duration_field_dropdown = this.getField('DURATIONTYPE_LIST');
                const duration_input = this.getInput('DURATION');
                const current_unit = duration_field_dropdown?.getValue();
                const unit_still_allowed = available_durations.some(duration => duration.unit === current_unit);
                const default_value = should_use_default_unit || !unit_still_allowed ? undefined : current_unit;

                duration_field_dropdown?.updateOptions(
                    available_durations.map(duration => [duration.display, duration.unit]),
                    { default_value }
                );

                this.selected_duration = duration_field_dropdown?.getValue();

                if (should_update_value && duration_input?.connection) {
                    const target_block = duration_input.connection.targetBlock();
                    const selected_duration = available_durations.find(
                        duration => duration.unit === this.selected_duration
                    );

                    if (target_block?.isShadow() && selected_duration) {
                        runIrreversibleEvents(() => {
                            target_block.setFieldValue(selected_duration.min, 'NUM');
                        });
                    }
                }
            })
            .catch(error => {
                this.durations = DURATIONS;
                this.getField('DURATIONTYPE_LIST')?.updateOptions(stableDurationOptions(), {
                    default_value: this.getFieldValue('DURATIONTYPE_LIST'),
                });
                console.error('Error fetching stable trade option durations:', error);
            });
    },
    updateBarrierInputs: window.Blockly.Blocks.trade_definition_tradeoptions.updateBarrierInputs,
    updatePredictionInput: window.Blockly.Blocks.trade_definition_tradeoptions.updatePredictionInput,
    enforceSingleBarrierType: window.Blockly.Blocks.trade_definition_tradeoptions.enforceSingleBarrierType,
    domToMutation: window.Blockly.Blocks.trade_definition_tradeoptions.domToMutation,
    mutationToDom: window.Blockly.Blocks.trade_definition_tradeoptions.mutationToDom,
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
                const duration = (this.durations?.length ? this.durations : DURATIONS).find(
                    d => d.unit === this.getFieldValue('DURATIONTYPE_LIST')
                );

                if (isNaN(input_number) || !duration) {
                    this.error_message = localize('Duration must be a positive number.');
                    return true;
                }

                const { min, max } = duration;
                const is_valid_duration = input_number >= min && input_number <= max;

                this.error_message =
                    min === max
                        ? localize('Duration value is not allowed. To run the bot, please enter {{min}}.', { min })
                        : localize(
                              'Duration value is not allowed. To run the bot, please enter a value between {{min}} to {{max}}.',
                              { min, max }
                          );

                return !is_valid_duration;
            },
        };
    },
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_stable_tradeoptions =
    window.Blockly.JavaScript.javascriptGenerator.forBlock.trade_definition_tradeoptions;

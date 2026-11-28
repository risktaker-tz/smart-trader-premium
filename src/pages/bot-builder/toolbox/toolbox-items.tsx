import React from 'react';
import ReactDomServer from 'react-dom/server';
import { localize } from '@deriv-com/translations';

const Arg = ({ ...props }) => {
    return React.createElement('arg', props);
};

const Block = ({ ...props }) => {
    return React.createElement('block', props);
};

const Category = ({ ...props }) => {
    return React.createElement('category', props);
};

const Example = ({ ...props }) => {
    return React.createElement('example', props);
};

const Examples = ({ ...props }) => {
    return React.createElement('examples', props);
};

const Field = ({ ...props }) => {
    return React.createElement('field', props);
};

const Mutation = ({ ...props }) => {
    return React.createElement('mutation', props);
};

const Next = ({ ...props }) => {
    return React.createElement('next', props);
};

const Shadow = ({ ...props }) => {
    return React.createElement('shadow', props);
};

const Statement = ({ ...props }) => {
    return React.createElement('statement', props);
};

const Value = ({ ...props }) => {
    return React.createElement('value', props);
};

const Xml = ({ ...props }) => {
    return React.createElement('xml', props);
};

const DigitListBlock = ({ values = [4, 5] }: { values?: number[] }) => (
    <Block type='hedge_digit_list'>
        <Mutation items={String(values.length)} />
        {values.map((value, index) => (
            <Value key={`${value}-${index}`} name={`DIGIT${index}`}>
                <Shadow type='math_number'>
                    <Field name='NUM'>{value}</Field>
                </Shadow>
            </Value>
        ))}
    </Block>
);

const HedgeContractTypeBlock = ({
    tradeType = 'callput',
    contractType = 'CALL',
}: {
    tradeType?: string;
    contractType?: string;
}) => (
    <Block type='hedge_contract_type_value'>
        <Field name='TRADE_TYPE'>{tradeType}</Field>
        <Field name='CONTRACT_TYPE'>{contractType}</Field>
    </Block>
);

const ENABLE_EXPERIMENTAL_HEDGING_TOOLBOX = false;

export const ToolboxItems = () =>
    ReactDomServer.renderToStaticMarkup(
        <Xml xmlns='http://www.w3.org/1999/xhtml' id='toolbox'>
            <Category id='trade_parameters' name={localize('Trade parameters')}>
                <Block type='trade_definition'>
                    <Statement name='TRADE_OPTIONS'>
                        <Block type='trade_definition_market' deletable='false' movable='false'>
                            <Field name='MARKET_LIST' />
                            <Field name='SUBMARKET_LIST' />
                            <Field name='SYMBOL_LIST' />
                            <Field name='MARKET_CYCLING_ENABLED'>FALSE</Field>
                            <Field name='FAST_TICK_EXECUTION_ENABLED'>FALSE</Field>
                            <Next>
                                <Block type='trade_definition_tradetype' deletable='false' movable='false'>
                                    <Field name='TRADETYPECAT_LIST' />
                                    <Field name='TRADETYPE_LIST' />
                                    <Next>
                                        <Block type='trade_definition_contracttype' deletable='false' movable='false'>
                                            <Field name='TYPE_LIST' />
                                            <Next>
                                                <Block
                                                    type='trade_definition_candleinterval'
                                                    deletable='false'
                                                    movable='false'
                                                >
                                                    <Field name='CANDLEINTERVAL_LIST'>60</Field>
                                                    <Next>
                                                        <Block
                                                            type='trade_definition_restartbuysell'
                                                            deletable='false'
                                                            movable='false'
                                                        >
                                                            <Field name='TIME_MACHINE_ENABLED'>FALSE</Field>
                                                            <Next>
                                                                <Block
                                                                    type='trade_definition_restartonerror'
                                                                    deletable='false'
                                                                    movable='false'
                                                                >
                                                                    <Field name='RESTARTONERROR'>TRUE</Field>
                                                                </Block>
                                                            </Next>
                                                        </Block>
                                                    </Next>
                                                </Block>
                                            </Next>
                                        </Block>
                                    </Next>
                                </Block>
                            </Next>
                        </Block>
                    </Statement>
                    <Statement name='INITIALIZATION'>
                        <Block type='trade_definition_stake'>
                            <Field name='MODE'>fixed</Field>
                            <Field name='VALUE'>1</Field>
                            <Next>
                                <Block type='money_management_config'>
                                    <Field name='SYSTEM'>none</Field>
                                    <Field name='TRIGGER_COUNT'>1</Field>
                                    <Field name='TRIGGER'>loss</Field>
                                    <Field name='PARAMETER'>2</Field>
                                </Block>
                            </Next>
                        </Block>
                    </Statement>
                </Block>
                <Block type='volatility_rotation_over_entry_prediction' />
                <Block type='qualified_digit_settings' />
                <Block type='least_digit_settings' />
                <Block type='volatility_rotation_over_recovery_prediction' />
                <Block type='volatility_rotation_over_final_prediction' />
                <Block type='volatility_rotation_under_entry_prediction' />
                <Block type='volatility_rotation_under_recovery_prediction' />
                <Block type='volatility_rotation_under_final_prediction' />
                <Block type='stop_loss_level'>
                    <Value name='STOP_LOSS_AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>10</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='take_profit_level'>
                    <Value name='TAKE_PROFIT_AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>20</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='trade_definition_tradeoptions'>
                    <Mutation
                        has_first_barrier='false'
                        has_second_barrier='false'
                        has_prediction='false'
                        prediction_mode='normal'
                        hedge_mode='standard'
                    />
                    <Field name='DURATIONTYPE_LIST' />
                    <Field name='CURRENCY_LIST'>USD</Field>
                    <Value name='DURATION'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                    <Field name='AMOUNT_LIMITS' />
                </Block>
                <Block type='trade_definition_stable_tradeoptions'>
                    <Field name='DURATIONTYPE_LIST' />
                    <Field name='CURRENCY_LIST'>USD</Field>
                    <Value name='DURATION'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                    <Field name='AMOUNT_LIMITS' />
                </Block>
                <Block type='synchronized_unit_dropdown' />
                <Block type='trade_definition_multiplier'>
                    <Field name='MULTIPLIERTYPE_LIST' />
                    <Field name='CURRENCY_LIST'>USD</Field>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                    <Field name='AMOUNT_LIMITS' />
                </Block>
                <Block type='multiplier_take_profit'>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>0</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='multiplier_stop_loss'>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>0</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='trade_definition_accumulator'>
                    <Field name='GROWTHRATE_LIST' />
                    <Field name='CURRENCY_LIST'>USD</Field>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='accumulator_take_profit'>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>0</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='market_changer'>
                    <Field name='SYMBOL_LIST' />
                </Block>
                <Block type='contract_changer'>
                    <Field name='CONTRACT_TYPE_LIST' />
                </Block>
                <Block type='contract_settings_reset' />
                <Block type='contract_duration_changer'>
                    <Field name='DURATIONTYPE_LIST'>t</Field>
                    <Value name='DURATION'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='contract_stake_changer'>
                    <Value name='AMOUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='contract_prediction_changer'>
                    <Value name='PREDICTION'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>5</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='contract_barrier_changer'>
                    <Field name='BARRIEROFFSETTYPE_LIST'>+</Field>
                    <Value name='BARRIER'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='contract_two_barriers_changer'>
                    <Field name='BARRIEROFFSETTYPE_LIST'>+</Field>
                    <Value name='BARRIER'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                    <Field name='SECONDBARRIEROFFSETTYPE_LIST'>-</Field>
                    <Value name='SECOND_BARRIER'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>1</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='contract_multiplier_changer'>
                    <Value name='MULTIPLIER'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>100</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='contract_accumulator_growth_changer'>
                    <Value name='GROWTH_RATE'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>0.01</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='contract_basis_changer'>
                    <Field name='BASIS'>stake</Field>
                </Block>
            </Category>
            <Category id='purchase_conditions' name={localize('Purchase conditions')}>
                <Block type='before_purchase' />
                <Block type='purchase' />
                <Block type='purchase_strict_candle_open_rise_fall'>
                    <Field name='DIRECTION'>CALL</Field>
                    <Field name='TIMEFRAME_MODE'>900</Field>
                    <Value name='CUSTOM_INTERVAL'>
                        <Shadow type='math_number_positive'>
                            <Field name='NUM'>900</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='purchase_persistent_candle_open_rise_fall'>
                    <Field name='DIRECTION'>CALL</Field>
                    <Field name='TIMEFRAME_MODE'>900</Field>
                    <Value name='CUSTOM_INTERVAL'>
                        <Shadow type='math_number_positive'>
                            <Field name='NUM'>900</Field>
                        </Shadow>
                    </Value>
                </Block>
            </Category>
            {ENABLE_EXPERIMENTAL_HEDGING_TOOLBOX && (
            <Category id='hedging' name={localize('Hedging')}>
                <Category id='hedging_over_under' name={localize('Over/Under hedge')}>
                    <Block type='purchase_over_under_hedge'>
                        <Value name='UNDER_BARRIER'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>4</Field>
                            </Shadow>
                        </Value>
                        <Value name='OVER_BARRIER'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>5</Field>
                            </Shadow>
                        </Value>
                        <Value name='TOTAL_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='volatility_rotation_entry' />
                    <Block type='qualified_digit_purchase' />
                    <Block type='least_digit_purchase' />
                    <Block type='purchase_digit_over_under'>
                        <Field name='CONTRACT_TYPE'>DIGITUNDER</Field>
                        <Value name='BARRIER'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>7</Field>
                            </Shadow>
                        </Value>
                        <Value name='STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='purchase_outer_zone_over_under_recovery_strategy'>
                        <Value name='UNDER_BARRIER'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>8</Field>
                            </Shadow>
                        </Value>
                        <Value name='UNDER_STAKE'>
                            <Shadow type='variables_get'>
                                <Field name='VAR'>outer_under_stake</Field>
                            </Shadow>
                        </Value>
                        <Value name='OVER_BARRIER'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='OVER_STAKE'>
                            <Shadow type='variables_get'>
                                <Field name='VAR'>outer_over_stake</Field>
                            </Shadow>
                        </Value>
                        <Value name='GROUP'>
                            <Shadow type='advanced_market_group'>
                                <Field name='GROUP'>digit_supported_indices</Field>
                            </Shadow>
                        </Value>
                        <Value name='MAX_MARKETS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>64</Field>
                            </Shadow>
                        </Value>
                        <Value name='HISTORY_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1000</Field>
                            </Shadow>
                        </Value>
                        <Value name='RANK_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                        <Value name='BATCH_SIZE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>64</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='hedge_pair_event_title' />
                    <Block type='hedge_pair_event_details' />
                    <Block type='hedge_result_is'>
                        <Field name='HEDGE_RESULT'>loss</Field>
                    </Block>
                    <Block type='hedge_profit_loss' />
                    <Block type='hedge_completed' />
                    <Block type='hedge_partially_placed' />
                    <Block type='hedge_reset_result' />
                </Category>
                <Category id='hedging_digit_zone' name={localize('Digit zone / rank hedge')}>
                    <DigitListBlock />
                    <Block type='hedge_last_digits_in_list'>
                    <Value name='COUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>2</Field>
                        </Shadow>
                    </Value>
                    <Value name='DIGITS'>
                        <DigitListBlock />
                    </Value>
                </Block>
                <Block type='hedge_digit_breakout_from_list'>
                    <Value name='COUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>2</Field>
                        </Shadow>
                    </Value>
                    <Value name='WATCHED_DIGITS'>
                        <DigitListBlock />
                    </Value>
                    <Field name='BREAKOUT_MODE'>any</Field>
                    <Value name='BREAKOUT_DIGITS'>
                        <DigitListBlock values={[3, 6]} />
                    </Value>
                </Block>
                <Block type='hedge_digit_zone_notifications'>
                    <Statement name='ON_MONITORING'>
                        <Block type='notify'>
                            <Field name='NOTIFICATION_TYPE'>info</Field>
                            <Field name='NOTIFICATION_SOUND'>silent</Field>
                            <Value name='MESSAGE'>
                                <Block type='hedge_digit_zone_event_details' />
                            </Value>
                        </Block>
                    </Statement>
                    <Statement name='ON_ARMED'>
                        <Block type='notify'>
                            <Field name='NOTIFICATION_TYPE'>info</Field>
                            <Field name='NOTIFICATION_SOUND'>silent</Field>
                            <Value name='MESSAGE'>
                                <Block type='hedge_digit_zone_event_details' />
                            </Value>
                        </Block>
                    </Statement>
                    <Statement name='ON_BREAKOUT'>
                        <Block type='notify'>
                            <Field name='NOTIFICATION_TYPE'>success</Field>
                            <Field name='NOTIFICATION_SOUND'>silent</Field>
                            <Value name='MESSAGE'>
                                <Block type='hedge_digit_zone_event_details' />
                            </Value>
                        </Block>
                    </Statement>
                    <Statement name='ON_IGNORED'>
                        <Block type='notify'>
                            <Field name='NOTIFICATION_TYPE'>warn</Field>
                            <Field name='NOTIFICATION_SOUND'>silent</Field>
                            <Value name='MESSAGE'>
                                <Block type='hedge_digit_zone_event_details' />
                            </Value>
                        </Block>
                    </Statement>
                </Block>
                <Block type='hedge_notify_latest_digit_chain'>
                    <Value name='COUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>10</Field>
                        </Shadow>
                    </Value>
                    <Value name='TITLE'>
                        <Shadow type='text'>
                            <Field name='TEXT'>Monitoring digit pattern</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='hedge_digit_zone_event_title' />
                <Block type='hedge_digit_zone_event_details' />
                <Block type='hedge_digit_zone_setup_digits' />
                <Block type='hedge_digit_zone_latest_digits' />
                <Block type='hedge_digit_zone_watched_digits' />
                <Block type='hedge_digit_zone_breakout_digit' />
                <Block type='hedge_digit_zone_allowed_breakout_digits' />
                <Block type='hedge_breakout_digit_in_list'>
                    <Value name='DIGITS'>
                        <DigitListBlock values={[3, 6]} />
                    </Value>
                </Block>
                <Block type='hedge_digits_in_distribution_rank'>
                    <Value name='DIGITS'>
                        <DigitListBlock />
                    </Value>
                    <Field name='MATCH_MODE'>is_not</Field>
                    <Field name='RANK_MODE'>top</Field>
                    <Value name='RANK_COUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>3</Field>
                        </Shadow>
                    </Value>
                </Block>
                <Block type='hedge_breakout_in_distribution_rank'>
                    <Field name='MATCH_MODE'>is</Field>
                    <Field name='RANK_MODE'>top</Field>
                    <Value name='RANK_COUNT'>
                        <Shadow type='math_number'>
                            <Field name='NUM'>3</Field>
                        </Shadow>
                    </Value>
                </Block>
                    <Block type='hedge_reset_digit_breakout' />
                </Category>
                <Category id='hedging_digit_match' name={localize('Multi-prediction hedge')}>
                    <Block type='purchase_digit_match_hedge'>
                        <Mutation items='5' />
                        <Value name='PREDICTION0'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                        <Value name='PREDICTION1'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>4</Field>
                            </Shadow>
                        </Value>
                        <Value name='PREDICTION2'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>5</Field>
                            </Shadow>
                        </Value>
                        <Value name='PREDICTION3'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>6</Field>
                            </Shadow>
                        </Value>
                        <Value name='PREDICTION4'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>7</Field>
                            </Shadow>
                        </Value>
                        <Value name='STAKE_PER_PREDICTION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.35</Field>
                            </Shadow>
                        </Value>
                        <Value name='DURATION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Field name='DURATION_UNIT'>t</Field>
                    </Block>
                    <Block type='hedge_pair_event_title' />
                    <Block type='hedge_pair_event_details' />
                    <Block type='hedge_result_is'>
                        <Field name='HEDGE_RESULT'>loss</Field>
                    </Block>
                    <Block type='hedge_profit_loss' />
                    <Block type='hedge_completed' />
                    <Block type='hedge_partially_placed' />
                    <Block type='hedge_reset_result' />
                </Category>
                <Category id='hedging_only_runs' name={localize('Only Ups/Only Downs hedge')}>
                    <Block type='bollinger_ma_runs_hedge_signal'>
                        <Field name='VARIABLE'>only_runs_hedge_signal</Field>
                        <Field name='MODE'>both</Field>
                        <Field name='TIMEFRAME'>default</Field>
                        <Field name='APPLY_TO'>close</Field>
                        <Value name='PERIOD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                        <Value name='DEVIATION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.9</Field>
                            </Shadow>
                        </Value>
                        <Value name='SHIFT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                        <Value name='MA_PERIOD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>14</Field>
                            </Shadow>
                        </Value>
                        <Field name='MA_APPLY_TO'>close</Field>
                        <Value name='PULLBACK_TICKS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='purchase_only_runs_hedge'>
                        <Value name='DURATION_TICKS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                        <Value name='TOTAL_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='bollinger_ma_runs_hedge_event_title' />
                    <Block type='bollinger_ma_runs_hedge_latest_ticks' />
                    <Block type='hedge_pair_event_title' />
                    <Block type='hedge_pair_event_details' />
                    <Block type='hedge_result_is'>
                        <Field name='HEDGE_RESULT'>loss</Field>
                    </Block>
                    <Block type='hedge_profit_loss' />
                    <Block type='hedge_completed' />
                    <Block type='hedge_partially_placed' />
                    <Block type='hedge_reset_result' />
                </Category>
                <Category id='hedging_dual_timed' name={localize('Timed contract hedge')}>
                    <Block type='hedge_trade_type_value'>
                        <Field name='TRADE_TYPE'>callput</Field>
                    </Block>
                    <HedgeContractTypeBlock tradeType='callput' contractType='CALL' />
                    <Block type='hedge_contract_type_is'>
                        <Value name='CONTRACT'>
                            <HedgeContractTypeBlock tradeType='callput' contractType='CALL' />
                        </Value>
                        <Field name='TRADE_TYPE'>callput</Field>
                        <Field name='CONTRACT_TYPE'>CALL</Field>
                    </Block>
                    <Block type='purchase_dual_timed_hedge'>
                        <Value name='CONTRACT_A'>
                            <HedgeContractTypeBlock tradeType='callput' contractType='CALL' />
                        </Value>
                        <Value name='DURATION_A'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                        <Field name='DURATION_UNIT_A'>t</Field>
                        <Value name='CONTRACT_B'>
                            <HedgeContractTypeBlock tradeType='callput' contractType='PUT' />
                        </Value>
                        <Value name='DURATION_B'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                        <Field name='DURATION_UNIT_B'>t</Field>
                        <Value name='TOTAL_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='hedge_pair_event_title' />
                    <Block type='hedge_pair_event_details' />
                </Category>
                <Category id='hedging_single_barrier' name={localize('Single-barrier hedge')}>
                    <HedgeContractTypeBlock tradeType='digits' contractType='DIGITUNDER' />
                    <Block type='purchase_dual_single_barrier_hedge'>
                        <Value name='CONTRACT_A'>
                            <HedgeContractTypeBlock tradeType='digits' contractType='DIGITUNDER' />
                        </Value>
                        <Value name='BARRIER_A'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>4</Field>
                            </Shadow>
                        </Value>
                        <Value name='DURATION_A'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Field name='DURATION_UNIT_A'>t</Field>
                        <Value name='CONTRACT_B'>
                            <HedgeContractTypeBlock tradeType='digits' contractType='DIGITOVER' />
                        </Value>
                        <Value name='BARRIER_B'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>5</Field>
                            </Shadow>
                        </Value>
                        <Value name='DURATION_B'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Field name='DURATION_UNIT_B'>t</Field>
                        <Value name='TOTAL_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='hedge_pair_event_title' />
                    <Block type='hedge_pair_event_details' />
                </Category>
                <Category id='hedging_symmetric_barrier' name={localize('Symmetric barrier hedge')}>
                    <HedgeContractTypeBlock tradeType='inout' contractType='EXPIRYRANGE' />
                    <Block type='purchase_dual_symmetric_barrier_hedge'>
                        <Value name='CONTRACT_A'>
                            <HedgeContractTypeBlock tradeType='inout' contractType='EXPIRYRANGE' />
                        </Value>
                        <Value name='CONTRACT_B'>
                            <HedgeContractTypeBlock tradeType='inout' contractType='EXPIRYMISS' />
                        </Value>
                        <Value name='POSITIVE_BARRIER'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='DURATION_A'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>5</Field>
                            </Shadow>
                        </Value>
                        <Field name='DURATION_UNIT_A'>t</Field>
                        <Value name='DURATION_B'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>5</Field>
                            </Shadow>
                        </Value>
                        <Field name='DURATION_UNIT_B'>t</Field>
                        <Value name='TOTAL_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='hedge_pair_event_title' />
                    <Block type='hedge_pair_event_details' />
                </Category>
            </Category>
            )}
            <Category id='advanced_market' name={localize('Advanced')}>
                <Category id='advanced_money_management' name={localize('Money management')}>
                    <Block type='money_management_config'>
                        <Field name='SYSTEM'>none</Field>
                        <Field name='TRIGGER_COUNT'>1</Field>
                        <Field name='TRIGGER'>loss</Field>
                        <Field name='PARAMETER'>2</Field>
                        <Field name='RECOVERY_MODE'>martingale</Field>
                        <Field name='RECOVERY_PARAMETER'>2</Field>
                    </Block>
                    <Block type='trade_definition_stake'>
                        <Field name='MODE'>fixed</Field>
                        <Field name='VALUE'>1</Field>
                    </Block>
                    <Block type='money_set_stake_variable'>
                        <Field name='VAR'>stake</Field>
                        <Value name='AMOUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.35</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_set_base_stake'>
                        <Value name='AMOUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.35</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_apply_martingale'>
                        <Value name='FACTOR'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_independent_hedge_leg_recovery'>
                        <Field name='ENABLED'>TRUE</Field>
                        <Field name='RECOVER_WINNING_LEG'>FALSE</Field>
                        <Value name='BASE_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='FACTOR'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_independent_position_recovery'>
                        <Field name='ENABLED'>TRUE</Field>
                        <Value name='BASE_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='FACTOR'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                        <Value name='CYCLE_TARGET'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_multiply_stake_variable'>
                        <Field name='VAR'>stake</Field>
                        <Value name='FACTOR'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_stake_from_balance_percent'>
                        <Value name='PERCENT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_set_stake_variable_from_balance_percent'>
                        <Field name='VAR'>stake</Field>
                        <Value name='PERCENT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_reset_stake_to_base' />
                    <Block type='money_reset_stake_variable_to_base'>
                        <Field name='VAR'>stake</Field>
                    </Block>
                    <Block type='money_limit_max_stake'>
                        <Value name='MAX_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_limit_stake_variable'>
                        <Field name='VAR'>stake</Field>
                        <Value name='MAX_STAKE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_stake_variable_value'>
                        <Field name='VAR'>stake</Field>
                    </Block>
                    <Block type='money_current_stake' />
                    <Block type='money_save_current_stake_to_variable'>
                        <Field name='VAR'>stake</Field>
                    </Block>
                    <Block type='money_last_result_is'>
                        <Field name='RESULT'>win</Field>
                    </Block>
                    <Block type='money_last_result_is'>
                        <Field name='RESULT'>loss</Field>
                    </Block>
                    <Block type='money_session_profit_check'>
                        <Field name='MODE'>take_profit</Field>
                        <Value name='AMOUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='money_session_profit_check'>
                        <Field name='MODE'>stop_loss</Field>
                        <Value name='AMOUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Category>
                <Category id='advanced_execution_controls' name={localize('Execution controls')}>
                    <Block type='advanced_stable_restart' />
                    <Block type='advanced_multi_market_synchronized_entry'>
                        <Field name='ENABLED'>TRUE</Field>
                        <Field name='BOLLINGER_FILTER_ENABLED'>TRUE</Field>
                        <mutation items='4' />
                        <Field name='GROUP_ENABLED0'>TRUE</Field>
                        <Field name='GROUP0'>continuous_indices</Field>
                        <Field name='GROUP_ENABLED1'>TRUE</Field>
                        <Field name='GROUP1'>daily_reset_indices</Field>
                        <Field name='GROUP_ENABLED2'>TRUE</Field>
                        <Field name='GROUP2'>jump_indices</Field>
                        <Field name='GROUP_ENABLED3'>TRUE</Field>
                        <Field name='GROUP3'>step_indices</Field>
                        <Value name='MARKET_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_multi_market_synchronized_entry_pro'>
                        <Field name='ENABLED'>TRUE</Field>
                        <Field name='BOLLINGER_FILTER_ENABLED'>TRUE</Field>
                        <mutation items='4' />
                        <Field name='GROUP_ENABLED0'>TRUE</Field>
                        <Field name='GROUP0'>continuous_indices</Field>
                        <Field name='GROUP_ENABLED1'>TRUE</Field>
                        <Field name='GROUP1'>daily_reset_indices</Field>
                        <Field name='GROUP_ENABLED2'>TRUE</Field>
                        <Field name='GROUP2'>jump_indices</Field>
                        <Field name='GROUP_ENABLED3'>TRUE</Field>
                        <Field name='GROUP3'>step_indices</Field>
                        <Value name='MARKET_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scanner_locked_execution'>
                        <Field name='ENABLED'>TRUE</Field>
                        <Field name='SOURCE_KEY'>smart-traders-candle-master-scanner</Field>
                        <Value name='MARKET_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Category>
                <Category id='advanced_market_groups' name={localize('Market groups')}>
                    <Block type='advanced_market_group'>
                        <Field name='GROUP'>continuous_indices</Field>
                    </Block>
                    <Block type='advanced_market_from_group'>
                        <Field name='GROUP'>continuous_indices</Field>
                        <Field name='SYMBOL' />
                    </Block>
                </Category>
                <Category id='advanced_market_scanner' name={localize('Market scanner')}>
                    <Block type='advanced_bollinger_side_filter'>
                        <Field name='ENABLED'>TRUE</Field>
                        <Field name='MODE'>auto</Field>
                        <Field name='APPLY_TO'>close</Field>
                        <Field name='TIMEFRAME'>default</Field>
                        <Value name='CUSTOM_SECONDS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>60</Field>
                            </Shadow>
                        </Value>
                        <Value name='PERIOD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                        <Value name='DEVIATION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.9</Field>
                            </Shadow>
                        </Value>
                        <Value name='SHIFT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scan_market'>
                        <Value name='SYMBOL'>
                            <Block type='advanced_market_from_group'>
                                <Field name='GROUP'>continuous_indices</Field>
                                <Field name='SYMBOL' />
                            </Block>
                        </Value>
                        <Value name='HISTORY_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>80</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scan_group_markets'>
                        <Value name='GROUP'>
                            <Block type='advanced_market_group'>
                                <Field name='GROUP'>continuous_indices</Field>
                            </Block>
                        </Value>
                        <Value name='MAX_MARKETS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>8</Field>
                            </Shadow>
                        </Value>
                        <Value name='HISTORY_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>80</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scan_bollinger_rise_markets'>
                        <Value name='GROUP'>
                            <Block type='advanced_market_group'>
                                <Field name='GROUP'>continuous_indices</Field>
                            </Block>
                        </Value>
                        <Value name='MAX_MARKETS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>8</Field>
                            </Shadow>
                        </Value>
                        <Value name='PERIOD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                        <Value name='DEVIATION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.9</Field>
                            </Shadow>
                        </Value>
                        <Value name='SHIFT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scan_bollinger_fall_markets'>
                        <Value name='GROUP'>
                            <Block type='advanced_market_group'>
                                <Field name='GROUP'>continuous_indices</Field>
                            </Block>
                        </Value>
                        <Value name='MAX_MARKETS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>8</Field>
                            </Shadow>
                        </Value>
                        <Value name='PERIOD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                        <Value name='DEVIATION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.9</Field>
                            </Shadow>
                        </Value>
                        <Value name='SHIFT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scan_market_group_quality'>
                        <Field name='QUALITY'>bollinger_rise_breakout</Field>
                        <Field name='TIMEFRAME'>default</Field>
                        <Value name='GROUP'>
                            <Block type='advanced_market_group'>
                                <Field name='GROUP'>continuous_indices</Field>
                            </Block>
                        </Value>
                        <Value name='MAX_MARKETS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>64</Field>
                            </Shadow>
                        </Value>
                        <Value name='HISTORY_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1000</Field>
                            </Shadow>
                        </Value>
                        <Value name='BATCH_SIZE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>4</Field>
                            </Shadow>
                        </Value>
                        <Value name='PERIOD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                        <Value name='DEVIATION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.9</Field>
                            </Shadow>
                        </Value>
                        <Value name='SHIFT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scan_digit_zone_hedge_markets'>
                        <Value name='GROUP'>
                            <Block type='advanced_market_group'>
                                <Field name='GROUP'>continuous_indices</Field>
                            </Block>
                        </Value>
                        <Value name='MAX_MARKETS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>64</Field>
                            </Shadow>
                        </Value>
                        <Value name='HISTORY_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1000</Field>
                            </Shadow>
                        </Value>
                        <Value name='BATCH_SIZE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>4</Field>
                            </Shadow>
                        </Value>
                        <Value name='COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                        <Value name='WATCHED_DIGITS'>
                            <DigitListBlock />
                        </Value>
                        <Field name='BREAKOUT_MODE'>any</Field>
                        <Value name='BREAKOUT_DIGITS'>
                            <DigitListBlock values={[3, 6]} />
                        </Value>
                        <Value name='RANK_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='advanced_scan_digit_over_under_distribution_markets'>
                        <Field name='ENABLED'>TRUE</Field>
                        <Value name='GROUP'>
                            <Block type='advanced_market_group'>
                                <Field name='GROUP'>digit_supported_indices</Field>
                            </Block>
                        </Value>
                        <Value name='MAX_MARKETS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>64</Field>
                            </Shadow>
                        </Value>
                        <Value name='SCAN_SECONDS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>12</Field>
                            </Shadow>
                        </Value>
                        <Value name='HISTORY_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1000</Field>
                            </Shadow>
                        </Value>
                        <Value name='BATCH_SIZE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>64</Field>
                            </Shadow>
                        </Value>
                        <Value name='RANK_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                        <Value name='WEAK_DISTANCE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                        <Value name='RUNS_BEFORE_RESCAN'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                        <Value name='UNDER_EXCLUDED_DIGITS'>
                            <DigitListBlock values={[7, 8, 9]} />
                        </Value>
                        <Value name='OVER_EXCLUDED_DIGITS'>
                            <DigitListBlock values={[0, 1, 2]} />
                        </Value>
                    </Block>
                    <Block type='advanced_lock_market'>
                        <Value name='SYMBOL'>
                            <Block type='advanced_market_from_group'>
                                <Field name='GROUP'>continuous_indices</Field>
                                <Field name='SYMBOL' />
                            </Block>
                        </Value>
                    </Block>
                    <Block type='advanced_switch_to_best_market' />
                    <Block type='advanced_scan_summary' />
                    <Block type='advanced_quality_scan_details' />
                    <Block type='advanced_best_market_symbol' />
                    <Block type='advanced_best_market_name' />
                    <Block type='advanced_best_market_reason' />
                    <Block type='advanced_best_market_found' />
                    <Block type='advanced_digit_over_under_side_is'>
                        <Field name='SIDE'>under</Field>
                    </Block>
                    <Block type='advanced_best_market_score' />
                </Category>
                <Category id='advanced_market_data' name={localize('Scanned market data')}>
                    <Block type='advanced_latest_rf_ticks'>
                        <Value name='COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                        <Value name='SYMBOL'>
                            <Block type='advanced_best_market_symbol' />
                        </Value>
                    </Block>
                    <Block type='advanced_latest_digits'>
                        <Value name='COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                        <Value name='SYMBOL'>
                            <Block type='advanced_best_market_symbol' />
                        </Value>
                    </Block>
                </Category>
                <Category id='advanced_accumulators' name={localize('Accumulators')}>
                    <Block type='accumulator_growth_rate'>
                        <Field name='GROWTH_RATE'>1</Field>
                    </Block>
                    <Block type='accumulator_prepare_live_range'>
                        <Value name='GROWTH_RATE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='STAKE'>
                            <Block type='money_current_stake' />
                        </Value>
                    </Block>
                    <Block type='accumulator_current_tick_count' />
                    <Block type='accumulator_last_history_tick_count' />
                    <Block type='accumulator_live_profit' />
                    <Block type='accumulator_last_profit' />
                    <Block type='accumulator_last_market_stat_is'>
                        <Value name='COUNT_VALUE'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                        <Value name='HISTORY_COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='accumulator_tick_history_chain'>
                        <Value name='COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='accumulator_notify_tick_history_chain'>
                        <Value name='TITLE'>
                            <Shadow type='text'>
                                <Field name='TEXT'>Accumulator tick history</Field>
                            </Shadow>
                        </Value>
                        <Value name='COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='accumulator_survived_at_least_ticks'>
                        <Value name='COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='accumulator_sell_at_ticks'>
                        <Value name='COUNT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='accumulator_sell_at_profit'>
                        <Value name='TARGET_PROFIT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='accumulator_knocked_out' />
                    <Block type='accumulator_closed_result_is'>
                        <Field name='RESULT'>profit</Field>
                    </Block>
                    <Block type='accumulator_closed_result_is'>
                        <Field name='RESULT'>loss</Field>
                    </Block>
                </Category>
            </Category>
            <Category id='sell_conditions' name={localize('Sell conditions (optional)')}>
                <Block type='during_purchase' />
                <Block type='sell_at_market' />
            </Category>
            <Category id='trade_results' name={localize('Restart trading conditions')}>
                <Block type='after_purchase' />
                <Block type='volatility_rotation_settlement' />
                <Block type='qualified_digit_settlement' />
                <Block type='least_digit_settlement' />
                <Block type='trade_again' />
                <Block type='stop_loss' />
                <Block type='take_profit' />
            </Category>

            <Category id='analysis' name={localize('Analysis')}>
                <Category id='indicators' name={localize('Indicators')}>
                    <Block type='custom_bollinger_breakout_statement'>
                        <Field name='VARIABLE'>bollinger_signal</Field>
                        <Field name='DIRECTION'>both</Field>
                        <Field name='BREAKOUT_RULE'>above_upper</Field>
                        <Field name='CONDITION_MODE'>none</Field>
                        <Field name='EXTRA_BREAKOUT_RULE'>above_middle</Field>
                        <Field name='TIMEFRAME'>default</Field>
                        <Field name='APPLY_TO'>close</Field>
                        <Value name='PERIOD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                        <Value name='DEVIATION'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0.9</Field>
                            </Shadow>
                        </Value>
                        <Value name='SHIFT'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                        <Value name='PULLBACK_TICKS'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                        <Field name='ENTRY_DIRECTION'>both</Field>
                        <Value name='RECOVERY_TRADES'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='MAX_WINS_THRESHOLD'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3</Field>
                            </Shadow>
                        </Value>
                        <Statement name='ON_ANALYSIS'>
                            <Block type='notify'>
                                <Field name='NOTIFICATION_TYPE'>info</Field>
                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                <Value name='MESSAGE'>
                                    <Shadow type='text'>
                                        <Field name='TEXT'>Bollinger: analysing candle breakout conditions</Field>
                                    </Shadow>
                                </Value>
                            </Block>
                        </Statement>
                        <Statement name='ON_BREAKOUT'>
                            <Block type='text_join'>
                                <Field name='VARIABLE'>bollinger_message</Field>
                                <Statement name='STACK'>
                                    <Block type='text_statement'>
                                        <Value name='TEXT'>
                                            <Block type='custom_bollinger_event_title' />
                                        </Value>
                                        <Next>
                                            <Block type='text_statement'>
                                                <Value name='TEXT'>
                                                    <Shadow type='text'>
                                                        <Field name='TEXT'>Latest ticks:</Field>
                                                    </Shadow>
                                                </Value>
                                                <Next>
                                                    <Block type='text_statement'>
                                                        <Value name='TEXT'>
                                                            <Block type='custom_bollinger_latest_ticks' />
                                                        </Value>
                                                    </Block>
                                                </Next>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Statement>
                                <Next>
                                    <Block type='notify'>
                                        <Field name='NOTIFICATION_TYPE'>info</Field>
                                        <Field name='NOTIFICATION_SOUND'>silent</Field>
                                        <Value name='MESSAGE'>
                                            <Block type='variables_get'>
                                                <Field name='VAR'>bollinger_message</Field>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                        <Statement name='ON_ENTRY'>
                            <Block type='notify'>
                                <Field name='NOTIFICATION_TYPE'>success</Field>
                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                <Value name='MESSAGE'>
                                    <Shadow type='text'>
                                        <Field name='TEXT'>Bollinger: entry signal confirmed</Field>
                                    </Shadow>
                                </Value>
                            </Block>
                        </Statement>
                        <Statement name='ON_RECOVERY'>
                            <Block type='notify'>
                                <Field name='NOTIFICATION_TYPE'>warn</Field>
                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                <Value name='MESSAGE'>
                                    <Shadow type='text'>
                                        <Field name='TEXT'>Bollinger: loss detected, recovery trade active</Field>
                                    </Shadow>
                                </Value>
                            </Block>
                        </Statement>
                        <Statement name='ON_RESET'>
                            <Block type='notify'>
                                <Field name='NOTIFICATION_TYPE'>info</Field>
                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                <Value name='MESSAGE'>
                                    <Shadow type='text'>
                                        <Field name='TEXT'>Bollinger: recovery win completed, back to analysis</Field>
                                    </Shadow>
                                </Value>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='custom_bollinger_reset' />
                    <Block type='custom_bollinger_event_title' />
                    <Block type='custom_bollinger_latest_ticks' />
                    <Block type='sma_statement'>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='smaa_statement'>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='bb_statement'>
                        <Field name='BBRESULT_LIST'>0</Field>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                        <Next>
                                            <Block type='std_dev_multiplier_up' deletable='false' movable='false'>
                                                <Value name='UPMULTIPLIER'>
                                                    <Shadow type='math_number'>
                                                        <Field name='NUM'>5</Field>
                                                    </Shadow>
                                                </Value>
                                                <Next>
                                                    <Block type='std_dev_multiplier_down'>
                                                        <Value name='DOWNMULTIPLIER'>
                                                            <Shadow type='math_number'>
                                                                <Field name='NUM'>5</Field>
                                                            </Shadow>
                                                        </Value>
                                                    </Block>
                                                </Next>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='bba_statement'>
                        <Field name='BBRESULT_LIST'>0</Field>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                        <Next>
                                            <Block type='std_dev_multiplier_up' deletable='false' movable='false'>
                                                <Value name='UPMULTIPLIER'>
                                                    <Shadow type='math_number'>
                                                        <Field name='NUM'>5</Field>
                                                    </Shadow>
                                                </Value>
                                                <Next>
                                                    <Block type='std_dev_multiplier_down'>
                                                        <Value name='DOWNMULTIPLIER'>
                                                            <Shadow type='math_number'>
                                                                <Field name='NUM'>5</Field>
                                                            </Shadow>
                                                        </Value>
                                                    </Block>
                                                </Next>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='ema_statement'>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='emaa_statement'>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='rsi_statement'>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='rsia_statement'>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='macda_statement'>
                        <Field name='MACDFIELDS_LIST'>1</Field>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST' />
                                <Next>
                                    <Block type='fast_ema_period' deletable='false' movable='false'>
                                        <Value name='FAST_EMA_PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>12</Field>
                                            </Shadow>
                                        </Value>
                                        <Next>
                                            <Block type='slow_ema_period' deletable='false' movable='false'>
                                                <Value name='SLOW_EMA_PERIOD'>
                                                    <Shadow type='math_number'>
                                                        <Field name='NUM'>26</Field>
                                                    </Shadow>
                                                </Value>
                                                <Next>
                                                    <Block type='signal_ema_period' deletable='false' movable='false'>
                                                        <Value name='SIGNAL_EMA_PERIOD'>
                                                            <Shadow type='math_number'>
                                                                <Field name='NUM'>9</Field>
                                                            </Shadow>
                                                        </Value>
                                                    </Block>
                                                </Next>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                </Category>

                <Category name={localize('Tick and candle analysis')} id='tick_analysis'>
                    <Block type='tick_analysis' />
                    <Block type='tick' />
                    <Block type='last_digit' />
                    <Block type='stat' />
                    <Block type='stat_list' />
                    <Block type='ticks' />
                    <Block type='lastDigitList' />
                    <Block type='check_direction' />
                    <Block type='is_candle_black' />
                    <Block type='read_ohlc'>
                        <Field name='OHLCFIELD_LIST'>open</Field>
                        <Field name='CANDLEINTERVAL_LIST'>default</Field>
                        <Value name='CANDLEINDEX'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='read_ohlc_obj' />
                    <Block type='ohlc_values' />
                    <Block type='ohlc_values_in_list' />
                    <Block type='get_ohlc'>
                        <Field name='CANDLEINTERVAL_LIST'>default</Field>
                        <Value name='CANDLEINDEX'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='ohlc' />
                </Category>

                <Category name={localize('Contract')} id='contract_details'>
                    <Block type='contract_check_result' />
                    <Block type='read_details' />
                    <Block type='sell_price' />
                    <Block type='check_sell' />
                    <Block type='payout' />
                    <Block type='ask_price' />
                </Category>

                <Category name={localize('Stats')} id='stats'>
                    <Block type='balance' />
                    <Block type='total_profit' />
                    <Block type='total_runs' />
                </Category>
            </Category>

            <Category id='utility' name={localize('Utility')}>
                <Category name={localize('Custom functions')} id='custom_functions' dynamic='PROCEDURE' />

                <Category name={localize('Variables')} id='variables' dynamic='VARIABLE' />

                <Category name={localize('Notifications')} id='notifications'>
                    <Block type='text_print'>
                        <Value name='TEXT'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_prompt_ext'>
                        <Field name='TYPE'>TEXT</Field>
                        <Value name='TEXT'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='notify'>
                        <Field name='NOTIFICATION_TYPE'>success</Field>
                        <Value name='MESSAGE'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='notify_telegram'>
                        <Value name='TELEGRAM_ACCESS_TOKEN'>
                            <Shadow type='text'>
                                <Field name='TEXT' />
                            </Shadow>
                        </Value>
                        <Value name='TELEGRAM_CHAT_ID'>
                            <Shadow type='text'>
                                <Field name='TEXT' />
                            </Shadow>
                        </Value>
                        <Value name='TELEGRAM_MESSAGE'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Category>

                <Category name={localize('Time')} id='time'>
                    <Block type='epoch' />
                    <Block type='timeout' />
                    <Block type='tick_delay' />
                    <Block type='totimestamp'>
                        <Value name='DATETIME'>
                            <Shadow type='text'>
                                <Field name='TEXT'>yyyy-mm-dd hh:mm:ss</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='todatetime'>
                        <Value name='TIMESTAMP'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Category>

                <Category name={localize('Math')} id='math'>
                    <Block type='math_number' />
                    <Block type='math_arithmetic'>
                        <Field name='OP'>ADD</Field>
                        <Value name='A'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='B'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_single'>
                        <Field name='OP'>ROOT</Field>
                        <Value name='NUM'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>9</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_trig'>
                        <Field name='OP'>SIN</Field>
                        <Value name='NUM'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>45</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_constant' />
                    <Block type='math_number_property'>
                        <Mutation divisor_input='false' />
                        <Field name='PROPERTY'>EVEN</Field>
                        <Value name='NUMBER_TO_CHECK'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_change'>
                        <Field name='VAR' variabletype=''>
                            item
                        </Field>
                        <Value name='DELTA'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_on_list' />
                    <Block type='math_round'>
                        <Field name='OP'>ROUND</Field>
                        <Value name='NUM'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>3.1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_modulo'>
                        <Value name='DIVIDEND'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>64</Field>
                            </Shadow>
                        </Value>
                        <Value name='DIVISOR'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_constrain'>
                        <Value name='Value'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>50</Field>
                            </Shadow>
                        </Value>
                        <Value name='LOW'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='HIGH'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>100</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_random_int'>
                        <Value name='FROM'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                        <Value name='TO'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>100</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='math_random_float' />
                </Category>

                <Category name={localize('Text')} id='text'>
                    <Block type='text'>
                        <Field name='TEXT'>abc</Field>
                    </Block>
                    <Block type='text_join'>
                        <Field name='VARIABLE' variabletype=''>
                            text
                        </Field>
                        <Statement name='STACK'>
                            <Block type='text_statement' movable='false'>
                                <Value name='TEXT'>
                                    <Shadow type='text'>
                                        <Field name='TEXT'>abc</Field>
                                    </Shadow>
                                </Value>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='text_append'>
                        <Field name='VAR' variabletype=''>
                            text
                        </Field>
                        <Value name='TEXT'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_length'>
                        <Value name='Value'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_isEmpty'>
                        <Value name='Value'>
                            <Shadow type='text'>
                                <Field name='TEXT' />
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_indexOf'>
                        <Field name='END'>FIRST</Field>
                        <Value name='Value'>
                            <Block type='variables_get'>
                                <Field name='VAR' variabletype=''>
                                    text
                                </Field>
                            </Block>
                        </Value>
                        <Value name='FIND'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_charAt'>
                        <Mutation at='true' />
                        <Field name='WHERE'>FROM_START</Field>
                        <Value name='Value'>
                            <Block type='variables_get'>
                                <Field name='VAR' variabletype=''>
                                    item
                                </Field>
                            </Block>
                        </Value>
                        <Value name='AT'>
                            <Shadow type='math_number_positive'>
                                <Field name='NUM'>1</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_getSubstring'>
                        <Mutation at1='true' at2='true' />
                        <Field name='WHERE1'>FROM_START</Field>
                        <Field name='WHERE2'>FROM_START</Field>
                        <Value name='STRING'>
                            <Block type='variables_get'>
                                <Field name='VAR' variabletype=''>
                                    text
                                </Field>
                            </Block>
                        </Value>
                        <Value name='AT1'>
                            <Shadow type='math_number_positive'>
                                <Field name='NUM'>0</Field>
                            </Shadow>
                        </Value>
                        <Value name='AT2'>
                            <Shadow type='math_number_positive'>
                                <Field name='NUM'>2</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_changeCase'>
                        <Field name='CASE'>UPPERCASE</Field>
                        <Value name='TEXT'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='text_trim'>
                        <Field name='MODE'>BOTH</Field>
                        <Value name='TEXT'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Category>

                <Category name={localize('Logic')} id='logic'>
                    <Block type='controls_if' />
                    <Block type='logic_compare' />
                    <Block type='logic_operation' />
                    <Block type='logic_negate' />
                    <Block type='logic_boolean' />
                    <Block type='logic_null' />
                    <Block type='logic_ternary' />
                </Category>

                <Category name={localize('Lists')} id='lists'>
                    <Block type='lists_create_with'>
                        <Field name='VARIABLE' variabletype=''>
                            list
                        </Field>
                        <Statement name='STACK'>
                            <Block type='lists_statement' movable='false'>
                                <Next>
                                    <Block type='lists_statement' movable='false' />
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                    <Block type='lists_repeat'>
                        <Value name='NUM'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>5</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='lists_length' />
                    <Block type='lists_isEmpty' />
                    <Block type='lists_indexOf' />
                    <Block type='lists_getIndex' />
                    <Block type='lists_setIndex' />
                    <Block type='lists_getSublist' />
                    <Block type='lists_split'>
                        <Mutation mode='SPLIT' />
                        <Field name='MODE'>SPLIT</Field>
                        <Value name='DELIM'>
                            <Shadow type='text'>
                                <Field name='TEXT'>,</Field>
                            </Shadow>
                        </Value>
                    </Block>
                    <Block type='lists_sort' />
                </Category>

                <Category name={localize('Loops')} id='loops'>
                    <Block type='controls_repeat' />
                    <Block type='controls_repeat_ext' />
                    <Block type='controls_whileUntil' />
                    <Block type='controls_for' />
                    <Block type='controls_forEach' />
                    <Block type='controls_flow_statements' />
                </Category>

                <Category name={localize('Miscellaneous')} id='misc'>
                    <Block type='loader' />
                    <Block type='block_holder' />
                    <Block type='console'>
                        <Value name='MESSAGE'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Category>
            </Category>

            <Examples id='examples'>
                <Example id='sell_available'>
                    <Block type='during_purchase'>
                        <Statement name='DURING_PURCHASE_STACK'>
                            <Block type='controls_if'>
                                <Value name='IF0'>
                                    <Block type='check_sell' />
                                </Value>
                                <Statement name='DO0'>
                                    <Block type='sell_at_market' />
                                </Statement>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='trade_again'>
                    <Block type='after_purchase'>
                        <Statement name='AFTERPURCHASE_STACK'>
                            <Block type='controls_if'>
                                <Value name='IF0'>
                                    <Block type='logic_compare'>
                                        <Field name='OP'>EQ</Field>
                                        <Value name='A'>
                                            <Block type='total_profit' />
                                        </Value>
                                        <Value name='B'>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    target_profit
                                                </Field>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Value>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='auto_stop_loss_take_profit'>
                    <Block type='after_purchase'>
                        <Statement name='AFTERPURCHASE_STACK'>
                            <Block type='trade_again' />
                        </Statement>
                    </Block>
                </Example>
                <Example id='sma_block_example'>
                    <Block type='sma_statement'>
                        <Field name='VARIABLE' variabletype=''>
                            sma
                        </Field>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST'>
                                    <Block type='ohlc_values'>
                                        <Field name='OHLCFIELD_LIST'>open</Field>
                                        <Field name='CANDLEINTERVAL_LIST'>default</Field>
                                    </Block>
                                </Value>
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='sma_array'>
                    <Block type='smaa_statement'>
                        <Field name='VARIABLE' variabletype=''>
                            smaa
                        </Field>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='sma_block_example_1'>
                    <Block type='sma_statement'>
                        <Field name='VARIABLE' variabletype=''>
                            sma
                        </Field>
                        <Statement name='STATEMENT'>
                            <Block type='input_list' deletable='false' movable='false'>
                                <Value name='INPUT_LIST'>
                                    <Block type='ticks' />
                                </Value>
                                <Next>
                                    <Block type='period' deletable='false' movable='false'>
                                        <Value name='PERIOD'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='in_candle_list_read'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            op
                        </Field>
                        <Value name='VALUE'>
                            <Block type='read_ohlc'>
                                <Field name='OHLCFIELD_LIST'>open</Field>
                                <Field name='CANDLEINTERVAL_LIST'>default</Field>
                                <Value name='CANDLEINDEX'>
                                    <Shadow type='math_number'>
                                        <Field name='NUM'>1</Field>
                                    </Shadow>
                                </Value>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='read_candle_value'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            op
                        </Field>
                        <Value name='VALUE'>
                            <Block type='read_ohlc_obj'>
                                <Field name='OHLCFIELD_LIST'>open</Field>
                                <Value name='OHLCOBJ'>
                                    <Block type='read_ohlc'>
                                        <Field name='OHLCFIELD_LIST'>open</Field>
                                        <Field name='CANDLEINTERVAL_LIST'>default</Field>
                                        <Value name='CANDLEINDEX'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>1</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Value>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='candle_list'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            candle_list
                        </Field>
                        <Value name='VALUE'>
                            <Block type='ohlc_values'>
                                <Field name='OHLCFIELD_LIST'>open</Field>
                                <Field name='CANDLEINTERVAL_LIST'>default</Field>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='candle_list_1'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            cl
                        </Field>
                        <Value name='VALUE'>
                            <Block type='ohlc_values_in_list'>
                                <Field name='OHLCFIELD_LIST'>open</Field>
                                <Value name='OHLCLIST'>
                                    <Block type='ohlc'>
                                        <Field name='CANDLEINTERVAL_LIST'>default</Field>
                                    </Block>
                                </Value>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='get_candle'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            candle_open_price
                        </Field>
                        <Value name='VALUE'>
                            <Block type='read_ohlc_obj'>
                                <Field name='OHLCFIELD_LIST'>epoch</Field>
                                <Value name='OHLCOBJ'>
                                    <Block type='get_ohlc'>
                                        <Field name='CANDLEINTERVAL_LIST'>default</Field>
                                        <Value name='CANDLEINDEX'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>2</Field>
                                            </Shadow>
                                        </Value>
                                    </Block>
                                </Value>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='check_result'>
                    <Block type='after_purchase'>
                        <Statement name='AFTERPURCHASE_STACK'>
                            <Block type='controls_if'>
                                <Value name='IF0'>
                                    <Block type='contract_check_result'>
                                        <Field name='CHECK_RESULT'>win</Field>
                                    </Block>
                                </Value>
                                <Statement name='DO0'>
                                    <Block type='trade_again' />
                                </Statement>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='sell_pl'>
                    <Block type='during_purchase'>
                        <Statement name='DURING_PURCHASE_STACK'>
                            <Block type='controls_if'>
                                <Value name='IF0'>
                                    <Block type='check_sell' />
                                </Value>
                                <Statement name='DO0'>
                                    <Block type='controls_if'>
                                        <Value name='IF0'>
                                            <Block type='logic_compare'>
                                                <Field name='OP'>EQ</Field>
                                                <Value name='A'>
                                                    <Block type='sell_price' />
                                                </Value>
                                                <Value name='B'>
                                                    <Block type='variables_get'>
                                                        <Field name='VAR' variabletype=''>
                                                            stake
                                                        </Field>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Value>
                                        <Statement name='DO0'>
                                            <Block type='sell_at_market' />
                                        </Statement>
                                    </Block>
                                </Statement>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='if-return'>
                    <Block type='procedures_defreturn'>
                        <Mutation>
                            <Arg name='x' />
                        </Mutation>
                        <Field name='NAME'>do something</Field>
                        <Statement name='STACK'>
                            <Block type='procedures_ifreturn'>
                                <Mutation value='1' />
                                <Value name='CONDITION'>
                                    <Block type='logic_compare'>
                                        <Field name='OP'>EQ</Field>
                                        <Value name='A'>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    x
                                                </Field>
                                            </Block>
                                        </Value>
                                        <Value name='B'>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    x
                                                </Field>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Value>
                                <Value name='VALUE'>
                                    <Block type='text'>
                                        <Field name='TEXT'>x must be positive or zero</Field>
                                    </Block>
                                </Value>
                            </Block>
                        </Statement>
                        <Value name='RETURN'>
                            <Block type='math_single'>
                                <Field name='OP'>ROOT</Field>
                                <Value name='NUM'>
                                    <Shadow type='math_number'>
                                        <Field name='NUM'>9</Field>
                                    </Shadow>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            x
                                        </Field>
                                    </Block>
                                </Value>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='notify_telegram'>
                    <Block type='notify_telegram'>
                        <Value name='TELEGRAM_ACCESS_TOKEN'>
                            <Shadow type='text'>
                                <Field name='TEXT' />
                            </Shadow>
                            <Block type='variables_get'>
                                <Field name='VAR' variabletype=''>
                                    access_token
                                </Field>
                            </Block>
                        </Value>
                        <Value name='TELEGRAM_CHAT_ID'>
                            <Shadow type='text'>
                                <Field name='TEXT' />
                            </Shadow>
                            <Block type='variables_get'>
                                <Field name='VAR' variabletype=''>
                                    chat_id
                                </Field>
                            </Block>
                        </Value>
                        <Value name='TELEGRAM_MESSAGE'>
                            <Shadow type='text'>
                                <Field name='TEXT'>Enjoy!</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Example>
                <Example id='epoch'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            candle
                        </Field>
                        <Value name='VALUE'>
                            <Block type='read_ohlc'>
                                <Field name='OHLCFIELD_LIST'>open</Field>
                                <Field name='CANDLEINTERVAL_LIST'>default</Field>
                                <Value name='CANDLEINDEX'>
                                    <Shadow type='math_number'>
                                        <Field name='NUM'>1</Field>
                                    </Shadow>
                                </Value>
                            </Block>
                        </Value>
                        <Next>
                            <Block type='variables_set'>
                                <Field name='VAR' variabletype=''>
                                    Open Time
                                </Field>
                                <Value name='VALUE'>
                                    <Block type='read_ohlc_obj'>
                                        <Field name='OHLCFIELD_LIST'>epoch</Field>
                                        <Value name='OHLCOBJ'>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    candle
                                                </Field>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Value>
                                <Next>
                                    <Block type='variables_set'>
                                        <Field name='VAR' variabletype=''>
                                            Open Time
                                        </Field>
                                        <Value name='VALUE'>
                                            <Block type='math_arithmetic'>
                                                <Field name='OP'>MINUS</Field>
                                                <Value name='A'>
                                                    <Shadow type='math_number'>
                                                        <Field name='NUM'>1</Field>
                                                    </Shadow>
                                                    <Block type='epoch' />
                                                </Value>
                                                <Value name='B'>
                                                    <Shadow type='math_number'>
                                                        <Field name='NUM'>1</Field>
                                                    </Shadow>
                                                    <Block type='variables_get'>
                                                        <Field name='VAR' variabletype=''>
                                                            Open Time
                                                        </Field>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Value>
                                        <Next>
                                            <Block type='controls_if'>
                                                <Value name='IF0'>
                                                    <Block type='logic_compare'>
                                                        <Field name='OP'>GTE</Field>
                                                        <Value name='A'>
                                                            <Block type='variables_get'>
                                                                <Field name='VAR' variabletype=''>
                                                                    Time Since Candle Opened
                                                                </Field>
                                                            </Block>
                                                        </Value>
                                                        <Value name='B'>
                                                            <Block type='math_number'>
                                                                <Field name='NUM'>30</Field>
                                                            </Block>
                                                        </Value>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Next>
                            </Block>
                        </Next>
                    </Block>
                </Example>
                <Example id='totimestamp'>
                    <Block type='before_purchase'>
                        <Statement name='BEFOREPURCHASE_STACK'>
                            <Block type='controls_if'>
                                <Value name='IF0'>
                                    <Block type='logic_compare'>
                                        <Field name='OP'>EQ</Field>
                                        <Value name='A'>
                                            <Block type='epoch' />
                                        </Value>
                                        <Value name='B'>
                                            <Block type='totimestamp'>
                                                <Value name='DATETIME'>
                                                    <Shadow type='text'>
                                                        <Field name='TEXT'>1957-08-31 00:00:00</Field>
                                                    </Shadow>
                                                </Value>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Value>
                                <Statement name='DO0'>
                                    <Block type='purchase'>
                                        <Field name='PURCHASE_LIST'>CALL</Field>
                                    </Block>
                                </Statement>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='todatetime'>
                    <Block type='notify'>
                        <Field name='NOTIFICATION_TYPE'>success</Field>
                        <Field name='NOTIFICATION_SOUND'>silent</Field>
                        <Value name='MESSAGE'>
                            <Shadow type='text'>
                                <Field name='TEXT'>abc</Field>
                            </Shadow>
                            <Block type='todatetime'>
                                <Value name='TIMESTAMP'>
                                    <Shadow type='math_number'>
                                        <Field name='NUM'>0</Field>
                                    </Shadow>
                                    <Block type='epoch' />
                                </Value>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='constrain'>
                    <Block type='math_constrain'>
                        <Value name='VALUE'>
                            <Block type='math_number'>
                                <Field name='NUM'>5</Field>
                            </Block>
                        </Value>
                        <Value name='LOW'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Shadow>
                        </Value>
                        <Value name='HIGH'>
                            <Shadow type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Shadow>
                        </Value>
                    </Block>
                </Example>
                <Example id='controls_if'>
                    <Block type='controls_if'>
                        <Mutation elseif='1' else='1' />
                        <Value name='IF0'>
                            <Block type='logic_compare'>
                                <Field name='OP'>EQ</Field>
                                <Value name='A'>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            var1
                                        </Field>
                                    </Block>
                                </Value>
                                <Value name='B'>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            var2
                                        </Field>
                                    </Block>
                                </Value>
                            </Block>
                        </Value>
                        <Value name='IF1'>
                            <Block type='logic_compare'>
                                <Field name='OP'>EQ</Field>
                                <Value name='A'>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            var3
                                        </Field>
                                    </Block>
                                </Value>
                                <Value name='B'>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            var4
                                        </Field>
                                    </Block>
                                </Value>
                            </Block>
                        </Value>
                    </Block>
                </Example>
                <Example id='compare_logic'>
                    <Block type='logic_compare'>
                        <Field name='OP'>EQ</Field>
                    </Block>
                </Example>
                <Example id='compare_logic_1'>
                    <Block type='logic_operation'>
                        <Field name='OP'>AND</Field>
                    </Block>
                </Example>
                <Example id='repeat_while'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            x
                        </Field>
                        <Value name='VALUE'>
                            <Block type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Block>
                        </Value>
                        <Next>
                            <Block type='controls_whileUntil'>
                                <Field name='MODE'>WHILE</Field>
                                <Value name='BOOL'>
                                    <Block type='logic_compare'>
                                        <Field name='OP'>LTE</Field>
                                        <Value name='A'>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    x
                                                </Field>
                                            </Block>
                                        </Value>
                                        <Value name='B'>
                                            <Block type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Value>
                                <Statement name='DO'>
                                    <Block type='math_change'>
                                        <Field name='VAR' variabletype=''>
                                            x
                                        </Field>
                                        <Value name='DELTA'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>1</Field>
                                            </Shadow>
                                        </Value>
                                        <Next>
                                            <Block type='notify'>
                                                <Field name='NOTIFICATION_TYPE'>success</Field>
                                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                                <Value name='MESSAGE'>
                                                    <Shadow type='text'>
                                                        <Field name='TEXT'>abc</Field>
                                                    </Shadow>
                                                    <Block type='variables_get'>
                                                        <Field name='VAR' variabletype=''>
                                                            x
                                                        </Field>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Statement>
                            </Block>
                        </Next>
                    </Block>
                </Example>
                <Example id='repeat_until'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            x
                        </Field>
                        <Value name='VALUE'>
                            <Block type='math_number'>
                                <Field name='NUM'>20</Field>
                            </Block>
                        </Value>
                        <Next>
                            <Block type='controls_whileUntil'>
                                <Field name='MODE'>UNTIL</Field>
                                <Value name='BOOL'>
                                    <Block type='logic_compare'>
                                        <Field name='OP'>EQ</Field>
                                        <Value name='A'>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    x
                                                </Field>
                                            </Block>
                                        </Value>
                                        <Value name='B'>
                                            <Block type='math_number'>
                                                <Field name='NUM'>10</Field>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Value>
                                <Statement name='DO'>
                                    <Block type='math_change'>
                                        <Field name='VAR' variabletype=''>
                                            x
                                        </Field>
                                        <Value name='DELTA'>
                                            <Shadow type='math_number'>
                                                <Field name='NUM'>-1</Field>
                                            </Shadow>
                                        </Value>
                                        <Next>
                                            <Block type='notify'>
                                                <Field name='NOTIFICATION_TYPE'>success</Field>
                                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                                <Value name='MESSAGE'>
                                                    <Shadow type='text'>
                                                        <Field name='TEXT'>abc</Field>
                                                    </Shadow>
                                                    <Block type='variables_get'>
                                                        <Field name='VAR' variabletype=''>
                                                            x
                                                        </Field>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Statement>
                            </Block>
                        </Next>
                    </Block>
                </Example>
                <Example id='controls_for'>
                    <Block type='controls_for'>
                        <Field name='VAR' variabletype=''>
                            i
                        </Field>
                        <Value name='FROM'>
                            <Block type='math_number'>
                                <Field name='NUM'>0</Field>
                            </Block>
                        </Value>
                        <Value name='TO'>
                            <Block type='math_number'>
                                <Field name='NUM'>10</Field>
                            </Block>
                        </Value>
                        <Value name='BY'>
                            <Block type='math_number'>
                                <Field name='NUM'>2</Field>
                            </Block>
                        </Value>
                        <Statement name='DO'>
                            <Block type='notify'>
                                <Field name='NOTIFICATION_TYPE'>success</Field>
                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                <Value name='MESSAGE'>
                                    <Shadow type='text'>
                                        <Field name='TEXT'>abc</Field>
                                    </Shadow>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            i
                                        </Field>
                                    </Block>
                                </Value>
                            </Block>
                        </Statement>
                    </Block>
                </Example>
                <Example id='controls_forEach'>
                    <Block type='lists_create_with'>
                        <Field name='VARIABLE'>list</Field>
                        <Statement name='STACK'>
                            <Block type='lists_statement'>
                                <Value name='VALUE'>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            item1
                                        </Field>
                                    </Block>
                                </Value>
                                <Next>
                                    <Block type='lists_statement'>
                                        <Value name='VALUE'>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    item2
                                                </Field>
                                            </Block>
                                        </Value>
                                        <Next>
                                            <Block type='lists_statement'>
                                                <Value name='VALUE'>
                                                    <Block type='variables_get'>
                                                        <Field name='VAR' variabletype=''>
                                                            item3
                                                        </Field>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Next>
                            </Block>
                        </Statement>
                        <Next>
                            <Block type='controls_forEach'>
                                <Field name='VAR' variabletype=''>
                                    i
                                </Field>
                                <Value name='LIST'>
                                    <Block type='variables_get'>
                                        <Field name='VAR' variabletype=''>
                                            list
                                        </Field>
                                    </Block>
                                </Value>
                                <Statement name='DO'>
                                    <Block type='notify'>
                                        <Field name='NOTIFICATION_TYPE'>success</Field>
                                        <Field name='NOTIFICATION_SOUND'>silent</Field>
                                        <Value name='MESSAGE'>
                                            <Shadow type='text'>
                                                <Field name='TEXT'>abc</Field>
                                            </Shadow>
                                            <Block type='variables_get'>
                                                <Field name='VAR' variabletype=''>
                                                    i
                                                </Field>
                                            </Block>
                                        </Value>
                                    </Block>
                                </Statement>
                            </Block>
                        </Next>
                    </Block>
                </Example>
                <Example id='break_out'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            x
                        </Field>
                        <Value name='VALUE'>
                            <Block type='logic_boolean'>
                                <Field name='BOOL'>TRUE</Field>
                            </Block>
                        </Value>
                        <Next>
                            <Block type='controls_repeat'>
                                <Field name='TIMES'>10</Field>
                                <Statement name='DO'>
                                    <Block type='controls_if'>
                                        <Value name='IF0'>
                                            <Block type='logic_negate'>
                                                <Value name='BOOL'>
                                                    <Block type='variables_get'>
                                                        <Field name='VAR' variabletype=''>
                                                            x
                                                        </Field>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Value>
                                        <Statement name='DO0'>
                                            <Block type='controls_flow_statements'>
                                                <Field name='FLOW'>BREAK</Field>
                                            </Block>
                                        </Statement>
                                        <Next>
                                            <Block type='notify'>
                                                <Field name='NOTIFICATION_TYPE'>success</Field>
                                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                                <Value name='MESSAGE'>
                                                    <Shadow type='text'>
                                                        <Field name='TEXT'>abc</Field>
                                                    </Shadow>
                                                </Value>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Statement>
                            </Block>
                        </Next>
                    </Block>
                </Example>
                <Example id='continue'>
                    <Block type='variables_set'>
                        <Field name='VAR' variabletype=''>
                            x
                        </Field>
                        <Value name='VALUE'>
                            <Block type='logic_boolean'>
                                <Field name='BOOL'>FALSE</Field>
                            </Block>
                        </Value>
                        <Next>
                            <Block type='controls_repeat'>
                                <Field name='TIMES'>10</Field>
                                <Statement name='DO'>
                                    <Block type='controls_if'>
                                        <Value name='IF0'>
                                            <Block type='logic_negate'>
                                                <Value name='BOOL'>
                                                    <Block type='variables_get'>
                                                        <Field name='VAR' variabletype=''>
                                                            x
                                                        </Field>
                                                    </Block>
                                                </Value>
                                            </Block>
                                        </Value>
                                        <Statement name='DO0'>
                                            <Block type='variables_set'>
                                                <Field name='VAR' variabletype=''>
                                                    x
                                                </Field>
                                                <Value name='VALUE'>
                                                    <Block type='logic_boolean'>
                                                        <Field name='BOOL'>TRUE</Field>
                                                    </Block>
                                                </Value>
                                                <Next>
                                                    <Block type='controls_flow_statements'>
                                                        <Field name='FLOW'>CONTINUE</Field>
                                                    </Block>
                                                </Next>
                                            </Block>
                                        </Statement>
                                        <Next>
                                            <Block type='notify'>
                                                <Field name='NOTIFICATION_TYPE'>success</Field>
                                                <Field name='NOTIFICATION_SOUND'>silent</Field>
                                                <Value name='MESSAGE'>
                                                    <Shadow type='text'>
                                                        <Field name='TEXT'>abc</Field>
                                                    </Shadow>
                                                </Value>
                                            </Block>
                                        </Next>
                                    </Block>
                                </Statement>
                            </Block>
                        </Next>
                    </Block>
                </Example>
            </Examples>
        </Xml>
    );

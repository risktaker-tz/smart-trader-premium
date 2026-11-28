import { localize } from '@deriv-com/translations';

const generateErrorMessage = (block_type, missing_space = 'workspace') => {
    return {
        missing: localize('The {{block_type}} block is mandatory and cannot be deleted/disabled.', {
            block_type,
        }),
        misplaced: localize('The {{block_type}} block is misplaced from {{missing_space}}.', {
            block_type,
            missing_space,
        }),
        disabled: localize('The {{block_type}} block is mandatory and cannot be deleted/disabled.', {
            block_type,
        }),
        default: localize('The {{block_type}} block is mandatory and cannot be deleted/disabled.', {
            block_type,
        }),
    };
};

export const error_message_map = () => ({
    trade_definition: generateErrorMessage('Trade parameters'),
    trade_parameters: generateErrorMessage('Trade parameters'),
    before_purchase: generateErrorMessage('Purchase conditions'),
    purchase_conditions: generateErrorMessage('Purchase conditions'),
    purchase: generateErrorMessage('Purchase', 'purchase conditions'),
    purchase_candle_open_rise_fall: generateErrorMessage('Candle-open Rise/Fall entry', 'purchase conditions'),
    purchase_strict_candle_open_rise_fall: generateErrorMessage(
        'Strict candle-open Rise/Fall entry',
        'purchase conditions'
    ),
    purchase_persistent_candle_open_rise_fall: generateErrorMessage(
        'Persistent candle-open Rise/Fall entry',
        'purchase conditions'
    ),
    purchase_over_under_hedge: generateErrorMessage('Purchase hedge pair', 'purchase conditions'),
    purchase_digit_zone_hedge_strategy: generateErrorMessage('Digit-zone hedge strategy', 'purchase conditions'),
    purchase_only_runs_hedge: generateErrorMessage('Only Ups/Downs hedge', 'purchase conditions'),
    purchase_dual_timed_hedge: generateErrorMessage('Timed dual hedge', 'purchase conditions'),
    purchase_dual_single_barrier_hedge: generateErrorMessage('Single-barrier dual hedge', 'purchase conditions'),
    purchase_dual_symmetric_barrier_hedge: generateErrorMessage('Symmetric barrier dual hedge', 'purchase conditions'),
    purchase_digit_match_hedge: generateErrorMessage('Multi-prediction hedge entry', 'purchase conditions'),
    trade_definition_tradeoptions: generateErrorMessage('Trade options', 'trade parameters'),
    trade_definition_stable_tradeoptions: generateErrorMessage('Stable trade options', 'trade parameters'),
    trade_definition_multiplier: generateErrorMessage('Trade options multipliers', 'trade parameters'),
    trade_definition_accumulator: generateErrorMessage('Trade options accumulators', 'trade parameters'),
});

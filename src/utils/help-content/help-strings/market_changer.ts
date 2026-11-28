import { localize } from '@deriv-com/translations';

export default {
    text: () => [
        localize('This block allows you to manually change the active market symbol during bot execution.'),
        localize(
            'The available symbols depend on the market and submarket selected in the main Trade parameters block.'
        ),
        localize(
            'Use this block to implement market switching strategies, such as trading different volatility indices based on market conditions.'
        ),
        localize('Note: Place this block where you want the market switch to occur in your bot workflow.'),
    ],
};

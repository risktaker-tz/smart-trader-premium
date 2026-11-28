import { localize } from '@deriv-com/translations';

export default {
    text: () => [
        localize(
            'This block continues to the next trade cycle and automatically monitors your stop loss and take profit levels. If you have set stop loss or take profit thresholds in the Trade parameters section, this block will automatically check them before each new trade and stop the bot with an alert if any threshold is reached.'
        ),
        localize('The bot will show "Stop loss level reached" or "Take profit level reached" alerts when thresholds are triggered.'),
        localize('Usage: Simply place this block in your After purchase section, and it handles both trade continuation and automatic threshold monitoring.'),
    ],
};

import { localize } from '@deriv-com/translations';

export default {
    text: () => [
        localize(
            'This block sets the maximum loss amount at which your bot will automatically stop trading. Place this block in the "Trade parameters" section. When you use "Trade again" in the "After purchase" section, it will automatically check if the total loss has reached this threshold and stop the bot with an alert.'
        ),
        localize('Example: If you set Stop loss level to 10, the bot will automatically stop when your total loss reaches -10 USD and show an alert.'),
        localize(
            'Usage: 1) Place this block in Trade parameters with your desired loss limit 2) Add "Trade again" block in After purchase section 3) The bot will automatically monitor and stop when threshold is reached.'
        ),
    ],
};

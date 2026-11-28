import { localize } from '@deriv-com/translations';

export default {
    text: () => [
        localize(
            'This block sets the target profit amount at which your bot will automatically stop trading. Place this block in the "Trade parameters" section. When you use "Trade again" in the "After purchase" section, it will automatically check if the total profit has reached this threshold and stop the bot with an alert.'
        ),
        localize('Example: If you set Take profit level to 20, the bot will automatically stop when your total profit reaches 20 USD and show an alert.'),
        localize(
            'Usage: 1) Place this block in Trade parameters with your desired profit target 2) Add "Trade again" block in After purchase section 3) The bot will automatically monitor and stop when threshold is reached.'
        ),
    ],
};

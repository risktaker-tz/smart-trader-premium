import { localize } from '@deriv-com/translations';

export default {
    text: () => [
        localize(
            'This block displays a notification when the stop loss condition is met. It shows the total loss amount in absolute value and ends the execution chain. Nothing can be attached below this block.'
        ),
        localize('Example:'),
    ],
};

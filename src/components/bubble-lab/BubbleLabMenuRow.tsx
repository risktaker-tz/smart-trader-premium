// Bubble Lab menu pieces — the icon and the ON/OFF switch rendered in the
// app menu row directly below "Color modes & themes" (MASTER_IMPLEMENTATION.md §3).
// The row itself toggles the feature; the switch is the visible state.

import { useSyncExternalStore } from 'react';
import { dispatchBubbleLabToggle, isBubbleLabEnabled, subscribeBubbleLabEnabled } from './bubble-lab-preference';

export const BubbleLabMenuIcon = ({ className }: { className?: string }) => (
    <img
        src='/assets/icons/bubble-lab-robot.svg'
        alt=''
        width={16}
        height={16}
        className={className}
        aria-hidden='true'
    />
);

export const BubbleLabMenuSwitch = () => {
    const enabled = useSyncExternalStore(subscribeBubbleLabEnabled, isBubbleLabEnabled, () => false);

    return (
        <span
            className={`bl-menu-switch ${enabled ? 'bl-menu-switch--on' : ''}`}
            role='switch'
            aria-checked={enabled}
            aria-label='Bubble Lab'
            aria-live='polite'
        >
            <span className='bl-menu-switch__thumb' />
        </span>
    );
};

export const toggleBubbleLabFromMenu = () => {
    dispatchBubbleLabToggle(!isBubbleLabEnabled());
};

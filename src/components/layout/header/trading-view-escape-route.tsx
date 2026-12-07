// Return action for the full-view Trading Lab chart toolbar.
import { useSyncExternalStore } from 'react';
import { localize } from '@deriv-com/translations';
import {
    isTradingViewFullViewOpen,
    setTradingViewFullViewOpen,
    subscribeTradingViewFullViewOpen,
} from '@/components/trading-view-chart/full-view-bus';

const TradingViewEscapeRoute = () => {
    const isOpen = useSyncExternalStore(subscribeTradingViewFullViewOpen, isTradingViewFullViewOpen);

    if (!isOpen) return null;

    return (
        <button type='button' className='trading-view-escape-route' onClick={() => setTradingViewFullViewOpen(false)}>
            {localize('Back to Trading Lab')}
        </button>
    );
};

export default TradingViewEscapeRoute;

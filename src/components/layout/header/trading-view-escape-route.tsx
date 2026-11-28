// The escape route for the Trading Lab's full-view Trading View, rendered
// in the app header's left flow right after the live tick price:
// Reports / live price / "Back to Trading Lab". Only visible while the
// full view is open.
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

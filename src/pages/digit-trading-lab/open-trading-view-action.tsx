// The "Open Trading View" card-header action shared by every Live Chart
// card — the Trend/Chart card (all eleven contract families) and the
// Accumulators Chart card. Opens the lab's ONE shared full-view Trading
// View (the app's own charts.deriv.com embed; the escape route lives in
// the app header, right after the live tick price, while it is open).
// Always offered: the hosted chart loads and remembers its own state and
// its built-in symbol search can load any market.
import { setTradingViewFullViewOpen } from '@/components/trading-view-chart/full-view-bus';

const OpenTradingViewAction = () => (
    <button type='button' className='dtl__tv-open' onClick={() => setTradingViewFullViewOpen(true)}>
        Open Trading View
    </button>
);

export default OpenTradingViewAction;

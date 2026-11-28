import TradingViewComponent from '@/components/trading-view-chart/trading-view';

const TradingView = () => {
    return (
        <div className='trading-view' data-testid='dt_trading_view_tab'>
            <TradingViewComponent />
        </div>
    );
};

export default TradingView;


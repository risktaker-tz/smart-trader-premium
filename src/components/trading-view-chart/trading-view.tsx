import './trading-view.scss';

const TradingViewComponent = () => {
    return (
        <div className='trading-view-chart'>
            <iframe
                id='trading-view-iframe'
                title='Deriv TradingView'
                style={{ width: '100%', height: '100%', backgroundColor: 'white' }}
                src='https://charts.deriv.com/deriv?hide-signup=true'
            />
        </div>
    );
};

export default TradingViewComponent;

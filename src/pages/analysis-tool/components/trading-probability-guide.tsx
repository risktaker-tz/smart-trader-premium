import Text from '@/components/shared_ui/text';
import './trading-probability-guide.scss';

const TradingProbabilityGuide = () => {
    return (
        <div className='trading-probability-guide'>
            <div className='trading-probability-guide__header'>
                <Text size='m' weight='bold' color='prominent'>
                    Trading Probability Guide
                </Text>
            </div>

            <div className='trading-probability-guide__content'>
                <div className='trading-probability-guide__section'>
                    <Text size='s' weight='bold' className='trading-probability-guide__subtitle'>Over Probabilities</Text>
                    <table className='trading-probability-guide__table'>
                        <thead>
                            <tr>
                                <th>1</th><th>2</th><th>3</th><th>4</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>90%</td><td>85%</td><td>70%</td><td>60%</td>
                            </tr>
                        </tbody>
                        <thead>
                            <tr>
                                <th>5</th><th>6</th><th>7</th><th>8</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>55%</td><td>40%</td><td>30%</td><td>25%</td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div className='trading-probability-guide__section'>
                    <Text size='s' weight='bold' className='trading-probability-guide__subtitle'>Under Probabilities</Text>
                    <table className='trading-probability-guide__table'>
                        <thead>
                            <tr>
                                <th>1</th><th>2</th><th>3</th><th>4</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>25%</td><td>30%</td><td>40%</td><td>55%</td>
                            </tr>
                        </tbody>
                        <thead>
                            <tr>
                                <th>5</th><th>6</th><th>7</th><th>8</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>60%</td><td>70%</td><td>85%</td><td>90%</td>
                            </tr>
                        </tbody>
                    </table>
                </div>

                <div className='trading-probability-guide__section'>
                    <Text size='s' weight='bold' className='trading-probability-guide__subtitle'>Signal Strength Guide</Text>
                    <table className='trading-probability-guide__table trading-probability-guide__table--signals'>
                        <thead>
                            <tr>
                                <th>Pattern</th>
                                <th>Even/Odd</th>
                                <th>Rise/Fall</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>Strong Signal</td>
                                <td>Above 65%</td>
                                <td>Above 65%</td>
                            </tr>
                            <tr>
                                <td>Moderate Signal</td>
                                <td>55-65%</td>
                                <td>55-65%</td>
                            </tr>
                            <tr>
                                <td>Weak Signal</td>
                                <td>Below 55%</td>
                                <td>Below 55%</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <div className='trading-probability-guide__footer'>
                <Text size='xs' color='less-prominent'>
                    Tip: Combine pattern analysis with probability indicators for better trade decisions.
                </Text>
            </div>
        </div>
    );
};

export default TradingProbabilityGuide;

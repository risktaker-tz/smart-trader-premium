import { useMemo } from 'react';
import Text from '@/components/shared_ui/text';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { TradeType } from '../tabs/tick-patterns/tick-patterns';
import './current-price.scss';

type CurrentPriceProps = {
    tradeType: TradeType;
    tickCount: number;
    overBarrier: number;
    underBarrier: number;
};

const CurrentPrice = ({ tradeType, tickCount, overBarrier, underBarrier }: CurrentPriceProps) => {
    const { quotes, decimalPlaces: streamDecimalPlaces } = useDigitAnalysisContext();

    const lastQuote = quotes[quotes.length - 1];

    // Use decimal places from stream (derived from tick data), fallback to 2
    const decimalPlaces = streamDecimalPlaces ?? 2;

    // Keep as string to preserve trailing zeros
    const currentPrice = lastQuote?.toFixed(decimalPlaces) || 'Loading...';

    const stats = useMemo(() => {
        const relevantQuotes = quotes.slice(-tickCount - 1); // Need +1 for rise/fall

        if (relevantQuotes.length === 0) return {};

        const relevantDigits = relevantQuotes.map(q => Number(q.toFixed(decimalPlaces).slice(-1)));

        if (tradeType === 'rise_fall') {
            let rise = 0;
            let fall = 0;
            for (let i = 1; i < relevantQuotes.length; i++) {
                if (relevantQuotes[i] > relevantQuotes[i - 1]) rise++;
                else if (relevantQuotes[i] < relevantQuotes[i - 1]) fall++;
            }
            return { rise, fall };
        }

        if (tradeType === 'even_odd') {
            let even = 0;
            let odd = 0;
            relevantDigits.slice(1).forEach(d => {
                if (d % 2 === 0) even++;
                else odd++;
            });
            return { even, odd };
        }

        if (tradeType === 'over_under') {
            let over = 0;
            let under = 0;
            relevantDigits.slice(1).forEach(d => {
                if (d > overBarrier) over++;
                if (d < underBarrier) under++;
            });
            return { over, under };
        }

        if (tradeType === 'digit_frequency') {
            const counts = new Array(10).fill(0);
            relevantDigits.slice(1).forEach(d => counts[d]++);
            const max = Math.max(...counts);
            const min = Math.min(...counts);
            const highest = counts.findIndex(c => c === max);
            const lowest = counts.findIndex(c => c === min);
            return { highest, lowest, highestCount: max, lowestCount: min };
        }

        return {};
    }, [quotes, tradeType, tickCount, overBarrier, underBarrier, decimalPlaces]);

    return (
        <div className='current-price'>
            <div className='current-price__header'>
                <Text size='m' weight='bold' color='prominent'>
                    Current Price
                </Text>
            </div>
            <div className='current-price__display'>
                <Text size='xl' weight='bold' className='current-price__value'>
                    {currentPrice}
                </Text>
            </div>
            <div className='current-price__stats'>
                {tradeType === 'rise_fall' && (
                    <>
                        <div className='current-price__stat'>
                            <Text size='s' color='profit-success'>Rise</Text>
                            <Text size='l' weight='bold' color='profit-success'>{(stats as any).rise}</Text>
                        </div>
                        <div className='current-price__stat'>
                            <Text size='s' color='loss-danger'>Fall</Text>
                            <Text size='l' weight='bold' color='loss-danger'>{(stats as any).fall}</Text>
                        </div>
                    </>
                )}
                {tradeType === 'even_odd' && (
                    <>
                        <div className='current-price__stat'>
                            <Text size='s' color='info-blue'>Even</Text>
                            <Text size='l' weight='bold' color='prominent'>{(stats as any).even}</Text>
                        </div>
                        <div className='current-price__stat'>
                            <Text size='s' color='loss-danger'>Odd</Text>
                            <Text size='l' weight='bold' color='prominent'>{(stats as any).odd}</Text>
                        </div>
                    </>
                )}
                {tradeType === 'over_under' && (
                    <>
                        <div className='current-price__stat'>
                            <Text size='s' color='loss-danger'>Over</Text>
                            <Text size='l' weight='bold' color='loss-danger'>{(stats as any).over}</Text>
                        </div>
                        <div className='current-price__stat'>
                            <Text size='s' color='profit-success'>Under</Text>
                            <Text size='l' weight='bold' color='profit-success'>{(stats as any).under}</Text>
                        </div>
                    </>
                )}
                {tradeType === 'digit_frequency' && (
                    <>
                        <div className='current-price__stat'>
                            <Text size='s' color='profit-success'>Highest ({(stats as any).highest})</Text>
                            <Text size='l' weight='bold' color='prominent'>{(stats as any).highestCount}</Text>
                        </div>
                        <div className='current-price__stat'>
                            <Text size='s' color='loss-danger'>Lowest ({(stats as any).lowest})</Text>
                            <Text size='l' weight='bold' color='prominent'>{(stats as any).lowestCount}</Text>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default CurrentPrice;

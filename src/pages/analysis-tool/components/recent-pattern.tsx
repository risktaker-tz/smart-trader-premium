import { useMemo } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { TradeType } from '../tabs/tick-patterns/tick-patterns';
import './recent-pattern.scss';

type RecentPatternProps = {
    tradeType: TradeType;
    overBarrier: number;
    underBarrier: number;
};

const RecentPattern = ({ tradeType, overBarrier, underBarrier }: RecentPatternProps) => {
    const { quotes, decimalPlaces: streamDecimalPlaces } = useDigitAnalysisContext();

    const ticks = useMemo(() => {
        const last50Quotes = quotes.slice(-51); // Need 51 for 50 comparisons
        const result = [];

        if (last50Quotes.length === 0) return [];

        // Use decimal places from stream (derived from API pip_size), fallback to 2
        const decimalPlaces = streamDecimalPlaces ?? 2;

        for (let i = 1; i < last50Quotes.length; i++) {
            const current = last50Quotes[i];
            const prev = last50Quotes[i - 1];
            const digit = Number(current.toFixed(decimalPlaces).slice(-1));

            let type = '';
            let label = '';

            if (tradeType === 'rise_fall') {
                if (current > prev) {
                    type = 'rise';
                    label = 'R';
                } else if (current < prev) {
                    type = 'fall';
                    label = 'F';
                } else {
                    type = 'neutral';
                    label = '-';
                }
            } else if (tradeType === 'even_odd') {
                if (digit % 2 === 0) {
                    type = 'even';
                    label = 'E';
                } else {
                    type = 'odd';
                    label = 'O';
                }
            } else if (tradeType === 'over_under') {
                const isOver = digit > overBarrier;
                const isUnder = digit < underBarrier;

                if (isOver && isUnder) {
                    // Rare case where it matches both (e.g. Over 2, Under 7, Digit 5)
                    // User didn't specify, but let's prioritize Over or show a mix.
                    // Given the visual requirement "Ov in red" and "U in greenish", 
                    // let's show both if possible or just prioritize Over for now as it's usually the 'active' bet.
                    // Actually, let's use a 'both' type to style it uniquely if we wanted, 
                    // but for simplicity and clarity, let's assume they want to see if it hits their criteria.
                    // If I have to pick one, I'll pick Over.
                    type = 'over';
                    label = 'Ov';
                } else if (isOver) {
                    type = 'over';
                    label = 'Ov';
                } else if (isUnder) {
                    type = 'under';
                    label = 'U';
                } else {
                    type = 'neutral';
                    label = '=';
                }
            } else if (tradeType === 'digit_frequency') {
                type = `digit-${digit}`;
                label = String(digit);
            }

            result.push({ type, label, digit });
        }
        return result;
    }, [quotes, tradeType, overBarrier, underBarrier, streamDecimalPlaces]);

    return (
        <div className='recent-pattern'>
            <div className='recent-pattern__header'>
                <Text size='m' weight='bold' color='prominent'>
                    Recent Pattern
                </Text>
            </div>
            <div className='recent-pattern__grid'>
                {ticks.map((tick, index) => (
                    <div
                        key={index}
                        className={classNames('recent-pattern__item', `recent-pattern__item--${tick.type}`)}
                    >
                        <span className='recent-pattern__label'>{tick.label}</span>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default RecentPattern;

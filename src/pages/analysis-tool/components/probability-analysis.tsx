import { useMemo } from 'react';
import Text from '@/components/shared_ui/text';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { TradeType } from '../tabs/tick-patterns/tick-patterns';
import './probability-analysis.scss';

type ProbabilityAnalysisProps = {
    tradeType: TradeType;
    tickCount: number;
    overBarrier: number;
    underBarrier: number;
};

const ProbabilityAnalysis = ({ tradeType, tickCount, overBarrier, underBarrier }: ProbabilityAnalysisProps) => {
    const { quotes, decimalPlaces: streamDecimalPlaces } = useDigitAnalysisContext();

    const stats = useMemo(() => {
        const relevantQuotes = quotes.slice(-tickCount - 1);
        // Use decimal places from stream (derived from API pip_size), fallback to 2
        const decimalPlaces = streamDecimalPlaces ?? 2;
        const relevantDigits = relevantQuotes.map(q => Number(q.toFixed(decimalPlaces).slice(-1)));
        const total = Math.max(1, relevantQuotes.length - 1);

        if (tradeType === 'rise_fall') {
            let rise = 0;
            let fall = 0;
            for (let i = 1; i < relevantQuotes.length; i++) {
                if (relevantQuotes[i] > relevantQuotes[i - 1]) rise++;
                else if (relevantQuotes[i] < relevantQuotes[i - 1]) fall++;
            }
            return [
                { label: 'Rise', value: (rise / total) * 100, color: 'var(--status-success)' },
                { label: 'Fall', value: (fall / total) * 100, color: 'var(--status-danger)' },
            ];
        }

        if (tradeType === 'even_odd') {
            let even = 0;
            let odd = 0;
            relevantDigits.slice(1).forEach(d => {
                if (d % 2 === 0) even++;
                else odd++;
            });
            return [
                { label: 'Even', value: (even / total) * 100, color: 'var(--brand-info)' },
                { label: 'Odd', value: (odd / total) * 100, color: 'var(--status-danger)' },
            ];
        }

        if (tradeType === 'over_under') {
            let over = 0;
            let under = 0;
            relevantDigits.slice(1).forEach(d => {
                if (d > overBarrier) over++;
                if (d < underBarrier) under++;
            });
            return [
                { label: 'Over', value: (over / total) * 100, color: 'var(--status-danger)' },
                { label: 'Under', value: (under / total) * 100, color: 'var(--status-success)' },
            ];
        }

        if (tradeType === 'digit_frequency') {
            const counts = new Array(10).fill(0);
            relevantDigits.slice(1).forEach(d => counts[d]++);

            const max = Math.max(...counts);
            const min = Math.min(...counts);

            return counts.map((count, digit) => {
                let color = 'var(--brand-info)'; // Normal: Blueish
                if (count === max) color = 'var(--status-success)'; // Most: Greenish
                if (count === min) color = 'var(--status-danger)'; // Least: Reddish

                return {
                    label: String(digit),
                    value: (count / total) * 100,
                    color: color,
                };
            });
        }

        return [];
    }, [quotes, tradeType, tickCount, overBarrier, underBarrier, streamDecimalPlaces]);

    return (
        <div className='probability-analysis'>
            <div className='probability-analysis__header'>
                <Text size='m' weight='bold' color='prominent'>
                    Probability Analysis
                </Text>
            </div>
            <div className='probability-analysis__bars'>
                {stats.map((stat, index) => (
                    <div key={index} className='probability-analysis__bar-container'>
                        <div className='probability-analysis__labels'>
                            <Text size='xs'>{stat.label}</Text>
                            <Text size='xs' weight='bold'>{stat.value.toFixed(1)}%</Text>
                        </div>
                        <div className='probability-analysis__track'>
                            <div
                                className='probability-analysis__fill'
                                style={{ width: `${stat.value}%`, backgroundColor: stat.color }}
                            />
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default ProbabilityAnalysis;

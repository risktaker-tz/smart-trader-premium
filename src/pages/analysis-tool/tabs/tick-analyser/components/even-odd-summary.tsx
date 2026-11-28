import { useMemo, useState, useEffect, useRef } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import './even-odd-summary.scss';

type EvenOddSummaryProps = {
    tickCount: number;
};

const EVEN_DIGITS = [0, 2, 4, 6, 8];

const EvenOddSummary = ({ tickCount }: EvenOddSummaryProps) => {
    const { quotes, decimalPlaces: streamDecimalPlaces, isLoading, error } = useDigitAnalysisContext();
    const [consecutiveCount, setConsecutiveCount] = useState(0);
    const [currentType, setCurrentType] = useState<'even' | 'odd' | null>(null);
    const lastProcessedQuoteRef = useRef<number | null>(null);
    const currentTypeRef = useRef<'even' | 'odd' | null>(null);

    const stats = useMemo(() => {
        if (!quotes.length || streamDecimalPlaces === null) {
            return { evenCount: 0, oddCount: 0, evenPercentage: 0, oddPercentage: 0, last10: [] as ('E' | 'O')[] };
        }

        const decimalPlaces = streamDecimalPlaces ?? 2;
        const relevantQuotes = quotes.slice(-tickCount);
        const digits = relevantQuotes.map(q => {
            const formatted = q.toFixed(decimalPlaces);
            return Number(formatted.slice(-1));
        });

        let evenCount = 0;
        digits.forEach(d => {
            if (EVEN_DIGITS.includes(d)) evenCount += 1;
        });

        const oddCount = digits.length - evenCount;
        const total = digits.length || 1;
        const evenPercentage = (evenCount / total) * 100;
        const oddPercentage = (oddCount / total) * 100;

        // Last 10 live digits as E/O
        const last10Digits = digits.slice(-10);
        const last10 = last10Digits.map(d => (EVEN_DIGITS.includes(d) ? 'E' : 'O') as 'E' | 'O');

        return { evenCount, oddCount, evenPercentage, oddPercentage, last10 };
    }, [quotes, streamDecimalPlaces, tickCount]);

    // Track consecutive occurrences
    useEffect(() => {
        if (!quotes.length || streamDecimalPlaces === null) {
            currentTypeRef.current = null;
            lastProcessedQuoteRef.current = null;
            setConsecutiveCount(0);
            setCurrentType(null);
            return;
        }

        const decimalPlaces = streamDecimalPlaces ?? 2;
        const lastQuote = quotes[quotes.length - 1];
        if (!lastQuote) return;

        if (lastProcessedQuoteRef.current === lastQuote) return;
        lastProcessedQuoteRef.current = lastQuote;

        const formatted = lastQuote.toFixed(decimalPlaces);
        const lastDigit = Number(formatted.slice(-1));
        const isEven = EVEN_DIGITS.includes(lastDigit);
        const newType = isEven ? 'even' : 'odd';

        if (newType === currentTypeRef.current) {
            setConsecutiveCount(prev => prev + 1);
        } else {
            currentTypeRef.current = newType;
            setCurrentType(newType);
            setConsecutiveCount(1);
        }
    }, [quotes, streamDecimalPlaces]);

    if (isLoading) {
        return (
            <div className='even-odd-summary'>
                <div className='even-odd-summary__header'>
                    <Text size='m' weight='bold' color='prominent'>Even Odd Summary</Text>
                </div>
                <div className='even-odd-summary__loading'>
                    <Text size='xs' color='less-prominent'>Loading...</Text>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className='even-odd-summary'>
                <div className='even-odd-summary__header'>
                    <Text size='m' weight='bold' color='prominent'>Even Odd Summary</Text>
                </div>
                <div className='even-odd-summary__error'>
                    <Text size='xs' color='loss-danger'>{error}</Text>
                </div>
            </div>
        );
    }

    const showCounter = consecutiveCount > 0 && currentType !== null;

    return (
        <div className='even-odd-summary'>
            <div className='even-odd-summary__header'>
                <Text size='m' weight='bold' color='prominent'>Even Odd Summary</Text>
                {showCounter && (
                    <div
                        className={classNames('even-odd-summary__counter', {
                            'even-odd-summary__counter--even': currentType === 'even',
                            'even-odd-summary__counter--odd': currentType === 'odd',
                        })}
                    >
                        <Text size='xs' weight='bold' color='colored-background'>
                            {consecutiveCount}x {currentType === 'even' ? 'Even' : 'Odd'}
                        </Text>
                    </div>
                )}
            </div>

            {/* Last 10 live E/O string */}
            <div className='even-odd-summary__live-strip'>
                {stats.last10.map((letter, i) => (
                    <span
                        key={i}
                        className={classNames('even-odd-summary__live-char', {
                            'even-odd-summary__live-char--even': letter === 'E',
                            'even-odd-summary__live-char--odd': letter === 'O',
                        })}
                    >
                        {letter}
                    </span>
                ))}
            </div>

            {/* Percentage competition bar */}
            <div className='even-odd-summary__bar-section'>
                <div className='even-odd-summary__bar-labels'>
                    <span className='even-odd-summary__bar-label even-odd-summary__bar-label--even'>
                        Even
                    </span>
                    <span className='even-odd-summary__bar-label even-odd-summary__bar-label--odd'>
                        Odd
                    </span>
                </div>
                <div className='even-odd-summary__bar-track'>
                    <div
                        className='even-odd-summary__bar-fill even-odd-summary__bar-fill--even'
                        style={{ width: `${stats.evenPercentage}%` }}
                    />
                    <div
                        className='even-odd-summary__bar-fill even-odd-summary__bar-fill--odd'
                        style={{ width: `${stats.oddPercentage}%` }}
                    />
                </div>
                <div className='even-odd-summary__bar-pcts'>
                    <span className='even-odd-summary__bar-pct even-odd-summary__bar-pct--even'>
                        {stats.evenPercentage.toFixed(1)}%
                    </span>
                    <span className='even-odd-summary__bar-pct even-odd-summary__bar-pct--odd'>
                        {stats.oddPercentage.toFixed(1)}%
                    </span>
                </div>
            </div>

            {/* Count boxes */}
            <div className='even-odd-summary__counts'>
                <div className='even-odd-summary__count-box even-odd-summary__count-box--even'>
                    <span className='even-odd-summary__count-value'>{stats.evenCount}</span>
                    <span className='even-odd-summary__count-label'>Even</span>
                </div>
                <div className='even-odd-summary__count-box even-odd-summary__count-box--odd'>
                    <span className='even-odd-summary__count-value'>{stats.oddCount}</span>
                    <span className='even-odd-summary__count-label'>Odd</span>
                </div>
            </div>
        </div>
    );
};

export default EvenOddSummary;
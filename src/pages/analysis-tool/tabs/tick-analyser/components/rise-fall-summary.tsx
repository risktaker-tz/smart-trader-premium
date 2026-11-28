import { useMemo, useState, useEffect, useRef } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import './rise-fall-summary.scss';

type RiseFallSummaryProps = {
    tickCount: number;
};

const RiseFallSummary = ({ tickCount }: RiseFallSummaryProps) => {
    const { quotes, isLoading, error } = useDigitAnalysisContext();
    const [consecutiveCount, setConsecutiveCount] = useState(0);
    const [currentType, setCurrentType] = useState<'rise' | 'fall' | null>(null);
    const lastProcessedQuoteRef = useRef<number | null>(null);
    const currentTypeRef = useRef<'rise' | 'fall' | null>(null);

    const stats = useMemo(() => {
        if (quotes.length < 2) {
            return { riseCount: 0, fallCount: 0, risePercentage: 0, fallPercentage: 0, last10: [] as ('R' | 'F')[] };
        }

        const relevantQuotes = quotes.slice(-tickCount - 1);
        let riseCount = 0;
        let fallCount = 0;
        const moves: ('R' | 'F')[] = [];

        for (let i = 1; i < relevantQuotes.length; i += 1) {
            const diff = relevantQuotes[i] - relevantQuotes[i - 1];
            if (diff > 0) {
                riseCount += 1;
                moves.push('R');
            } else if (diff < 0) {
                fallCount += 1;
                moves.push('F');
            }
        }

        const totalMoves = riseCount + fallCount || 1;
        const risePercentage = (riseCount / totalMoves) * 100;
        const fallPercentage = (fallCount / totalMoves) * 100;
        const last10 = moves.slice(-10);

        return { riseCount, fallCount, risePercentage, fallPercentage, last10 };
    }, [quotes, tickCount]);

    // Track consecutive occurrences
    useEffect(() => {
        if (quotes.length < 2) {
            currentTypeRef.current = null;
            lastProcessedQuoteRef.current = null;
            setConsecutiveCount(0);
            setCurrentType(null);
            return;
        }

        const lastQuote = quotes[quotes.length - 1];
        const prevQuote = quotes[quotes.length - 2];
        if (!lastQuote || !prevQuote) return;

        if (lastProcessedQuoteRef.current === lastQuote) return;
        lastProcessedQuoteRef.current = lastQuote;

        const diff = lastQuote - prevQuote;
        let newType: 'rise' | 'fall' | null = null;

        if (diff > 0) {
            newType = 'rise';
        } else if (diff < 0) {
            newType = 'fall';
        }

        if (newType && newType === currentTypeRef.current) {
            setConsecutiveCount(prev => prev + 1);
        } else if (newType) {
            currentTypeRef.current = newType;
            setCurrentType(newType);
            setConsecutiveCount(1);
        }
    }, [quotes]);

    if (isLoading) {
        return (
            <div className='rise-fall-summary'>
                <div className='rise-fall-summary__header'>
                    <Text size='m' weight='bold' color='prominent'>Rise and Fall Summary</Text>
                </div>
                <div className='rise-fall-summary__loading'>
                    <Text size='xs' color='less-prominent'>Loading...</Text>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className='rise-fall-summary'>
                <div className='rise-fall-summary__header'>
                    <Text size='m' weight='bold' color='prominent'>Rise and Fall Summary</Text>
                </div>
                <div className='rise-fall-summary__error'>
                    <Text size='xs' color='loss-danger'>{error}</Text>
                </div>
            </div>
        );
    }

    const showCounter = consecutiveCount > 0 && currentType !== null;

    return (
        <div className='rise-fall-summary'>
            <div className='rise-fall-summary__header'>
                <Text size='m' weight='bold' color='prominent'>Rise and Fall Summary</Text>
                {showCounter && (
                    <div
                        className={classNames('rise-fall-summary__counter', {
                            'rise-fall-summary__counter--rise': currentType === 'rise',
                            'rise-fall-summary__counter--fall': currentType === 'fall',
                        })}
                    >
                        <Text size='xs' weight='bold' color='colored-background'>
                            {consecutiveCount}x {currentType === 'rise' ? 'Rise' : 'Fall'}
                        </Text>
                    </div>
                )}
            </div>

            {/* Last 10 live R/F string */}
            <div className='rise-fall-summary__live-strip'>
                {stats.last10.map((letter, i) => (
                    <span
                        key={i}
                        className={classNames('rise-fall-summary__live-char', {
                            'rise-fall-summary__live-char--rise': letter === 'R',
                            'rise-fall-summary__live-char--fall': letter === 'F',
                        })}
                    >
                        {letter}
                    </span>
                ))}
            </div>

            {/* Percentage competition bar */}
            <div className='rise-fall-summary__bar-section'>
                <div className='rise-fall-summary__bar-labels'>
                    <span className='rise-fall-summary__bar-label rise-fall-summary__bar-label--rise'>
                        Rise
                    </span>
                    <span className='rise-fall-summary__bar-label rise-fall-summary__bar-label--fall'>
                        Fall
                    </span>
                </div>
                <div className='rise-fall-summary__bar-track'>
                    <div
                        className='rise-fall-summary__bar-fill rise-fall-summary__bar-fill--rise'
                        style={{ width: `${stats.risePercentage}%` }}
                    />
                    <div
                        className='rise-fall-summary__bar-fill rise-fall-summary__bar-fill--fall'
                        style={{ width: `${stats.fallPercentage}%` }}
                    />
                </div>
                <div className='rise-fall-summary__bar-pcts'>
                    <span className='rise-fall-summary__bar-pct rise-fall-summary__bar-pct--rise'>
                        {stats.risePercentage.toFixed(1)}%
                    </span>
                    <span className='rise-fall-summary__bar-pct rise-fall-summary__bar-pct--fall'>
                        {stats.fallPercentage.toFixed(1)}%
                    </span>
                </div>
            </div>

            {/* Count boxes */}
            <div className='rise-fall-summary__counts'>
                <div className='rise-fall-summary__count-box rise-fall-summary__count-box--rise'>
                    <span className='rise-fall-summary__count-value'>{stats.riseCount}</span>
                    <span className='rise-fall-summary__count-label'>Rise</span>
                </div>
                <div className='rise-fall-summary__count-box rise-fall-summary__count-box--fall'>
                    <span className='rise-fall-summary__count-value'>{stats.fallCount}</span>
                    <span className='rise-fall-summary__count-label'>Fall</span>
                </div>
            </div>
        </div>
    );
};

export default RiseFallSummary;
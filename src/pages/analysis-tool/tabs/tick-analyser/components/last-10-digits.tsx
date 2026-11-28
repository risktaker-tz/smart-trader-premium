import { useMemo } from 'react';
import Text from '@/components/shared_ui/text';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { computeDigitDistributionInsights, extractLastDigits } from '@/utils/digit-distribution-insights';
import { buildDigitStats } from '@/utils/digit-stats';
import './last-10-digits.scss';

type Last10DigitsProps = {
    tickCount: number;
};

const UPPER_DIGITS = [0, 1, 2, 3, 4] as const;
const LOWER_DIGITS = [5, 6, 7, 8, 9] as const;

type InsightData = {
    gainingDigit: number | null;
    gainingDetail: string;
    stableDigit: number | null;
    stableDetail: string;
};

const computeInsights = (
    quotes: number[],
    tickCount: number,
    decimalPlaces: number,
): InsightData => {
    const defaultInsight: InsightData = {
        gainingDigit: null,
        gainingDetail: 'Waiting for data...',
        stableDigit: null,
        stableDetail: 'Waiting for data...',
    };

    if (quotes.length < 20 || decimalPlaces === null) return defaultInsight;

    const relevantQuotes = quotes.slice(-tickCount);
    if (relevantQuotes.length < 20) return defaultInsight;

    const insight = computeDigitDistributionInsights(extractLastDigits(relevantQuotes, decimalPlaces));

    return {
        gainingDigit: insight.gainingDigit,
        gainingDetail: insight.gainingDigit !== null && insight.gainingFrom !== null && insight.gainingTo !== null
            ? `${insight.gainingFrom.toFixed(1)}% → ${insight.gainingTo.toFixed(1)}%`
            : defaultInsight.gainingDetail,
        stableDigit: insight.stableDigit,
        stableDetail: insight.stablePercentage !== null && insight.stableDeviation !== null
            ? `${insight.stablePercentage.toFixed(1)}% · ${insight.stableDeviation.toFixed(1)}% from ideal`
            : defaultInsight.stableDetail,
    };
};

const DigitCell = ({
    digit,
    percentage,
    isActive,
    rankLabel,
}: {
    digit: number;
    percentage: number;
    isActive: boolean;
    rankLabel?: string;
}) => {
    const rankClass =
        rankLabel === 'max'
            ? 'digit-cycle__cell--max'
            : rankLabel === 'second'
            ? 'digit-cycle__cell--second'
            : rankLabel === 'third'
            ? 'digit-cycle__cell--third'
            : rankLabel === 'min'
            ? 'digit-cycle__cell--min'
            : rankLabel === 'secondMin'
            ? 'digit-cycle__cell--second-min'
            : '';

    return (
        <div className={`digit-cycle__cell ${rankClass} ${isActive ? 'digit-cycle__cell--active' : ''}`}>
            <span className='digit-cycle__digit'>{digit}</span>
            <span className='digit-cycle__percent'>{percentage.toFixed(1)}%</span>
            {isActive && <div className='digit-cycle__arrow' />}
        </div>
    );
};

const DigitRow = ({
    digits,
    statsMap,
    latestDigit,
}: {
    digits: readonly number[];
    statsMap: Map<number, { percentage: number; rankLabel?: string }>;
    latestDigit: number | null;
}) => (
    <div className='digit-cycle__row'>
        {digits.map(d => {
            const stat = statsMap.get(d);
            return (
                <DigitCell
                    key={d}
                    digit={d}
                    percentage={stat?.percentage ?? 0}
                    isActive={latestDigit === d}
                    rankLabel={stat?.rankLabel}
                />
            );
        })}
    </div>
);

const InsightBoxes = ({ insights }: { insights: InsightData }) => (
    <div className='digit-cycle__insights'>
        <div className='digit-cycle__insight-box digit-cycle__insight-box--gaining'>
            <span className='digit-cycle__insight-box-label'>Consistently Gaining</span>
            <span className='digit-cycle__insight-box-digit'>
                {insights.gainingDigit !== null ? insights.gainingDigit : '–'}
            </span>
            <span className='digit-cycle__insight-box-detail'>{insights.gainingDetail}</span>
        </div>
        <div className='digit-cycle__insight-box digit-cycle__insight-box--stable'>
            <span className='digit-cycle__insight-box-label'>Maintaining Distribution</span>
            <span className='digit-cycle__insight-box-digit'>
                {insights.stableDigit !== null ? insights.stableDigit : '–'}
            </span>
            <span className='digit-cycle__insight-box-detail'>{insights.stableDetail}</span>
        </div>
    </div>
);

const Last10Digits = ({ tickCount }: Last10DigitsProps) => {
    const { quotes, latestDigit, decimalPlaces: streamDecimalPlaces, isLoading, error } =
        useDigitAnalysisContext();

    const statsMap = useMemo(() => {
        if (!quotes.length || streamDecimalPlaces === null) {
            return new Map<number, { percentage: number; rankLabel?: string }>();
        }

        const decimalPlaces = streamDecimalPlaces ?? 2;
        const relevantQuotes = quotes.slice(-tickCount);
        const digits = relevantQuotes.map(q => {
            const formatted = q.toFixed(decimalPlaces);
            return Number(formatted.slice(-1));
        });

        const digitCounts = new Array(10).fill(0) as number[];
        digits.forEach(d => {
            digitCounts[d] += 1;
        });

        const rankedStats = buildDigitStats(digitCounts, digits.length);

        const map = new Map<number, { percentage: number; rankLabel?: string }>();
        rankedStats.forEach(stat => {
            map.set(stat.digit, {
                percentage: stat.percentage,
                rankLabel: stat.rankLabel,
            });
        });

        return map;
    }, [quotes, streamDecimalPlaces, tickCount]);

    const insights = useMemo(() => {
        return computeInsights(quotes, tickCount, streamDecimalPlaces ?? 2);
    }, [quotes, tickCount, streamDecimalPlaces]);

    if (isLoading) {
        return (
            <div className='digit-cycle'>
                <div className='digit-cycle__header'>
                    <Text size='m' weight='bold' color='prominent'>
                        Live Digit Distribution
                    </Text>
                </div>
                <div className='digit-cycle__loading'>
                    <Text size='xs' color='less-prominent'>Loading...</Text>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className='digit-cycle'>
                <div className='digit-cycle__header'>
                    <Text size='m' weight='bold' color='prominent'>
                        Live Digit Distribution
                    </Text>
                </div>
                <div className='digit-cycle__error'>
                    <Text size='xs' color='loss-danger'>{error}</Text>
                </div>
            </div>
        );
    }

    return (
        <div className='digit-cycle'>
            <div className='digit-cycle__header'>
                <Text size='m' weight='bold' color='prominent'>
                    Live Digit Distribution
                </Text>
            </div>
            <div className='digit-cycle__wheel'>
                <DigitRow digits={UPPER_DIGITS} statsMap={statsMap} latestDigit={latestDigit} />
                <div className='digit-cycle__divider' />
                <DigitRow digits={LOWER_DIGITS} statsMap={statsMap} latestDigit={latestDigit} />
            </div>
            <InsightBoxes insights={insights} />
        </div>
    );
};

export default Last10Digits;

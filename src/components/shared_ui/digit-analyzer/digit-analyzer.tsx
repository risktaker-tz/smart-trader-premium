import { useCallback, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import Button from '@/components/shared_ui/button';
import Loading from '@/components/shared_ui/loading';
import { buildDigitStats } from '@/utils/digit-stats';
import { clampNumber, useDigitAnalysisContext } from './digit-analysis-context';
import './digit-analyzer.scss';

const formatPercentage = (value: number) => `${value.toFixed(1)}%`;

const MIN_TICK_COUNT = 10;
const MAX_TICK_COUNT = 1000;
const STORAGE_KEY = 'analysis_digits_tick_count';

const getStoredTickCount = () => {
    if (typeof window === 'undefined') return MAX_TICK_COUNT;
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return MAX_TICK_COUNT;
    const parsed = Number(stored);
    if (!Number.isFinite(parsed)) return MAX_TICK_COUNT;
    return clampNumber(Math.floor(parsed), MIN_TICK_COUNT, MAX_TICK_COUNT);
};

const DigitAnalyzer = () => {
    const initialTickCount = getStoredTickCount();
    const [appliedTickCount, setAppliedTickCount] = useState(initialTickCount);
    const [draftTickCount, setDraftTickCount] = useState(String(initialTickCount));
    const [inputError, setInputError] = useState<string | null>(null);

    const { digits, latestDigit, isLoading, error } = useDigitAnalysisContext();

    useEffect(() => {
        if (typeof window === 'undefined') return;
        window.localStorage.setItem(STORAGE_KEY, String(appliedTickCount));
    }, [appliedTickCount]);

    const sanitizeValue = (value: string) => value.replace(/[^0-9]/g, '');

    const applyTickCount = useCallback(
        (value: string) => {
            const sanitized = sanitizeValue(value);
            if (!sanitized) {
                setInputError(`Enter a number between ${MIN_TICK_COUNT} and ${MAX_TICK_COUNT}`);
                setDraftTickCount(String(appliedTickCount));
                return;
            }

            const numericValue = Number(sanitized);
            const clamped = clampNumber(Math.floor(numericValue), MIN_TICK_COUNT, MAX_TICK_COUNT);
            if (!Number.isFinite(numericValue)) {
                setInputError(`Enter a number between ${MIN_TICK_COUNT} and ${MAX_TICK_COUNT}`);
                setDraftTickCount(String(appliedTickCount));
                return;
            }

            setInputError(null);
            setAppliedTickCount(clamped);
            setDraftTickCount(String(clamped));
        },
        [appliedTickCount]
    );

    const handleBlur = () => applyTickCount(draftTickCount);
    const handleSave = () => applyTickCount(draftTickCount);

    const handleInputChange: React.ChangeEventHandler<HTMLInputElement> = event => {
        const nextValue = sanitizeValue(event.target.value);
        setDraftTickCount(nextValue);
        if (inputError) setInputError(null);
    };

    const slicedDigits = useMemo(() => digits.slice(-appliedTickCount), [digits, appliedTickCount]);

    const digitCounts = useMemo(() => {
        const counts = new Array(10).fill(0);
        slicedDigits.forEach(digit => {
            counts[digit] += 1;
        });
        return counts;
    }, [slicedDigits]);

    const stats = useMemo(() => buildDigitStats(digitCounts, digitCounts.reduce((sum, c) => sum + c, 0)), [digitCounts]);

    if (isLoading) {
        return (
            <div className='da-digit-analyzer__state'>
                <Loading is_fullscreen={false} theme='dark' />
            </div>
        );
    }

    // Only show error when error state is explicitly set
    // Empty data is normal - component will display empty stats while waiting for live ticks
    if (error) {
        return (
            <div className='da-digit-analyzer__state'>
                <Text size='xs' color='loss-danger'>
                    {error}
                </Text>
            </div>
        );
    }

    return (
        <div className='da-digit-analyzer'>
            <div className='da-digit-analyzer__controls'>
                <Text size='xs' weight='bold' color='prominent'>
                    Number of digits
                </Text>
                <input
                    type='text'
                    value={draftTickCount}
                    onChange={handleInputChange}
                    onBlur={handleBlur}
                    inputMode='numeric'
                    maxLength={4}
                    className={classNames('da-digit-analyzer__inline-input', {
                        'da-digit-analyzer__inline-input--error': inputError,
                    })}
                    data-testid='dt_digit_analyzer_tick_count'
                />
                <Button type='button' rounded secondary small onClick={handleSave} className='da-digit-analyzer__save-button'>
                    Save
                </Button>
                {inputError && (
                    <Text size='xxs' color='loss-danger' className='da-digit-analyzer__error'>
                        {inputError}
                    </Text>
                )}
            </div>
            <div className='da-digit-analyzer__grid'>
                {stats.map(stat => {

                    const ringClassName = classNames('da-digit__ring', {
                        'da-digit__ring--max': stat.rankLabel === 'max',
                        'da-digit__ring--second': stat.rankLabel === 'second',
                        'da-digit__ring--third': stat.rankLabel === 'third',
                        'da-digit__ring--min': stat.rankLabel === 'min',
                        'da-digit__ring--secondMin': stat.rankLabel === 'secondMin',
                    });

                    return (
                        <div
                            key={stat.digit}
                            className={classNames('da-digit', { 'da-digit--latest': latestDigit === stat.digit })}
                        >
                            <div className='da-digit__pointer' />
                            <div className={ringClassName}>
                                <div className='da-digit__ring-inner'>
                                    <span className='da-digit__value'>{stat.digit}</span>
                                    <span className='da-digit__percentage'>{formatPercentage(stat.percentage)}</span>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default DigitAnalyzer;

import { CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import Button from '@/components/shared_ui/button';
import Loading from '@/components/shared_ui/loading';
import { useDigitAnalysisContext, clampNumber } from './digit-analysis-context';
import './digit-analyzer.scss';

const formatPercentage = (value: number) => `${value.toFixed(1)}%`;

const EVEN_DIGITS = [0, 2, 4, 6, 8];

const MIN_TICK_COUNT = 10;
const MAX_TICK_COUNT = 1000;
const STORAGE_KEY = 'analysis_even_odd_tick_count';

const getStoredTickCount = () => {
    if (typeof window === 'undefined') return MAX_TICK_COUNT;
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return MAX_TICK_COUNT;
    const parsed = Number(stored);
    if (!Number.isFinite(parsed)) return MAX_TICK_COUNT;
    return clampNumber(Math.floor(parsed), MIN_TICK_COUNT, MAX_TICK_COUNT);
};

const EvenOddAnalyzer = () => {
    const initialTickCount = getStoredTickCount();
    const [appliedTickCount, setAppliedTickCount] = useState(initialTickCount);
    const [draftTickCount, setDraftTickCount] = useState(String(initialTickCount));
    const [inputError, setInputError] = useState<string | null>(null);

    const { digits, isLoading, error } = useDigitAnalysisContext();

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
            if (!Number.isFinite(numericValue)) {
                setInputError(`Enter a number between ${MIN_TICK_COUNT} and ${MAX_TICK_COUNT}`);
                setDraftTickCount(String(appliedTickCount));
                return;
            }

            const clamped = clampNumber(Math.floor(numericValue), MIN_TICK_COUNT, MAX_TICK_COUNT);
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

    const evenOdd = useMemo(() => {
        const totalCount = slicedDigits.length;
        if (!totalCount) {
            return {
                evenCount: 0,
                oddCount: 0,
                evenPercentage: 0,
                oddPercentage: 0,
            };
        }
        let evenCount = 0;
        slicedDigits.forEach(digit => {
            if (EVEN_DIGITS.includes(digit)) evenCount += 1;
        });
        const oddCount = totalCount - evenCount;
        const evenPercentage = (evenCount / totalCount) * 100;
        const oddPercentage = (oddCount / totalCount) * 100;
        return {
            evenCount,
            oddCount,
            evenPercentage,
            oddPercentage,
        };
    }, [slicedDigits]);

    const hasData = slicedDigits.length > 0;

    const MAX_BAR_HEIGHT = 160; // px

    if (isLoading) {
        return (
            <div className='da-digit-analyzer__state'>
                <Loading is_fullscreen={false} theme='dark' />
            </div>
        );
    }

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
        <div className='eo-analyzer'>
            <div className='eo-analyzer__controls'>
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
                    data-testid='dt_even_odd_tick_count'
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
            <div className='eo-analyzer__bars'>
                {(
                    [
                        {
                            label: 'Even',
                            percentage: evenOdd.evenPercentage,
                        },
                        {
                            label: 'Odd',
                            percentage: evenOdd.oddPercentage,
                        },
                    ] as const
                ).map(bar => {
                    const normalized = Math.max(0, Math.min(bar.percentage, 100));
                    const barHeightPx = (MAX_BAR_HEIGHT * normalized) / 100;
                    const barStyle = {
                        height: `${barHeightPx}px`,
                    } as CSSProperties;

                    let tone: 'positive' | 'neutral' | 'negative' = 'neutral';
                    if (evenOdd.evenPercentage !== evenOdd.oddPercentage) {
                        const isEven = bar.label === 'Even';
                        const isHigher = (isEven ? evenOdd.evenPercentage : evenOdd.oddPercentage) >
                            (isEven ? evenOdd.oddPercentage : evenOdd.evenPercentage);
                        tone = isHigher ? 'positive' : 'negative';
                    }

                    const barClass = classNames('eo-analyzer__bar', {
                        'eo-analyzer__bar--positive': tone === 'positive',
                        'eo-analyzer__bar--neutral': tone === 'neutral',
                        'eo-analyzer__bar--negative': tone === 'negative',
                    });

                    return (
                        <div className='eo-analyzer__bar-wrapper' key={bar.label}>
                            <div className={barClass} style={barStyle}>
                                <span className='eo-analyzer__bar-percentage'>
                                    {hasData ? formatPercentage(bar.percentage) : '0%'}
                                </span>
                            </div>
                            <Text size='xs' weight='bold' color='prominent' className='eo-analyzer__bar-label'>
                                {bar.label}
                            </Text>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default EvenOddAnalyzer;

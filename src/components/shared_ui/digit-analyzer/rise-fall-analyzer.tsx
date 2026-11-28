import { CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import Button from '@/components/shared_ui/button';
import Loading from '@/components/shared_ui/loading';
import { clampNumber, useDigitAnalysisContext } from './digit-analysis-context';
import './digit-analyzer.scss';

const MIN_TICK_COUNT = 10;
const MAX_TICK_COUNT = 1000;
const STORAGE_KEY = 'analysis_rise_fall_tick_count';

const getStoredTickCount = () => {
    if (typeof window === 'undefined') return MAX_TICK_COUNT;
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return MAX_TICK_COUNT;
    const parsed = Number(stored);
    if (!Number.isFinite(parsed)) return MAX_TICK_COUNT;
    return clampNumber(Math.floor(parsed), MIN_TICK_COUNT, MAX_TICK_COUNT);
};

const formatPercentage = (value: number) => `${value.toFixed(1)}%`;

const RiseFallAnalyzer = () => {
    const initialTickCount = getStoredTickCount();
    const [appliedTickCount, setAppliedTickCount] = useState(initialTickCount);
    const [draftTickCount, setDraftTickCount] = useState(String(initialTickCount));
    const [inputError, setInputError] = useState<string | null>(null);

    const { quotes, isLoading, error } = useDigitAnalysisContext();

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

    const handleInputChange: React.ChangeEventHandler<HTMLInputElement> = event => {
        const nextValue = sanitizeValue(event.target.value);
        setDraftTickCount(nextValue);
        if (inputError) setInputError(null);
    };

    const handleBlur = () => applyTickCount(draftTickCount);
    const handleSave = () => applyTickCount(draftTickCount);

    const relevantQuotes = useMemo(() => {
        const windowSize = clampNumber(appliedTickCount + 1, 0, MAX_TICK_COUNT);
        return quotes.slice(-windowSize);
    }, [quotes, appliedTickCount]);

    const riseFall = useMemo(() => {
        if (relevantQuotes.length < 2) {
            return {
                riseCount: 0,
                fallCount: 0,
                risePercentage: 0,
                fallPercentage: 0,
            };
        }
        let riseCount = 0;
        let fallCount = 0;
        for (let i = 1; i < relevantQuotes.length; i += 1) {
            const diff = relevantQuotes[i] - relevantQuotes[i - 1];
            if (diff > 0) riseCount += 1;
            else if (diff < 0) fallCount += 1;
        }
        const totalMoves = riseCount + fallCount || 1;
        return {
            riseCount,
            fallCount,
            risePercentage: (riseCount / totalMoves) * 100,
            fallPercentage: (fallCount / totalMoves) * 100,
        };
    }, [relevantQuotes]);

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

    const MAX_BAR_HEIGHT = 160;

    const items = [
        {
            label: 'Rise',
            percentage: riseFall.risePercentage,
            tone:
                riseFall.risePercentage > riseFall.fallPercentage
                    ? 'positive'
                    : riseFall.risePercentage === riseFall.fallPercentage
                    ? 'neutral'
                    : 'negative',
        },
        {
            label: 'Fall',
            percentage: riseFall.fallPercentage,
            tone:
                riseFall.fallPercentage > riseFall.risePercentage
                    ? 'positive'
                    : riseFall.fallPercentage === riseFall.risePercentage
                    ? 'neutral'
                    : 'negative',
        },
    ] as const;

    return (
        <div className='rf-analyzer'>
            <div className='rf-analyzer__controls'>
                <Text size='xs' weight='bold' color='prominent'>
                    Number of digits
                </Text>
                <div className='rf-analyzer__input-group'>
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
                        data-testid='dt_rise_fall_tick_count'
                    />
                    <Button type='button' rounded secondary small onClick={handleSave}>
                        Save
                    </Button>
                </div>
                {inputError && (
                    <Text size='xxs' color='loss-danger' className='rf-analyzer__error'>
                        {inputError}
                    </Text>
                )}
            </div>

            <div className='eo-analyzer__bars'>
                {items.map(item => {
                    const normalized = Math.max(0, Math.min(item.percentage, 100));
                    const barHeightPx = (MAX_BAR_HEIGHT * normalized) / 100;
                    const barStyle = {
                        height: `${barHeightPx}px`,
                    } as CSSProperties;

                    const barClass = classNames('eo-analyzer__bar', {
                        'eo-analyzer__bar--positive': item.tone === 'positive',
                        'eo-analyzer__bar--neutral': item.tone === 'neutral',
                        'eo-analyzer__bar--negative': item.tone === 'negative',
                    });

                    return (
                        <div className='eo-analyzer__bar-wrapper' key={item.label}>
                            <div className={barClass} style={barStyle}>
                                <span className='eo-analyzer__bar-percentage'>{formatPercentage(item.percentage)}</span>
                            </div>
                            <Text size='xs' weight='bold' color='prominent' className='eo-analyzer__bar-label'>
                                {item.label}
                            </Text>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default RiseFallAnalyzer;

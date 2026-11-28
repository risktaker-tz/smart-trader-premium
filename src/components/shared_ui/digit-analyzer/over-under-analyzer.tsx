import { CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import Button from '@/components/shared_ui/button';
import Loading from '@/components/shared_ui/loading';
import { clampNumber, useDigitAnalysisContext } from './digit-analysis-context';
import './digit-analyzer.scss';

const MIN_TICK_COUNT = 10;
const MAX_TICK_COUNT = 1000;
const MIN_BARRIER = 0;
const MAX_BARRIER = 9;

const TICK_COUNT_STORAGE = 'analysis_over_under_tick_count';
const BARRIER_STORAGE = 'analysis_over_under_barrier';

const getStoredNumber = (key: string, fallback: number, min: number, max: number) => {
    if (typeof window === 'undefined') return fallback;
    const stored = window.localStorage.getItem(key);
    if (!stored) return fallback;
    const parsed = Number(stored);
    if (!Number.isFinite(parsed)) return fallback;
    return clampNumber(Math.floor(parsed), min, max);
};

const formatPercentage = (value: number) => `${value.toFixed(1)}%`;

const OverUnderAnalyzer = () => {
    const initialTickCount = getStoredNumber(TICK_COUNT_STORAGE, MAX_TICK_COUNT, MIN_TICK_COUNT, MAX_TICK_COUNT);
    const initialBarrier = getStoredNumber(BARRIER_STORAGE, 5, MIN_BARRIER, MAX_BARRIER);

    const [appliedTickCount, setAppliedTickCount] = useState(initialTickCount);
    const [draftTickCount, setDraftTickCount] = useState(String(initialTickCount));
    const [tickError, setTickError] = useState<string | null>(null);

    const [appliedBarrier, setAppliedBarrier] = useState(initialBarrier);
    const [draftBarrier, setDraftBarrier] = useState(String(initialBarrier));
    const [barrierError, setBarrierError] = useState<string | null>(null);

    const { digits, isLoading, error } = useDigitAnalysisContext();

    useEffect(() => {
        if (typeof window === 'undefined') return;
        window.localStorage.setItem(TICK_COUNT_STORAGE, String(appliedTickCount));
    }, [appliedTickCount]);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        window.localStorage.setItem(BARRIER_STORAGE, String(appliedBarrier));
    }, [appliedBarrier]);

    const sanitizeValue = (value: string) => value.replace(/[^0-9]/g, '');

    const applyTickCount = useCallback(
        (value: string) => {
            const sanitized = sanitizeValue(value);
            if (!sanitized) {
                setTickError(`Enter a number between ${MIN_TICK_COUNT} and ${MAX_TICK_COUNT}`);
                setDraftTickCount(String(appliedTickCount));
                return;
            }

            const numericValue = Number(sanitized);
            if (!Number.isFinite(numericValue)) {
                setTickError(`Enter a number between ${MIN_TICK_COUNT} and ${MAX_TICK_COUNT}`);
                setDraftTickCount(String(appliedTickCount));
                return;
            }

            const clamped = clampNumber(Math.floor(numericValue), MIN_TICK_COUNT, MAX_TICK_COUNT);
            setTickError(null);
            setAppliedTickCount(clamped);
            setDraftTickCount(String(clamped));
        },
        [appliedTickCount]
    );

    const applyBarrier = useCallback(
        (value: string) => {
            const sanitized = sanitizeValue(value);
            if (!sanitized) {
                setBarrierError(`Enter a number between ${MIN_BARRIER} and ${MAX_BARRIER}`);
                setDraftBarrier(String(appliedBarrier));
                return;
            }

            const numericValue = Number(sanitized);
            if (!Number.isFinite(numericValue)) {
                setBarrierError(`Enter a number between ${MIN_BARRIER} and ${MAX_BARRIER}`);
                setDraftBarrier(String(appliedBarrier));
                return;
            }

            const clamped = clampNumber(Math.floor(numericValue), MIN_BARRIER, MAX_BARRIER);
            setBarrierError(null);
            setAppliedBarrier(clamped);
            setDraftBarrier(String(clamped));
        },
        [appliedBarrier]
    );

    const handleTickChange: React.ChangeEventHandler<HTMLInputElement> = event => {
        const nextValue = sanitizeValue(event.target.value);
        setDraftTickCount(nextValue);
        if (tickError) setTickError(null);
    };

    const handleBarrierChange: React.ChangeEventHandler<HTMLInputElement> = event => {
        const nextValue = sanitizeValue(event.target.value);
        setDraftBarrier(nextValue);
        if (barrierError) setBarrierError(null);
    };

    const slicedDigits = useMemo(() => digits.slice(-appliedTickCount), [digits, appliedTickCount]);

    const overUnder = useMemo(() => {
        const totalCount = slicedDigits.length;
        if (!totalCount) {
            return {
                overCount: 0,
                underCount: 0,
                overPercentage: 0,
                underPercentage: 0,
            };
        }
        let overCount = 0;
        let underCount = 0;
        slicedDigits.forEach(digit => {
            if (digit > appliedBarrier) overCount += 1;
            else if (digit < appliedBarrier) underCount += 1;
        });
        return {
            overCount,
            underCount,
            overPercentage: (overCount / totalCount) * 100,
            underPercentage: (underCount / totalCount) * 100,
        };
    }, [slicedDigits, appliedBarrier]);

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

    const items = [
        {
            label: 'Over',
            percentage: overUnder.overPercentage,
            tone:
                overUnder.overPercentage > overUnder.underPercentage
                    ? 'positive'
                    : overUnder.overPercentage === overUnder.underPercentage
                    ? 'neutral'
                    : 'negative',
        },
        {
            label: 'Under',
            percentage: overUnder.underPercentage,
            tone:
                overUnder.underPercentage > overUnder.overPercentage
                    ? 'positive'
                    : overUnder.underPercentage === overUnder.overPercentage
                    ? 'neutral'
                    : 'negative',
        },
    ] as const;

    const MAX_BAR_HEIGHT = 160;

    return (
        <div className='ou-analyzer'>
            <div className='ou-analyzer__controls'>
                <div className='ou-analyzer__controls-row'>
                    <Text size='xs' weight='bold' color='prominent' className='ou-analyzer__label'>
                        Number of digits
                    </Text>
                    <div className='ou-analyzer__input-group'>
                        <input
                            type='text'
                            value={draftTickCount}
                            onChange={handleTickChange}
                            onBlur={() => applyTickCount(draftTickCount)}
                            inputMode='numeric'
                            maxLength={4}
                            className={classNames('da-digit-analyzer__inline-input', {
                                'da-digit-analyzer__inline-input--error': tickError,
                            })}
                            data-testid='dt_over_under_tick_count'
                        />
                        <Button type='button' rounded secondary small onClick={() => applyTickCount(draftTickCount)}>
                            Save
                        </Button>
                    </div>
                </div>
                {tickError && (
                    <Text size='xxs' color='loss-danger' className='ou-analyzer__error'>
                        {tickError}
                    </Text>
                )}

                <div className='ou-analyzer__controls-row'>
                    <Text size='xs' weight='bold' color='prominent' className='ou-analyzer__label'>
                        Barrier
                    </Text>
                    <div className='ou-analyzer__input-group'>
                        <input
                            type='text'
                            value={draftBarrier}
                            onChange={handleBarrierChange}
                            onBlur={() => applyBarrier(draftBarrier)}
                            inputMode='numeric'
                            maxLength={1}
                            className={classNames('da-digit-analyzer__inline-input', {
                                'da-digit-analyzer__inline-input--error': barrierError,
                            })}
                            data-testid='dt_over_under_barrier'
                        />
                        <Button type='button' rounded secondary small onClick={() => applyBarrier(draftBarrier)}>
                            Save
                        </Button>
                    </div>
                </div>
                {barrierError && (
                    <Text size='xxs' color='loss-danger' className='ou-analyzer__error'>
                        {barrierError}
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

export default OverUnderAnalyzer;

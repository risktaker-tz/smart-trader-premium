import React, { useState, useRef, useEffect } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import Icon from '@/components/shared_ui/icon/icon';
import MarketSelector from '@/components/shared_ui/market-selector';
import { useOnClickOutside } from '@/hooks/useOnClickOutside';
import { TradeType } from '../tabs/tick-patterns/tick-patterns';
import './analysis-configuration.scss';

type AnalysisConfigurationProps = {
    tradeType: TradeType;
    setTradeType: (type: TradeType) => void;
    tickCount: number;
    setTickCount: (count: number) => void;
    overBarrier: number;
    setOverBarrier: (barrier: number) => void;
    underBarrier: number;
    setUnderBarrier: (barrier: number) => void;
};

const TRADE_TYPES: { value: TradeType; label: string }[] = [
    { value: 'rise_fall', label: 'Rise/Fall' },
    { value: 'even_odd', label: 'Even/Odd' },
    { value: 'over_under', label: 'Over/Under' },
    { value: 'digit_frequency', label: 'Digit Frequency' },
];

const AnalysisConfiguration = ({
    tradeType,
    setTradeType,
    tickCount,
    setTickCount,
    overBarrier,
    setOverBarrier,
    underBarrier,
    setUnderBarrier,
}: AnalysisConfigurationProps) => {
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    // Local state for inputs to allow clearing them
    const [localTickCount, setLocalTickCount] = useState(tickCount.toString());
    const [localOverBarrier, setLocalOverBarrier] = useState(overBarrier.toString());
    const [localUnderBarrier, setLocalUnderBarrier] = useState(underBarrier.toString());

    useEffect(() => {
        setLocalTickCount(tickCount.toString());
    }, [tickCount]);

    useEffect(() => {
        setLocalOverBarrier(overBarrier.toString());
    }, [overBarrier]);

    useEffect(() => {
        setLocalUnderBarrier(underBarrier.toString());
    }, [underBarrier]);

    useOnClickOutside(dropdownRef, () => setIsDropdownOpen(false));

    const selectedLabel = TRADE_TYPES.find(t => t.value === tradeType)?.label;

    const handleTickCountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setLocalTickCount(val);
        if (val === '') return;
        const num = parseInt(val);
        if (!isNaN(num)) setTickCount(Math.min(1000, Math.max(10, num)));
    };

    const handleOverBarrierChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setLocalOverBarrier(val);
        if (val === '') return;
        const num = parseInt(val);
        if (!isNaN(num)) setOverBarrier(Math.min(8, Math.max(0, num)));
    };

    const handleUnderBarrierChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setLocalUnderBarrier(val);
        if (val === '') return;
        const num = parseInt(val);
        if (!isNaN(num)) setUnderBarrier(Math.min(9, Math.max(1, num)));
    };

    return (
        <div className='analysis-configuration'>
            <div className='analysis-configuration__header'>
                <Text size='m' weight='bold' color='prominent'>
                    Analysis Configuration
                </Text>
            </div>
            <div className='analysis-configuration__content'>
                <div className='analysis-configuration__field'>
                    <Text size='xs' color='less-prominent'>Market</Text>
                    <MarketSelector />
                </div>

                <div className='analysis-configuration__field'>
                    <Text size='xs' color='less-prominent'>
                        Trade Type
                    </Text>
                    <div className='analysis-configuration__dropdown-wrapper' ref={dropdownRef}>
                        <button
                            className={classNames('analysis-configuration__dropdown-trigger', {
                                'analysis-configuration__dropdown-trigger--open': isDropdownOpen,
                            })}
                            onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                        >
                            <Text size='s' color='prominent'>{selectedLabel}</Text>
                            <Icon icon='IcChevronDown' className={classNames('analysis-configuration__chevron', { 'analysis-configuration__chevron--open': isDropdownOpen })} />
                        </button>
                        {isDropdownOpen && (
                            <div className='analysis-configuration__dropdown-menu'>
                                {TRADE_TYPES.map(type => (
                                    <button
                                        key={type.value}
                                        className={classNames('analysis-configuration__dropdown-item', {
                                            'analysis-configuration__dropdown-item--active': tradeType === type.value,
                                        })}
                                        onClick={() => {
                                            setTradeType(type.value);
                                            setIsDropdownOpen(false);
                                        }}
                                    >
                                        <Text size='s' color='prominent'>{type.label}</Text>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                <div className='analysis-configuration__field'>
                    <Text size='xs' color='less-prominent'>
                        Number of Ticks to Analyze (10 - 1000)
                    </Text>
                    <input
                        type='number'
                        className='analysis-configuration__input'
                        value={localTickCount}
                        min={10}
                        max={1000}
                        onChange={handleTickCountChange}
                        onBlur={() => setLocalTickCount(tickCount.toString())}
                    />
                </div>

                {tradeType === 'over_under' && (
                    <div className='analysis-configuration__row'>
                        <div className='analysis-configuration__field'>
                            <Text size='xs' color='less-prominent'>
                                Over Barrier (0-8)
                            </Text>
                            <input
                                type='number'
                                className='analysis-configuration__input'
                                value={localOverBarrier}
                                min={0}
                                max={8}
                                onChange={handleOverBarrierChange}
                                onBlur={() => setLocalOverBarrier(overBarrier.toString())}
                            />
                        </div>
                        <div className='analysis-configuration__field'>
                            <Text size='xs' color='less-prominent'>
                                Under Barrier (1-9)
                            </Text>
                            <input
                                type='number'
                                className='analysis-configuration__input'
                                value={localUnderBarrier}
                                min={1}
                                max={9}
                                onChange={handleUnderBarrierChange}
                                onBlur={() => setLocalUnderBarrier(underBarrier.toString())}
                            />
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default AnalysisConfiguration;

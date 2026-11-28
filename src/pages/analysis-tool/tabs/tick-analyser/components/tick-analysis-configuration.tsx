import React, { useState, useEffect } from 'react';
import Text from '@/components/shared_ui/text';
import MarketSelector from '@/components/shared_ui/market-selector';
import './tick-analysis-configuration.scss';

type TickAnalysisConfigurationProps = {
    tickCount: number;
    setTickCount: (count: number) => void;
};

const TickAnalysisConfiguration = ({ tickCount, setTickCount }: TickAnalysisConfigurationProps) => {
    const [localTickCount, setLocalTickCount] = useState(tickCount.toString());

    useEffect(() => {
        setLocalTickCount(tickCount.toString());
    }, [tickCount]);

    const handleTickCountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setLocalTickCount(val);
        if (val === '') return;
        const num = parseInt(val);
        if (!isNaN(num)) setTickCount(Math.min(20000, Math.max(5, num)));
    };

    return (
        <div className='tick-analysis-configuration'>
            <div className='tick-analysis-configuration__header'>
                <Text size='m' weight='bold' color='prominent'>
                    Tick analysis Configuration
                </Text>
            </div>
            <div className='tick-analysis-configuration__content'>
                <div className='tick-analysis-configuration__field'>
                    <Text size='xs' color='less-prominent'>Market</Text>
                    <MarketSelector />
                </div>

                <div className='tick-analysis-configuration__field'>
                    <Text size='xs' color='less-prominent'>
                        Number of Ticks to Analyze (5 - 20,000)
                    </Text>
                    <input
                        type='number'
                        className='tick-analysis-configuration__input'
                        value={localTickCount}
                        min={5}
                        max={20000}
                        onChange={handleTickCountChange}
                        onBlur={() => setLocalTickCount(tickCount.toString())}
                    />
                </div>
            </div>
        </div>
    );
};

export default TickAnalysisConfiguration;


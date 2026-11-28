import { useState, useEffect } from 'react';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import Loading from '@/components/shared_ui/loading';
import TickAnalysisConfiguration from './components/tick-analysis-configuration';
import Last10Digits from './components/last-10-digits';
import DigitStatistics from './components/digit-statistics';
import EvenOddSummary from './components/even-odd-summary';
import RiseFallSummary from './components/rise-fall-summary';
import './tick-analyser.scss';

const STORAGE_KEY = 'tick_analyser_config';

const TickAnalyser = () => {
    const [tickCount, setTickCount] = useState<number>(() => {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            return saved ? JSON.parse(saved).tickCount ?? 1000 : 1000;
        } catch {
            return 1000;
        }
    });
    const { isLoading } = useDigitAnalysisContext();

    useEffect(() => {
        const config = { tickCount };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    }, [tickCount]);

    return (
        <div className='tick-analyser'>
            {isLoading && <Loading />}
            <div className='tick-analyser__content'>
                <TickAnalysisConfiguration tickCount={tickCount} setTickCount={setTickCount} />
                <Last10Digits tickCount={tickCount} />
                <DigitStatistics tickCount={tickCount} />
                <div className='tick-analyser__summary-row'>
                    <EvenOddSummary tickCount={tickCount} />
                    <RiseFallSummary tickCount={tickCount} />
                </div>
            </div>
        </div>
    );
};

export default TickAnalyser;


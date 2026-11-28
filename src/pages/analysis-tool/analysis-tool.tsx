import { useState } from 'react';
import classNames from 'classnames';
import { DigitAnalysisProvider } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import Text from '@/components/shared_ui/text';
import TickPatterns from './tabs/tick-patterns/tick-patterns';
import TickAnalyser from './tabs/tick-analyser/tick-analyser';
import QuantumSignalAnalyzer from './tabs/signal/quantum-signal-analyzer';
import CandleMasterScanner from './tabs/candle-master-scanner/candle-master-scanner';
import AdvancedCandleMasterFilters from './tabs/advanced-candle-master-filters/advanced-candle-master-filters';
import SafeArea from '@/components/safe-area';
import './analysis-tool.scss';

const TABS = [
    { id: 'tick_patterns', label: 'Tick Patterns' },
    { id: 'tick_analyser', label: 'Tick Analyser' },
    { id: 'signal', label: 'Signal' },
    { id: 'candle_master', label: 'Candle Master' },
    { id: 'acf', label: 'Advanced Filters' },
];

const AnalysisTool = () => {
    const [activeTab, setActiveTab] = useState('tick_patterns');

    return (
        <div className='analysis-tool'>
            <div className='analysis-tool__tabs'>
                {TABS.map(tab => (
                    <div
                        key={tab.id}
                        className={classNames('analysis-tool__tab', {
                            'analysis-tool__tab--active': activeTab === tab.id,
                        })}
                        onClick={() => setActiveTab(tab.id)}
                    >
                        <Text size='s'>{tab.label}</Text>
                    </div>
                ))}
            </div>

            <div className='analysis-tool__content'>
                <DigitAnalysisProvider>
                    {activeTab === 'tick_patterns' && <TickPatterns />}
                    {activeTab === 'tick_analyser' && <TickAnalyser />}
                    {activeTab === 'signal' && <QuantumSignalAnalyzer />}
                    {activeTab === 'candle_master' && <SafeArea><CandleMasterScanner /></SafeArea>}
                    {activeTab === 'acf' && <SafeArea><AdvancedCandleMasterFilters /></SafeArea>}
                </DigitAnalysisProvider>
            </div>
        </div>
    );
};

export default AnalysisTool;

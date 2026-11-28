import { useState, useMemo } from 'react';
import { useStore } from '@/hooks/useStore';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import MarketSelector from '@/components/shared_ui/market-selector';
import Text from '@/components/shared_ui/text';
import Button from '@/components/shared_ui/button';
import GreenScreenBackground from './components/green-screen-background';
import StrategyDropdown, { StrategyType } from './components/strategy-dropdown';
import AnalysisResultsModal from './components/analysis-results-modal';
import { runAnalysis, AnalysisResult } from './utils/analysis-logic';
import './quantum-signal-analyzer.scss';

const QuantumSignalAnalyzer = () => {
    const { chart_store } = useStore();
    const { quotes, decimalPlaces, isLoading: isDigitLoading } = useDigitAnalysisContext();
    const [selectedStrategy, setSelectedStrategy] = useState<StrategyType>('rise_fall');
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [isResultsModalOpen, setIsResultsModalOpen] = useState(false);
    const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);

    const symbol = chart_store?.symbol || '';

    // Get latest tick and last digit
    const latestTick = useMemo(() => {
        if (!quotes || quotes.length === 0 || decimalPlaces === null) return '--';
        const lastQuote = quotes[quotes.length - 1];
        return lastQuote.toFixed(decimalPlaces);
    }, [quotes, decimalPlaces]);

    const lastDigit = useMemo(() => {
        if (!quotes || quotes.length === 0 || decimalPlaces === null) return '--';
        const lastQuote = quotes[quotes.length - 1];
        const formatted = lastQuote.toFixed(decimalPlaces);
        return formatted.slice(-1);
    }, [quotes, decimalPlaces]);

    const handleAnalyze = async () => {
        if (!symbol) {
            alert('Please select a market');
            return;
        }

        setIsAnalyzing(true);
        setIsResultsModalOpen(true);
        setAnalysisResult(null);

        try {
            const result = await runAnalysis(selectedStrategy, symbol, decimalPlaces ?? 2);
            setAnalysisResult(result);
        } catch (error: any) {
            console.error('Analysis error:', error);
            alert(`Analysis failed: ${error?.message || 'Unknown error'}`);
            setIsResultsModalOpen(false);
        } finally {
            setIsAnalyzing(false);
        }
    };

    const handleCloseResultsModal = () => {
        setIsResultsModalOpen(false);
        setAnalysisResult(null);
    };

    const strategyDisplay = {
        rise_fall: 'Rise & Fall',
        over_under: 'Over & Under',
        even_odd: 'Even & Odd',
        matches_differs: 'Matches & Differs',
    }[selectedStrategy];

    const marketDisplay = symbol || 'Unknown';

    return (
        <div className='quantum-signal-analyzer'>
            <GreenScreenBackground />
            <div className='quantum-signal-analyzer__modal'>
                <h1 className='quantum-signal-analyzer__title'>Quantum Signal Analyzer</h1>

                <div className='quantum-signal-analyzer__content'>
                    <StrategyDropdown value={selectedStrategy} onChange={setSelectedStrategy} />

                    <div className='quantum-signal-analyzer__market'>
                        <Text size='xxs' weight='bold' className='quantum-signal-analyzer__label'>
                            Select Market
                        </Text>
                        <div className='quantum-signal-analyzer__market-selector'>
                            <MarketSelector />
                        </div>
                    </div>

                    <div className='quantum-signal-analyzer__tick-info'>
                        <div className='quantum-signal-analyzer__tick-item'>
                            <Text size='s' weight='bold' className='quantum-signal-analyzer__tick-label'>
                                Latest Tick:
                            </Text>
                            <Text size='s' weight='bold' className='quantum-signal-analyzer__tick-value'>
                                {isDigitLoading ? 'Loading...' : latestTick}
                            </Text>
                        </div>
                        <div className='quantum-signal-analyzer__tick-item'>
                            <Text size='s' weight='bold' className='quantum-signal-analyzer__tick-label'>
                                Last Digit:
                            </Text>
                            <Text size='s' weight='bold' className='quantum-signal-analyzer__tick-value'>
                                {isDigitLoading ? '--' : lastDigit}
                            </Text>
                        </div>
                    </div>

                    <Button
                        onClick={handleAnalyze}
                        disabled={isAnalyzing || !symbol || isDigitLoading}
                        className='quantum-signal-analyzer__analyze-button'
                        primary
                    >
                        {isAnalyzing ? 'Analysing...' : 'Analyse'}
                    </Button>
                </div>
            </div>

            <AnalysisResultsModal
                isOpen={isResultsModalOpen}
                onClose={handleCloseResultsModal}
                analysisResult={analysisResult}
                strategy={strategyDisplay}
                market={marketDisplay}
                isAnalyzing={isAnalyzing}
            />
        </div>
    );
};

export default QuantumSignalAnalyzer;

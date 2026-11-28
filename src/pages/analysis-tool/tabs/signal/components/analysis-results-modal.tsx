import React, { useEffect, useState } from 'react';
import { LegacyClose1pxIcon } from '@deriv/quill-icons/Legacy';
import DataStream from './data-stream';
import { AnalysisResult } from '../utils/analysis-logic';
import './analysis-results-modal.scss';

type AnalysisResultsModalProps = {
    isOpen: boolean;
    onClose: () => void;
    analysisResult: AnalysisResult | null;
    strategy: string;
    market: string;
    isAnalyzing: boolean;
};

const AnalysisResultsModal: React.FC<AnalysisResultsModalProps> = ({
    isOpen,
    onClose,
    analysisResult,
    strategy,
    market,
    isAnalyzing,
}) => {
    const [countdown, setCountdown] = useState<number | null>(null);
    const [showResults, setShowResults] = useState(false);
    const [isActivated, setIsActivated] = useState(false);

    useEffect(() => {
        if (!isOpen) {
            setCountdown(null);
            setShowResults(false);
            setIsActivated(false);
            return;
        }

        // Only start countdown when analysis is complete
        if (!isAnalyzing && analysisResult) {
            setShowResults(true);
            setCountdown(5);

            const countdownInterval = setInterval(() => {
                setCountdown(prev => {
                    if (prev === null || prev <= 0) {
                        clearInterval(countdownInterval);
                        setIsActivated(true);
                        return 0;
                    }
                    return prev - 1;
                });
            }, 1000);

            return () => clearInterval(countdownInterval);
        }
    }, [isOpen, isAnalyzing, analysisResult]);

    if (!isOpen) return null;

    const marketDisplay = market || 'Unknown';
    const strategyDisplay = strategy || 'Unknown';

    return (
        <div className='analysis-results-modal-overlay' onClick={onClose}>
            <div className='analysis-results-modal' onClick={e => e.stopPropagation()}>
                <button className='analysis-results-modal__close' onClick={onClose} type='button' aria-label='Close modal'>
                    <LegacyClose1pxIcon
                        height='20px'
                        width='20px'
                        color='var(--text-general)'
                        data-testid='dt_modal_close_icon'
                        fill='var(--text-general)'
                        className='icon-general-fill-path'
                    />
                </button>

                <div className='analysis-results-modal__upper'>
                    <div className='analysis-results-modal__dashboard'>
                        <h2 className='analysis-results-modal__title'>
                            Analysis Dashboard - {strategyDisplay} on {marketDisplay}
                        </h2>

                        {isAnalyzing && (
                            <div className='analysis-results-modal__analyzing'>
                                Analyzing {strategyDisplay} on {marketDisplay}...
                            </div>
                        )}

                        {!isAnalyzing && showResults && analysisResult && (
                            <>
                                <div className='analysis-results-modal__status'>Analysis Complete!</div>
                                <div className='analysis-results-modal__prediction'>
                                    Market will {analysisResult.prediction}
                                </div>
                                <div className='analysis-results-modal__entry-point'>
                                    Entry Point: {analysisResult.entryPoint}
                                </div>
                            </>
                        )}

                        {!isAnalyzing && countdown !== null && countdown >= 0 && (
                            <div className='analysis-results-modal__countdown'>
                                Running bot in {countdown} seconds...
                            </div>
                        )}

                        {!isAnalyzing && isActivated && (
                            <div className='analysis-results-modal__activated'>Bot activated!</div>
                        )}
                    </div>
                </div>

                <div className='analysis-results-modal__lower'>
                    <DataStream strategy={strategyDisplay} market={marketDisplay} isActive={isOpen} />
                </div>
            </div>
        </div>
    );
};

export default AnalysisResultsModal;

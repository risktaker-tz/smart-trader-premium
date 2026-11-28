import React, { useState, useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { Modal, Text, MarketSelector } from '@/components/shared_ui';
import '@/external/bot-skeleton';
import { useDigitStream } from '@/hooks/useDigitStream';
import { TAIBot } from '@/types/ai-bot';
import { useAIBotTrading } from '../hooks/useAIBotTrading';

import './launch-ai-bot-modal.scss';

interface LaunchAIBotModalProps {
    analysisData?: {
        decimalPlaces: number | null;
        digits: number[];
        error?: string | null;
        isLoading?: boolean;
        quotes: number[];
    };
    isOpen: boolean;
    bot: TAIBot;
    onClose: () => void;
}

interface TradingParams {
    stakeAmount: string;
    martingale: string;
    takeProfit: string;
    stopLoss: string;
}

const LaunchAIBotModal: React.FC<LaunchAIBotModalProps> = observer(({ analysisData, isOpen, bot, onClose }) => {
    // Use the same digit stream hook that analysis tools use
    const fallbackStream = useDigitStream(!analysisData);
    const {
        decimalPlaces,
        digits,
        quotes,
    } = analysisData || fallbackStream;
    

    
    // Shared trading parameters state
    const [tradingParams, setTradingParams] = useState<TradingParams>({
        stakeAmount: '0.5',
        martingale: '1.0',
        takeProfit: '5',
        stopLoss: '10',
    });

    const { 
        botState, 
        statistics, 
        logs, 
        startTrading, 
        stopTrading, 
        resetStats 
    } = useAIBotTrading(bot, tradingParams, { digits, quotes, decimalPlaces });

    // Auto-stop bot when modal closes
    useEffect(() => {
        return () => {
            if (botState === 'running') {
                stopTrading();
            }
        };
    }, [botState, stopTrading]);
    


    const handleParamChange = (field: keyof TradingParams) => (
        event: React.ChangeEvent<HTMLInputElement>
    ) => {
        setTradingParams((prev: TradingParams) => ({
            ...prev,
            [field]: event.target.value
        }));
    };

    const handleStartStop = async () => {
        // Handle start/stop through actual run panel bot lifecycle
        
        if (botState === 'running') {
            // Stop bot
            stopTrading();
        } else {
            // Start bot
            startTrading();
        }
    };

    const handleReset = () => {
        resetStats();
    };

    const getDigitPercentages = () => {
        if (digits.length === 0) return {};
        
        const last1000 = digits.slice(-1000);
        const digitCounts: { [key: number]: number } = {};
        
        // Initialize counts
        for (let i = 0; i <= 9; i++) {
            digitCounts[i] = 0;
        }
        
        // Count occurrences
        last1000.forEach((digit: number) => {
            if (digit >= 0 && digit <= 9) {
                digitCounts[digit]++;
            }
        });
        
        // Convert to percentages
        const percentages: { [key: number]: number } = {};
        Object.keys(digitCounts).forEach(key => {
            const digit = parseInt(key);
            percentages[digit] = (digitCounts[digit] / last1000.length) * 100;
        });
        
        return percentages;
    };

    const getLast10Digits = () => {
        return digits.slice(-10);
    };

    const percentages = getDigitPercentages();
    const last10Digits = getLast10Digits();

    const validateMartingale = (value: string): boolean => {
        const num = parseFloat(value);
        return !isNaN(num) && num > 0;
    };

    const validateStake = (value: string): boolean => {
        const num = parseFloat(value);
        return !isNaN(num) && num >= 0.35;
    };

    const validateTakeProfit = (value: string): boolean => {
        const num = parseFloat(value);
        return !isNaN(num) && num >= 1;
    };

    const validateStopLoss = (value: string): boolean => {
        const num = parseFloat(value);
        return !isNaN(num) && num >= 1;
    };

    return (
        <Modal
            className='launch-ai-bot-modal'
            is_open={isOpen}
            toggleModal={onClose}
            has_close_icon={true}
            title={bot.name}
            width='600px'
        >
            <Modal.Body>
                <div className='launch-ai-bot-modal__content'>

                    {/* Price Display */}
                    <div className='launch-ai-bot-modal__price-section'>
                        <Text size='xs' color='less-prominent'>Current Price</Text>
                        <div className='launch-ai-bot-modal__price-display'>
                            <span className='launch-ai-bot-modal__price-value'>
                                {(() => {
                                    // Use the same approach as analysis tools
                                    const lastQuote = quotes[quotes.length - 1];
                                    const currentPrice = lastQuote?.toFixed(decimalPlaces || 5) || 'Loading...';
                                    return currentPrice;
                                })()}
                            </span>
                        </div>
                    </div>

                    {/* Digit Percentages Grid */}
                    <div className='launch-ai-bot-modal__percentages-section'>
                        <Text size='xs' color='less-prominent' className='launch-ai-bot-modal__percentages-title'>
                            Percentages of the digits in the last 1000 ticks
                        </Text>
                        <div className='launch-ai-bot-modal__percentages-grid'>
                            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit => {
                                const percentage = percentages[digit] || 0;
                                const allPercentages = Object.values(percentages);
                                const validPercentages = allPercentages.filter(p => p > 0);
                                const maxPercentage = validPercentages.length > 0 ? Math.max(...validPercentages) : 0;
                                const minPercentage = validPercentages.length > 0 ? Math.min(...validPercentages) : 0;
                                
                                // Allow multiple boxes to have same highest/lowest percentage
                                const isHighest = percentage > 0 && validPercentages.length > 0 && percentage === maxPercentage;
                                const isLowest = percentage > 0 && validPercentages.length > 0 && percentage === minPercentage && maxPercentage !== minPercentage;
                                const lastDigit = last10Digits.length > 0 ? last10Digits[last10Digits.length - 1] : null;
                                const isCurrentDigit = digit === lastDigit;
                                
                                return (
                                    <div 
                                        key={digit} 
                                        className={`launch-ai-bot-modal__percentage-item ${
                                            isHighest ? 'launch-ai-bot-modal__percentage-item--highest' : ''
                                        } ${
                                            isLowest ? 'launch-ai-bot-modal__percentage-item--lowest' : ''
                                        } ${
                                            isCurrentDigit ? 'launch-ai-bot-modal__percentage-item--current' : ''
                                        }`}
                                    >
                                        <Text size='xs' weight='bold'>{digit}</Text>
                                        <Text size='xs' color='less-prominent'>
                                            {percentage.toFixed(1)}%
                                        </Text>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Last 10 Digits */}
                    <div className='launch-ai-bot-modal__last-digits-section'>
                        <Text size='xs' color='less-prominent'>The last 10 digits</Text>
                        <div className='launch-ai-bot-modal__last-digits'>
                            {last10Digits.map((digit: number, index: number) => {
                                const isLastDigit = index === last10Digits.length - 1;
                                return (
                                    <div 
                                        key={index} 
                                        className={`launch-ai-bot-modal__digit-box ${
                                            isLastDigit ? 'launch-ai-bot-modal__digit-box--current' : ''
                                        }`}
                                    >
                                        <Text size='xs' weight='bold'>{digit}</Text>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Bot Description */}
                    <div className='launch-ai-bot-modal__description-section'>
                        <Text size='xs' color='less-prominent'>
                            {bot.description.replace(bot.name, '').trim()}
                        </Text>
                    </div>

                    {/* Trading Parameters */}
                    <div className='launch-ai-bot-modal__params-section'>
                        <div className='launch-ai-bot-modal__market-selector'>
                            <MarketSelector />
                        </div>

                        <div className='launch-ai-bot-modal__inputs'>
                            <div className='launch-ai-bot-modal__input-row'>
                                <div className='launch-ai-bot-modal__input-group'>
                                    <Text size='xs'>Stake Amount</Text>
                                    <input
                                        className={`launch-ai-bot-modal__input ${!validateStake(tradingParams.stakeAmount) ? 'has-error' : ''}`}
                                        type='number'
                                        value={tradingParams.stakeAmount}
                                        onChange={handleParamChange('stakeAmount')}
                                        step='0.01'
                                        min='0.35'
                                    />
                                </div>
                                <div className='launch-ai-bot-modal__input-group'>
                                    <Text size='xs'>Martingale</Text>
                                    <input
                                        className={`launch-ai-bot-modal__input ${!validateMartingale(tradingParams.martingale) ? 'has-error' : ''}`}
                                        type='number'
                                        value={tradingParams.martingale}
                                        onChange={handleParamChange('martingale')}
                                        step='0.1'
                                        min='0.1'
                                    />
                                </div>
                            </div>

                            <div className='launch-ai-bot-modal__input-row'>
                                <div className='launch-ai-bot-modal__input-group'>
                                    <Text size='xs'>Take Profit (TP)</Text>
                                    <input
                                        className={`launch-ai-bot-modal__input ${!validateTakeProfit(tradingParams.takeProfit) ? 'has-error' : ''}`}
                                        type='number'
                                        value={tradingParams.takeProfit}
                                        onChange={handleParamChange('takeProfit')}
                                        step='0.01'
                                    />
                                </div>
                                <div className='launch-ai-bot-modal__input-group'>
                                    <Text size='xs'>Stop Loss (SL)</Text>
                                    <input
                                        className={`launch-ai-bot-modal__input ${!validateStopLoss(tradingParams.stopLoss) ? 'has-error' : ''}`}
                                        type='number'
                                        value={tradingParams.stopLoss}
                                        onChange={handleParamChange('stopLoss')}
                                        step='0.01'
                                    />
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Mini Run Panel */}
                    <div className='launch-ai-bot-modal__run-panel'>
                        <Text size='xs' color='less-prominent'>Mini run panel</Text>
                        <div className='launch-ai-bot-modal__stats-table'>
                            <div className='launch-ai-bot-modal__stats-header'>
                                <Text size='xs' weight='bold'>W / L</Text>
                                <Text size='xs' weight='bold'>PnL</Text>
                                <Text size='xs' weight='bold'>TP</Text>
                                <Text size='xs' weight='bold'>SL</Text>
                            </div>
                            <div className='launch-ai-bot-modal__stats-row'>
                                <Text size='xs'>{statistics.wins} / {statistics.losses}</Text>
                                <Text size='xs' className={statistics.pnl >= 0 ? 'profit' : 'loss'}>
                                    {(statistics.pnl || 0).toFixed(2)} USD
                                </Text>
                                <Text size='xs'>{tradingParams.takeProfit} USD</Text>
                                <Text size='xs'>{tradingParams.stopLoss} USD</Text>
                            </div>
                        </div>
                    </div>

                    {/* Control Buttons */}
                    <div className='launch-ai-bot-modal__controls'>
                        <button
                            className={`launch-ai-bot-modal__start-btn ${botState === 'running' ? 'stop' : 'start'}`}
                            onClick={handleStartStop}
                        >
                            {botState === 'running' ? '\u23f8' : '\u25b6'} {botState === 'running' ? 'Stop' : 'Start'}
                        </button>
                        <div className='launch-ai-bot-modal__spacer'></div>
                        <button
                            className='launch-ai-bot-modal__reset-btn'
                            onClick={handleReset}
                        >
                            ↻ Reset
                        </button>
                    </div>

                    {/* Raw Logs */}
                    <div className='launch-ai-bot-modal__logs-section'>
                        <Text size='xs' color='less-prominent'>Raw logs</Text>
                        <div className='launch-ai-bot-modal__logs'>
                            {logs.length === 0 ? (
                                <Text size='xs' color='less-prominent'>No logs yet...</Text>
                            ) : (
                                logs.map((log, index) => (
                                    <div key={index} className='launch-ai-bot-modal__log-entry'>
                                        <Text size='xs'>{log}</Text>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            </Modal.Body>
        </Modal>
    );
});

export default LaunchAIBotModal;

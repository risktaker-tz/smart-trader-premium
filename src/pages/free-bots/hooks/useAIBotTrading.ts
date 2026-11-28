import { useState, useCallback, useEffect, useRef } from 'react';
import { TAIBot, BotLogicType } from '@/types/ai-bot';
import { executeTradeLogic } from '../utils/trade-executor';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { observer } from '@/external/bot-skeleton/utils/observer';
import '@/external/bot-skeleton';

type BotState = 'running' | 'stopped';

interface TradingStats {
    wins: number;
    losses: number;
    pnl: number;
    totalTrades: number;
}

interface TradingParams {
    stakeAmount: string;
    martingale: string;
    takeProfit: string;
    stopLoss: string;
}

interface ContractTracker {
    id: string;
    stake: number;
    type: string;
    barrier?: string;
}

interface AnalysisData {
    digits: number[];
    quotes: any[];
    decimalPlaces: number | null;
}

export const useAIBotTrading = (bot: TAIBot, tradingParams: TradingParams, analysisData: AnalysisData) => {
    const { digits, quotes, decimalPlaces } = analysisData;
    
    const [botState, setBotState] = useState<BotState>('stopped');
    const [statistics, setStatistics] = useState<TradingStats>({
        wins: 0,
        losses: 0,
        pnl: 0,
        totalTrades: 0,
    });
    const [logs, setLogs] = useState<string[]>([]);
    
    const currentStakeRef = useRef<number>(0);
    const activeContractsRef = useRef<ContractTracker[]>([]);
    const contractSubscriptionsRef = useRef<Set<string>>(new Set());
    const isRunningRef = useRef<boolean>(false);
    const waitingForNextTradeRef = useRef<boolean>(false);
    
    // Stable refs for interval callback
    const digitsRef = useRef(digits);
    const quotesRef = useRef(quotes);
    const decimalPlacesRef = useRef(decimalPlaces);
    
    // Update refs when values change
    useEffect(() => {
        digitsRef.current = digits;
        quotesRef.current = quotes;
        decimalPlacesRef.current = decimalPlaces;
    }, [digits, quotes, decimalPlaces]);

    // Add log entry (newest at top) - DEFINE FIRST
    const addLog = useCallback((message: string) => {
        const timestamp = new Date().toLocaleTimeString('en-US', { 
            hour12: false, 
            hour: '2-digit', 
            minute: '2-digit', 
            second: '2-digit' 
        });
        const logEntry = `[${timestamp}] ${message}`;
        setLogs(prev => [logEntry, ...prev]);  // New logs at top
        
        // Modal logs only - no run panel integration
    }, []);

    // Track contracts for martingale logic (only for Over/Under bots)
    const currentRoundContractsRef = useRef<Array<{id: string, profit: number, isWin: boolean}>>([]);
    
    // Polling for Over/Under contracts (hedging)
    const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    
    // Handle contract outcomes
    const handleContractOutcome = useCallback((contractData: any) => {
        const contractId = contractData.contract_id;
        
        // Only process completed contracts (expired OR sold)
        if (!contractData.is_expired && !contractData.is_sold) {
            return; // Contract still active
        }
        
        // Find the contract in our active list
        const contractIndex = activeContractsRef.current.findIndex(c => c.id === contractId);
        if (contractIndex === -1) return; // Contract not found

        
        // Use Deriv's calculated profit field directly (this is the correct approach)
        const profit = parseFloat(contractData.profit || '0');
        const isWin = profit > 0;
        
        // Contract completed - using Deriv's profit calculation
        
        // Log result in competitor's exact format
        const resultMessage = isWin ? 
            `Contract Won ${profit.toFixed(2)}` : 
            `Contract Lost ${profit.toFixed(2)}`;
        
        addLog(resultMessage);
        
        // Contract outcome processed
        
        // Update statistics immediately for EACH individual contract
        setStatistics(prev => ({
            ...prev,
            wins: prev.wins + (isWin ? 1 : 0),
            losses: prev.losses + (isWin ? 0 : 1),
            pnl: prev.pnl + profit,
            totalTrades: prev.totalTrades + 1,
        }));
        
        // Remove from active contracts
        activeContractsRef.current.splice(contractIndex, 1);

        // For Over/Under bots, track results for martingale logic
        if (bot.logicType.includes('OVER_UNDER')) {
            currentRoundContractsRef.current.push({ id: contractId, profit, isWin });
            
            // When both contracts from current round are complete, check martingale
            if (activeContractsRef.current.length === 0 && currentRoundContractsRef.current.length === 2) {
                const bothLost = currentRoundContractsRef.current.every(c => !c.isWin);
                
                if (bothLost) {
                    // Both contracts lost - apply martingale
                    const martingaleValue = parseFloat(tradingParams.martingale);
                    if (!isNaN(martingaleValue) && martingaleValue > 0) {
                        currentStakeRef.current *= martingaleValue;
                    }
                } else {
                    // At least one won (hedging worked) - reset to initial stake
                    currentStakeRef.current = parseFloat(tradingParams.stakeAmount);
                }
                
                // Clear round data for next round
                currentRoundContractsRef.current = [];
            }
                
        } else {
            // Even/Odd bots - single contract, apply normal martingale
            if (!isWin) {
                const martingaleValue = parseFloat(tradingParams.martingale);
                if (!isNaN(martingaleValue) && martingaleValue > 0) {
                    currentStakeRef.current *= martingaleValue;
                }
            } else {
                currentStakeRef.current = parseFloat(tradingParams.stakeAmount);
            }
        }

        // Check stop loss and take profit after each contract
        setStatistics(prev => {
            const newPnL = prev.pnl + profit;
            const takeProfitValue = parseFloat(tradingParams.takeProfit);
            const stopLossValue = parseFloat(tradingParams.stopLoss);

            if (!isNaN(takeProfitValue) && newPnL >= takeProfitValue) {
                addLog(`Take profit reached: ${newPnL.toFixed(2)} USD`);
                isRunningRef.current = false;
                waitingForNextTradeRef.current = false;
                setBotState('stopped');
                contractSubscriptionsRef.current.clear();
            } else if (!isNaN(stopLossValue) && newPnL <= -Math.abs(stopLossValue)) {
                addLog(`Stop loss reached: ${newPnL.toFixed(2)} USD`);
                isRunningRef.current = false;
                waitingForNextTradeRef.current = false;
                setBotState('stopped');
                contractSubscriptionsRef.current.clear();
            }

            return prev;
        });
        
        // Ready for next round when all active contracts are done
        if (activeContractsRef.current.length === 0) {
            waitingForNextTradeRef.current = false;
        }
    }, [bot.logicType, tradingParams, statistics.pnl, addLog]);







    // Start trading
    const startTrading = useCallback(async () => {
        // Start trading
        
        if (isRunningRef.current) {
            // Bot already running
            return;
        }

        // Initialize current stake
        const initialStake = parseFloat(tradingParams.stakeAmount);
        if (isNaN(initialStake) || initialStake < 0.35) {
            addLog('Invalid stake amount. Minimum is 0.35');
            return;
        }

        // Validate martingale
        const martingaleValue = parseFloat(tradingParams.martingale);
        if (isNaN(martingaleValue) || martingaleValue <= 0) {
            addLog('Invalid martingale value. Must be greater than 0');
            return;
        }

        try {
            await api_base.init();
            
            currentStakeRef.current = initialStake;
            isRunningRef.current = true;
            waitingForNextTradeRef.current = false;
            setBotState('running');
            
            addLog('Bot Started...');
            
            addLog('AI Bot started...');
            
        } catch (error) {
            addLog(`Initialization failed: ${(error as Error).message}`);
            setBotState('stopped');
        }
    }, [bot.name, tradingParams, addLog]);

    // Stop trading
    const stopTrading = useCallback(() => {
        if (!isRunningRef.current) return;

        isRunningRef.current = false;
        waitingForNextTradeRef.current = false;
        setBotState('stopped');
        activeContractsRef.current = [];
        currentRoundContractsRef.current = [];
        contractSubscriptionsRef.current.clear();
        
        addLog('Bot Stopped');
        
        // Clear polling
        if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
            pollingIntervalRef.current = null;
        }
    }, [addLog]);

    // Reset statistics
    const resetStats = useCallback(() => {
        setStatistics({
            wins: 0,
            losses: 0,
            pnl: 0,
            totalTrades: 0,
        });
        setLogs([]);
        activeContractsRef.current = [];
        currentRoundContractsRef.current = [];
        contractSubscriptionsRef.current.clear();
        currentStakeRef.current = parseFloat(tradingParams.stakeAmount);
        
        // Clear polling
        if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
            pollingIntervalRef.current = null;
        }
        
        addLog('Statistics reset');
    }, [tradingParams.stakeAmount, addLog]);

    // Single message listener for all contracts (set up once)
    useEffect(() => {
        if (!api_base?.api) return;

        const messageHandler = (message: any) => {
            if (message.proposal_open_contract && 
                contractSubscriptionsRef.current.has(message.proposal_open_contract.contract_id)) {
                handleContractOutcome(message.proposal_open_contract);
            }
        };

        const subscription = api_base.api.onMessage().subscribe(messageHandler);
        
        return () => {
            subscription.unsubscribe?.();
        };
    }, [handleContractOutcome]);

    // Subscribe to contract outcomes - DEFINED AFTER PURCHASE LOGIC  
    // This function's job is to listen to already purchased contracts using their contract IDs
    const subscribeToContract = useCallback(async (contractId: string) => {
        if (contractSubscriptionsRef.current.has(contractId)) return;

        try {
            contractSubscriptionsRef.current.add(contractId);

            const response = await api_base.api.send({
                proposal_open_contract: 1,
                contract_id: contractId,
                subscribe: 1,
            });
            if (response.proposal_open_contract) {
                handleContractOutcome(response.proposal_open_contract);
            }
        } catch (error) {
            console.error(`❌ Error subscribing to contract ${contractId}:`, error);
            addLog(`Error subscribing to contract ${contractId}: ${error}`);
        }
    }, [handleContractOutcome, addLog]);

    // Polling function for Over/Under contracts
    const startPollingContracts = useCallback(() => {
        if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
        }
        
        pollingIntervalRef.current = setInterval(async () => {
            if (activeContractsRef.current.length === 0) {
                clearInterval(pollingIntervalRef.current!);
                pollingIntervalRef.current = null;
                return;
            }
            
            // Poll each active contract
            for (const contract of activeContractsRef.current) {
                try {
                    const response = await api_base.api.send({
                        proposal_open_contract: 1,
                        contract_id: contract.id,
                    });
                    
                    if (response.proposal_open_contract) {
                        const contractData = response.proposal_open_contract;
                        // Only process if contract is completed
                        if (contractData.is_expired || contractData.is_sold) {
                            handleContractOutcome(contractData);
                        }
                    }
                } catch (error) {
                    console.error(`Error polling contract ${contract.id}:`, error);
                }
            }
        }, 1000); // Poll every 1 second
    }, [handleContractOutcome]);

    // Stop polling when bot stops
    useEffect(() => {
        if (!isRunningRef.current && pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
            pollingIntervalRef.current = null;
        }
    }, [botState]);

    // Trading loop - inline analysis when bot is running (AFTER all functions are defined)
    useEffect(() => {
        if (isRunningRef.current && 
            !waitingForNextTradeRef.current && 
            activeContractsRef.current.length === 0 &&
            digits.length >= 10) {
            
            // INLINE ANALYSIS - runs directly when bot is running
            let shouldExecuteTrade = false;
            let analysisLog = '';

            switch (bot.logicType) {
                case BotLogicType.OVER_UNDER_NO_ANALYSIS:
                    shouldExecuteTrade = true;
                    analysisLog = '';
                    break;

                case BotLogicType.OVER_UNDER_1_DIGIT:
                    const lastDigit = digits[digits.length - 1];
                    shouldExecuteTrade = lastDigit === 4 || lastDigit === 5;
                    analysisLog = `Last 1 digit = ${lastDigit}`;
                    break;

                case BotLogicType.OVER_UNDER_2_DIGIT:
                    const last2Digits = digits.slice(-2);
                    const is44or55 = (last2Digits[0] === 4 && last2Digits[1] === 4) || 
                                    (last2Digits[0] === 5 && last2Digits[1] === 5);
                    shouldExecuteTrade = is44or55;
                    analysisLog = `Last 2 digits = ${last2Digits.join(',')}`;
                    break;

                case BotLogicType.OVER_UNDER_5:
                    const last5DigitsOU = digits.slice(-5);
                    // Custom analysis logic for 5 digits
                    shouldExecuteTrade = true; // Simplified for now
                    analysisLog = `Last 5 digits = ${last5DigitsOU.join(',')}`;
                    break;



                default:
                    return;
            }

            // Analysis complete - always log the analysis result
            addLog(analysisLog);

            // Execute trade if conditions are met
            if (shouldExecuteTrade) {
                waitingForNextTradeRef.current = true;

                if (!api_base || !api_base.api) {
                    addLog('API not initialized');
                    waitingForNextTradeRef.current = false;
                    return;
                }

                // Execute the trade
                executeTradeLogic(
                    bot.logicType,
                    currentStakeRef.current,
                    shouldExecuteTrade,
                    api_base
                ).then(contracts => {
                    if (contracts && contracts.length > 0) {
                        contracts.forEach(contract => {
                            const activeContract = {
                                id: contract.contract_id,
                                stake: contract.stake,
                                type: contract.contract_type,
                                barrier: contract.barrier,
                            };
                            
                            activeContractsRef.current.push(activeContract);
                            
                            // Notify run panel to track this specific contract
                            // This tells run panel which contracts belong to our AI bot
                            const contractForTracking = {
                                contract_id: contract.contract_id,
                                contract_type: contract.contract_type, 
                                buy_price: contract.buy_price || contract.stake,
                                longcode: contract.longcode || '',
                                accountID: (api_base?.account_info as { loginid?: string } | undefined)?.loginid || ''
                            };
                            
                            // Use the same broadcast method as bot skeleton
                            observer.emit('bot.contract', contractForTracking);
                            
                            // Log purchase in competitor's exact format
                            const contractDescription = contract.contract_type === 'DIGITOVER' ? 
                                `Win payout if the last digit of Volatility 100 Index is strictly higher than ${contract.barrier} after 1 ticks.` : 
                                contract.contract_type === 'DIGITUNDER' ? 
                                `Win payout if the last digit of Volatility 100 Index is strictly lower than ${contract.barrier} after 1 ticks.` : 
                                contract.contract_type === 'DIGITEVEN' ? 'Win payout if the last digit of Volatility 100 Index is even after 1 ticks.' : 
                                'Win payout if the last digit of Volatility 100 Index is odd after 1 ticks.';
                            
                            addLog(contractDescription);
                        });
                        
                        // Start polling for Over/Under contracts (hedging)
                        if (bot.logicType.includes('OVER_UNDER')) {
                            startPollingContracts();
                        }
                    } else {
                        // No contracts returned
                        waitingForNextTradeRef.current = false;
                        addLog('Failed to execute trade - no contracts returned');
                    }
                }).catch(error => {
                    // Trade execution failed
                    addLog(`Trading error: ${error.message}`);
                    waitingForNextTradeRef.current = false;
                });
            }
        }
    }, [digits, bot.logicType, addLog, subscribeToContract]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            isRunningRef.current = false;
            contractSubscriptionsRef.current.clear();
            // Also stop the contract poller: navigating away while an AI-bot trade is
            // open previously left the 1 s interval firing proposal_open_contract
            // requests against the unmounted page (audit RT-003).
            if (pollingIntervalRef.current) {
                clearInterval(pollingIntervalRef.current);
                pollingIntervalRef.current = null;
            }
        };
    }, []);

    return {
        botState,
        statistics,
        logs,
        startTrading,
        stopTrading,
        resetStats,
    };
};

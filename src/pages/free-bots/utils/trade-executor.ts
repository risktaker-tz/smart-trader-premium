import { BotLogicType } from '@/types/ai-bot';

interface ContractResult {
    contract_id: string;
    stake: number;
    contract_type: string;
    barrier?: string;
    longcode?: string;
    buy_price?: number;
    payout?: number;
    // Store the full contract response for run panel integration
    fullContractData?: any;
}

export const executeTradeLogic = async (
    logicType: BotLogicType,
    currentStake: number,
    tradeDecision: boolean | string,
    api: any
): Promise<ContractResult[]> => {
    const contracts: ContractResult[] = [];
    
    try {
        switch (logicType) {
            case BotLogicType.OVER_UNDER_NO_ANALYSIS:
            case BotLogicType.OVER_UNDER_1_DIGIT:
            case BotLogicType.OVER_UNDER_2_DIGIT:
                if (tradeDecision === true) {
                    // Over 5 Under 4 - Purchase both contracts simultaneously
                    const [overContract, underContract] = await Promise.all([
                        purchaseContract(api, {
                            contract_type: 'DIGITOVER',
                            prediction: '5', // Over 5
                            amount: currentStake,
                            duration: 1,
                            duration_unit: 't',
                            symbol: 'R_100',
                        }),
                        purchaseContract(api, {
                            contract_type: 'DIGITUNDER',
                            prediction: '4', // Under 4
                            amount: currentStake,
                            duration: 1,
                            duration_unit: 't',
                            symbol: 'R_100',
                        })
                    ]);
                    
                    if (overContract) contracts.push(overContract);
                    if (underContract) contracts.push(underContract);
                }
                break;
                
            case BotLogicType.OVER_UNDER_5:
                if (tradeDecision === true) {
                    // Over 5 Under 5 - Both use barrier '5'
                    const [overContract, underContract] = await Promise.all([
                        purchaseContract(api, {
                            contract_type: 'DIGITOVER',
                            prediction: '5', // Over 5
                            amount: currentStake,
                            duration: 1,
                            duration_unit: 't',
                            symbol: 'R_100',
                        }),
                        purchaseContract(api, {
                            contract_type: 'DIGITUNDER',
                            prediction: '5', // Under 5 (not 4!)
                            amount: currentStake,
                            duration: 1,
                            duration_unit: 't',
                            symbol: 'R_100',
                        })
                    ]);
                    
                    if (overContract) contracts.push(overContract);
                    if (underContract) contracts.push(underContract);
                }
                break;
                

                
            default:
                throw new Error('Unsupported bot logic type: ' + logicType);
        }
    } catch (error) {
        // Trade execution error
        throw error;
    }
    
    return contracts;
};

const purchaseContract = async (api: any, params: any): Promise<ContractResult | null> => {
    try {
        // Purchasing contract
        
        // Get account currency dynamically
        let accountCurrency = 'USD'; // Default fallback
        try {
            const balanceResponse = await api.api.send({ balance: 1 });
            if (balanceResponse.balance?.currency) {
                accountCurrency = balanceResponse.balance.currency;
                // Using account currency
            }
        } catch (error) {
            console.warn('Could not get account currency, using USD:', error);
        }
        
        // Use the bot builder format for purchasing contracts
        const buyRequest: {
            buy: string;
            price: any;
            parameters: {
                amount: any;
                basis: string;
                contract_type: any;
                currency: string;
                duration: any;
                duration_unit: any;
                symbol: any;
                barrier?: any;
            };
        } = {
            buy: '1',
            price: params.amount,
            parameters: {
                amount: params.amount,
                basis: 'stake',
                contract_type: params.contract_type,
                currency: accountCurrency, // Dynamic currency from account
                duration: params.duration,
                duration_unit: params.duration_unit,
                symbol: params.symbol,
            },
        };

        // For DIGIT contracts (DIGITOVER, DIGITUNDER), use prediction as barrier
        // DIGITEVEN and DIGITODD contracts do NOT use barrier
        if (params.prediction !== undefined && ['DIGITOVER', 'DIGITUNDER'].includes(params.contract_type)) {
            buyRequest.parameters.barrier = params.prediction;
        } else if (params.barrier && !['DIGITEVEN', 'DIGITODD'].includes(params.contract_type)) {
            // For other contracts that need barrier (but not DIGITEVEN/DIGITODD)
            buyRequest.parameters.barrier = params.barrier;
        }
        
        // Sending buy request
        
        const response = await api.api.send(buyRequest);
        
        // Buy response received
        
        if (response.buy) {
            const result = {
                contract_id: response.buy.contract_id,
                stake: params.amount,
                contract_type: params.contract_type,
                barrier: ['DIGITEVEN', 'DIGITODD'].includes(params.contract_type) ? undefined : (params.prediction || params.barrier),
                longcode: response.buy.longcode || '', // Capture longcode for display
                buy_price: response.buy.buy_price || params.amount, // Actual buy price
                payout: response.buy.payout || 0, // Expected payout
                // Store the full response for run panel integration
                fullContractData: {
                    ...response.buy,
                    // Add fields that run panel expects for TContractInfo
                    accountID: accountCurrency, // Will be set to loginid in useAIBotTrading
                    stake: params.amount,
                    contract_type: params.contract_type,
                    // Only add barrier for contracts that use it
                    ...(!["DIGITEVEN", "DIGITODD"].includes(params.contract_type) && {
                        barrier: params.prediction || params.barrier
                    })
                }
            };
            
            // Contract purchased successfully
            return result;
        }
        
        // Buy response error
        return null;
    } catch (error) {
        // Contract purchase error
        return null;
    }
};
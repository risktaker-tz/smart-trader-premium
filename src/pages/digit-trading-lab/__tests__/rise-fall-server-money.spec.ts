import {
    calculateNextStake,
    createTradingLabSession,
    processTradeResult,
    type TradingLabStakeConfig,
} from '../trading-lab-money-management';

const settings: TradingLabStakeConfig = {
    baseStake: 5,
    stakeMode: 'fixed',
    percentageStake: 10,
    takeProfit: 12,
    stopLoss: 20,
    tradeLimit: 0,
    mmType: 'martingale',
    mmParam: 2,
    stakeList: '',
    cwrRecoveryMode: 'none',
    cwrRecoveryMultiplier: 2,
    activationTrigger: 'loss',
    activationCount: 1,
    resetStakeEnabled: false,
    resetStakeTrigger: 'win',
    resetStakeCount: 1,
    resetStakeProfitMode: 'base_stake',
    resetStakeProfitThreshold: 1,
};

describe('settlement-driven Rise/Fall money management', () => {
    it('keeps two independent sessions at their own stake and risk limit', () => {
        const left = createTradingLabSession(5);
        const right = createTradingLabSession(5);
        const loss = processTradeResult(-5, settings, left, 195);
        expect(calculateNextStake(settings, loss.session, 195)).toBe(10);
        expect(calculateNextStake(settings, right, 195)).toBe(5);
        const recovery = processTradeResult(17, settings, loss.session, 212);
        expect(recovery.stopReason).toBe('Take Profit reached');
        expect(right.totalTrades).toBe(0);
    });

    it('uses the broker balance at the next trade and stops once the configured trade count is met', () => {
        const config = { ...settings, tradeLimit: 1, stakeMode: 'percentage' as const };
        const start = createTradingLabSession(5);
        expect(calculateNextStake(config, start, 200)).toBe(20);
        expect(processTradeResult(1, config, start, 201).stopReason).toBe('Trade limit reached');
    });
});

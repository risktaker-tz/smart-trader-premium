import {
    applyHedgeCompoundLegResult,
    applyManagedMoneyResult,
    createManagedMoneyState,
    resolveBalancePercentageStake,
    roundStake,
} from '../managed-money-management';

describe('XML bot managed money management', () => {
    it('preserves base stake when money management is disabled', () => {
        const state = createManagedMoneyState({ system: 'none' }, 1);

        expect(applyManagedMoneyResult(state, -1, 100).currentStake).toBe(1);
        expect(applyManagedMoneyResult(state, 1, 100).currentStake).toBe(1);
    });

    it('treats break-even as neutral without arming recovery or advancing counters', () => {
        const config = { system: 'martingale', trigger: 'loss', count: 1, parameter: 2 };
        const state = createManagedMoneyState(config, 1);
        const result = applyManagedMoneyResult(state, 0, 100);

        expect(result).toMatchObject({
            currentStake: 1,
            consecutiveWins: 0,
            consecutiveLosses: 0,
            accumulatedLoss: 0,
            hasLoss: false,
            recoveryActive: false,
            recoveryCyclePnl: 0,
        });
    });

    it('keeps an active recovery unchanged when a hedge settles break-even', () => {
        const config = { system: 'martingale', trigger: 'recovery_win', count: 1, parameter: 2 };
        const loss = applyManagedMoneyResult(createManagedMoneyState(config, 1), -0.8, 100);
        const breakEven = applyManagedMoneyResult(loss, 0, 100);

        expect(breakEven).toMatchObject({
            currentStake: loss.currentStake,
            consecutiveLosses: loss.consecutiveLosses,
            recoveryActive: true,
            recoveryCyclePnl: -0.8,
        });
    });

    it('waits for the configured consecutive trigger before applying martingale from base', () => {
        const config = { system: 'martingale', trigger: 'loss', count: 2, parameter: 2 };
        const firstLoss = applyManagedMoneyResult(createManagedMoneyState(config, 1), -1, 100);
        const secondLoss = applyManagedMoneyResult(firstLoss, -1, 100);
        const thirdLoss = applyManagedMoneyResult(secondLoss, -1, 100);

        expect(firstLoss.currentStake).toBe(1);
        expect(secondLoss.currentStake).toBe(2);
        expect(thirdLoss.currentStake).toBe(4);
        expect(applyManagedMoneyResult(thirdLoss, 1, 100).currentStake).toBe(1);
    });

    it('applies addition from base rather than the previous stake', () => {
        const config = { system: 'add', trigger: 'loss', count: 1, parameter: 0.5 };
        const firstLoss = applyManagedMoneyResult(createManagedMoneyState(config, 1), -1, 100);
        const secondLoss = applyManagedMoneyResult(firstLoss, -1, 100);

        expect(firstLoss.currentStake).toBe(1.5);
        expect(secondLoss.currentStake).toBe(2);
    });

    it('derives percentage money management only from current balance', () => {
        const config = { system: 'percentage', trigger: 'loss', count: 1, parameter: 2 };
        const result = applyManagedMoneyResult(createManagedMoneyState(config, 50), -1, 250);

        expect(result.currentStake).toBe(5);
    });

    it('uses the minimum stake without going full margin when balance can be split', () => {
        expect(resolveBalancePercentageStake(0.7, 10)).toBe(0.35);
        expect(resolveBalancePercentageStake(10, 1)).toBe(0.35);
    });

    it('uses full available margin only below 0.70 when percentage falls below minimum stake', () => {
        expect(resolveBalancePercentageStake(0.5, 10)).toBe(0.5);
        expect(resolveBalancePercentageStake(0.69, 10)).toBe(0.69);
    });

    it('keeps the configured percentage when its result is tradeable', () => {
        expect(resolveBalancePercentageStake(10, 5)).toBe(0.5);
    });

    it('limits fixed and percentage stakes to two decimal places', () => {
        expect(roundStake(1.23456)).toBe(1.23);
        expect(resolveBalancePercentageStake(123.456, 3.33)).toBe(4.11);
    });

    it('does not round a low full-margin stake above the available balance', () => {
        expect(resolveBalancePercentageStake(0.6789, 10)).toBe(0.67);
    });

    it('compounds wins and resets CWR after the first recovery win', () => {
        const config = {
            system: 'cwr',
            trigger: 'loss',
            count: 1,
            recoveryMode: 'martingale',
            recoveryParameter: 2,
        };
        const win = applyManagedMoneyResult(createManagedMoneyState(config, 1), 0.4, 100);
        const loss = applyManagedMoneyResult(win, -1.4, 100);
        const recoveryWin = applyManagedMoneyResult(loss, 1, 100);

        expect(win.currentStake).toBe(1.4);
        expect(loss.currentStake).toBe(2);
        expect(loss.inRecovery).toBe(true);
        expect(recoveryWin.currentStake).toBe(1);
        expect(recoveryWin.inRecovery).toBe(false);
    });

    it('resets compound-loss stake after a win', () => {
        const config = { system: 'compound_loss', trigger: 'loss', count: 1 };
        const loss = applyManagedMoneyResult(createManagedMoneyState(config, 1), -0.6, 100);
        const win = applyManagedMoneyResult(loss, 0.2, 100);

        expect(loss.currentStake).toBe(1.6);
        expect(win.currentStake).toBe(1);
    });

    it('compounds each hedge win from that leg current stake', () => {
        const firstWin = applyHedgeCompoundLegResult({
            system: 'compound_win',
            baseStake: 1,
            currentStake: 1,
            accumulatedLoss: 0,
            profit: 0.4,
        });
        const secondWin = applyHedgeCompoundLegResult({
            system: 'compound_win',
            baseStake: 1,
            currentStake: firstWin.currentStake,
            accumulatedLoss: 0,
            profit: 0.5,
        });

        expect(firstWin.currentStake).toBe(1.4);
        expect(secondWin.currentStake).toBe(1.9);
    });

    it('compounds hedge losses as base stake plus cumulative leg loss', () => {
        const firstLoss = applyHedgeCompoundLegResult({
            system: 'compound_loss',
            baseStake: 1,
            currentStake: 1,
            accumulatedLoss: 0,
            profit: -0.6,
        });
        const secondLoss = applyHedgeCompoundLegResult({
            system: 'compound_loss',
            baseStake: 1,
            currentStake: firstLoss.currentStake,
            accumulatedLoss: firstLoss.accumulatedLoss,
            profit: -0.4,
        });
        const win = applyHedgeCompoundLegResult({
            system: 'compound_loss',
            baseStake: 1,
            currentStake: secondLoss.currentStake,
            accumulatedLoss: secondLoss.accumulatedLoss,
            profit: 0.2,
        });

        expect(firstLoss.currentStake).toBe(1.6);
        expect(secondLoss.currentStake).toBe(2);
        expect(win.currentStake).toBe(1);
        expect(win.accumulatedLoss).toBe(0);
    });

    it('supports recovery-win activation only after a loss and the configured win count', () => {
        const config = { system: 'add', trigger: 'recovery_win', count: 2, parameter: 0.5 };
        const initialWin = applyManagedMoneyResult(createManagedMoneyState(config, 1), 0.2, 100);
        const loss = applyManagedMoneyResult(initialWin, -1, 100);
        const firstRecoveryWin = applyManagedMoneyResult(loss, 0.2, 100);
        const secondRecoveryWin = applyManagedMoneyResult(firstRecoveryWin, 0.2, 100);

        expect(initialWin.currentStake).toBe(1);
        expect(loss.currentStake).toBe(1);
        expect(firstRecoveryWin.currentStake).toBe(1);
        expect(secondRecoveryWin.currentStake).toBe(1.5);
    });

    it.each([
        ['martingale', 2],
        ['percentage', 10],
        ['add', 0.5],
        ['compound_win', 1],
        ['compound_loss', 1],
    ])('hard-resets %s to base once recovery P/L becomes positive', (system, parameter) => {
        const config = { system, trigger: 'recovery_win', count: 1, parameter };
        const loss = applyManagedMoneyResult(createManagedMoneyState(config, 1), -0.8, 100);
        const partialRecovery = applyManagedMoneyResult(loss, 0.3, 100);
        const recovered = applyManagedMoneyResult(partialRecovery, 0.6, 100);
        const nextTrade = applyManagedMoneyResult(recovered, 0, 100);

        expect(partialRecovery.recoveryCyclePnl).toBe(-0.5);
        expect(recovered.justRecovered).toBe(true);
        expect(recovered.currentStake).toBe(1);
        expect(recovered.recoveryActive).toBe(false);
        expect(recovered.recoveryCyclePnl).toBe(0);
        expect(nextTrade.currentStake).toBe(1);
    });
});

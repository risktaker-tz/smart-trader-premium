jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { DEFAULT_APD_CONFIG } from '../configuration';
import { APDRecoveryLedgerStore, calculateSystematicRecoveryStake, makeRecoveryKey } from '../engine/recovery-ledger';

describe('APD prediction-specific recovery', () => {
    it('keeps a fixed stake unchanged when money management is disabled', () => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        config.stakeMode = 'fixed';
        config.baseStake = 1.25;
        const prediction = config.predictions.find((item: { id: string }) => item.id === 'over:3')!;
        prediction.moneyManagement.enabled = false;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        expect(store.getStakeForExecution('R_100', target, prediction, config, 1_000)).toBe(1.25);
        for (const profit of [-1.25, 1, -1.25, 1.5]) {
            expect(store.recordSettlement('R_100', target, prediction, config, profit, 1_000).nextStake).toBe(1.25);
            expect(store.getStakeForExecution('R_100', target, prediction, config, 1_000)).toBe(1.25);
        }
    });

    it('does not move a fixed stake before the configured MM activation count', () => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        config.stakeMode = 'fixed';
        config.baseStake = 1;
        const prediction = config.predictions.find((item: { id: string }) => item.id === 'over:3')!;
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'martingale';
        prediction.moneyManagement.parameter = 2;
        prediction.moneyManagement.activationTrigger = 'loss';
        prediction.moneyManagement.activationCount = 3;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        expect(store.recordSettlement('R_100', target, prediction, config, -1, 1_000).nextStake).toBe(1);
        expect(store.recordSettlement('R_100', target, prediction, config, -1, 1_000).nextStake).toBe(1);
        const activated = store.recordSettlement('R_100', target, prediction, config, -1, 1_000);
        expect(activated.activated).toBe(true);
        expect(activated.nextStake).toBe(2);
    });

    it.each([
        {
            trigger: 'win' as const,
            threshold: 2,
            profits: [0.2, 0.2],
            stakes: [1, 2],
        },
        {
            trigger: 'recovery_win' as const,
            threshold: 1,
            profits: [-0.4, 0.5],
            stakes: [1, 2],
        },
        {
            trigger: 'drawdown' as const,
            threshold: 1,
            profits: [-0.4, -0.6],
            stakes: [1, 2],
        },
        {
            trigger: 'total_trades' as const,
            threshold: 2,
            profits: [0.2, 0.2],
            stakes: [1, 2],
        },
        {
            trigger: 'profit_target' as const,
            threshold: 1,
            profits: [0.4, 0.6],
            stakes: [1, 2],
        },
    ])('honours the $trigger trigger without activating early', ({ trigger, threshold, profits, stakes }) => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        config.stakeMode = 'fixed';
        config.baseStake = 1;
        const prediction = config.predictions.find((item: { id: string }) => item.id === 'over:3')!;
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'martingale';
        prediction.moneyManagement.parameter = 2;
        prediction.moneyManagement.activationTrigger = trigger;
        prediction.moneyManagement.activationCount = threshold;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        profits.forEach((profit, index) => {
            expect(store.recordSettlement('R_100', target, prediction, config, profit, 1_000).nextStake).toBe(
                stakes[index]
            );
        });
    });

    it('isolates recovery by market, prediction, and resolved barrier', () => {
        const store = new APDRecoveryLedgerStore();
        const prediction = JSON.parse(
            JSON.stringify(DEFAULT_APD_CONFIG.predictions.find(target => target.id === 'over:3'))
        );
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'martingale';
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };
        const loss = store.recordSettlement('R_100', target, prediction, DEFAULT_APD_CONFIG, -0.35, 1_000);
        expect(loss.activated).toBe(true);
        expect(loss.ledger.active).toBe(true);
        expect(loss.nextStake).toBe(0.7);
        expect(store.get(makeRecoveryKey('1HZ10V', target))).toBeNull();
    });

    it('hard-resets the next stake to base after the exact ledger recovers', () => {
        const store = new APDRecoveryLedgerStore();
        const prediction = JSON.parse(
            JSON.stringify(DEFAULT_APD_CONFIG.predictions.find(target => target.id === 'over:3'))
        );
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'martingale';
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };
        store.recordSettlement('R_100', target, prediction, DEFAULT_APD_CONFIG, -0.35, 1_000);
        const recovery = store.recordSettlement('R_100', target, prediction, DEFAULT_APD_CONFIG, 0.7, 1_000);
        expect(recovery.completed).toBe(true);
        expect(recovery.ledger.active).toBe(false);
        expect(recovery.ledger.session.currentStake).toBe(0.35);
    });

    it('does not activate recovery before the configured loss count is reached', () => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        const prediction = config.predictions.find((target: { id: string }) => target.id === 'over:3')!;
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'martingale';
        prediction.moneyManagement.activationCount = 2;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        const firstLoss = store.recordSettlement('R_100', target, prediction, config, -0.35, 1_000);
        const secondLoss = store.recordSettlement('R_100', target, prediction, config, -0.35, 1_000);

        expect(firstLoss.activated).toBe(false);
        expect(firstLoss.ledger.active).toBe(false);
        expect(secondLoss.activated).toBe(true);
        expect(secondLoss.ledger.active).toBe(true);
    });

    it('keeps Auto recovery inactive unless the user explicitly enables it', () => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        config.runtimeMode = 'auto';
        config.recoveryEnabled = false;
        const prediction = config.predictions.find((target: { id: string }) => target.id === 'over:3')!;
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'martingale';
        prediction.moneyManagement.activationTrigger = 'loss';
        prediction.moneyManagement.activationCount = 1;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        const loss = store.recordSettlement('R_100', target, prediction, config, -0.35, 1_000);

        expect(loss.activated).toBe(false);
        expect(loss.ledger.active).toBe(false);
    });

    it('uses the fresh signal money-management configuration for systematic recovery', () => {
        const source = DEFAULT_APD_CONFIG.predictions.find(target => target.id === 'under:7')!;
        const addPrediction = {
            ...source,
            moneyManagement: { ...source.moneyManagement, enabled: true, type: 'add' as const, parameter: 0.4 },
        };
        const percentagePrediction = {
            ...source,
            moneyManagement: { ...source.moneyManagement, enabled: true, type: 'percentage' as const, parameter: 10 },
        };

        expect(calculateSystematicRecoveryStake(DEFAULT_APD_CONFIG, addPrediction, 100, 1, -0.35)).toBe(0.75);
        expect(calculateSystematicRecoveryStake(DEFAULT_APD_CONFIG, percentagePrediction, 100, 1, -0.35)).toBe(10);
    });

    it('recalculates percentage base stake from the latest balance after every settlement and before execution', () => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        config.stakeMode = 'percentage';
        config.percentageStake = 10;
        const prediction = config.predictions.find((item: { id: string }) => item.id === 'over:3')!;
        prediction.moneyManagement.enabled = false;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        expect(store.getStakeForExecution('R_100', target, prediction, config, 1_000)).toBe(100);
        const settled = store.recordSettlement('R_100', target, prediction, config, 1, 900);
        expect(settled.nextStake).toBe(90);
        expect(store.getStakeForExecution('R_100', target, prediction, config, 800)).toBe(80);
    });

    it('recalculates percentage money management from the latest balance when its trigger is active', () => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        const prediction = config.predictions.find((item: { id: string }) => item.id === 'over:3')!;
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'percentage';
        prediction.moneyManagement.parameter = 10;
        prediction.moneyManagement.activationTrigger = 'loss';
        prediction.moneyManagement.activationCount = 1;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        const loss = store.recordSettlement('R_100', target, prediction, config, -0.35, 900);
        expect(loss.activated).toBe(true);
        expect(loss.nextStake).toBe(90);
        expect(store.getStakeForExecution('R_100', target, prediction, config, 800)).toBe(80);
    });

    it('rebases martingale on the latest percentage-derived base stake', () => {
        const store = new APDRecoveryLedgerStore();
        const config = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        config.stakeMode = 'percentage';
        config.percentageStake = 10;
        const prediction = config.predictions.find((item: { id: string }) => item.id === 'over:3')!;
        prediction.moneyManagement.enabled = true;
        prediction.moneyManagement.type = 'martingale';
        prediction.moneyManagement.parameter = 2;
        prediction.moneyManagement.activationTrigger = 'loss';
        prediction.moneyManagement.activationCount = 1;
        const target = { targetId: 'over:3', kind: 'over' as const, barrier: 3, label: 'Over 3' };

        expect(store.recordSettlement('R_100', target, prediction, config, -0.35, 900).nextStake).toBe(180);
        expect(store.getStakeForExecution('R_100', target, prediction, config, 800)).toBe(160);
    });
});

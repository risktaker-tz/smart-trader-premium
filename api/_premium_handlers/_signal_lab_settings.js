'use strict';

// Execution-compatible Trading Lab settings; the schedule stores duration
// separately and requires the admin to select it explicitly.
const DRAFT_DEFAULTS = Object.freeze({
    baseStake: 1,
    stakeMode: 'fixed',
    percentageStake: 1,
    takeProfit: 1,
    stopLoss: 10,
    tradeLimit: 4,
    mmType: 'martingale',
    mmParam: 2,
    stakeList: '',
    cwrRecoveryMode: 'none',
    cwrRecoveryMultiplier: 1,
    activationTrigger: 'loss',
    activationCount: 1,
    resetStakeEnabled: true,
    resetStakeTrigger: 'win',
    resetStakeCount: 1,
    resetStakeProfitMode: 'base_stake',
    resetStakeProfitThreshold: 0,
    tickSpeed: 'normal',
});

const enums = {
    stakeMode: ['fixed', 'percentage'],
    mmType: ['none', 'martingale', 'add', 'percentage', 'stake_list', 'compound_win', 'compound_loss', 'cwr'],
    cwrRecoveryMode: ['none', 'martingale', 'add_fixed', 'percentage_balance'],
    activationTrigger: [null, 'loss', 'win', 'recovery_win', 'drawdown', 'total_trades', 'profit_target'],
    resetStakeTrigger: ['loss', 'win', 'profit_gte'],
    resetStakeProfitMode: ['base_stake', 'custom'],
    tickSpeed: ['normal'],
};
const moneyKeys = [
    'baseStake', 'percentageStake', 'takeProfit', 'stopLoss', 'mmParam',
    'cwrRecoveryMultiplier', 'activationCount', 'resetStakeProfitThreshold',
];
const countKeys = ['tradeLimit', 'resetStakeCount'];

function normalizeSignalLabSettings(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RangeError('Trade settings are required.');
    const result = {};
    for (const [key, values] of Object.entries(enums)) {
        if (!values.includes(input[key])) throw new RangeError('Invalid trade setting: ' + key);
        result[key] = input[key];
    }
    for (const key of moneyKeys) {
        const min = ['baseStake', 'percentageStake'].includes(key) ? 0.01 : 0;
        const max = key === 'percentageStake' ? 100 : 1e10;
        if (!Number.isFinite(input[key]) || input[key] < min || input[key] > max) {
            throw new RangeError('Invalid trade setting: ' + key);
        }
        result[key] = input[key];
    }
    for (const key of countKeys) {
        if (!Number.isSafeInteger(input[key]) || input[key] < 0 || input[key] > 2147483647) {
            throw new RangeError('Invalid trade setting: ' + key);
        }
        result[key] = input[key];
    }
    if (typeof input.resetStakeEnabled !== 'boolean' || typeof input.stakeList !== 'string' || input.stakeList.length > 4096) {
        throw new RangeError('Invalid trade settings.');
    }
    return { ...result, resetStakeEnabled: input.resetStakeEnabled, stakeList: input.stakeList };
}

module.exports = { DRAFT_DEFAULTS, normalizeSignalLabSettings };

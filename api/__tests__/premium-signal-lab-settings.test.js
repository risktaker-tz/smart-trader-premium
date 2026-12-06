const { DRAFT_DEFAULTS, normalizeSignalLabSettings } = require('../_premium_handlers/_signal_lab_settings');

test('creates the approved editable draft settings without supplying a purchase duration', () => {
    expect(normalizeSignalLabSettings(DRAFT_DEFAULTS)).toEqual(expect.objectContaining({
        stakeMode: 'fixed', baseStake: 1, takeProfit: 1, stopLoss: 10, tradeLimit: 4,
        tickSpeed: 'normal', mmType: 'martingale', mmParam: 2,
        activationTrigger: 'loss', activationCount: 1,
        resetStakeEnabled: true, resetStakeTrigger: 'win', resetStakeCount: 1,
    }));
    expect(DRAFT_DEFAULTS).not.toHaveProperty('duration');
});

test('keeps member choices and does not accept ownership, duration, or execution state in settings', () => {
    const normalized = normalizeSignalLabSettings({
        ...DRAFT_DEFAULTS, stakeMode: 'percentage', percentageStake: 0.5, tradeLimit: 12, mmType: 'none',
        signalId: 'other', duration: 8, user_id: 'other', alreadyStarted: true,
    });
    expect(normalized).toEqual({ ...DRAFT_DEFAULTS, stakeMode: 'percentage', percentageStake: 0.5, tradeLimit: 12, mmType: 'none' });
});

test.each([
    { baseStake: Infinity }, { tickSpeed: 'fast' }, { percentageStake: 101 }, { tradeLimit: -1 }, { takeProfit: '1' },
])('rejects invalid override %j', override => {
    expect(() => normalizeSignalLabSettings({ ...DRAFT_DEFAULTS, ...override })).toThrow();
});

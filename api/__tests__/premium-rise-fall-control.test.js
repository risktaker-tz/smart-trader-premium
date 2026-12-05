const {
    permitsRiseFallPurchase,
    readRiseFallPurchaseControl,
} = require('../_premium_handlers/_rise_fall_control');

const oldRevision = '2026-12-05T08:00:00.000Z';
const currentRevision = '2026-12-05T08:01:00.000Z';

const mockSettings = (data, error = null) => {
    const maybeSingle = jest.fn().mockResolvedValue({ data, error });
    const eq = jest.fn().mockReturnValue({ maybeSingle });
    const select = jest.fn().mockReturnValue({ eq });
    const from = jest.fn().mockReturnValue({ select });
    return { from, select, eq, maybeSingle };
};

test('looks up only the current Rise/Fall purchase control', async () => {
    const settings = mockSettings({ value: 'true', updated_at: currentRevision });
    const control = await readRiseFallPurchaseControl(settings);

    expect(settings.from).toHaveBeenCalledWith('app_settings');
    expect(settings.select).toHaveBeenCalledWith('value,updated_at');
    expect(settings.eq).toHaveBeenCalledWith('key', 'premium_rise_fall_server_enabled');
    expect(settings.maybeSingle).toHaveBeenCalledTimes(1);
    expect(permitsRiseFallPurchase(control, currentRevision)).toBe(true);
});

test.each([
    ['missing', null],
    ['disabled', { value: 'false', updated_at: currentRevision }],
    ['malformed', { value: 'yes', updated_at: currentRevision }],
    ['unversioned', { value: 'true', updated_at: null }],
])('blocks a purchase when the setting is %s', async (_label, row) => {
    const control = await readRiseFallPurchaseControl(mockSettings(row));

    expect(permitsRiseFallPurchase(control, currentRevision)).toBe(false);
});

test('re-enabling purchases does not authorize a session armed under an earlier revision', async () => {
    const control = await readRiseFallPurchaseControl(mockSettings({ value: 'true', updated_at: currentRevision }));

    expect(permitsRiseFallPurchase(control, oldRevision)).toBe(false);
    expect(permitsRiseFallPurchase(control, currentRevision)).toBe(true);
});

test('rejects a failed settings lookup so callers cannot treat it as permission to buy', async () => {
    const settings = mockSettings(null, { message: 'settings unavailable' });

    await expect(readRiseFallPurchaseControl(settings)).rejects.toThrow('Could not verify the Rise/Fall server switch');
});

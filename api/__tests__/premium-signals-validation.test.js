/**
 * Live Signals validation contract (master spec §11: invalid market/duration
 * rejection, time-range validation, extreme recovery settings, server-clock
 * status semantics).
 */
const {
    validateSignalPayload,
    effectiveStatus,
    signalFeedStatus,
    publicationFields,
} = require('../_premium_handlers/_signal_validation');

const baseValid = {
    title: 'Rise bias on Volatility 100 (1s)',
    symbol: 'R_100',
    contract_category: 'rise_fall',
    direction: 'call',
    duration_value: 1,
    duration_unit: 'd',
    entry_window_start: '2026-12-01T09:00:00Z',
    entry_window_end: '2026-12-01T11:00:00Z',
    signal_expires_at: '2026-12-04T09:00:00Z',
    suggested_stake: 2,
    max_recommended_stake: 10,
    max_recovery_attempts: 2,
    progression_type: 'martingale',
    stop_on_first_win: true,
};

describe('signal payload validation', () => {
    test('starts a short-term draft window at publication and preserves the first publication time', () => {
        const now = Date.parse('2026-12-05T12:00:00Z');
        const signal = { ...baseValid, category: 'short_term', participation_minutes: 15 };
        const { fields } = publicationFields(signal, now);
        expect(fields).toMatchObject({
            published_at: '2026-12-05T12:00:00.000Z',
            entry_window_start: '2026-12-05T12:00:00.000Z',
            entry_window_end: '2026-12-05T12:15:00.000Z',
            signal_expires_at: '2026-12-05T12:15:00.000Z',
        });
        expect(publicationFields({ ...signal, ...fields }, now + 60_000).fields.published_at).toBe(fields.published_at);
    });

    test('rejects a duration that conflicts with the selected participation mode', () => {
        expect(validateSignalPayload({ ...baseValid, category: 'short_term', participation_minutes: 46 }).ok).toBe(false);
        expect(validateSignalPayload({ ...baseValid, category: 'long_term', participation_minutes: 45 }).ok).toBe(false);
    });

    test('accepts the canonical 1-day-contract / 3-day-validity scenario', () => {
        const result = validateSignalPayload(baseValid);
        expect(result.ok).toBe(true);
        expect(result.value.symbol).toBe('R_100');
    });

    test.each([[10, 'short_term'], [45, 'short_term'], [46, 'long_term'], [60, 'long_term'], [2880, 'long_term']])(
        'classifies a custom participation duration of %i minutes as %s',
        (participation_minutes, category) => {
            const result = validateSignalPayload({ ...baseValid, participation_minutes });
            expect(result.ok).toBe(true);
            expect(result.value.category).toBe(category);
            expect(result.value.participation_minutes).toBe(participation_minutes);
        }
    );

    test('rejects a participation duration below ten minutes or with fractional minutes', () => {
        expect(validateSignalPayload({ ...baseValid, participation_minutes: 9 }).ok).toBe(false);
        expect(validateSignalPayload({ ...baseValid, participation_minutes: 45.5 }).ok).toBe(false);
    });

    test.each(['none', 'martingale', 'add', 'percentage', 'compound_win', 'compound_loss'])(
        'accepts %s as a money-management suggestion and preserves the Deriv symbol',
        progression_type => {
            const result = validateSignalPayload({ ...baseValid, symbol: 'frxEURUSD', progression_type });
            expect(result.ok).toBe(true);
            expect(result.value).toMatchObject({ symbol: 'frxEURUSD', progression_type });
        }
    );

    test('shows a published signal in Upcoming until the suggested entry is due', () => {
        const row = {
            ...baseValid,
            status: 'live',
            published_at: '2026-12-01T08:30:00Z',
            preferred_entry_at: '2026-12-01T09:30:00Z',
        };
        const before = Date.parse('2026-12-01T09:29:59Z');
        expect(signalFeedStatus(row, before)).toBe('scheduled');
        expect(effectiveStatus(row, before)).toBe('live');
        expect(signalFeedStatus(row, before + 1000)).toBe('live');
        expect(signalFeedStatus({ ...row, status: 'revoked' }, before)).toBe('revoked');
    });

    test('rejects invalid market codes and unsupported direction/category combos', () => {
        expect(validateSignalPayload({ ...baseValid, symbol: 'bad symbol!' }).ok).toBe(false);
        expect(validateSignalPayload({ ...baseValid, direction: 'over' }).ok).toBe(false);
        expect(
            validateSignalPayload({ ...baseValid, contract_category: 'even_odd', direction: 'call' }).ok
        ).toBe(false);
        expect(validateSignalPayload({ ...baseValid, contract_category: 'binary_options' }).ok).toBe(false);
    });

    test('enforces broker duration envelopes per contract category', () => {
        // over_under is tick-based: 1-10 ticks only
        expect(
            validateSignalPayload({ ...baseValid, contract_category: 'over_under', direction: 'over', duration_value: 5, duration_unit: 's' }).ok
        ).toBe(true);
        expect(
            validateSignalPayload({ ...baseValid, contract_category: 'over_under', direction: 'over', duration_value: 60, duration_unit: 's' }).ok
        ).toBe(false);
        // rise_fall minimum 15 seconds
        expect(
            validateSignalPayload({ ...baseValid, duration_value: 5, duration_unit: 's' }).ok
        ).toBe(false);
        // unit mismatch
        expect(validateSignalPayload({ ...baseValid, duration_unit: 'w' }).ok).toBe(false);
    });

    test('rejects invalid time ranges and preferred entries outside the window', () => {
        expect(
            validateSignalPayload({ ...baseValid, entry_window_end: '2026-12-01T08:00:00Z' }).ok
        ).toBe(false);
        expect(
            validateSignalPayload({ ...baseValid, signal_expires_at: '2026-11-30T09:00:00Z' }).ok
        ).toBe(false);
        expect(
            validateSignalPayload({ ...baseValid, preferred_entry_at: '2026-12-01T12:00:00Z' }).ok
        ).toBe(false);
        expect(validateSignalPayload({ ...baseValid, entry_window_start: 'not-a-date' }).ok).toBe(false);
    });

    test('caps recovery counts and discards legacy publisher stake guidance', () => {
        expect(validateSignalPayload({ ...baseValid, max_recovery_attempts: 21 }).ok).toBe(false);
        expect(validateSignalPayload({ ...baseValid, max_recovery_attempts: -1 }).ok).toBe(false);
        const result = validateSignalPayload({ ...baseValid, suggested_stake: 999999, max_recommended_stake: 10 });
        expect(result.ok).toBe(true);
        expect(result.value.suggested_stake).toBeNull();
        expect(result.value.max_recommended_stake).toBeNull();
        expect(validateSignalPayload({ ...baseValid, progression_type: 'zeromartingale' }).ok).toBe(false);
    });

    test('effectiveStatus uses the server clock — expiry beats everything', () => {
        const now = Date.now();
        const expiredLive = {
            status: 'live',
            deleted_at: null,
            signal_expires_at: new Date(now - 1000).toISOString(),
        };
        expect(effectiveStatus(expiredLive, now)).toBe('expired_pending_settlement');
        const live = {
            status: 'live',
            deleted_at: null,
            signal_expires_at: new Date(now + 86400000).toISOString(),
        };
        expect(effectiveStatus(live, now)).toBe('live');
        const scheduledNowPublished = {
            status: 'scheduled',
            deleted_at: null,
            publish_at: new Date(now - 5000).toISOString(),
            signal_expires_at: new Date(now + 86400000).toISOString(),
        };
        expect(effectiveStatus(scheduledNowPublished, now)).toBe('live');
        expect(effectiveStatus({ status: 'live', deleted_at: 'x', signal_expires_at: null }, now)).toBe('soft_deleted');
        expect(effectiveStatus({ status: 'live', deleted_at: null, signal_expires_at: null }, now)).toBe('live');
        // Revoked stays revoked even before expiry (revocation is final).
        expect(effectiveStatus({ status: 'revoked', deleted_at: null, signal_expires_at: new Date(now + 86400000).toISOString() }, now)).toBe('revoked');
    });
});

describe('scheduled publication and candle entry', () => {
    const { buildSignalTakePlan } = require('../_premium_handlers/_signal_take_plan');
    const payload = {
        ...baseValid,
        scheduled_at: '2026-12-04T09:00:00Z',
        signal_expires_at: '2026-12-06T18:00:00Z',
        duration_value: 12,
        duration_unit: 'h',
        participation_minutes: 10,
    };
    const published = Date.parse('2026-12-04T08:00:00Z');

    it('publishes to Upcoming, becomes Live at the selected time and expires at the selected cutoff', () => {
        const result = validateSignalPayload(payload);
        expect(result.ok).toBe(true);
        expect(result.value).toMatchObject({
            entry_window_start: '2026-12-04T09:00:00.000Z',
            publish_at: '2026-12-04T09:00:00.000Z',
            entry_window_end: '2026-12-06T18:00:00.000Z',
            preferred_entry_at: '2026-12-04T12:00:00.000Z',
            candle_seconds: 43200,
            participation_minutes: null,
        });
        const { fields } = publicationFields(result.value, published);
        const row = { ...result.value, ...fields };
        expect(row.published_at).toBe('2026-12-04T08:00:00.000Z');
        expect(row.status).toBe('scheduled');
        expect(signalFeedStatus(row, published)).toBe('scheduled');
        expect(signalFeedStatus(row, Date.parse(payload.scheduled_at))).toBe('live');
        expect(signalFeedStatus(row, Date.parse(payload.signal_expires_at))).toBe('expired_pending_settlement');
        expect(publicationFields(result.value, Date.parse(payload.scheduled_at)).error).toMatch(/scheduled time has passed/i);
        const live = publicationFields(result.value, Date.parse(payload.scheduled_at), { existingActivation: true });
        expect(live.fields.status).toBe('live');
        expect(live.fields.publish_at).toBe(row.publish_at);
    });

    it('allows taking the signal after 45 minutes and schedules the next twelve-hour opening', () => {
        const { value } = validateSignalPayload(payload);
        const row = { ...value, ...publicationFields(value, published).fields, version: 1 };
        const input = { version: 1, stake: 1, max_stake: 2, max_trades: 1, money_management: { system: 'none' } };
        const limits = { maxTradesPerSession: 10, maxRecoveryRounds: 5 };
        expect(buildSignalTakePlan(row, input, limits, published).status).toBe(409);
        const result = buildSignalTakePlan(row, input, limits, Date.parse('2026-12-04T11:50:00Z'));
        expect(result.plan.first_entry_utc).toBe('2026-12-04T12:00:00.000Z');
        expect(result.plan.strategy).toMatchObject({ grid_seconds: 43200, signal_candle_entries: true });
        expect(result.plan.member_expires_at).toBe('2026-12-06T18:00:00.000Z');
    });

    it('generates the title from the market and direction when the admin leaves it blank', () => {
        const result = validateSignalPayload({ ...payload, title: '', symbol_label: 'Volatility 90 (1s) Index' });
        expect(result.ok).toBe(true);
        expect(result.value.title).toBe('Volatility 90 (1s) Index · Rise');
        expect(validateSignalPayload({ ...payload, title: 'A' }).ok).toBe(false);
    });

    it('rejects reversed dates and uses the actual broker duration for non-preset candle intervals', () => {
        expect(validateSignalPayload({ ...payload, signal_expires_at: payload.scheduled_at }).ok).toBe(false);
        expect(validateSignalPayload({ ...payload, duration_value: 10, duration_unit: 'm' }).value.candle_seconds).toBe(600);
    });
});

describe('member Long-Term participation cutoff', () => {
    const { buildSignalTakePlan } = require('../_premium_handlers/_signal_take_plan');
    const now = Date.parse('2026-12-01T09:00:00Z');
    const signal = {
        ...baseValid,
        status: 'live',
        version: 1,
        category: 'long_term',
        candle_seconds: 900,
        entry_window_end: baseValid.signal_expires_at,
    };
    const input = {
        version: 1,
        expires_at: signal.signal_expires_at,
        stake: 1,
        max_stake: 2,
        max_trades: 2,
        money_management: { system: 'none' },
    };
    const limits = { maxTradesPerSession: 10, maxRecoveryRounds: 5 };

    test.each([46, 60, 2880])('arms candle-open entries with a %i-minute member cutoff', minutes => {
        const { plan } = buildSignalTakePlan(signal, { ...input, participation_minutes: minutes }, limits, now);
        expect(plan.first_entry_utc).toBe('2026-12-01T09:15:00.000Z');
        expect(plan.member_expires_at).toBe(new Date(now + minutes * 60_000).toISOString());
    });

    test('rejects a custom duration below 46 minutes or past the published expiry', () => {
        expect(buildSignalTakePlan(signal, { ...input, participation_minutes: 45 }, limits, now).error).toMatch(/46/);
        expect(buildSignalTakePlan(signal, { ...input, participation_minutes: 6000 }, limits, now).error).toMatch(/entry window/);
    });
});

describe('two-barrier signal contracts', () => {
    const { buildSignalTakePlan } = require('../_premium_handlers/_signal_take_plan');
    const now = Date.parse('2026-12-01T09:00:00Z');
    const signal = { ...baseValid, status: 'live', version: 1, duration_value: 5, duration_unit: 'm', barrier: '+1.00', barrier2: '-1.00' };
    const input = {
        version: 1, expires_at: baseValid.signal_expires_at, stake: 1, max_stake: 2, max_trades: 2,
        money_management: { system: 'none' },
    };
    const limits = { maxTradesPerSession: 10, maxRecoveryRounds: 5 };

    test.each([
        ['between_contracts', 'call', 'EXPIRYRANGE'],
        ['between_contracts', 'put', 'RANGE'],
        ['in_out_contracts', 'call', 'EXPIRYMISS'],
        ['in_out_contracts', 'put', 'UPORDOWN'],
    ])('maps %s %s to %s with both barriers', (contract_category, direction, contract_type) => {
        const values = { ...signal, contract_category, direction };
        expect(validateSignalPayload(values).ok).toBe(true);
        const { plan } = buildSignalTakePlan(values, input, limits, now);
        expect(plan.layer).toMatchObject({ contract_type, barrier: '+1.00', barrier2: '-1.00' });
    });

    test('rejects inverted, missing, and misformatted barriers', () => {
        const values = { ...signal, contract_category: 'between_contracts' };
        expect(validateSignalPayload({ ...values, barrier: '-1.00', barrier2: '+1.00' }).ok).toBe(false);
        expect(validateSignalPayload({ ...values, barrier2: null }).ok).toBe(false);
        expect(validateSignalPayload({ ...values, duration_value: 1, duration_unit: 'd' }).ok).toBe(false);
        expect(validateSignalPayload({ ...values, duration_value: 1, duration_unit: 'd', barrier: '500', barrier2: '300' }).ok).toBe(true);
    });
});

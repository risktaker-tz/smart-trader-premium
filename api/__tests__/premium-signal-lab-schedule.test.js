'use strict';

const {
    durationSeconds, suggestSignalLabSchedule, validateSignalLabSchedule, resolveSignalLabEnrollment,
} = require('../_premium_handlers/_signal_lab_schedule');

test.each([
    [5, 'm', '2026-12-06T10:05:00.000Z', '2026-12-06T10:20:00.000Z'],
    [15, 'm', '2026-12-06T10:15:00.000Z', '2026-12-06T11:00:00.000Z'],
    [30, 'm', '2026-12-06T10:30:00.000Z', '2026-12-06T12:00:00.000Z'],
    [1, 'd', '2026-12-07T00:00:00.000Z', '2026-12-10T00:00:00.000Z'],
])('suggests the next fresh %s %s boundary and three full windows', (duration, unit, entry_at, closes_at) => {
    const nowMs = Date.parse('2026-12-06T10:01:00Z');
    expect(suggestSignalLabSchedule({ duration, unit, nowMs })).toEqual({ entry_at, closes_at });
});

test('requires the admin to choose a valid duration and selects a fresh boundary even at an exact boundary', () => {
    expect(() => durationSeconds(undefined, 'm')).toThrow();
    expect(() => durationSeconds(15, 't')).toThrow();
    expect(() => durationSeconds(366, 'd')).toThrow();
    expect(() => suggestSignalLabSchedule({ duration: 299, unit: 's', nowMs: Date.now() })).toThrow(/at least 5 minutes/);
    expect(suggestSignalLabSchedule({ duration: 15, unit: 'm', nowMs: Date.parse('2026-12-06T10:15:00Z') }).entry_at)
        .toBe('2026-12-06T10:30:00.000Z');
});

test('allows a deliberate closing-time override and rejects past, misaligned, and malformed entry times', () => {
    const opts = { duration: 30, unit: 'm', nowMs: Date.parse('2026-12-06T10:01:00Z'),
        entry_at: '2026-12-06T11:00:00Z', closes_at: '2026-12-06T11:37:00Z' };
    expect(validateSignalLabSchedule(opts)).toEqual({
        entry_at: '2026-12-06T11:00:00.000Z', closes_at: '2026-12-06T11:37:00.000Z', duration_seconds: 1800,
    });
    expect(() => validateSignalLabSchedule({ ...opts, entry_at: '2026-12-06T10:00:00Z' })).toThrow(/future/);
    expect(() => validateSignalLabSchedule({ ...opts, entry_at: '2026-12-06T10:32:00Z' })).toThrow(/align/);
    expect(() => validateSignalLabSchedule({ ...opts, closes_at: '2026-12-06T11:00:00Z' })).toThrow(/after/);
    expect(() => validateSignalLabSchedule({ ...opts, entry_at: '2026-11-31T11:00:00Z' })).toThrow(/Invalid/);
});

test('blocks new enrollment at closing while allowing an already-accepted scheduled entry beyond closing', () => {
    const opts = { duration: 30, unit: 'm', entry_at: '2026-12-06T10:30:00Z', closes_at: '2026-12-06T12:00:00Z' };
    expect(resolveSignalLabEnrollment({ ...opts, nowMs: Date.parse('2026-12-06T10:29:59Z') }))
        .toEqual({ next_entry_at: '2026-12-06T10:30:00.000Z' });
    expect(resolveSignalLabEnrollment({ ...opts, nowMs: Date.parse('2026-12-06T11:59:59Z') }))
        .toEqual({ next_entry_at: '2026-12-06T12:00:00.000Z' });
    expect(resolveSignalLabEnrollment({ ...opts, nowMs: Date.parse('2026-12-06T12:00:00Z') })).toBeNull();
});

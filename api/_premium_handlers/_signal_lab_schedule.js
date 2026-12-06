'use strict';

const { boundaryAfterMs, nextBoundaryMs } = require('../_range_core/clock');

const UNIT_SECONDS = Object.freeze({ s: 1, m: 60, h: 3600, d: 86400 });
const SIGNAL_LAB_MIN_SECONDS = 300;
const MAX_DURATION_SECONDS = 365 * 86400;
const SUGGESTED_WINDOWS = 3;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function durationSeconds(duration, unit) {
    if (!Number.isSafeInteger(duration) || duration <= 0 || !Object.hasOwn(UNIT_SECONDS, unit)) {
        throw new RangeError('Select a supported purchase duration.');
    }
    const seconds = duration * UNIT_SECONDS[unit];
    if (!Number.isSafeInteger(seconds) || seconds > MAX_DURATION_SECONDS) {
        throw new RangeError('Purchase duration exceeds the supported range.');
    }
    return seconds;
}

function signalLabDurationSeconds(duration, unit) {
    const seconds = durationSeconds(duration, unit);
    if (seconds < SIGNAL_LAB_MIN_SECONDS) throw new RangeError('Signal Lab purchase duration must be at least 5 minutes.');
    return seconds;
}

function parseUtc(value) {
    if (typeof value !== 'string' || !ISO_UTC.test(value)) throw new RangeError('A UTC timestamp is required.');
    const ms = Date.parse(value);
    const canonical = value.includes('.') ? value : value.replace(/Z$/, '.000Z');
    if (!Number.isFinite(ms) || new Date(ms).toISOString() !== canonical) throw new RangeError('Invalid timestamp.');
    return ms;
}

function suggestSignalLabSchedule({ duration, unit, nowMs }) {
    const seconds = signalLabDurationSeconds(duration, unit);
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new RangeError('A valid current time is required.');
    const starts = boundaryAfterMs(nowMs, seconds);
    return {
        entry_at: new Date(starts).toISOString(),
        closes_at: new Date(starts + SUGGESTED_WINDOWS * seconds * 1000).toISOString(),
    };
}

function validateSignalLabSchedule({ duration, unit, entry_at, closes_at, nowMs }) {
    const seconds = signalLabDurationSeconds(duration, unit);
    const starts = parseUtc(entry_at);
    const closes = parseUtc(closes_at);
    if (!Number.isSafeInteger(nowMs) || starts <= nowMs) throw new RangeError('First entry must be in the future.');
    if (nextBoundaryMs(starts, seconds) !== starts) throw new RangeError('First entry must align with the selected timeframe.');
    if (closes <= starts) throw new RangeError('Signal closing time must be after first entry.');
    return { entry_at: new Date(starts).toISOString(), closes_at: new Date(closes).toISOString(), duration_seconds: seconds };
}

// Enrollment is checked separately from execution. A previously enrolled run
// remains eligible to use its own next boundary after public enrollment closes.
function resolveSignalLabEnrollment({ entry_at, closes_at, duration, unit, nowMs }) {
    const seconds = durationSeconds(duration, unit);
    const starts = parseUtc(entry_at);
    const closes = parseUtc(closes_at);
    if (!Number.isSafeInteger(nowMs)) throw new RangeError('A valid current time is required.');
    if (nowMs >= closes) return null;
    return { next_entry_at: new Date(nowMs < starts ? starts : boundaryAfterMs(nowMs, seconds)).toISOString() };
}

module.exports = { SIGNAL_LAB_MIN_SECONDS, signalLabDurationSeconds, durationSeconds, suggestSignalLabSchedule, validateSignalLabSchedule, resolveSignalLabEnrollment };

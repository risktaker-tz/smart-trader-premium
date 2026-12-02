/**
 * Signal field validation — broker-shaped, fail-closed.
 * Values the broker does not support for a market are rejected here before
 * publication; the admin composer gets the same rules for preview.
 */
const { RANGE_MIN_SECONDS } = require('../_range_core/types');

const SYMBOL_PATTERN = /^[A-Z0-9_]{3,32}$/;

const CONTRACT_DIRECTIONS = {
    rise_fall: ['call', 'put'],
    higher_lower: ['call', 'put'],
    over_under: ['over', 'under'],
    even_odd: ['even', 'odd'],
    matches_differs: ['even', 'odd'], // barrier carries the digit
    multiplier: ['call', 'put'],
    accumulator: ['call'],
};

// Broker-supported duration envelopes per contract category (value+unit).
// Over/Under and Even/Odd are tick contracts; Rise/Fall/Higher-Lower are
// time contracts from 15 seconds upward; accumulator is minutes-based.
const DURATION_ENVELOPES = {
    rise_fall: { min: 15, unit: 's', max: 365, maxUnit: 'd' },
    higher_lower: { min: 15, unit: 's', max: 365, maxUnit: 'd' },
    over_under: { min: 1, unit: 's', max: 10, maxUnit: 's' },
    even_odd: { min: 1, unit: 's', max: 10, maxUnit: 's' },
    matches_differs: { min: 1, unit: 's', max: 10, maxUnit: 's' },
    multiplier: { min: 1, unit: 'm', max: 60, maxUnit: 'm' },
    accumulator: { min: 1, unit: 'm', max: 240, maxUnit: 'm' },
};

const clean = value => String(value ?? '').trim();

const toSeconds = (value, unit) => {
    const factors = { s: 1, m: 60, h: 3600, d: 86400 };
    return Number(value) * (factors[unit] || 0);
};

const validateSignalPayload = payload => {
    const errors = [];
    const value = {};

    const title = clean(payload?.title);
    if (title.length < 3 || title.length > 120) errors.push('Title must be 3–120 characters');
    value.title = title;

    const rationale = clean(payload?.market_rationale);
    if (rationale.length > 1000) errors.push('Market rationale must be at most 1000 characters');
    value.market_rationale = rationale || null;

    const category = clean(payload?.category) || 'short_term';
    if (!['short_term', 'long_term'].includes(category)) errors.push('Category must be short_term or long_term');
    value.category = category;

    const symbol = clean(payload?.symbol).toUpperCase();
    if (!SYMBOL_PATTERN.test(symbol)) errors.push('Symbol must be a valid Deriv market code (e.g. R_10, BOOM500)');
    value.symbol = symbol;
    value.symbol_label = clean(payload?.symbol_label).slice(0, 80);

    const contractCategory = clean(payload?.contract_category);
    const allowedDirections = CONTRACT_DIRECTIONS[contractCategory];
    if (!allowedDirections) errors.push('Unsupported contract category');
    const direction = clean(payload?.direction);
    if (allowedDirections && !allowedDirections.includes(direction)) {
        errors.push(`Direction must be one of: ${allowedDirections.join(', ')} for ${contractCategory}`);
    }
    value.contract_category = contractCategory;
    value.direction = direction;

    const barrier = clean(payload?.barrier);
    if (barrier && !/^[+-]?[0-9.]{1,15}$/.test(barrier)) errors.push('Barrier/prediction must be numeric');
    value.barrier = barrier || null;

    // Duration envelope check (unit-compatible with the category envelope)
    const durationValue = Number(payload?.duration_value);
    const durationUnit = clean(payload?.duration_unit);
    const envelope = DURATION_ENVELOPES[contractCategory];
    if (!Number.isFinite(durationValue) || durationValue < 1) {
        errors.push('Duration value must be a positive number');
    } else if (envelope) {
        const seconds = toSeconds(durationValue, durationUnit);
        const minSeconds = toSeconds(envelope.min, envelope.unit);
        const maxSeconds = toSeconds(envelope.max, envelope.maxUnit);
        if (!seconds) errors.push('Duration unit must be s, m, h or d');
        else if (seconds < minSeconds || seconds > maxSeconds) {
            errors.push(`Duration outside broker envelope for ${contractCategory}`);
        }
    } else {
        errors.push('Duration unit must be s, m, h or d');
    }
    value.duration_value = durationValue;
    value.duration_unit = durationUnit;

    // Schedule (UTC ISO strings)
    const parseIso = field => {
        const raw = payload?.[field];
        if (!raw) return null;
        const date = new Date(raw);
        return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
    };
    const entryStart = parseIso('entry_window_start');
    const entryEnd = parseIso('entry_window_end');
    const expires = parseIso('signal_expires_at');
    const publishAt = parseIso('publish_at');
    const preferred = parseIso('preferred_entry_at');
    if (entryStart === undefined || entryEnd === undefined || expires === undefined || publishAt === undefined || preferred === undefined) {
        errors.push('Schedule fields must be valid ISO 8601 timestamps');
    }
    if (entryStart && entryEnd && entryEnd <= entryStart) errors.push('Entry window end must be after start');
    if (entryStart && expires && expires <= entryStart) errors.push('Signal expiry must be after the entry window start');
    if (preferred && entryStart && entryEnd && (preferred < entryStart || preferred > entryEnd)) {
        errors.push('Preferred entry must sit inside the entry window');
    }
    value.entry_window_start = entryStart ?? null;
    value.entry_window_end = entryEnd ?? null;
    value.signal_expires_at = expires ?? null;
    value.publish_at = publishAt ?? null;
    value.preferred_entry_at = preferred ?? null;

    // Risk / money guidance (advice only)
    const suggestedStake = payload?.suggested_stake === '' || payload?.suggested_stake == null ? null : Number(payload.suggested_stake);
    const maxStake = payload?.max_recommended_stake === '' || payload?.max_recommended_stake == null ? null : Number(payload.max_recommended_stake);
    if (suggestedStake !== null && (!Number.isFinite(suggestedStake) || suggestedStake < 0 || suggestedStake > 100000)) {
        errors.push('Suggested stake must be between 0 and 100000');
    }
    if (maxStake !== null && (!Number.isFinite(maxStake) || maxStake < 0 || maxStake > 100000)) {
        errors.push('Max recommended stake must be between 0 and 100000');
    }
    if (suggestedStake !== null && maxStake !== null && suggestedStake > maxStake) {
        errors.push('Suggested stake cannot exceed the maximum recommended stake');
    }
    value.suggested_stake = suggestedStake;
    value.max_recommended_stake = maxStake;

    const maxRecovery = Number(payload?.max_recovery_attempts ?? 0);
    if (!Number.isInteger(maxRecovery) || maxRecovery < 0 || maxRecovery > 20) {
        errors.push('Recovery attempts must be an integer between 0 and 20');
    }
    value.max_recovery_attempts = maxRecovery;

    const progression = clean(payload?.progression_type) || 'none';
    if (!['none', 'martingale'].includes(progression)) errors.push('Progression must be none or martingale');
    value.progression_type = progression;

    value.stop_on_first_win = payload?.stop_on_first_win !== false;

    return { ok: errors.length === 0, errors, value };
};

// Effective status with server-clock semantics: an expired signal is never
// reported as live/actionable regardless of scheduler health.
const effectiveStatus = (row, nowMs = Date.now()) => {
    if (row.deleted_at) return 'soft_deleted';
    if (['draft', 'revoked', 'archived', 'expired_pending_settlement'].includes(row.status)) return row.status;
    if (row.signal_expires_at && new Date(row.signal_expires_at).getTime() <= nowMs) return 'expired_pending_settlement';
    if (row.status === 'scheduled' && row.publish_at && new Date(row.publish_at).getTime() <= nowMs) return 'live';
    return row.status;
};

const validateSignalExecutionDuration = signal => {
    const value = Number(signal.duration_value);
    if (!Number.isSafeInteger(value) || toSeconds(value, signal.duration_unit) < RANGE_MIN_SECONDS) {
        return 'Live Signal contracts must have a duration of at least five minutes.';
    }
    if (!['rise_fall', 'higher_lower'].includes(signal.contract_category)) {
        return 'Select Rise/Fall or Higher/Lower for time-based Live Signal execution.';
    }
    const envelope = DURATION_ENVELOPES[signal.contract_category];
    if (toSeconds(value, signal.duration_unit) > toSeconds(envelope.max, envelope.maxUnit)) {
        return 'Purchase duration exceeds the limit for this contract category.';
    }
    return null;
};

module.exports = { validateSignalPayload, validateSignalExecutionDuration, effectiveStatus, DURATION_ENVELOPES, CONTRACT_DIRECTIONS };

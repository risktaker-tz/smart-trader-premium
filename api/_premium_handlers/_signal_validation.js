/**
 * Signal field validation — broker-shaped, fail-closed.
 * Values the broker does not support for a market are rejected here before
 * publication; the admin composer gets the same rules for preview.
 */
const { GRID_PRESETS_SECONDS, RANGE_MIN_SECONDS } = require('../_range_core/types');
const { nextBoundaryMs } = require('../_range_core/clock');
const { SIGNAL_CONTRACTS, findSignalContract } = require('../../src/utils/premium/signal-contracts');

const SYMBOL_PATTERN = /^[A-Za-z0-9_]{2,40}$/;

const CONTRACT_DIRECTIONS = {
    ...Object.fromEntries(SIGNAL_CONTRACTS.map(contract => [contract.value, Object.keys(contract.codes)])),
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
    touch_no_touch: { min: 2, unit: 'm', max: 365, maxUnit: 'd' },
    between_contracts: { min: 2, unit: 'm', max: 365, maxUnit: 'd' },
    in_out_contracts: { min: 2, unit: 'm', max: 365, maxUnit: 'd' },
    reset_call_put: { min: 20, unit: 's', max: 2, maxUnit: 'h' },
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

const decimalBarrier = /^[-+]?\d+(?:\.\d+)?$/;

const signalBarrierError = (contract, upper, lower, durationSeconds) => {
    if (!contract?.barrier) return null;
    if (!decimalBarrier.test(upper) || upper.length > 20) return `${contract.label} requires a price barrier`;
    if (!contract.barrier2) return null;
    if (!decimalBarrier.test(lower) || lower.length > 20) return `${contract.label} requires a lower price barrier`;
    const isOffset = /^[+-]/;
    if (isOffset.test(upper) !== isOffset.test(lower) || Number(upper) <= Number(lower)) {
        return 'Enter an upper barrier above the lower barrier. Use the same barrier format for both.';
    }
    if (durationSeconds >= 86400 && isOffset.test(upper)) {
        return 'Enter absolute prices for both barriers for contracts of one day or longer.';
    }
    return null;
};

const validateSignalPayload = payload => {
    const errors = [];
    const value = {};

    let title = clean(payload?.title);

    const rationale = clean(payload?.market_rationale);
    if (rationale.length > 1000) errors.push('Market rationale must be at most 1000 characters');
    value.market_rationale = rationale || null;

    const managedSchedule = Object.hasOwn(payload ?? {}, 'scheduled_at');
    const rawParticipation = managedSchedule ? null : payload?.participation_minutes;
    const participationMinutes = rawParticipation == null || rawParticipation === '' ? null : Number(rawParticipation);
    const validParticipation = participationMinutes === null ||
        (Number.isSafeInteger(participationMinutes) && participationMinutes >= 10 && participationMinutes <= 2_147_483_647);
    if (!validParticipation) errors.push('Participation must be at least 10 minutes and use whole minutes');
    const category = participationMinutes !== null && validParticipation
        ? (participationMinutes <= 45 ? 'short_term' : 'long_term')
        : managedSchedule ? 'long_term' : clean(payload?.category) || 'short_term';
    if (!['short_term', 'long_term'].includes(category)) errors.push('Category must be short_term or long_term');
    if (!managedSchedule && payload?.category && clean(payload.category) !== category) {
        errors.push('Short-Term access is 10–45 minutes. A Long-Term limit starts at 46 minutes.');
    }
    value.category = category;

    const symbol = clean(payload?.symbol);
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
    const directionLabel = findSignalContract(contractCategory)?.labels[direction];
    if (!title && managedSchedule && symbol && directionLabel) {
        title = `${value.symbol_label || symbol} · ${directionLabel}`.slice(0, 120);
    }
    if (title.length < 3 || title.length > 120) errors.push('Title must be 3–120 characters');
    value.title = title;

    const timedContract = findSignalContract(contractCategory);
    const needsBarrier = timedContract?.barrier || ['over_under', 'matches_differs'].includes(contractCategory);
    const barrier = needsBarrier ? clean(payload?.barrier) : '';
    const barrier2 = timedContract?.barrier2 ? clean(payload?.barrier2) : '';
    if (barrier && (barrier.length > 20 || !decimalBarrier.test(barrier))) errors.push('Barrier/prediction must be numeric');
    value.barrier = barrier || null;
    value.barrier2 = barrier2 || null;

    const durationValue = Number(payload?.duration_value);
    const durationUnit = clean(payload?.duration_unit);
    const barrierError = signalBarrierError(timedContract, barrier, barrier2, toSeconds(durationValue, durationUnit));
    if (barrierError) errors.push(barrierError);
    const envelope = DURATION_ENVELOPES[contractCategory];
    if (!Number.isSafeInteger(durationValue) || durationValue < 1 || durationValue > 3650) {
        errors.push('Duration must be a whole number from 1–3650');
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
    const expires = parseIso('signal_expires_at');
    const entryStart = parseIso(managedSchedule ? 'scheduled_at' : 'entry_window_start');
    const entryEnd = managedSchedule ? expires : parseIso('entry_window_end');
    const publishAt = managedSchedule ? entryStart : parseIso('publish_at');
    const durationSeconds = toSeconds(durationValue, durationUnit);
    const candleBoundary = managedSchedule && entryStart && durationSeconds >= RANGE_MIN_SECONDS && durationSeconds <= 365 * 86400
        ? nextBoundaryMs(Date.parse(entryStart), durationSeconds) : null;
    const preferred = managedSchedule
        ? (candleBoundary !== null && candleBoundary < Date.parse(expires) ? new Date(candleBoundary).toISOString() : null)
        : parseIso('preferred_entry_at');
    if (entryStart === undefined || entryEnd === undefined || expires === undefined || publishAt === undefined || preferred === undefined) {
        errors.push('Schedule fields must be valid ISO 8601 timestamps');
    }
    if (!entryStart || !entryEnd || !expires) errors.push(managedSchedule ? 'Choose the scheduled time and signal expiry.' : 'Preparation start, entry window end and signal expiry are required');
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

    const candleSeconds = payload?.candle_seconds == null || payload.candle_seconds === ''
        ? null : Number(payload.candle_seconds);
    const suggestedAttempts = payload?.suggested_max_attempts == null || payload.suggested_max_attempts === ''
        ? null : Number(payload.suggested_max_attempts);
    if (!managedSchedule && candleSeconds !== null && !GRID_PRESETS_SECONDS.includes(candleSeconds)) {
        errors.push('Choose a supported candle timeframe');
    }
    if (suggestedAttempts !== null && (!Number.isSafeInteger(suggestedAttempts) || suggestedAttempts < 1 || suggestedAttempts > 21)) {
        errors.push('Suggested maximum attempts must be 1–21');
    }
    value.participation_minutes = participationMinutes;
    value.candle_seconds = managedSchedule
        ? (Number.isSafeInteger(durationSeconds) && durationSeconds >= RANGE_MIN_SECONDS && durationSeconds <= 365 * 86400 ? durationSeconds : null)
        : category === 'long_term' ? candleSeconds ?? RANGE_MIN_SECONDS : null;
    value.suggested_max_attempts = suggestedAttempts;
    value.suggested_stake = null;
    value.max_recommended_stake = null;

    const maxRecovery = Number(payload?.max_recovery_attempts ?? 0);
    if (!Number.isInteger(maxRecovery) || maxRecovery < 0 || maxRecovery > 20) {
        errors.push('Recovery attempts must be an integer between 0 and 20');
    }
    value.max_recovery_attempts = maxRecovery;

    const progression = clean(payload?.progression_type) || 'none';
    if (!['none', 'martingale', 'add', 'percentage', 'compound_win', 'compound_loss'].includes(progression)) {
        errors.push('Select a supported suggested money-management method');
    }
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
    if (['scheduled', 'live'].includes(row.status) && row.publish_at) {
        return Date.parse(row.publish_at) > nowMs ? 'scheduled' : 'live';
    }
    return row.status;
};

const hasScheduledSignalWindow = row => row.participation_minutes == null && row.publish_at &&
    Date.parse(row.publish_at) === Date.parse(row.entry_window_start) && row.entry_window_end &&
    Date.parse(row.entry_window_end) === Date.parse(row.signal_expires_at) &&
    row.candle_seconds === toSeconds(row.duration_value, row.duration_unit);

const signalFeedStatus = (row, now = Date.now()) => {
    const status = effectiveStatus(row, now);
    if (status !== 'live' || hasScheduledSignalWindow(row)) return status;
    const entryTimes = [row.entry_window_start, row.preferred_entry_at].map(Date.parse);
    return entryTimes.some(timestamp => timestamp > now) ? 'scheduled' : 'live';
};

const validateSignalExecutionDuration = signal => {
    const value = Number(signal.duration_value);
    if (!Number.isSafeInteger(value) || toSeconds(value, signal.duration_unit) < RANGE_MIN_SECONDS) {
        return 'Live Signal contracts must have a duration of at least five minutes.';
    }
    const contract = findSignalContract(signal.contract_category);
    if (!contract) return 'Select a supported time-based Live Signal contract.';
    if (!Object.hasOwn(contract.codes, signal.direction)) return 'Unsupported signal direction.';
    const barrierError = signalBarrierError(contract, clean(signal.barrier), clean(signal.barrier2), toSeconds(value, signal.duration_unit));
    if (barrierError) return barrierError;
    if (toSeconds(value, signal.duration_unit) > contract.maxSeconds) {
        return 'Purchase duration exceeds the limit for this contract category.';
    }
    return null;
};

const signalAccessDeadline = signal => {
    if (signal.participation_minutes == null) return null;
    const published = Date.parse(signal.published_at);
    const expiry = Date.parse(signal.signal_expires_at);
    return Number.isFinite(published) && Number.isFinite(expiry)
        ? Math.min(published + signal.participation_minutes * 60_000, expiry)
        : null;
};

const publicationFields = (signal, now = Date.now(), { existingActivation = false } = {}) => {
    const scheduled = hasScheduledSignalWindow(signal);
    if (scheduled && Date.parse(signal.publish_at) <= now && !existingActivation) {
        return { error: 'The scheduled time has passed. Choose a future time or use the next candle opening.' };
    }
    const publishedAt = new Date(now).toISOString();
    const participation = signal.participation_minutes;
    if (!signal.published_at && signal.category === 'short_term' && !signal.preferred_entry_at &&
        Number.isSafeInteger(participation) && participation >= 10 && participation <= 45) {
        const expiresAt = new Date(now + participation * 60_000).toISOString();
        return {
            fields: {
                status: 'live', publish_at: publishedAt, published_at: publishedAt, updated_at: publishedAt,
                entry_window_start: publishedAt, entry_window_end: expiresAt, signal_expires_at: expiresAt,
            },
        };
    }
    const expiry = Date.parse(signal.signal_expires_at);
    const close = Date.parse(signal.entry_window_end);
    if (!Number.isFinite(expiry) || expiry <= now || !Number.isFinite(close) || close <= now) {
        return { error: 'Choose a future signal expiry and entry window end before publishing.' };
    }
    return {
        fields: {
            status: scheduled && Date.parse(signal.publish_at) > now ? 'scheduled' : 'live',
            publish_at: scheduled ? signal.publish_at : publishedAt,
            published_at: signal.published_at || publishedAt,
            updated_at: publishedAt,
        },
    };
};

module.exports = { hasScheduledSignalWindow, signalFeedStatus, signalAccessDeadline, publicationFields, validateSignalPayload, validateSignalExecutionDuration, effectiveStatus, DURATION_ENVELOPES, CONTRACT_DIRECTIONS };

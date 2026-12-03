const { findSignalContract } = require('../../src/utils/premium/signal-contracts');
const { nextBoundaryMs } = require('../_range_core/clock');
const { GRID_PRESETS_SECONDS, RANGE_MIN_SECONDS } = require('../_range_core/types');
const { hasScheduledSignalWindow, effectiveStatus, signalAccessDeadline, validateSignalExecutionDuration } = require('./_signal_validation');

const SETTINGS = {
    none: { min: 0, max: 0 },
    martingale: { min: 1, max: 5 },
    add: { min: 0.01, max: 100000 },
    percentage: { min: 0.01, max: 100 },
    compound_win: { min: 0, max: 0 },
    compound_loss: { min: 0, max: 0 },
};

const buildSignalTakePlan = (signal, input, limits, now = Date.now()) => {
    const reject = (error, status = 400) => ({ error, status });
    if (effectiveStatus(signal, now) !== 'live') return reject('This signal is no longer live.', 409);
    const accessDeadline = signalAccessDeadline(signal);
    if (accessDeadline !== null && now >= accessDeadline) return reject('The participation window has closed.', 409);
    if (Number(input.version) !== signal.version) return reject('This signal was updated. Review its latest settings.', 409);
    const durationError = validateSignalExecutionDuration(signal);
    if (durationError) return reject(durationError);
    const contract = findSignalContract(signal.contract_category);

    const adminEnd = Date.parse(signal.signal_expires_at);
    const entryOpen = Date.parse(signal.entry_window_start);
    const entryClose = Date.parse(signal.entry_window_end);
    const customMinutes = input.participation_minutes;
    if (customMinutes != null && (signal.category !== 'long_term' ||
        !Number.isSafeInteger(customMinutes) || customMinutes < 46)) {
        return reject('Choose a Long-Term duration of at least 46 whole minutes.');
    }
    const userEnd = customMinutes == null ? Date.parse(input.expires_at ?? signal.signal_expires_at) : now + customMinutes * 60_000;
    if (customMinutes != null && (userEnd > adminEnd || userEnd > entryClose)) {
        return reject('Your duration must end within the signal’s scheduled entry window.');
    }
    if (![adminEnd, entryOpen, entryClose, userEnd].every(Number.isFinite) || userEnd <= now || userEnd > adminEnd) {
        return reject('Choose a cutoff after now and no later than the published signal expiry.');
    }

    const preferred = Date.parse(signal.preferred_entry_at);
    const earliest = Math.max(now, entryOpen, Number.isFinite(preferred) ? preferred : entryOpen);
    const candleEntries = signal.category === 'long_term' &&
        (hasScheduledSignalWindow(signal) || GRID_PRESETS_SECONDS.includes(signal.candle_seconds));
    const gridSeconds = candleEntries ? signal.candle_seconds : RANGE_MIN_SECONDS;
    const firstEntry = nextBoundaryMs(Math.max(earliest, now + 1), gridSeconds);
    const deadline = Math.min(userEnd, entryClose, adminEnd);
    if (firstEntry >= deadline) return reject('No scheduled entry remains before the cutoff.', 409);

    const base = Number(input.stake);
    const maxStake = Number(input.max_stake);
    if (!Number.isFinite(base) || !Number.isFinite(maxStake) || base <= 0 || maxStake < base || maxStake > 100000) {
        return reject('Enter a positive stake and a maximum stake that is at least as large.');
    }

    const system = input.money_management?.system;
    const rawParameter = Number(input.money_management?.parameter ?? 0);
    const bounds = Object.prototype.hasOwnProperty.call(SETTINGS, system) ? SETTINGS[system] : null;
    if (!bounds || !Number.isFinite(rawParameter) || rawParameter < bounds.min || rawParameter > bounds.max) {
        return reject('Check the selected money management method and amount.');
    }
    const maxTrades = Number(input.max_trades);
    const recoveryRounds = Number(input.recovery_rounds ?? 0);
    if (!Number.isSafeInteger(maxTrades) || maxTrades < 1 || maxTrades > limits.maxTradesPerSession ||
        !Number.isSafeInteger(recoveryRounds) || recoveryRounds < 0 || recoveryRounds > limits.maxRecoveryRounds) {
        return reject('Trade or recovery limits are outside the Premium limits.');
    }
    const barrier = contract.barrier ? String(signal.barrier).trim() : null;
    return {
        plan: {
            first_entry_utc: new Date(firstEntry).toISOString(),
            member_expires_at: new Date(userEnd).toISOString(),
            strategy: {
                duration_value: signal.duration_value,
                duration_unit: signal.duration_unit,
                grid_seconds: gridSeconds,
                ...(candleEntries ? { signal_candle_entries: true } : {}),
                trading_deadline_utc: new Date(deadline).toISOString(),
                base_stake: base,
                max_stake: maxStake,
                max_layer_stake: maxStake,
                max_open_exposure: maxStake,
                max_daily_loss: maxStake * maxTrades,
                max_layers: 1,
                max_trades_per_session: maxTrades,
                max_recovery_rounds: recoveryRounds,
                recovery_enabled: system === 'martingale' && recoveryRounds > 0,
                recovery_multiplier: system === 'martingale' ? rawParameter : 1,
                money_management: { system, parameter: rawParameter },
            },
            layer: {
                symbol: signal.symbol,
                contract_type: contract.codes[signal.direction],
                direction: signal.direction,
                barrier,
                ...(contract.barrier2 ? { barrier2: String(signal.barrier2).trim() } : {}),
                barrier_offset: null,
            },
        },
    };
};

module.exports = { buildSignalTakePlan };

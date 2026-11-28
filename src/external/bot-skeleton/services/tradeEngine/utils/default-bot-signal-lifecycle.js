const DEFAULT_SIGNAL_TTL_MS = 3000;

export const createDefaultBotSignal = ({
    detectedAt = Date.now(),
    runtimeSessionId = 0,
    signalKey = '',
    symbol = '',
    tickKey = '',
    ttlMs = DEFAULT_SIGNAL_TTL_MS,
} = {}) => {
    const timestamp = Number(detectedAt) || Date.now();
    const lifetime = Math.max(1, Number(ttlMs) || DEFAULT_SIGNAL_TTL_MS);
    return {
        consumed: false,
        consumedAt: 0,
        detectedAt: timestamp,
        expiresAt: timestamp + lifetime,
        runtimeSessionId: Number(runtimeSessionId) || 0,
        signalKey: String(signalKey || tickKey || ''),
        symbol: String(symbol || ''),
        tickKey: String(tickKey || ''),
    };
};

export const validateDefaultBotSignal = (signal, { now = Date.now(), runtimeSessionId = 0, symbol = '' } = {}) => {
    if (!signal) return { valid: false, reason: 'missing' };
    if (signal.consumed) return { valid: false, reason: 'already-consumed' };
    if (Number(signal.runtimeSessionId) !== Number(runtimeSessionId)) {
        return { valid: false, reason: 'stale-runtime' };
    }
    if (symbol && signal.symbol && String(signal.symbol) !== String(symbol)) {
        return { valid: false, reason: 'wrong-market' };
    }
    if (Number(now) > Number(signal.expiresAt || 0)) return { valid: false, reason: 'expired' };
    return { valid: true, reason: 'current' };
};

export const consumeDefaultBotSignal = (signal, context = {}) => {
    const validation = validateDefaultBotSignal(signal, context);
    if (!validation.valid) return validation;
    signal.consumed = true;
    signal.consumedAt = Number(context.now) || Date.now();
    return { valid: true, reason: 'consumed' };
};

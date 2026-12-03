const { openDerivSocket, sendDeriv } = require('./_deriv');
const { normalizeContractFamilies } = require('../../src/lib/range-trader/contract-catalog');

const PUBLIC_SOCKET = 'wss://api.derivws.com/trading/v1/options/ws/public';
const SYMBOL_PATTERN = /^[A-Za-z0-9_]{2,40}$/;
const CACHE_MS = 5 * 60_000;
const CACHE_SIZE = 128;
const cached = new Map();
const pending = new Map();
let retryAt = 0;

const readCatalog = async symbol => {
    const socket = await openDerivSocket(PUBLIC_SOCKET);
    try {
        if (symbol) {
            const response = await sendDeriv(socket, { contracts_for: symbol });
            if (!Array.isArray(response.contracts_for?.available)) throw new Error('Deriv returned no contract catalog.');
            return { families: normalizeContractFamilies(response.contracts_for.available) };
        }
        const response = await sendDeriv(socket, { active_symbols: 'brief' });
        if (!Array.isArray(response.active_symbols)) throw new Error('Deriv returned no market catalog.');
        const seen = new Map();
        for (const row of response.active_symbols) {
            const symbol = row.underlying_symbol ?? row.symbol;
            if (!SYMBOL_PATTERN.test(symbol ?? '') || Number(row.is_trading_suspended) || seen.has(symbol)) continue;
            seen.set(symbol, { symbol, label: row.underlying_symbol_name ?? row.display_name ?? symbol });
        }
        return { markets: [...seen.values()].sort((a, b) => a.label.localeCompare(b.label)) };
    } finally {
        try { socket.close(); } catch { /* Already closed. */ }
    }
};

const getSignalCatalog = async symbol => {
    if (symbol != null && (typeof symbol !== 'string' || !SYMBOL_PATTERN.test(symbol))) {
        throw Object.assign(new Error('Select a valid Deriv market.'), { statusCode: 400 });
    }
    const key = symbol ?? '*';
    const entry = cached.get(key);
    if (entry && entry.expiresAt > Date.now()) return entry.value;
    if (pending.has(key)) return pending.get(key);
    if (retryAt > Date.now()) {
        throw Object.assign(new Error('Deriv is temporarily limiting catalog requests.'), {
            statusCode: 429,
            retryAfterSeconds: Math.ceil((retryAt - Date.now()) / 1000),
        });
    }

    const lookup = readCatalog(symbol).then(value => {
        cached.delete(key);
        if (cached.size >= CACHE_SIZE) cached.delete(cached.keys().next().value);
        cached.set(key, { expiresAt: Date.now() + CACHE_MS, value });
        return value;
    }).catch(error => {
        if (error.brokerRateLimited) {
            retryAt = Math.max(retryAt, error.retryAtMs ?? Date.now() + 60_000);
            throw Object.assign(new Error('Deriv is temporarily limiting catalog requests.'), {
                statusCode: 429,
                retryAfterSeconds: Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)),
            });
        }
        throw error;
    }).finally(() => pending.delete(key));
    pending.set(key, lookup);
    return lookup;
};

module.exports = { getSignalCatalog };

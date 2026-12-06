'use strict';

const { openDerivSocket, sendDeriv } = require('./_deriv');
const { readSignalMarkets, readSignalContractFamilies, SYMBOL_PATTERN } = require('../../src/utils/premium/signal-catalog-data');
const snapshot = require('./_signal_lab_market_snapshot.json');

const SOCKET = 'wss://api.derivws.com/trading/v1/options/ws/public';
const CACHE_ORIGIN = 'https://dsmarttraders.com/premium/_cache/signal-lab-market-v1/';
const MARKETS_FRESH = 15 * 60_000;
const CONTRACTS_FRESH = 5 * 60_000;
const RETENTION = 24 * 60 * 60_000;
const SNAPSHOT_LIFE = 14 * RETENTION;
const FALLBACK = readSignalMarkets(snapshot);
const snapshotAt = Date.parse(snapshot.captured_at);
const local = new Map();
const inflight = new Map();
let retryAt = 0;
let brokerTurn = Promise.resolve();

const cacheKey = key => CACHE_ORIGIN + encodeURIComponent(key);
const fromEdge = async key => {
    try { return await (await globalThis.caches?.default?.match(cacheKey(key)))?.json(); } catch { return undefined; }
};
const toEdge = async (key, value, maxAge) => {
    try {
        const edge = globalThis.caches?.default;
        if (edge) await edge.put(cacheKey(key), Response.json(value, { headers: { 'Cache-Control': `public, max-age=${maxAge}` } }));
    } catch { /* Best effort. The in-isolate cache and picker snapshot still work. */ }
};

const remember = (key, entry) => {
    local.delete(key);
    if (local.size >= 128) local.delete(local.keys().next().value);
    local.set(key, entry);
};

const cached = async (key, freshness) => {
    const own = local.get(key);
    if (own && Date.now() - own.fetchedAt < freshness) return own;
    const edge = await fromEdge(key);
    if (Number.isFinite(edge?.fetchedAt) && edge.fetchedAt <= Date.now() && edge.value &&
        Date.now() - edge.fetchedAt < RETENTION && (!own || own.fetchedAt < edge.fetchedAt)) {
        remember(key, edge);
        return edge;
    }
    return own && Date.now() - own.fetchedAt < RETENTION ? own : null;
};

const temporarilyUnavailable = until => Object.assign(new Error('Market verification is pending.'), {
    statusCode: 429, retryAfterSeconds: Math.max(1, Math.ceil((until - Date.now()) / 1000)),
});

const refresh = (key, symbol) => {
    if (inflight.has(key)) return inflight.get(key);
    // Serialize short read-only broker lookups; never open two sockets for a draft.
    const work = brokerTurn.then(async () => {
        const now = Date.now();
        if (retryAt <= now) {
            const saved = await fromEdge('broker-retry');
            if (Number.isFinite(saved?.retryAt)) retryAt = Math.max(retryAt, saved.retryAt);
        }
        if (retryAt > Date.now()) throw temporarilyUnavailable(retryAt);
        let socket;
        try {
            socket = await openDerivSocket(SOCKET);
            const payload = await sendDeriv(socket, symbol ? { contracts_for: symbol } : { active_symbols: 'full' });
            const value = symbol ? readSignalContractFamilies(payload) : readSignalMarkets(payload);
            const entry = { fetchedAt: Date.now(), value };
            remember(key, entry);
            await toEdge(key, entry, RETENTION / 1000);
            return value;
        } catch (error) {
            if (!error.brokerRateLimited) throw error;
            retryAt = Math.max(retryAt, error.retryAtMs ?? Date.now() + 60_000);
            await toEdge('broker-retry', { retryAt }, Math.max(1, Math.ceil((retryAt - Date.now()) / 1000)));
            throw temporarilyUnavailable(retryAt);
        } finally {
            try { socket?.close(); } catch { /* Already closed. */ }
        }
    }).finally(() => inflight.delete(key));
    brokerTurn = work.catch(() => undefined);
    inflight.set(key, work);
    return work;
};

const getSignalLabMarkets = async ({ background, selection } = {}) => {
    const entry = await cached('markets', MARKETS_FRESH);
    if (entry && Date.now() - entry.fetchedAt < MARKETS_FRESH) return entry.value;
    const fallback = entry?.value ?? (Date.now() - snapshotAt < SNAPSHOT_LIFE ? FALLBACK : null);
    if (selection && fallback?.markets.some(market => market.symbol === selection)) return fallback;
    if (fallback && background) {
        background(refresh('markets').catch(() => undefined));
        return fallback;
    }
    try { return await refresh('markets'); } catch (error) {
        if (fallback) return fallback;
        return { markets: [], market_list_refreshing: true, retry_after_seconds: error.retryAfterSeconds ?? 30 };
    }
};

const getSignalLabContracts = async symbol => {
    if (typeof symbol !== 'string' || !SYMBOL_PATTERN.test(symbol)) throw new RangeError('Select a valid Deriv market.');
    const key = 'contract:' + symbol;
    const entry = await cached(key, CONTRACTS_FRESH);
    if (entry && Date.now() - entry.fetchedAt < CONTRACTS_FRESH) return entry.value;
    // A saved picker listing never authorizes a publish. Both directions and
    // the exact timeframe must be checked against recent provider metadata.
    return refresh(key, symbol);
};

module.exports = { getSignalLabMarkets, getSignalLabContracts };

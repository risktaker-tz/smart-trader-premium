"use strict";
/**
 * Range Trader — durable store interface.
 *
 * The engine is a pure state machine over this interface. Implementations:
 *  - Production: Supabase Postgres (migration 0006_range_trader.sql) with
 *    unique constraints for exactly-once intents/settlements.
 *  - Tests: in-memory store (same contract).
 *
 * The interface deliberately matches the Cloudflare Durable Object storage
 * shape (KV-style gets/puts + indexed queries) so the DO coordinator can
 * implement it without a fork.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeId = void 0;
/** Monotonic id helper — deterministic-friendly (injectable in tests). */
const makeId = () => {
    // Guarded like api/_range_core/store.js: runtimes without WebCrypto
    // (older jsdom test envs) fall back instead of crashing the session.
    const g = globalThis;
    if (typeof g.crypto?.randomUUID === 'function')
        return g.crypto.randomUUID();
    return `rng_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
};
exports.makeId = makeId;

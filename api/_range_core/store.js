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
const makeId = (prefix) => {
    const g = globalThis;
    if (g.crypto?.randomUUID)
        return `${prefix}_${g.crypto.randomUUID()}`;
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
};
exports.makeId = makeId;

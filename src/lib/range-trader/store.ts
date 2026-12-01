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

import {
    AccountSnapshot,
    EntitlementSnapshot,
    RangeContract,
    RangeEvent,
    RangeEventStatus,
    RangeEventKind,
    RangeIncident,
    RangeJournalEntry,
    RangeLayer,
    RangeSession,
    RangeSettlement,
    RangeTradeIntent,
} from './types';

export interface CancelEventFilter {
    session_id: string;
    layer_id?: string | null;
    kinds?: RangeEventKind[];
}

export interface RangeStore {
    /* sessions */
    loadSession(sessionId: string): Promise<RangeSession | null>;
    saveSession(session: RangeSession): Promise<void>;

    /* layers */
    listLayers(sessionId: string): Promise<RangeLayer[]>;
    saveLayer(layer: RangeLayer): Promise<void>;

    /* durable events */
    listPendingEvents(sessionId?: string | null): Promise<RangeEvent[]>;
    putEvent(event: RangeEvent): Promise<void>;
    claimEvent?(event: RangeEvent): Promise<boolean>;
    markEvent(eventId: string, status: RangeEventStatus, attemptDelta?: number): Promise<void>;
    cancelEvents(filter: CancelEventFilter): Promise<number>;

    /* purchase intents — exactly-once via unique (session, layer, boundary, slot) */
    findIntent(boundaryId: string, attemptSlot?: number): Promise<RangeTradeIntent | null>;
    putIntent(intent: RangeTradeIntent): Promise<void>;
    saveIntent(intent: RangeTradeIntent): Promise<void>;
    claimSubmission?(intent: RangeTradeIntent, generation: number): Promise<boolean>;
    listStuckIntents(olderThanUtc: string): Promise<RangeTradeIntent[]>;
    /**
     * Buys for a layer transmitted but not yet reconciled (submitted or
     * outcome_unknown) — they reserve individual max-trades capacity (§4).
     */
    countLayerInFlight?(sessionId: string, layerId: string): Promise<number>;

    /* contracts + settlements — one terminal ledger effect per broker contract */
    saveContract(contract: RangeContract): Promise<void>;
    loadContractByBrokerId(brokerContractId: string, loginid: string): Promise<RangeContract | null>;
    listOpenContracts(sessionId?: string): Promise<RangeContract[]>;
    saveSettlement(settlement: RangeSettlement): Promise<void>;
    hasSettlement(brokerContractId: string, loginid: string): Promise<boolean>;

    /* journal / incidents / audit */
    putJournal(entry: RangeJournalEntry): Promise<void>;
    putIncident(incident: RangeIncident): Promise<void>;
    putCommandAudit(sessionId: string, actor: string, command: string, payload: Record<string, unknown> | null): Promise<void>;

    /* server-derived snapshots — never trusted from the client */
    getEntitlement(userId: string): Promise<EntitlementSnapshot>;
    getAccount(loginid: string): Promise<AccountSnapshot>;
}

/** Monotonic id helper — deterministic-friendly (injectable in tests). */
export const makeId = (): string => {
    // Guarded like api/_range_core/store.js: runtimes without WebCrypto
    // (older jsdom test envs) fall back instead of crashing the session.
    const g = globalThis as { crypto?: { randomUUID?: () => string } };
    if (typeof g.crypto?.randomUUID === 'function') return g.crypto.randomUUID();
    return `rng_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
};

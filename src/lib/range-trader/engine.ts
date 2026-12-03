/**
 * Range Trader — autonomous engine state machine (MASTER BRIEF §4–§8).
 *
 * Pure, framework-portable logic over injected Store/Broker/Clock. The same
 * `processDueEvents` pump runs from a Vercel monitor invocation today and
 * from a Cloudflare Durable Object alarm after migration. Every handler is
 * idempotent (at-least-once alarm delivery safe), re-checks freshness, and
 * treats broker-confirmed terminal state as the ONLY authoritative signal.
 *
 * STOP has highest priority over timers, purchase intents and recovery.
 * A sold leg is never auto-replaced. Dependent trades never fire on stale or
 * speculative settlements.
 */

import {
    AccountSnapshot,
    EntitlementSnapshot,
    LayerSettings,
    ProcessedEventResult,
    RangeContract,
    RangeEvent,
    RangeLayer,
    RangeSession,
    RangeTradeIntent,
    SellResult,
    TERMINAL_SESSION_STATUSES,
    ContractStatus,
    GRID_PRESETS_SECONDS,
    RANGE_MIN_SECONDS,
} from './types';
import {
    boundaryId,
    fromUtcIso,
    nextBoundaryMs,
    round2,
    toUtcIso,
} from './clock';
import { BrokerDurationCaps, planBridge, supportsDuration } from './force-sync';
import { Broker } from './broker';
import { UNIT_MS } from './types';
import { buildDedupeKey, makeEvent, rangeWatchLeadMs } from './events';
import { advanceManagedStake, evaluateRisk, nextManagedStake, nextRecoveryStake } from './risk';
import { makeId, RangeStore } from './store';

export interface EngineDeps {
    signalCanBuy?: (sessionId: string, sourceId: string) => Promise<boolean>;
    skipBrokerPreparation?: boolean;
    store: RangeStore;
    broker: Broker;
    clock: { nowMs(): number };
    /** Verified broker clock offset + latency tolerance — measured, not invented. */
    onBoundaryToleranceMs: number;
    /** Measured quote+network+broker latency budget for bridge feasibility. */
    executionLatencyMs: number;
    /** Documented grid alignment tolerance. */
    alignmentToleranceMs: number;
    /** Bounded reconciliation polling interval while a contract is open. */
    reconcilePollMs?: number;
    /** Request id for audit correlation. */
    requestId?: string;
}

export interface StartCommand {
    session_id?: string;
    name: string;
    user_id: string;
    strategy: RangeSession['strategy'];
    account_kind: 'practice' | 'live';
    deriv_connection_id: string;
    loginid: string;
    is_virtual: boolean;
    currency: string;
    layers: Array<{
        symbol: string;
        contract_type: string;
        direction: RangeLayer['config']['direction'];
        barrier?: string | null;
        barrier2?: string | null;
        barrier_offset?: number | null;
        /** Per-layer settings snapshot (§3) — the layer becomes its own policy owner. */
        settings?: Partial<import('./types').LayerSettings>;
    }>;
    nowMs?: number;
}

/**
 * Resolve the policy view a layer executes under (§3/§4): the layer's saved
 * settings snapshot when present, session defaults for every genuinely
 * missing legacy field. Grid and term stay independent — boundary_seconds
 * (grid) is never derived from duration here.
 */
export const layerPolicyStrategy = (
    session: RangeSession,
    layer: RangeLayer
): RangeSession['strategy'] => ({
    ...session.strategy,
    ...(layer.config.settings ?? {}),
    // Grid and account caps remain session-scoped facts.
    grid_seconds: session.strategy.grid_seconds,
    max_stake: session.strategy.max_stake,
    max_layer_stake: session.strategy.max_layer_stake,
    max_open_exposure: session.strategy.max_open_exposure,
    max_daily_loss: session.strategy.max_daily_loss,
    max_layers: session.strategy.max_layers,
    trading_deadline_utc: session.strategy.trading_deadline_utc,
});

export class EngineError extends Error {
    constructor(message: string, public readonly code: string) {
        super(message);
    }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const journal = async (
    deps: EngineDeps,
    sessionId: string,
    layerId: string | null,
    kind: import('./types').RangeJournalKind,
    extra: Partial<import('./types').RangeJournalEntry> = {}
): Promise<void> => {
    const entry = {
        id: makeId(),
        session_id: sessionId,
        layer_id: layerId,
        kind,
        at_utc: toUtcIso(deps.clock.nowMs()),
        planned_entry_utc: null,
        actual_entry_utc: null,
        planned_settlement_utc: null,
        actual_settlement_utc: null,
        broker_contract_id: null,
        symbol: null,
        grid_seconds: null,
        drift_ms: null,
        amount: null,
        profit: null,
        detail: null,
        ...extra,
    };
    try {
        await deps.store.putJournal(entry);
    } catch (error) {
        // Journal entries are operator-facing display data — never the
        // ledger. A constraint or connectivity failure here must not abort
        // the purchase, settlement or control action being journaled.
        console.warn('range-trader: journal write failed', kind, (error as Error)?.message);
    }
};

const incident = async (
    deps: EngineDeps,
    kind: string,
    severity: 'info' | 'warn' | 'critical',
    message: string,
    sessionId: string | null,
    layerId: string | null,
    context?: Record<string, unknown>
): Promise<void> => {
    await deps.store.putIncident({
        id: makeId(),
        session_id: sessionId,
        layer_id: layerId,
        kind,
        severity,
        message,
        context: context ?? null,
        at_utc: toUtcIso(deps.clock.nowMs()),
    });
};

const CONTINUATION_SYNC_AFTER_MS = 60_000;

const capsFromFamilies = (
    families: Awaited<ReturnType<Broker['getContractsFor']>>,
    contractType: string
): Record<string, BrokerDurationCaps> | null => {
    const family = families.find(f => f.contract_type === contractType);
    if (!family) return null;
    const out: Record<string, BrokerDurationCaps> = {};
    for (const r of family.duration_ranges) {
        const current = out[r.duration_unit];
        const range = { min: r.min, max: r.max };
        out[r.duration_unit] = current
            ? { unit: r.duration_unit, min: Math.min(current.min, r.min), max: Math.max(current.max, r.max), ranges: [...(current.ranges ?? [current]), range] }
            : { ...range, unit: r.duration_unit, ranges: [range] };
    }
    return out;
};

/** Qualification gate re-run before EVERY purchase (§3, §7). */
const isBrokerRateLimit = (error: unknown): boolean =>
    typeof error === 'object' && error !== null &&
    (error as { brokerRateLimited?: boolean }).brokerRateLimited === true;

const brokerRetryAt = (now: number, error: unknown): number => {
    const { retryAtMs, retryAfterSeconds } = error as { retryAtMs?: number; retryAfterSeconds?: number };
    if (typeof retryAtMs === 'number' && Number.isFinite(retryAtMs)) return Math.max(now + 1000, retryAtMs);
    const fallback = Number.isFinite(retryAfterSeconds) ? Math.max(1, retryAfterSeconds!) : 60;
    return now + fallback * 1000;
};

const requalify = async (deps: EngineDeps, layer: RangeLayer): Promise<{ ok: boolean; reason?: string; caps?: Record<string, BrokerDurationCaps> }> => {
    const { symbol, currency, contract_type } = layer.config;
    try {
        const catalog = await deps.broker.getCatalog?.(symbol);
        const symbols = catalog?.symbols ?? await deps.broker.listActiveSymbols();
        const info = symbols.find(s => s.symbol === symbol);
        if (!info) return { ok: false, reason: `Symbol ${symbol} is no longer active.` };
        if (!info.exchange_is_open || info.is_trading_suspended)
            return { ok: false, reason: `Market ${symbol} is closed or suspended — boundary skipped.` };
        const families = catalog?.families ?? await deps.broker.getContractsFor(symbol, currency);
        const caps = capsFromFamilies(families, contract_type);
        if (!caps) return { ok: false, reason: `Contract family ${contract_type} is not offered for ${symbol}.` };
        return { ok: true, caps };
    } catch (error) {
        if (!isBrokerRateLimit(error) || deps.skipBrokerPreparation) throw error;
        return { ok: false, reason: 'Deriv rate-limited the market check. This entry was skipped.' };
    }
};

const scheduleNextEntry = async (
    deps: EngineDeps, session: RangeSession, layer: RangeLayer, attemptedBoundary?: number, brokerNotBeforeMs?: number
): Promise<void> => {
    const now = deps.clock.nowMs();
    const earliest = Math.max(now, attemptedBoundary == null ? now : attemptedBoundary + 1, brokerNotBeforeMs ?? now);
    const boundary = nextBoundaryMs(earliest, layer.boundary_seconds);
    if (session.strategy.signal_candle_entries && session.strategy.trading_deadline_utc &&
        boundary >= Date.parse(session.strategy.trading_deadline_utc)) return;
    const entry = makeEvent({
        id: makeId(),
        sessionId: session.id,
        layerId: layer.id,
        kind: 'entry_due',
        dueMs: boundary,
        dedupeKey: buildDedupeKey(layer.id, 'entry_due', boundary),
        nowMs: now,
        payload: {
            boundary_ms: boundary, grid_seconds: layer.boundary_seconds,
            ...(brokerNotBeforeMs === undefined ? {} : { broker_not_before_ms: brokerNotBeforeMs }),
        },
    });
    await deps.store.putEvent(entry);
    // Optional prepare horizon: only when there is a meaningful gap to fill
    // (auth/quote warming). It NEVER delays an entry that is already due.
    const prepareAt = Math.max(boundary - rangeWatchLeadMs(layer.boundary_seconds), brokerNotBeforeMs ?? now);
    if (!deps.skipBrokerPreparation && prepareAt > now && prepareAt < boundary) {
        const prep = makeEvent({
            id: makeId(),
            sessionId: session.id,
            layerId: layer.id,
            kind: 'prepare_entry',
            dueMs: prepareAt,
            dedupeKey: buildDedupeKey(layer.id, 'prepare_entry', boundary),
            nowMs: now,
            payload: { boundary_ms: boundary },
        });
        await deps.store.putEvent(prep);
    }
    layer.status = 'waiting_boundary';
    layer.next_boundary_utc = toUtcIso(boundary);
    await deps.store.saveLayer(layer);
};

/**
 * Schedule the layer's next grid entry only when it has no pending purchase
 * work (entry/prepare/bridge) — a manual sale or a severed contract chain
 * must never double-schedule against a queued bridge for the same boundary.
 */
const scheduleNextEntryIfIdle = async (
    deps: EngineDeps, session: RangeSession, layer: RangeLayer, brokerNotBeforeMs?: number
): Promise<void> => {
    const pending = await deps.store.listPendingEvents(session.id);
    if (pending.some(e => e.layer_id === layer.id &&
        ['entry_due', 'prepare_entry', 'bridge_due'].includes(e.kind))) return;
    // Re-arm on the NEXT grid boundary strictly after now — never the
    // current one: a sale or a severed chain happens inside the boundary
    // that already produced the contract, and re-entering it would be a
    // duplicate boundary entry that the alignment gate then aborts.
    await scheduleNextEntry(deps, session, layer, deps.clock.nowMs(), brokerNotBeforeMs);
};

const settleContractOnce = async (
    deps: EngineDeps,
    session: RangeSession,
    layer: RangeLayer,
    contract: RangeContract,
    expectedExpiryMs?: number
): Promise<{ settled: boolean; profit: number | null; status: ContractStatus }> => {
    const view = await deps.broker.openContract(contract.broker_contract_id);
    const terminal = view.status === 'won' || view.status === 'lost' || view.status === 'sold';
    if (typeof view.expiry_timeMs === 'number' && Number.isFinite(view.expiry_timeMs) && view.expiry_timeMs > 0) {
        const previousExpiry = contract.expiry_time_utc;
        const previousDrift = contract.expiry_drift_ms;
        contract.expiry_time_utc = toUtcIso(view.expiry_timeMs);
        if (Number.isFinite(expectedExpiryMs)) {
            contract.expiry_drift_ms = view.expiry_timeMs - expectedExpiryMs!;
        }
        if (!terminal && (contract.expiry_time_utc !== previousExpiry || contract.expiry_drift_ms !== previousDrift)) {
            await deps.store.saveContract(contract);
        }
    }
    if (!terminal) return { settled: false, profit: null, status: view.status };
    const duplicate = await deps.store.hasSettlement(contract.broker_contract_id, contract.loginid);
    if (duplicate) return { settled: true, profit: contract.profit ?? 0, status: contract.status as ContractStatus };

    await deps.store.saveSettlement({
        id: makeId(),
        session_id: session.id,
        layer_id: layer.id,
        contract_row_id: contract.id,
        broker_contract_id: contract.broker_contract_id,
        loginid: contract.loginid,
        status: view.status,
        profit: view.profit,
        settled_utc: toUtcIso(view.observedTerminalMs ?? deps.clock.nowMs()),
        is_manual_sale: view.status === 'sold',
        created_at: toUtcIso(deps.clock.nowMs()),
    });

    contract.status = view.status;
    contract.profit = view.profit;
    contract.updated_at = toUtcIso(deps.clock.nowMs());
    await deps.store.saveContract(contract);

    session.cumulative_pl = Math.round((session.cumulative_pl + view.profit) * 100) / 100;
    session.trade_count = session.trade_count; // unchanged here; counted at buy
    if (view.status === 'won') session.win_count += 1;
    if (view.status === 'lost') session.loss_count += 1;
    session.updated_at = toUtcIso(deps.clock.nowMs());
    await deps.store.saveSession(session);

    const plannedExpiry = Number.isFinite(expectedExpiryMs) ? expectedExpiryMs!
        : contract.expiry_time_utc ? fromUtcIso(contract.expiry_time_utc) : null;
    const drift = plannedExpiry && view.observedTerminalMs ? view.observedTerminalMs - plannedExpiry : null;
    await journal(deps, session.id, layer.id, 'settlement', {
        broker_contract_id: contract.broker_contract_id,
        symbol: contract.symbol,
        planned_settlement_utc: plannedExpiry !== null ? toUtcIso(plannedExpiry) : null,
        actual_settlement_utc: toUtcIso(view.observedTerminalMs ?? deps.clock.nowMs()),
        drift_ms: drift,
        profit: view.profit,
        detail: {
            status: view.status, stake: contract.stake, currency: contract.currency,
            broker_expiry_utc: contract.expiry_time_utc, expiry_drift_ms: contract.expiry_drift_ms,
        },
    });
    return { settled: true, profit: view.profit, status: view.status };
};

/* ------------------------------------------------------------------ */
/* Session lifecycle                                                   */
/* ------------------------------------------------------------------ */

export const startSession = async (deps: EngineDeps, cmd: StartCommand): Promise<RangeSession> => {
    const now = cmd.nowMs ?? deps.clock.nowMs();
    if (!GRID_PRESETS_SECONDS.includes(cmd.strategy.grid_seconds as (typeof GRID_PRESETS_SECONDS)[number])) {
        throw new EngineError(`Grid preset ${cmd.strategy.grid_seconds}s is not an approved preset.`, 'BAD_GRID');
    }
    if (!(cmd.strategy.duration_value > 0)) throw new EngineError('Duration must be positive.', 'BAD_DURATION');
    if (cmd.layers.length < 1) throw new EngineError('At least one layer is required.', 'BAD_LAYERS');
    if (cmd.layers.length > cmd.strategy.max_layers)
        throw new EngineError(`At most ${cmd.strategy.max_layers} layers may start together.`, 'TOO_MANY_LAYERS');

    const durationSeconds = cmd.strategy.duration_value * UNIT_MS[cmd.strategy.duration_unit] / 1000;
    if (!Number.isFinite(durationSeconds) || durationSeconds < RANGE_MIN_SECONDS) {
        throw new EngineError(`Offline scheduled contracts require at least ${RANGE_MIN_SECONDS / 60} minutes.`, 'SUB_GRID_MIN');
    }

    const nowIso = toUtcIso(now);
    const session: RangeSession = {
        id: cmd.session_id ?? makeId(),
        user_id: cmd.user_id,
        status: 'waiting_boundary',
        name: cmd.name,
        strategy: cmd.strategy,
        generation: 1,
        permission_epoch: 0,
        account_kind: cmd.account_kind,
        deriv_connection_id: cmd.deriv_connection_id,
        loginid: cmd.loginid,
        currency: cmd.currency,
        trade_count: 0,
        win_count: 0,
        loss_count: 0,
        cumulative_pl: 0,
        session_start_utc: nowIso,
        session_end_utc: cmd.strategy.trading_deadline_utc,
        stop_reason: null,
        last_error: null,
        created_at: nowIso,
        updated_at: nowIso,
    };
    await deps.store.saveSession(session);
    await journal(deps, session.id, null, 'session_started', {
        detail: { grid_seconds: cmd.strategy.grid_seconds, duration: `${cmd.strategy.duration_value}${cmd.strategy.duration_unit}`, layers: cmd.layers.length },
    });

    let seq = 0;
    for (const layerCmd of cmd.layers) {
        seq += 1;
        const layer: RangeLayer = {
            id: makeId(),
            session_id: session.id,
            seq,
            label: `L${seq}`,
            config: {
                symbol: layerCmd.symbol,
                contract_type: layerCmd.contract_type,
                direction: layerCmd.direction,
                barrier: layerCmd.barrier ?? null,
                ...(layerCmd.barrier2 == null ? {} : { barrier2: layerCmd.barrier2 }),
                barrier_offset: layerCmd.barrier_offset ?? null,
                account_kind: cmd.account_kind,
                deriv_connection_id: cmd.deriv_connection_id,
                loginid: cmd.loginid,
                currency: cmd.currency,
                ...(layerCmd.settings ? {
                    settings: {
                        duration_value: cmd.strategy.duration_value,
                        duration_unit: cmd.strategy.duration_unit,
                        base_stake: cmd.strategy.base_stake,
                        money_management: cmd.strategy.money_management,
                        max_trades: cmd.strategy.max_trades_per_session,
                        stop_loss: cmd.strategy.stop_loss,
                        take_profit: cmd.strategy.take_profit,
                        max_recovery_rounds: cmd.strategy.max_recovery_rounds,
                        recovery_enabled: cmd.strategy.recovery_enabled,
                        recovery_multiplier: cmd.strategy.recovery_multiplier,
                        settings_revision: 1,
                        ...layerCmd.settings,
                    } as import('./types').LayerSettings,
                } : {}),
            },
            status: 'waiting_boundary',
            is_bridge: false,
            bridge_target_boundary_utc: null,
            suppress_auto_replace: false,
            boundary_seconds: cmd.strategy.grid_seconds,
            next_boundary_utc: null,
            last_entry_utc: null,
            trade_count: 0,
            cumulative_pl: 0,
            recovery_level: 0,
            generation: session.generation,
            created_at: nowIso,
            updated_at: nowIso,
        };
        await deps.store.saveLayer(layer);
        await journal(deps, session.id, layer.id, 'layer_added', {
            symbol: layer.config.symbol,
            grid_seconds: layer.boundary_seconds,
            detail: { contract_type: layer.config.contract_type, direction: layer.config.direction },
        });
        await scheduleNextEntry(deps, session, layer);
    }
    await deps.store.putCommandAudit(session.id, `user:${cmd.user_id}`, 'start', {
        layers: cmd.layers.length,
        grid_seconds: cmd.strategy.grid_seconds,
    });
    return session;
};

export const stopBot = async (deps: EngineDeps, sessionId: string, actor: string, reason: string): Promise<void> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    const nowIso = toUtcIso(deps.clock.nowMs());
    session.generation += 1;
    session.status = 'stop_requested';
    session.stop_reason = reason;
    session.updated_at = nowIso;
    await deps.store.saveSession(session);
    // Cancel all future purchase/bridge events; settlement reconciliation
    // events for already-open contracts are intentionally kept.
    await deps.store.cancelEvents({ session_id: session.id, kinds: ['entry_due', 'prepare_entry', 'bridge_due', 'pre_expiry'] });
    await journal(deps, session.id, null, 'stop_requested', { detail: { reason } });
    await deps.store.putCommandAudit(session.id, actor, 'stop', { reason });
    session.status = 'stopped';
    session.updated_at = toUtcIso(deps.clock.nowMs());
    await deps.store.saveSession(session);
    await journal(deps, session.id, null, 'stopped', { detail: { reason } });
};

/* ------------------------------------------------------------------ */
/* Force Sync                                                          */
/* ------------------------------------------------------------------ */

export const forceSyncLayer = async (
    deps: EngineDeps,
    sessionId: string,
    layerId: string,
    actor: string,
    options: { queue?: boolean; strictlyFuture?: boolean; notBeforeMs?: number } = {}
): Promise<{ queued?: boolean; planned: boolean; reason: string; waitMs: number; durationUnits: number; unit: string }> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    if (session.strategy.signal_candle_entries) {
        throw new EngineError('This signal only allows scheduled candle entries.', 'SIGNAL_CANDLE_ENTRY_ONLY');
    }
    if (TERMINAL_SESSION_STATUSES.has(session.status) || session.status === 'stop_requested' || session.status === 'buy_outcome_unknown')
        throw new EngineError('Session cannot accept a Force Sync entry in its current state.', 'TERMINAL');
    const layer = (await deps.store.listLayers(sessionId)).find(l => l.id === layerId);
    if (!layer) throw new EngineError('Unknown layer', 'NOT_FOUND');
    if (layer.status === 'bridge_pending' || (layer.is_bridge && layer.status === 'open_contract')) {
        throw new EngineError('A Force Sync entry is already pending for this layer.', 'ALREADY_BRIDGE');
    }
    if (layer.suppress_auto_replace || ['stopped', 'manually_sold', 'completed'].includes(layer.status)) {
        throw new EngineError('Force Sync requires an active layer.', 'LAYER_INACTIVE');
    }
    // Never double-count an already-open contract: a leg with an open or
    // unresolved contract cannot bridge-buy another one on top.
    const openForLayer = (await deps.store.listOpenContracts(sessionId)).filter(c => c.layer_id === layerId);
    if (openForLayer.length > 0) {
        throw new EngineError(
            'This leg still has an open or unresolved contract — settle or sell it before Force Sync.',
            'CONTRACT_OPEN'
        );
    }

    const now = deps.clock.nowMs();
    const earliest = Math.max(now, options.notBeforeMs ?? now);
    const boundary = nextBoundaryMs(earliest + (options.strictlyFuture ? 1 : 0), layer.boundary_seconds);
    if (options.queue) {
        // The queued bridge owns this boundary even though the coordinator
        // computes the plan at wake time: fence the layer and cancel this
        // leg's pending entry/prepare cycle exactly as the direct path does,
        // so the scheduled entry cannot race the queued bridge at the same
        // boundary and a repeated Force Sync click is rejected as
        // ALREADY_BRIDGE instead of double-queuing. The target is the next
        // STRICTLY FUTURE boundary — an FS issued exactly at a boundary must
        // bridge to the following one, never plan a zero-remaining bridge
        // that would silently skip. The bridgeDue handler restores
        // waiting_boundary on every outcome (planned, waited, skipped or
        // settled).
        const bridgeBoundary = nextBoundaryMs(earliest + 1, layer.boundary_seconds);
        layer.is_bridge = true;
        layer.bridge_target_boundary_utc = toUtcIso(bridgeBoundary);
        layer.status = 'bridge_pending';
        await deps.store.saveLayer(layer);
        await deps.store.cancelEvents({ session_id: sessionId, layer_id: layerId, kinds: ['entry_due', 'prepare_entry'] });
        await deps.store.putEvent(makeEvent({
            id: makeId(),
            sessionId,
            layerId,
            kind: 'bridge_due',
            dueMs: earliest,
            dedupeKey: buildDedupeKey(layer.id, 'bridge_due', bridgeBoundary),
            nowMs: now,
            payload: { boundary_ms: bridgeBoundary, prefer_immediate: true },
        }));
        await deps.store.putCommandAudit(sessionId, actor, 'force_sync', { boundary_ms: bridgeBoundary });
        return { queued: true, planned: false, reason: 'Cloud coordinator is checking the bridge contract now.', waitMs: 0, durationUnits: 0, unit: '' };
    }
    const families = await deps.broker.getContractsFor(layer.config.symbol, layer.config.currency);
    const caps = capsFromFamilies(families, layer.config.contract_type);
    if (!caps) throw new EngineError('Contract family unsupported — bridge refused.', 'NO_FAMILY');

    const plan = planBridge({
        nowMs: now,
        boundaryMs: boundary,
        supportedUnits: Object.keys(caps) as Array<keyof typeof caps & import('./types').DurationUnit>,
        caps: caps as never,
        executionLatencyMs: deps.executionLatencyMs,
        alignmentToleranceMs: deps.alignmentToleranceMs,
    });

    if (!plan.feasible) {
        await journal(deps, session.id, layer.id, 'bridge_skipped', { detail: { reason: plan.reason } });
        await deps.store.putCommandAudit(session.id, actor, 'force_sync_skip', { reason: plan.reason });
        return { planned: false, reason: plan.reason, waitMs: 0, durationUnits: 0, unit: plan.durationUnit };
    }

    // The bridge leg is marked is_bridge so limits and audits treat it as the
    // one authorized sub-15-minute exception. The purchase intent itself is
    // created by attemptPurchase at the moment of purchase (waitMs == 0) so a
    // replayed alarm can never double-buy.
    layer.is_bridge = true;
    layer.bridge_target_boundary_utc = toUtcIso(boundary);
    layer.status = 'bridge_pending';
    await deps.store.saveLayer(layer);
    // The bridge replaces this cycle's normal entry for the leg — cancel its
    // pending entry/prepare events so the boundary cannot double-buy.
    await deps.store.cancelEvents({ session_id: session.id, layer_id: layer.id, kinds: ['entry_due', 'prepare_entry'] });
    await deps.store.putEvent(
        makeEvent({
            id: makeId(),
            sessionId: session.id,
            layerId: layer.id,
            kind: 'bridge_due',
            dueMs: now + plan.waitMs,
            dedupeKey: buildDedupeKey(layer.id, 'bridge_due', boundary),
            nowMs: now,
            payload: { boundary_ms: boundary, duration_units: plan.durationUnits, duration_unit: plan.durationUnit },
        })
    );
    await journal(deps, session.id, layer.id, 'bridge_planned', {
        planned_entry_utc: toUtcIso(now + plan.waitMs),
        detail: {
            reason: plan.reason,
            duration_units: plan.durationUnits,
            duration_unit: plan.durationUnit,
            target_boundary_utc: toUtcIso(boundary),
        },
    });
    await deps.store.putCommandAudit(session.id, actor, 'force_sync', {
        wait_ms: plan.waitMs,
        duration: `${plan.durationUnits}${plan.durationUnit}`,
    });
    return { planned: true, reason: plan.reason, waitMs: plan.waitMs, durationUnits: plan.durationUnits, unit: plan.durationUnit };
};

/* ------------------------------------------------------------------ */
/* Purchase (single idempotent attempt per boundary)                   */
/* ------------------------------------------------------------------ */

const attemptPurchase = async (
    deps: EngineDeps,
    session: RangeSession,
    layer: RangeLayer,
    boundaryMs: number,
    opts: {
        isBridge: boolean;
        previousContract?: string;
        previousExpiryMs?: number;
        continuationRetry?: boolean;
        immediateSignalEntry?: boolean;
        refreshBridgeDuration?: boolean;
        durationOverride?: { value: number; unit: import('./types').DurationUnit };
        qualification?: Awaited<ReturnType<typeof requalify>>;
    }
): Promise<ProcessedEventResult['measured']> => {
    const now = deps.clock.nowMs();
    if (session.strategy.signal_candle_entries && !opts.immediateSignalEntry && (opts.isBridge || opts.previousContract ||
        boundaryMs % (layer.boundary_seconds * 1000) !== 0)) return {};
    const measured: Record<string, number> = { planned_boundary_ms: boundaryMs };
    const signalSource = session.strategy.signal_source_id;
    if (signalSource && !(await deps.signalCanBuy?.(session.id, signalSource))) return measured;


    // STOP wins over everything.
    const fresh = await deps.store.loadSession(session.id);
    if (!fresh || fresh.status === 'stop_requested' || TERMINAL_SESSION_STATUSES.has(fresh.status)) {
        return measured;
    }

    // Persist the intent before asking for a quote or submitting an order.
    const scheduledKey = opts.immediateSignalEntry ? `${session.id}:${layer.id}:signal:immediate` : opts.previousContract
        ? `${session.id}:${layer.id}:after:${opts.previousContract}`
        : boundaryId(session.id, layer.id, layer.boundary_seconds, boundaryMs);
    const key = opts.isBridge ? `${scheduledKey}:bridge` : scheduledKey;
    // A broker-confirmed or unresolved legacy bridge already owns this boundary.
    const legacyBridge = opts.isBridge ? await deps.store.findIntent(scheduledKey) : null;
    const existing = await deps.store.findIntent(key);
    const canRetry = opts.continuationRetry && existing && !existing.submitted_utc &&
        (existing.status === 'aborted' || existing.status === 'rejected');
    if ((existing && !canRetry) || (legacyBridge?.is_bridge && legacyBridge.submitted_utc)) {
        return measured;
    }
    // §4: the layer's own policy (settings snapshot) governs stake and
    // management; session strategy supplies legacy defaults and caps.
    const policyStrategy = layerPolicyStrategy(fresh, layer);
    const management = policyStrategy.money_management;
    const percentage = management?.system === 'percentage' &&
        (!management.activation || (layer.config.money_management?.active_steps ?? 0) > 0)
        ? management.parameter : null;
    const [entitlement, balanceSnapshot, layerInFlightCount] = await Promise.all([
        deps.store.getEntitlement(session.user_id), deps.store.getAccount(session.loginid),
        deps.store.countLayerInFlight?.(session.id, layer.id) ?? Promise.resolve(0),
    ]);
    const stake = percentage !== null && balanceSnapshot
        ? Math.floor(balanceSnapshot.balance * percentage) / 100
        : layer.config.money_management?.next_stake ?? policyStrategy.base_stake;
    const intent: RangeTradeIntent = {
        id: existing?.id ?? makeId(),
        session_id: session.id,
        layer_id: layer.id,
        boundary_id: key,
        attempt_slot: 0,
        stake,
        is_bridge: opts.isBridge,
        status: 'persisted',
        proposal_id: null,
        broker_contract_id: null,
        requested_expiry_utc: toUtcIso(boundaryMs),
        broker_expiry_utc: null,
        submitted_utc: null,
        confirmed_utc: null,
        error: null,
        created_at: existing?.created_at ?? toUtcIso(now),
        updated_at: toUtcIso(now),
    };
    if (existing) await deps.store.saveIntent(intent);
    else await deps.store.putIntent(intent);

    // Entitlement + risk gates, server-derived, immediately before dispatch.
    const decision = evaluateRisk(fresh, { stake: intent.stake, is_bridge: opts.isBridge, layer, nowMs: now, layerInFlightCount }, entitlement, balanceSnapshot);
    if (!decision.ok) {
        intent.status = 'rejected';
        intent.error = decision.violations.map(x => `${x.code}: ${x.message}`).join(' | ');
        intent.updated_at = toUtcIso(now);
        await deps.store.saveIntent(intent);
        await incident(deps, 'risk_block', 'warn', intent.error, session.id, layer.id, { boundary_id: key });
        await journal(deps, session.id, layer.id, 'error', { detail: { risk: decision.violations, boundary_id: key } });
        return measured;
    }

    // Fresh qualification of symbol/family/duration.
    let q;
    try {
        q = opts.qualification ?? await requalify(deps, layer);
    } catch (error) {
        intent.status = 'aborted';
        intent.error = 'Broker qualification failed before an order was submitted.';
        await deps.store.saveIntent(intent);
        throw error;
    }
    if (!q.ok || !q.caps) {
        intent.status = 'aborted';
        intent.error = q.reason ?? 'Qualification failed';
        intent.updated_at = toUtcIso(now);
        await deps.store.saveIntent(intent);
        await journal(deps, session.id, layer.id, 'entry_skipped_offgrid', { detail: { reason: q.reason } });
        return measured;
    }

    // Duration: the LAYER's configured term (§3) — full-grid entries and
    // continuations use it; only an eligible Force Sync bridge uses its
    // one-time computed override, recomputed NOW.
    let durationValue = opts.durationOverride?.value ?? policyStrategy.duration_value;
    let durationUnit = opts.durationOverride?.unit ?? policyStrategy.duration_unit;

    // Quote the remaining duration after qualification and the intent write.
    if (opts.isBridge && (!opts.durationOverride || opts.refreshBridgeDuration)) {
        const plan = planBridge({
            preferImmediate: opts.refreshBridgeDuration,
            nowMs: deps.clock.nowMs(),
            boundaryMs,
            supportedUnits: Object.keys(q.caps) as Array<keyof typeof q.caps & import('./types').DurationUnit>,
            caps: q.caps as never,
            executionLatencyMs: deps.executionLatencyMs,
            alignmentToleranceMs: deps.alignmentToleranceMs,
        });
        if (!plan.feasible || plan.waitMs > 0) {
            intent.status = 'aborted';
            intent.error = `Bridge infeasible at purchase time: ${plan.reason}`;
            await deps.store.saveIntent(intent);
            await journal(deps, session.id, layer.id, 'bridge_skipped', { detail: { reason: plan.reason } });
            return measured;
        }
        durationValue = plan.durationUnits;
        durationUnit = plan.durationUnit;
    }

    if (!supportsDuration(q.caps[durationUnit], durationValue)) {
        intent.status = 'aborted';
        intent.error = 'The broker does not offer the requested contract duration.';
        intent.updated_at = toUtcIso(now);
        await deps.store.saveIntent(intent);
        await journal(deps, session.id, layer.id, 'entry_skipped_offgrid', { detail: { reason: intent.error } });
        return measured;
    }

    // Proposal, then verify the broker's expiry against the target boundary.
    let proposal;
    const quoteRequestedAt = deps.clock.nowMs();
    try {
        proposal = await deps.broker.propose({
            accountCurrency: session.currency,
            amount: intent.stake,
            basis: 'stake',
            contract_type: layer.config.contract_type,
            currency: session.currency,
            duration: durationValue,
            duration_unit: durationUnit,
            symbol: layer.config.symbol,
            barrier: layer.config.barrier ?? undefined,
            ...(layer.config.barrier2 == null ? {} : { barrier2: layer.config.barrier2 }),
            barrier_offset: layer.config.barrier_offset ?? undefined,
            loginid: session.loginid,
        });
    } catch (e) {
        intent.status = 'rejected';
        intent.error = `Proposal failed: ${(e as Error).message}`;
        await deps.store.saveIntent(intent);
        if (isBrokerRateLimit(e)) throw e;
        return measured;
    }
    intent.status = 'proposal_ok';
    intent.proposal_id = proposal.id;
    intent.updated_at = toUtcIso(deps.clock.nowMs());

    // Full-grid entries: expiry ≈ boundary + configured duration (grid and
    // duration are independent — §3). Bridges: expiry ≈ the target boundary.
    const expiryTarget =
        opts.isBridge ? boundaryMs : (opts.previousContract || opts.immediateSignalEntry ? quoteRequestedAt : boundaryMs) + durationValue * UNIT_MS[durationUnit];
    intent.requested_expiry_utc = toUtcIso(expiryTarget);
    await deps.store.saveIntent(intent);
    const [currentSession, currentEntitlement, currentLayers] = await Promise.all([
        deps.store.loadSession(session.id),
        deps.store.getEntitlement(session.user_id),
        deps.store.listLayers(session.id),
    ]);
    const currentLayer = currentLayers.find(item => item.id === layer.id);
    const deadline = currentSession?.strategy.trading_deadline_utc;
    if (deadline && deps.clock.nowMs() >= Date.parse(deadline)) {
        intent.status = 'aborted';
        intent.error = 'The trading deadline passed before the order was sent.';
        await deps.store.saveIntent(intent);
        return measured;
    }
    if (!currentSession || currentSession.generation !== fresh.generation ||
        !currentLayer || currentLayer.suppress_auto_replace || currentLayer.status === 'stopped' ||
        currentSession.status === 'stop_requested' || TERMINAL_SESSION_STATUSES.has(currentSession.status) ||
        !currentEntitlement.subscription_active || !currentEntitlement.trading_enabled ||
        !currentEntitlement.global_new_buys_enabled || !currentEntitlement.autonomous_enabled ||
        !currentEntitlement.deriv_token_valid || currentEntitlement.permission_epoch !== entitlement.permission_epoch) {
        intent.status = 'aborted';
        intent.error = 'Session or purchase authorization changed after proposal';
        await deps.store.saveIntent(intent);
        return measured;
    }

    if (signalSource && !(await deps.signalCanBuy?.(session.id, signalSource))) {
        intent.status = 'aborted';
        intent.error = 'The source signal is no longer eligible.';
        await deps.store.saveIntent(intent);
        return measured;
    }

    if (currentSession.strategy.signal_candle_entries && !opts.immediateSignalEntry && deps.clock.nowMs() - boundaryMs > deps.onBoundaryToleranceMs) {
        intent.status = 'aborted';
        intent.error = 'The candle entry window closed before buy submission.';
        await deps.store.saveIntent(intent);
        return { ...measured, entry_late_ms: deps.clock.nowMs() - boundaryMs };
    }

    if (opts.previousExpiryMs !== undefined &&
        deps.clock.nowMs() - opts.previousExpiryMs >= CONTINUATION_SYNC_AFTER_MS) {
        intent.status = 'aborted';
        intent.error = 'The continuation reached the Force Sync cutoff before buy submission.';
        await deps.store.saveIntent(intent);
        return { ...measured, continuation_late_ms: deps.clock.nowMs() - opts.previousExpiryMs };
    }

    if (proposal.expiryMs != null && Math.abs(proposal.expiryMs - expiryTarget) > deps.alignmentToleranceMs) {
        intent.status = 'aborted';
        intent.error = `Broker expiry ${proposal.expiryMs} is off the targeted boundary ${expiryTarget} beyond tolerance — entry blocked (no off-grid purchase).`;
        await deps.store.saveIntent(intent);
        await journal(deps, session.id, layer.id, 'entry_skipped_offgrid', {
            detail: { broker_expiry_ms: proposal.expiryMs, target_ms: expiryTarget },
        });
        if (!opts.isBridge && !opts.previousContract && proposal.expiryMs > expiryTarget) {
            return { ...measured, entry_late_ms: proposal.expiryMs - expiryTarget };
        }
        return measured;
    }

    if (opts.isBridge && Math.abs(deps.clock.nowMs() + deps.executionLatencyMs +
        durationValue * UNIT_MS[durationUnit] - expiryTarget) > deps.alignmentToleranceMs) {
        intent.status = 'aborted';
        intent.error = 'Force Sync could no longer reach the target within the alignment tolerance before submitting.';
        await deps.store.saveIntent(intent);
        await journal(deps, session.id, layer.id, 'bridge_skipped', { detail: { reason: intent.error } });
        return measured;
    }

    // Record the unknown-outcome recovery point before contacting the broker.
    intent.status = 'submitted';
    intent.submitted_utc = toUtcIso(deps.clock.nowMs());
    intent.updated_at = intent.submitted_utc;
    if (deps.store.claimSubmission) {
        const claimed = await deps.store.claimSubmission(intent, fresh.generation);
        if (!claimed) return measured;
    } else {
        await deps.store.saveIntent(intent);
    }
    measured.submitted_ms = deps.clock.nowMs();
    let buyResult;
    try {
        buyResult = await deps.broker.buy(proposal.id, proposal.ask_price);
    } catch (e) {
        if ((e as { brokerRejected?: boolean }).brokerRejected) {
            intent.status = 'rejected';
            intent.error = (e as Error).message;
            await deps.store.saveIntent(intent);
            if (isBrokerRateLimit(e)) throw e;
            await journal(deps, session.id, layer.id, 'error', { detail: { reason: 'broker_rejected', message: intent.error } });
            return measured;
        }
        intent.status = 'outcome_unknown';
        intent.error = `Buy response lost: ${(e as Error).message}`;
        await deps.store.saveIntent(intent);
        session.status = 'buy_outcome_unknown';
        await deps.store.saveSession(session);
        await incident(deps, 'buy_unknown', 'critical', 'Buy outcome unknown — portfolio reconciliation required.', session.id, layer.id, {
            boundary_id: key,
        });
        await journal(deps, session.id, layer.id, 'buy_outcome_unknown', { detail: { boundary_id: key, error: (e as Error).message } });
        await deps.store.putEvent(
            makeEvent({
                id: makeId(),
                sessionId: session.id,
                layerId: layer.id,
                kind: 'settlement_reconcile',
                dueMs: deps.clock.nowMs() + 5000,
                dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', boundaryMs),
                nowMs: deps.clock.nowMs(),
                payload: { reconcile_unknown_intent: intent.id },
            })
        );
        return measured;
    }

    if (!('contract_id' in buyResult)) {
        intent.status = 'outcome_unknown';
        await deps.store.saveIntent(intent);
        session.status = 'buy_outcome_unknown';
        await deps.store.saveSession(session);
        await incident(deps, 'buy_unknown', 'critical', 'Buy response lost — matching against portfolio.', session.id, layer.id, {
            boundary_id: key,
        });
        await journal(deps, session.id, layer.id, 'buy_outcome_unknown', { detail: { boundary_id: key } });
        await deps.store.putEvent(
            makeEvent({
                id: makeId(),
                sessionId: session.id,
                layerId: layer.id,
                kind: 'settlement_reconcile',
                dueMs: deps.clock.nowMs() + 5000,
                dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', boundaryMs),
                nowMs: deps.clock.nowMs(),
                payload: { reconcile_unknown_intent: intent.id },
            })
        );
        return measured;
    }

    intent.status = 'confirmed';
    intent.broker_contract_id = buyResult.contract_id;
    intent.broker_expiry_utc = buyResult.expiryMs != null ? toUtcIso(buyResult.expiryMs) : null;
    intent.confirmed_utc = toUtcIso(deps.clock.nowMs());
    await deps.store.saveIntent(intent);

    const contract: RangeContract = {
        id: makeId(),
        session_id: session.id,
        layer_id: layer.id,
        intent_id: intent.id,
        broker_contract_id: buyResult.contract_id,
        loginid: session.loginid,
        is_virtual: session.account_kind === 'practice',
        symbol: layer.config.symbol,
        contract_type: layer.config.contract_type,
        currency: session.currency,
        stake: buyResult.buy_price,
        payout: proposal.payout,
        purchase_time_utc: buyResult.purchase_timeMs != null ? toUtcIso(buyResult.purchase_timeMs) : null,
        expiry_time_utc: buyResult.expiryMs != null ? toUtcIso(buyResult.expiryMs) : null,
        expiry_drift_ms: buyResult.expiryMs != null ? buyResult.expiryMs - expiryTarget : null,
        status: 'open',
        profit: null,
        sell_requested: false,
        sold_for: null,
        sold_utc: null,
        created_at: toUtcIso(deps.clock.nowMs()),
        updated_at: toUtcIso(deps.clock.nowMs()),
    };
    await deps.store.saveContract(contract);

    fresh.trade_count += 1;
    layer.trade_count += 1;
    layer.last_entry_utc = intent.submitted_utc;
    layer.status = 'open_contract';
    layer.suppress_auto_replace = false;
    await deps.store.saveLayer(layer);
    await deps.store.saveSession(fresh);

    measured.broker_purchase_ms = buyResult.purchase_timeMs ?? deps.clock.nowMs();
    measured.broker_expiry_ms = buyResult.expiryMs ?? 0;
    measured.expiry_drift_ms = contract.expiry_drift_ms ?? 0;

    await journal(deps, session.id, layer.id, opts.isBridge ? 'bridge_executed' : 'entry_executed', {
        planned_entry_utc: toUtcIso(boundaryMs),
        actual_entry_utc: contract.purchase_time_utc,
        planned_settlement_utc: toUtcIso(expiryTarget),
        broker_contract_id: buyResult.contract_id,
        symbol: layer.config.symbol,
        grid_seconds: layer.boundary_seconds,
        drift_ms: contract.expiry_drift_ms,
        amount: contract.stake,
        detail: { is_bridge: opts.isBridge, continued_after_settlement: Boolean(opts.previousContract), longcode: buyResult.longcode },
    });

    // An authoritative expiry needs a single settlement wakeup. Fetch timing
    // ahead of expiry only if the broker omitted it from the buy response.
    const expiryMs = buyResult.expiryMs ?? expiryTarget;
    const now2 = deps.clock.nowMs();
    const expiryLeadMs = rangeWatchLeadMs(durationValue * UNIT_MS[durationUnit] / 1000);
    if (buyResult.expiryMs == null && expiryMs - now2 > expiryLeadMs) {
        await deps.store.putEvent(
            makeEvent({
                id: makeId(),
                sessionId: session.id,
                layerId: layer.id,
                kind: 'pre_expiry',
                dueMs: expiryMs - expiryLeadMs,
                dedupeKey: buildDedupeKey(layer.id, 'pre_expiry', expiryMs),
                nowMs: now2,
                payload: { broker_contract_id: buyResult.contract_id, expected_expiry_ms: expiryTarget },
            })
        );
    }
    await deps.store.putEvent(
        makeEvent({
            id: makeId(),
            sessionId: session.id,
            layerId: layer.id,
            kind: 'settlement_reconcile',
            dueMs: expiryMs,
            dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', expiryMs),
            nowMs: now2,
            payload: { broker_contract_id: buyResult.contract_id, expected_expiry_ms: expiryTarget },
        })
    );
    return measured;
};

/* ------------------------------------------------------------------ */
/* The main pump                                                       */
/* ------------------------------------------------------------------ */

export const processDueEvents = async (deps: EngineDeps, sessionId?: string): Promise<ProcessedEventResult[]> => {
    const now = deps.clock.nowMs();
    const results: ProcessedEventResult[] = [];
    const events = await deps.store.listPendingEvents(sessionId ?? null);
    const due = events
        .filter(e => Date.parse(e.due_utc) <= now && e.status === 'pending')
        .sort((a, b) => Date.parse(a.due_utc) - Date.parse(b.due_utc));

    for (const event of due) {
        if (deps.store.claimEvent) {
            if (!await deps.store.claimEvent(event)) continue;
        } else {
            await deps.store.markEvent(event.id, 'running', 1);
        }
        try {
            const r = await handleEvent(deps, event);
            results.push(r);
            await deps.store.markEvent(event.id, 'done');
        } catch (e) {
            if (event.kind === 'bridge_due' && event.layer_id) {
                const session = await deps.store.loadSession(event.session_id);
                const layer = (await deps.store.listLayers(event.session_id)).find(item => item.id === event.layer_id);
                if (session && layer?.status === 'bridge_pending' && layer.generation === session.generation &&
                    !layer.suppress_auto_replace && session.status !== 'stop_requested' && session.status !== 'buy_outcome_unknown' &&
                    !TERMINAL_SESSION_STATUSES.has(session.status)) {
                    const nowMs = deps.clock.nowMs();
                    const boundary = Number(event.payload?.boundary_ms);
                    const retryAt = isBrokerRateLimit(e) ? brokerRetryAt(nowMs, e) : null;
                    if (retryAt !== null && retryAt < boundary) {
                        await deps.store.putEvent(makeEvent({
                            id: makeId(), sessionId: session.id, layerId: layer.id, kind: 'bridge_due',
                            dueMs: retryAt, dedupeKey: buildDedupeKey(layer.id, 'bridge_due', retryAt), nowMs,
                            payload: event.payload ?? undefined,
                        }));
                        await journal(deps, session.id, layer.id, 'bridge_planned', {
                            detail: { reason: 'Deriv requested a cooldown. Force Sync will recheck the same target boundary.', retry_at: toUtcIso(retryAt) },
                        });
                    } else {
                        layer.is_bridge = false;
                        layer.bridge_target_boundary_utc = null;
                        if ((e as { statusCode?: number })?.statusCode !== 401) {
                            await scheduleNextEntry(deps, session, layer, undefined, retryAt ?? undefined);
                        }
                        await journal(deps, session.id, layer.id, 'bridge_skipped', {
                            detail: { reason: isBrokerRateLimit(e)
                                ? 'Deriv cooldown ran past the Force Sync target.'
                                : 'The broker check failed before sending the Force Sync buy.' },
                        });
                    }
                }
            }
            if (event.layer_id && ['pre_expiry', 'settlement_reconcile'].includes(event.kind) &&
                (e as { statusCode?: number })?.statusCode !== 401) {
                const now = deps.clock.nowMs();
                const retryCount = Number(event.payload?.reconcile_retries ?? 0) + 1;
                // §6.3: Deriv's Retry-After is only the minimum wait. Repeated
                // throttles grow a bounded backoff (with jitter) after that
                // deadline, so the reconcile chain makes one useful retry per
                // cycle instead of re-tripping the limiter on a fixed cadence.
                const minimumWait = isBrokerRateLimit(e) ? brokerRetryAt(now, e)
                    : now + Math.min(60_000, 5_000 * 2 ** Math.min(retryCount - 1, 4));
                const retryAt = isBrokerRateLimit(e)
                    ? minimumWait +
                      Math.min(15 * 60_000, 30_000 * 2 ** Math.min(retryCount - 1, 5)) +
                      Math.floor(Math.random() * 20_000)
                    : minimumWait;
                await deps.store.putEvent(makeEvent({
                    id: makeId(),
                    sessionId: event.session_id,
                    layerId: event.layer_id,
                    kind: 'settlement_reconcile',
                    dueMs: retryAt,
                    dedupeKey: buildDedupeKey(event.layer_id, 'settlement_reconcile', retryAt),
                    nowMs: now,
                    payload: { ...event.payload, reconcile_retries: retryCount },
                }));
                if (retryCount === 1) await incident(deps, 'reconcile_retry', 'warn',
                    'Contract status was unavailable. Settlement monitoring will retry.', event.session_id, event.layer_id);
                await deps.store.markEvent(event.id, 'done');
                continue;
            }
            if ((e as { statusCode?: number })?.statusCode === 401 &&
                ['entry_due', 'bridge_due'].includes(event.kind)) {
                const session = await deps.store.loadSession(event.session_id);
                if (session && session.status !== 'stop_requested' && !TERMINAL_SESSION_STATUSES.has(session.status)) {
                    session.last_error = 'Deriv authorization expired or was revoked. Reconnect before starting another Range Trader session.';
                    session.status = 'suspended';
                    await deps.store.saveSession(session);
                    await journal(deps, event.session_id, event.layer_id, 'error', {
                        detail: { reason: session.last_error },
                    });
                }
            }
            await deps.store.markEvent(event.id, 'failed', 1);
            results.push({
                event_id: event.id,
                kind: event.kind,
                session_id: event.session_id,
                layer_id: event.layer_id,
                action: 'error',
                error: (e as Error).message,
            });
            await incident(deps, 'event_failed', 'warn', `Event ${event.kind} failed: ${(e as Error).message}`, event.session_id, event.layer_id);
        }
    }
    return results;
};

const handleEvent = async (deps: EngineDeps, event: RangeEvent): Promise<ProcessedEventResult> => {
    const base = {
        event_id: event.id,
        kind: event.kind,
        session_id: event.session_id,
        layer_id: event.layer_id,
        action: 'noop',
    };
    const session = await deps.store.loadSession(event.session_id);
    if (!session) return { ...base, action: 'session_missing' };

    // STOP is authoritative regardless of which event woke us.
    if (session.status === 'stop_requested' || TERMINAL_SESSION_STATUSES.has(session.status)) {
        if (event.kind === 'settlement_reconcile') return reconcileEvent(deps, event, session, base);
        return { ...base, action: 'halted_by_stop' };
    }

    switch (event.kind) {
        case 'prepare_entry': {
            if (deps.skipBrokerPreparation) return { ...base, action: 'prepare_skipped_to_conserve_connections' };
            // Optional preparation: refresh broker timing/availability only if
            // the entry is still meaningful. Never a forced wait.
            const layer = (await deps.store.listLayers(session.id)).find(l => l.id === event.layer_id);
            if (!layer || layer.suppress_auto_replace || layer.status === 'manually_sold') {
                return { ...base, action: 'prepare_skipped_layer_inactive' };
            }
            const boundaryMs = Number((event.payload as { boundary_ms?: number })?.boundary_ms ?? 0);
            const q = await requalify(deps, layer);
            return {
                ...base,
                action: q.ok ? 'prepared' : `prepare_market_unavailable: ${q.reason}`,
                measured: { boundary_ms: boundaryMs },
            };
        }
        case 'entry_due':
            return entryDue(deps, event, session, base);
        case 'bridge_due':
            return bridgeDue(deps, event, session, base);
        case 'pre_expiry':
        case 'settlement_reconcile':
            return reconcileEvent(deps, event, session, base);
        case 'recovery_sweep':
            return recoverySweep(deps, session, base);
        case 'authorization_deadline':
            return authorizationDeadline(deps, session, base);
        default:
            return { ...base, action: 'unknown_kind' };
    }
};

const entryDue = async (
    deps: EngineDeps,
    event: RangeEvent,
    session: RangeSession,
    base: Omit<ProcessedEventResult, 'action'>
): Promise<ProcessedEventResult> => {
    const [layers, openContracts] = await Promise.all([
        deps.store.listLayers(session.id), deps.store.listOpenContracts(session.id),
    ]);
    const layer = layers.find(item => item.id === event.layer_id);
    if (!layer) return { ...base, action: 'layer_missing' };
    if (layer.suppress_auto_replace || layer.status === 'manually_sold' || layer.status === 'stopped') {
        return { ...base, action: 'suppressed_no_auto_replace' };
    }

    if (layer.status === 'bridge_pending') return { ...base, action: 'entry_deferred_to_bridge' };

    // Never purchase a dependent trade while a previous contract on this leg
    // is open or unconfirmed — reconcile first.
    const openForLayer = openContracts.filter(contract => contract.layer_id === layer.id);
    if (openForLayer.length > 0) {
        await journal(deps, session.id, layer.id, 'entry_skipped_offgrid', {
            detail: { reason: 'previous contract not settled at entry boundary — reconcile first, no chase' },
        });
        await deps.store.putEvent(
            makeEvent({
                id: makeId(),
                sessionId: session.id,
                layerId: layer.id,
                kind: 'settlement_reconcile',
                dueMs: deps.clock.nowMs(),
                dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', Date.now()),
                nowMs: deps.clock.nowMs(),
                payload: { broker_contract_id: openForLayer[0].broker_contract_id },
            })
        );
        // Confirmed settlement decides when this layer can enter again.
        return { ...base, action: 'deferred_previous_open' };
    }

    // On-boundary check with the verified tolerance: "due now" purchases
    // immediately; a boundary already missed beyond tolerance is skipped
    // without chasing the price off-grid.
    const payload = (event.payload ?? {}) as {
        boundary_ms?: number;
        previous_contract?: string;
        previous_expiry_ms?: number;
        continuation_retry?: boolean;
        immediate_signal_entry?: boolean;
    };
    const immediateSignalEntry = payload.immediate_signal_entry === true && Boolean(session.strategy.signal_source_id);
    let previousExpiryMs: number | undefined;
    if (payload.previous_contract) {
        const prior = await deps.store.loadContractByBrokerId(payload.previous_contract, session.loginid);
        if (!prior || prior.session_id !== session.id || prior.layer_id !== layer.id ||
            !['won', 'lost'].includes(prior.status) || prior.sell_requested) {
            return { ...base, action: 'previous_settlement_not_eligible' };
        }
        const brokerExpiryMs = Date.parse(prior.expiry_time_utc ?? '');
        previousExpiryMs = Number.isFinite(brokerExpiryMs) ? brokerExpiryMs :
            payload.previous_expiry_ms ?? payload.boundary_ms;
    }
    const targetBoundary = payload.boundary_ms ?? nextBoundaryMs(deps.clock.nowMs(), layer.boundary_seconds);
    const now = deps.clock.nowMs();
    if (previousExpiryMs !== undefined && now - previousExpiryMs >= CONTINUATION_SYNC_AFTER_MS) {
        return queueRecoveryBridge(deps, session, layer, base, 'settlement', now - previousExpiryMs);
    }
    if (!immediateSignalEntry && !payload.previous_contract && now - targetBoundary > deps.onBoundaryToleranceMs) {
        // A late full-duration entry can only recover through a fresh Force Sync plan.
        await journal(deps, session.id, layer.id, 'entry_skipped_offgrid', {
            detail: { target_boundary_ms: targetBoundary, now_ms: now, tolerance: deps.onBoundaryToleranceMs },
        });
        return queueRecoveryBridge(deps, session, layer, base, 'missed_entry', now - targetBoundary);
    }

    let measured;
    try {
        measured = await attemptPurchase(deps, session, layer, targetBoundary, {
            isBridge: false,
            previousContract: payload.previous_contract,
            previousExpiryMs,
            continuationRetry: payload.continuation_retry,
            immediateSignalEntry,
        });
    } catch (error) {
        if (!isBrokerRateLimit(error)) throw error;
        const retryAt = brokerRetryAt(deps.clock.nowMs(), error);
        const current = await deps.store.loadSession(session.id);
        if (!current || current.generation !== session.generation || current.status === 'stop_requested' ||
            TERMINAL_SESSION_STATUSES.has(current.status)) return { ...base, action: 'halted_by_stop' };
        if (payload.previous_contract) {
            await deps.store.putEvent(makeEvent({
                id: makeId(),
                sessionId: current.id,
                layerId: layer.id,
                kind: 'entry_due',
                dueMs: retryAt,
                dedupeKey: `${layer.id}:entry_due:after:${payload.previous_contract}:retry:${retryAt}`,
                nowMs: deps.clock.nowMs(),
                payload: { ...payload, continuation_retry: true },
            }));
            await journal(deps, current.id, layer.id, 'error', {
                detail: { reason: 'Deriv requested a cooldown before the continuation order.', retry_at: toUtcIso(retryAt) },
            });
            return { ...base, action: 'continuation_cooldown' };
        }
        const retryCanBridge = retryAt < nextBoundaryMs(deps.clock.nowMs() + 1, layer.boundary_seconds);
        await journal(deps, current.id, layer.id, 'entry_skipped_offgrid', {
            detail: {
                reason: retryCanBridge ? 'Deriv rate-limited the entry. Force Sync will retry after the broker cooldown.'
                    : 'Deriv rate-limited the connection. Entry moved to the next eligible boundary.',
                retry_at: toUtcIso(retryAt),
            },
        });
        if (retryCanBridge) {
            return queueRecoveryBridge(deps, current, layer, base, 'missed_entry', deps.clock.nowMs() - targetBoundary, retryAt);
        }
        await scheduleNextEntry(deps, current, layer, targetBoundary, retryAt);
        return { ...base, action: 'broker_rate_limited_next_boundary' };
    }
    if (measured?.continuation_late_ms !== undefined) {
        return queueRecoveryBridge(deps, session, layer, base, 'settlement', measured.continuation_late_ms);
    }
    if (measured?.entry_late_ms !== undefined) {
        return queueRecoveryBridge(deps, session, layer, base, 'missed_entry', measured.entry_late_ms);
    }
    // After a purchase (or skip), schedule the next eligible boundary only if
    // the session continues. If no contract was opened, the settlement path
    // (or a later sweep) keeps the cadence alive.
    const fresh = await deps.store.loadSession(session.id);
    if (fresh && !TERMINAL_SESSION_STATUSES.has(fresh.status) &&
        fresh.status !== 'stop_requested' && fresh.status !== 'buy_outcome_unknown') {
        const layerFresh = (await deps.store.listLayers(session.id)).find(l => l.id === layer.id);
        if (layerFresh && layerFresh.status !== 'open_contract' && layerFresh.status !== 'bridge_pending') {
            await scheduleNextEntry(deps, fresh, layerFresh, targetBoundary);
        }
    }
    return { ...base, action: 'purchase_attempted', measured };
};

const queueRecoveryBridge = async (
    deps: EngineDeps,
    session: RangeSession,
    layer: RangeLayer,
    base: Omit<ProcessedEventResult, 'action'>,
    trigger: 'settlement' | 'missed_entry',
    delayMs: number,
    notBeforeMs?: number
): Promise<ProcessedEventResult> => {
    if (session.strategy.signal_candle_entries) {
        await scheduleNextEntryIfIdle(deps, session, layer, notBeforeMs);
        return { ...base, action: 'missed_candle_skipped' };
    }
    const continuation = trigger === 'settlement';
    const action = continuation ? 'continuation_bridge' : 'missed_entry_bridge';
    const entitlement = await deps.store.getEntitlement(session.user_id);
    if (!entitlement.subscription_active || !entitlement.trading_enabled ||
        !entitlement.global_new_buys_enabled || !entitlement.autonomous_enabled || !entitlement.deriv_token_valid) {
        return { ...base, action: `${action}_blocked` };
    }
    try {
        await forceSyncLayer(deps, session.id, layer.id, `engine:${trigger}`, { queue: true, strictlyFuture: true, notBeforeMs });
    } catch (error) {
        if (error instanceof EngineError && ['TERMINAL', 'LAYER_INACTIVE', 'ALREADY_BRIDGE', 'CONTRACT_OPEN'].includes(error.code)) {
            return { ...base, action: `${action}_blocked` };
        }
        throw error;
    }
    await journal(deps, session.id, layer.id, 'bridge_planned', {
        detail: {
            reason: continuation ? 'Settlement continuation reached the synchronization cutoff.'
                : 'The scheduled entry missed its window. Force Sync will try to reach the next boundary.',
            [continuation ? 'continuation_delay_ms' : 'entry_delay_ms']: delayMs,
        },
    });
    return { ...base, action: `${action}_queued`, measured: { [continuation ? 'continuation_late_ms' : 'entry_late_ms']: delayMs } };
};

const bridgeDue = async (
    deps: EngineDeps,
    event: RangeEvent,
    session: RangeSession,
    base: Omit<ProcessedEventResult, 'action'>
): Promise<ProcessedEventResult> => {
    const layer = (await deps.store.listLayers(session.id)).find(l => l.id === event.layer_id);
    if (!layer) return { ...base, action: 'layer_missing' };
    if (layer.suppress_auto_replace || layer.status === 'manually_sold' || layer.status === 'stopped') {
        return { ...base, action: 'bridge_suppressed' };
    }
    const payload = (event.payload ?? {}) as { boundary_ms?: number; prefer_immediate?: boolean };
    const boundaryMs = payload.boundary_ms ?? nextBoundaryMs(deps.clock.nowMs(), layer.boundary_seconds);
    if (session.status === 'buy_outcome_unknown' ||
        (await deps.store.listOpenContracts(session.id)).some(contract => contract.layer_id === layer.id)) {
        return { ...base, action: 'bridge_previous_trade_pending' };
    }
    if (payload.prefer_immediate && layer.status !== 'bridge_pending') {
        layer.is_bridge = true;
        layer.status = 'bridge_pending';
        layer.bridge_target_boundary_utc = toUtcIso(boundaryMs);
        await deps.store.saveLayer(layer);
        await deps.store.cancelEvents({ session_id: session.id, layer_id: layer.id, kinds: ['entry_due', 'prepare_entry'] });
    }

    // Recompute the plan NOW (never trust the earlier countdown).
    const qualification = await requalify(deps, layer);
    const caps = qualification.caps;
    if (!qualification.ok || !caps) {
        layer.is_bridge = false;
        layer.status = 'waiting_boundary';
        await deps.store.saveLayer(layer);
        await journal(deps, session.id, layer.id, 'bridge_skipped', { detail: { reason: qualification.reason } });
        await scheduleNextEntry(deps, session, layer);
        return { ...base, action: 'bridge_skipped_next_boundary' };
    }
    const plan = planBridge({
        preferImmediate: payload.prefer_immediate,
        nowMs: deps.clock.nowMs(),
        boundaryMs,
        supportedUnits: Object.keys(caps) as Array<keyof typeof caps & import('./types').DurationUnit>,
        caps: caps as never,
        executionLatencyMs: deps.executionLatencyMs,
        alignmentToleranceMs: deps.alignmentToleranceMs,
    });
    if (!plan.feasible) {
        layer.is_bridge = false;
        layer.status = 'waiting_boundary';
        await deps.store.saveLayer(layer);
        await journal(deps, session.id, layer.id, 'bridge_skipped', { detail: { reason: plan.reason } });
        await scheduleNextEntry(deps, session, layer);
        return { ...base, action: 'bridge_skipped_next_boundary', measured: { reason_ms: deps.clock.nowMs() } };
    }
    if (plan.waitMs > 0) {
        const dueMs = deps.clock.nowMs() + plan.waitMs;
        // Owner-approved policy: wait the sub-unit remainder, then purchase the
        // exact whole units — the alarm loop reschedules itself until the
        // remaining time is an exact whole-unit multiple.
        await deps.store.putEvent(
            makeEvent({
                id: makeId(),
                sessionId: session.id,
                layerId: layer.id,
                kind: 'bridge_due',
                dueMs,
                dedupeKey: buildDedupeKey(layer.id, 'bridge_due', dueMs),
                nowMs: deps.clock.nowMs(),
                payload: { ...payload, boundary_ms: boundaryMs, warm_connection: true },
            })
        );
        await journal(deps, session.id, layer.id, 'bridge_planned', {
            planned_entry_utc: toUtcIso(dueMs),
            detail: { reason: plan.reason },
        });
        return { ...base, action: `bridge_wait_${Math.round(plan.waitMs / 1000)}s`, measured: { wait_ms: plan.waitMs, boundary_ms: boundaryMs } };
    }
    if (payload.prefer_immediate) {
        await journal(deps, session.id, layer.id, 'bridge_planned', {
            planned_entry_utc: toUtcIso(deps.clock.nowMs()),
            detail: { reason: plan.reason, duration_units: plan.durationUnits, duration_unit: plan.durationUnit },
        });
    }
    const measured = await attemptPurchase(deps, session, layer, boundaryMs, {
        isBridge: true,
        qualification,
        refreshBridgeDuration: payload.prefer_immediate,
        durationOverride: { value: plan.durationUnits, unit: plan.durationUnit },
    });
    const currentSession = await deps.store.loadSession(session.id);
    if (currentSession && currentSession.generation === session.generation &&
        !TERMINAL_SESSION_STATUSES.has(currentSession.status) &&
        currentSession.status !== 'stop_requested' && currentSession.status !== 'buy_outcome_unknown') {
        const currentLayer = (await deps.store.listLayers(session.id)).find(item => item.id === layer.id);
        if (currentLayer?.status === 'bridge_pending' && !currentLayer.suppress_auto_replace) {
            currentLayer.is_bridge = false;
            currentLayer.status = 'waiting_boundary';
            await deps.store.saveLayer(currentLayer);
            await scheduleNextEntry(deps, currentSession, currentLayer);
        }
    }
    return { ...base, action: 'bridge_attempted', measured };
};

const reconcileEvent = async (
    deps: EngineDeps,
    event: RangeEvent,
    session: RangeSession,
    base: Omit<ProcessedEventResult, 'action'>
): Promise<ProcessedEventResult> => {
    const payload = (event.payload ?? {}) as {
        broker_contract_id?: string; reconcile_unknown_intent?: string; expected_expiry_ms?: number;
    };
    const layer = (await deps.store.listLayers(session.id)).find(l => l.id === event.layer_id);
    if (!layer) return { ...base, action: 'layer_missing' };

    // UNKNOWN buy outcome: match against portfolio by intent window.
    if (payload.reconcile_unknown_intent) {
        const positions = await deps.broker.portfolio();
        const intent = await deps.store
            .listStuckIntents(toUtcIso(deps.clock.nowMs() + 1))
            .then(list => list.find(i => i.id === payload.reconcile_unknown_intent));
        if (intent) {
            const match = positions.find(
                p => p.symbol === layer.config.symbol &&
                     p.contract_type === layer.config.contract_type &&
                     intent.submitted_utc != null &&
                     p.purchase_timeMs != null &&
                     Math.abs(p.purchase_timeMs - Date.parse(intent.submitted_utc)) < 60000
            );
            if (match) {
                intent.status = 'confirmed';
                intent.broker_contract_id = match.contract_id;
                await deps.store.saveIntent(intent);
                await journal(deps, session.id, layer.id, 'buy_outcome_resolved', {
                    broker_contract_id: match.contract_id,
                    detail: { matched_via: 'portfolio' },
                });
                const contract: RangeContract = {
                    id: makeId(),
                    session_id: session.id,
                    layer_id: layer.id,
                    intent_id: intent.id,
                    broker_contract_id: match.contract_id,
                    loginid: session.loginid,
                    is_virtual: session.account_kind === 'practice',
                    symbol: match.symbol,
                    contract_type: match.contract_type,
                    currency: match.currency,
                    stake: match.stake,
                    payout: null,
                    purchase_time_utc: match.purchase_timeMs ? toUtcIso(match.purchase_timeMs) : null,
                    expiry_time_utc: match.expiry_timeMs ? toUtcIso(match.expiry_timeMs) : null,
                    expiry_drift_ms: null,
                    status: 'open',
                    profit: null,
                    sell_requested: false,
                    sold_for: null,
                    sold_utc: null,
                    created_at: toUtcIso(deps.clock.nowMs()),
                    updated_at: toUtcIso(deps.clock.nowMs()),
                };
                await deps.store.saveContract(contract);
                if (session.status !== 'stop_requested' && !TERMINAL_SESSION_STATUSES.has(session.status)) {
                    session.status = 'open';
                    await deps.store.saveSession(session);
                }
                await deps.store.putEvent(
                    makeEvent({
                        id: makeId(),
                        sessionId: session.id,
                        layerId: layer.id,
                        kind: 'settlement_reconcile',
                        dueMs: (match.expiry_timeMs ?? deps.clock.nowMs()) + (deps.reconcilePollMs ?? 2000),
                        dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', match.expiry_timeMs ?? 0),
                        nowMs: deps.clock.nowMs(),
                        payload: { broker_contract_id: match.contract_id },
                    })
                );
                return { ...base, action: 'unknown_resolved_matched' };
            }
            // An empty open portfolio is insufficient evidence (§5): the buy
            // may have executed and settled before the acknowledgment was
            // lost. Correlate against the account's settled-contract history
            // with the strongest available evidence before treating the buy
            // as not executed.
            const intentTime = intent.submitted_utc != null ? Date.parse(intent.submitted_utc) : null;
            const settled = await deps.broker.listRecentSettledContracts();
            const candidates = settled.filter(p =>
                p.symbol === layer.config.symbol &&
                p.contract_type === layer.config.contract_type &&
                p.purchase_timeMs != null && intentTime != null &&
                Math.abs(p.purchase_timeMs - intentTime) < 60_000
            );
            if (candidates.length === 1) {
                // A late acknowledgment proved acceptance — attach the contract
                // and settle it exactly once, including after Stop.
                const match = candidates[0];
                intent.status = 'confirmed';
                intent.broker_contract_id = match.contract_id;
                await deps.store.saveIntent(intent);
                await journal(deps, session.id, layer.id, 'buy_outcome_resolved', {
                    broker_contract_id: match.contract_id,
                    detail: { matched_via: 'settled_history' },
                });
                const contract: RangeContract = {
                    id: makeId(),
                    session_id: session.id,
                    layer_id: layer.id,
                    intent_id: intent.id,
                    broker_contract_id: match.contract_id,
                    loginid: session.loginid,
                    is_virtual: session.account_kind === 'practice',
                    symbol: match.symbol,
                    contract_type: match.contract_type,
                    currency: match.currency,
                    stake: match.stake,
                    payout: null,
                    purchase_time_utc: match.purchase_timeMs != null ? toUtcIso(match.purchase_timeMs) : null,
                    expiry_time_utc: match.expiry_timeMs != null ? toUtcIso(match.expiry_timeMs) : null,
                    expiry_drift_ms: null,
                    status: 'open',
                    profit: null,
                    sell_requested: false,
                    sold_for: null,
                    sold_utc: null,
                    created_at: toUtcIso(deps.clock.nowMs()),
                    updated_at: toUtcIso(deps.clock.nowMs()),
                };
                await deps.store.saveContract(contract);
                if (session.status !== 'stop_requested' && !TERMINAL_SESSION_STATUSES.has(session.status)) {
                    session.status = 'open';
                    await deps.store.saveSession(session);
                }
                await deps.store.putEvent(
                    makeEvent({
                        id: makeId(),
                        sessionId: session.id,
                        layerId: layer.id,
                        kind: 'settlement_reconcile',
                        dueMs: (match.expiry_timeMs ?? deps.clock.nowMs()) + (deps.reconcilePollMs ?? 2000),
                        dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', match.expiry_timeMs ?? 0),
                        nowMs: deps.clock.nowMs(),
                        payload: { broker_contract_id: match.contract_id },
                    })
                );
                return { ...base, action: 'unknown_resolved_matched' };
            }
            if (candidates.length > 1) {
                // Multiple plausible candidates require further evidence: keep
                // the request unresolved and visible; replacement purchases
                // stay blocked while ambiguity remains.
                await journal(deps, session.id, layer.id, 'buy_outcome_resolved', {
                    detail: { matched_via: 'ambiguous_settled_history', candidates: candidates.length },
                });
                await incident(deps, 'buy_ambiguous', 'warn',
                    'Multiple settled contracts matched the lost buy — manual review required before this layer trades again.',
                    session.id, layer.id);
                return { ...base, action: 'unknown_resolved_ambiguous' };
            }
            // No candidate at all. The evidence is only complete when the
            // settled-history window actually reaches back past the intent —
            // otherwise the contract could be outside the fetched history.
            const historyTimes = settled
                .map(p => p.purchase_timeMs)
                .filter((t): t is number => typeof t === 'number');
            const covered = historyTimes.length === 0 ||
                Math.min(...historyTimes) <= (intentTime ?? 0) - 60_000;
            if (!covered) {
                // Stay unresolved (visible) and recheck on a bounded cadence
                // rather than guessing the outcome.
                const attempt = Number(event.payload?.reconcile_retries ?? 0) + 1;
                if (attempt <= 10) {
                    await deps.store.putEvent(
                        makeEvent({
                            id: makeId(),
                            sessionId: session.id,
                            layerId: layer.id,
                            kind: 'settlement_reconcile',
                            dueMs: deps.clock.nowMs() + Math.min(300_000, 30_000 * 2 ** Math.min(attempt - 1, 4)),
                            dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', Date.now()),
                            nowMs: deps.clock.nowMs(),
                            payload: { reconcile_unknown_intent: intent.id, reconcile_retries: attempt },
                        })
                    );
                }
                await journal(deps, session.id, layer.id, 'buy_outcome_resolved', {
                    detail: { matched_via: 'history_window_uncovered', attempt },
                });
                return { ...base, action: 'unknown_resolved_uncovered' };
            }
            // Covered window with no candidate in portfolio or history — the
            // buy did not execute; abort the intent and resume the grid at the
            // next eligible boundary.
            intent.status = 'aborted';
            intent.error = 'No broker position or settled contract matched the lost buy response — treated as not executed.';
            await deps.store.saveIntent(intent);
            await journal(deps, session.id, layer.id, 'buy_outcome_resolved', { detail: { matched_via: 'none_history_covered' } });
            if (session.status !== 'stop_requested' && !TERMINAL_SESSION_STATUSES.has(session.status)) {
                session.status = 'waiting_boundary';
                await deps.store.saveSession(session);
                await scheduleNextEntry(deps, session, layer);
            }
            return { ...base, action: 'unknown_resolved_no_match' };
        }
    }

    const brokerContractId = payload.broker_contract_id;
    if (!brokerContractId) return { ...base, action: 'reconcile_missing_contract' };
    const contract = await deps.store.loadContractByBrokerId(brokerContractId, session.loginid);
    if (!contract) return { ...base, action: 'contract_missing' };
    if (['won', 'lost', 'sold', 'cancelled'].includes(contract.status)) {
        // A terminal row's chain is inherently severed — self-clean any
        // per-contract stop marker so the layer's bookkeeping stays exact.
        const stopped = layer.config.stopped_contracts ?? [];
        if (stopped.includes(contract.id)) {
            layer.config.stopped_contracts = stopped.filter(x => x !== contract.id);
            layer.updated_at = toUtcIso(deps.clock.nowMs());
            await deps.store.saveLayer(layer);
        }
        return { ...base, action: 'already_settled' };
    }

    const expectedExpiry = payload.expected_expiry_ms ??
        (layer.is_bridge && layer.bridge_target_boundary_utc ? Date.parse(layer.bridge_target_boundary_utc) : undefined);
    const expiryBeforeProbe = contract.expiry_time_utc ? Date.parse(contract.expiry_time_utc) : null;
    if (event.kind === 'pre_expiry' && expiryBeforeProbe !== null) {
        return { ...base, action: 'expiry_already_known' };
    }
    const outcome = await settleContractOnce(deps, session, layer, contract, expectedExpiry);
    if (!outcome.settled) {
        // An open contract with a known expiry cannot settle before that expiry.
        const expiryMs = contract.expiry_time_utc ? Date.parse(contract.expiry_time_utc) : expectedExpiry;
        const now = deps.clock.nowMs();
        const pollAttempt = Number(event.payload?.settlement_polls ?? 0);
        const nextPollMs = expiryMs != null && expiryMs > now
            ? expiryMs
            : now + Math.min(60_000, (deps.reconcilePollMs ?? 2000) * 2 ** Math.min(pollAttempt, 5));
        await deps.store.putEvent(
            makeEvent({
                id: makeId(),
                sessionId: session.id,
                layerId: layer.id,
                kind: 'settlement_reconcile',
                dueMs: nextPollMs,
                dedupeKey: buildDedupeKey(layer.id, 'settlement_reconcile', nextPollMs),
                nowMs: deps.clock.nowMs(),
                payload: {
                    broker_contract_id: brokerContractId,
                    settlement_polls: pollAttempt + 1,
                    ...(Number.isFinite(expectedExpiry) ? { expected_expiry_ms: expectedExpiry } : {}),
                },
            })
        );
        return { ...base, action: 'still_open_repolled' };
    }

    layer.status = 'waiting_boundary';
    layer.is_bridge = false;
    layer.bridge_target_boundary_utc = null;
    // Count each contract's outcome exactly once: a duplicate reconcile
    // (retry, sweep re-arm) must never double-count the layer's P/L.
    const firstConfirmation = layer.config.money_management?.contract_id !== brokerContractId;
    if (firstConfirmation) {
        layer.cumulative_pl = Math.round((layer.cumulative_pl + (outcome.profit ?? 0)) * 100) / 100;
    }
    await deps.store.saveLayer(layer);


    const fresh = await deps.store.loadSession(session.id);
    if (!fresh) return { ...base, action: 'session_missing' };
    if (fresh.status === 'stop_requested' || TERMINAL_SESSION_STATUSES.has(fresh.status)) {
        return { ...base, action: 'settled_no_continuation' };
    }
    if (fresh.status === 'open' || fresh.status === 'buy_outcome_unknown') {
        fresh.status = 'waiting_boundary';
        await deps.store.saveSession(fresh);
    }

    // TP / SL / limits / deadline — from the confirmed settlement only.
    if (fresh.strategy.take_profit != null && fresh.cumulative_pl >= fresh.strategy.take_profit) {
        await journal(deps, fresh.id, layer.id, 'tp_hit', { profit: fresh.cumulative_pl });
        await stopBot(deps, fresh.id, 'engine:tp', 'take-profit reached');
        return { ...base, action: 'tp_hit_stopped' };
    }
    if (fresh.strategy.stop_loss != null && fresh.cumulative_pl <= -fresh.strategy.stop_loss) {
        await journal(deps, fresh.id, layer.id, 'sl_hit', { profit: fresh.cumulative_pl });
        await stopBot(deps, fresh.id, 'engine:sl', 'stop-loss reached');
        return { ...base, action: 'sl_hit_stopped' };
    }
    if (fresh.trade_count >= fresh.strategy.max_trades_per_session) {
        await journal(deps, fresh.id, layer.id, 'max_trades_hit', {});
        await stopBot(deps, fresh.id, 'engine:max_trades', 'max trades reached');
        return { ...base, action: 'max_trades_stopped' };
    }
    if (fresh.strategy.trading_deadline_utc && deps.clock.nowMs() >= Date.parse(fresh.strategy.trading_deadline_utc)) {
        await journal(deps, fresh.id, layer.id, 'deadline_reached', {});
        await stopBot(deps, fresh.id, 'engine:deadline', 'trading deadline reached');
        return { ...base, action: 'deadline_stopped' };
    }

    // Advance once per broker-confirmed settlement, including retries.
    if (layer.config.money_management?.contract_id !== brokerContractId) {
        const won = outcome.status === 'won';
        const lost = outcome.status === 'lost';
        // §4: progression advances under the LAYER's own policy, with
        // activation triggers evaluated against THIS layer's counters — a
        // delayed settlement under an old method cannot corrupt a sibling's
        // or a newly selected progression.
        const policyStrategy = layerPolicyStrategy(fresh, layer);
        const layerView = {
            ...fresh,
            strategy: policyStrategy,
            cumulative_pl: layer.cumulative_pl,
            win_count: layer.trade_count,
            loss_count: 0,
        };
        const management = policyStrategy.money_management;
        const triggered = management?.activation && (won || lost)
            ? advanceManagedStake(layerView, layer.config.money_management, brokerContractId, won, outcome.profit ?? 0)
            : null;
        const system = management?.system;
        const advances = system === 'compound_win' ? won : lost;
        const level = triggered ? triggered.active_steps ?? 0 : advances ? layer.recovery_level + 1 : 0;
        const nextStake = triggered ? triggered.next_stake : system
            ? (won || lost ? nextManagedStake(policyStrategy, level, contract.stake, outcome.profit ?? 0, won) : null)
            : (lost ? nextRecoveryStake(layerView, contract.stake, level) : null);
        layer.recovery_level = triggered ? level : nextStake === null ? 0 : level;
        layer.config.money_management = triggered ?? { contract_id: brokerContractId, next_stake: nextStake };
        await deps.store.saveLayer(layer);
        if (nextStake !== null) {
            await journal(deps, fresh.id, layer.id, 'recovery', { amount: nextStake, detail: { round: level } });
        }
    }


    // Per-contract scope: a sold (or sale-requested) contract ends ONLY its
    // own chain — the settled row clears from positions while the layer
    // keeps its grid cadence. The whole layer is never suppressed by it.
    if (contract.sell_requested || outcome.status === 'sold') {
        const stopped = new Set(layer.config.stopped_contracts ?? []);
        stopped.delete(contract.id);
        layer.config.stopped_contracts = [...stopped];
        await deps.store.saveLayer(layer);
        await journal(deps, fresh.id, layer.id, 'contract_stopped', {
            broker_contract_id: contract.broker_contract_id,
            profit: outcome.profit ?? null,
            detail: {
                sold: true,
                chain_severed: true,
                message: 'Contract sold and cleared from positions. The layer continues on its schedule.',
            },
        });
        await scheduleNextEntryIfIdle(deps, fresh, layer);
        return { ...base, action: 'contract_chain_severed' };
    }

    if (layer.suppress_auto_replace) return { ...base, action: 'settled_no_continuation' };

    // Per-contract chain severing (operator Stop on THIS contract, or a
    // manual sale of it): only this contract's chain ends — no expiry-bound
    // continuation, no replacement spawned by its settlement — while the
    // layer keeps its own grid cadence, ready for new activities. The
    // settled id self-cleans; no resume action exists for a settled chain.
    const stoppedContracts = layer.config.stopped_contracts ?? [];
    if (stoppedContracts.includes(contract.id)) {
        layer.config.stopped_contracts = stoppedContracts.filter(id => id !== contract.id);
        layer.updated_at = toUtcIso(deps.clock.nowMs());
        await deps.store.saveLayer(layer);
        await journal(deps, fresh.id, layer.id, 'contract_stopped', {
            broker_contract_id: contract.broker_contract_id,
            profit: outcome.profit ?? null,
            detail: {
                settled: true,
                chain_severed: true,
                message: 'Contract chain stopped and cleared from positions. The layer continues on its schedule.',
            },
        });
        await scheduleNextEntryIfIdle(deps, fresh, layer);
        return { ...base, action: 'contract_chain_severed' };
    }

    const now = deps.clock.nowMs();
    if (fresh.strategy.signal_candle_entries) {
        await scheduleNextEntryIfIdle(deps, fresh, layer);
        return { ...base, action: 'settled_next_candle_scheduled' };
    }
    const entry = makeEvent({
        id: makeId(),
        sessionId: fresh.id,
        layerId: layer.id,
        kind: 'entry_due',
        dueMs: now,
        dedupeKey: `${layer.id}:entry_due:after:${brokerContractId}`,
        nowMs: now,
        payload: { boundary_ms: now, previous_contract: brokerContractId, previous_expiry_ms: expectedExpiry },
    });
    await deps.store.putEvent(entry);
    return { ...base, action: 'settled_next_scheduled' };
};

const recoverySweep = async (
    deps: EngineDeps,
    session: RangeSession,
    base: Omit<ProcessedEventResult, 'action'>
): Promise<ProcessedEventResult> => {
    // Low-frequency supervisory sweep: find stuck intents and open contracts
    // without pending reconciliation. It runs the SAME state machine and
    // freshness checks; it never buys blindly.
    const stuck = await deps.store.listStuckIntents(toUtcIso(deps.clock.nowMs() - 10 * 60 * 1000));
    let rearm = 0;
    for (const intent of stuck) {
        if (intent.status === 'outcome_unknown') {
            await deps.store.putEvent(
                makeEvent({
                    id: makeId(),
                    sessionId: session.id,
                    layerId: intent.layer_id,
                    kind: 'settlement_reconcile',
                    dueMs: deps.clock.nowMs(),
                    dedupeKey: buildDedupeKey(intent.layer_id, 'settlement_reconcile', intent.id.length),
                    nowMs: deps.clock.nowMs(),
                    payload: { reconcile_unknown_intent: intent.id },
                })
            );
            rearm += 1;
        }
    }
    const open = await deps.store.listOpenContracts(session.id);
    for (const c of open) {
        await deps.store.putEvent(
            makeEvent({
                id: makeId(),
                sessionId: session.id,
                layerId: c.layer_id,
                kind: 'settlement_reconcile',
                dueMs: deps.clock.nowMs(),
                dedupeKey: buildDedupeKey(c.layer_id, 'settlement_reconcile', c.broker_contract_id.length),
                nowMs: deps.clock.nowMs(),
                payload: { broker_contract_id: c.broker_contract_id },
            })
        );
        rearm += 1;
    }
    return { ...base, action: `sweep_rearmed_${rearm}` };
};

const authorizationDeadline = async (
    deps: EngineDeps,
    session: RangeSession,
    base: Omit<ProcessedEventResult, 'action'>
): Promise<ProcessedEventResult> => {
    const entitlement = await deps.store.getEntitlement(session.user_id);
    const blocked =
        !entitlement.subscription_active ||
        !entitlement.trading_enabled ||
        !entitlement.global_new_buys_enabled ||
        !entitlement.deriv_token_valid;
    if (blocked) {
        session.status = 'suspended';
        session.last_error = 'Authorization expired/revoked while offline — buys blocked, reconciliation continues.';
        session.updated_at = toUtcIso(deps.clock.nowMs());
        await deps.store.saveSession(session);
        await deps.store.cancelEvents({ session_id: session.id, kinds: ['entry_due', 'prepare_entry', 'bridge_due'] });
        await incident(deps, 'authorization_lost', 'critical', session.last_error, session.id, null, {
            subscription_active: entitlement.subscription_active,
            trading_enabled: entitlement.trading_enabled,
        });
        return { ...base, action: 'suspended_authorization' };
    }
    return { ...base, action: 'authorization_ok' };
};

/* ------------------------------------------------------------------ */
/* Manual selling                                                      */
/* ------------------------------------------------------------------ */

export const sellContracts = async (
    deps: EngineDeps,
    sessionId: string,
    scope: 'one' | 'selected' | 'all_eligible',
    contractRowIds: string[],
    actor: string
): Promise<SellResult[]> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    const layers = await deps.store.listLayers(sessionId);
    const open = await deps.store.listOpenContracts(sessionId);
    const targets =
        scope === 'all_eligible' ? open : open.filter(c => contractRowIds.includes(c.id));
    const results: SellResult[] = [];

    for (const contract of targets) {
        const layer = layers.find(l => l.id === contract.layer_id);
        const result: SellResult = {
            contract_row_id: contract.id,
            broker_contract_id: contract.broker_contract_id,
            state: 'failed',
            sold_for: null,
            profit: null,
            error: null,
        };
        try {
            const view = await deps.broker.openContract(contract.broker_contract_id);
            if (view.status !== 'open') {
                result.state = 'not_sellable';
                result.error = 'Contract already settled.';
            } else if (!view.is_valid_to_sell) {
                result.state = 'not_sellable';
                result.error = 'Broker reports the contract is not currently sellable.';
            } else {
                // Per-contract scope: a successful sale ends ONLY this
                // contract's chain — the terminal row can never spawn a
                // continuation (the reconcile gate returns early for settled
                // rows) — while the layer keeps its own grid cadence and
                // sibling contracts and layers are untouched.
                contract.sell_requested = true;
                await deps.store.saveContract(contract);
                const sell = await deps.broker.sell(contract.broker_contract_id);
                if ('outcome' in sell) {
                    result.state = 'unknown';
                    result.error = 'Sell response lost — reconcile via broker statement.';
                    results.push(result);
                    continue;
                }
                const saleProfit = Math.round((sell.sold_for - contract.stake) * 100) / 100;
                result.state = 'sold';
                result.sold_for = sell.sold_for;
                result.profit = saleProfit;
                contract.status = 'sold';
                contract.profit = saleProfit;
                contract.sold_for = sell.sold_for;
                contract.sold_utc = toUtcIso(deps.clock.nowMs());
                await deps.store.saveContract(contract);
                if (layer) {
                    layer.cumulative_pl = Math.round((layer.cumulative_pl + saleProfit) * 100) / 100;
                    await deps.store.saveLayer(layer);
                    // Ready for new activities: the sold contract's chain ends
                    // with this sale — the layer's next grid entry is kept
                    // pending-safe (never double-scheduled against a bridge).
                    await scheduleNextEntryIfIdle(deps, session, layer);
                }
                const duplicate = await deps.store.hasSettlement(contract.broker_contract_id, contract.loginid);
                if (!duplicate) {
                    await deps.store.saveSettlement({
                        id: makeId(),
                        session_id: session.id,
                        layer_id: contract.layer_id,
                        contract_row_id: contract.id,
                        broker_contract_id: contract.broker_contract_id,
                        loginid: contract.loginid,
                        status: 'sold',
                        profit: saleProfit,
                        settled_utc: toUtcIso(deps.clock.nowMs()),
                        is_manual_sale: true,
                        created_at: toUtcIso(deps.clock.nowMs()),
                    });
                }
                session.cumulative_pl = Math.round((session.cumulative_pl + saleProfit) * 100) / 100;
                await deps.store.saveSession(session);
                await journal(deps, session.id, contract.layer_id, 'manual_sell', {
                    broker_contract_id: contract.broker_contract_id,
                    profit: saleProfit,
                    amount: sell.sold_for,
                });
            }
        } catch (e) {
            const msg = (e as Error).message.toLowerCase();
            result.state = msg.includes('not') || msg.includes('sell') ? 'not_sellable' : 'failed';
            result.error = (e as Error).message;
        }
        results.push(result);
    }
    await journal(deps, session.id, null, 'bulk_sell_result', {
        detail: { scope, requested: contractRowIds.length, results: results.map(r => r.state) },
    });
    await deps.store.putCommandAudit(session.id, actor, `sell_${scope}`, { count: contractRowIds.length });
    return results;
};

/** Add a layer to a running session (independent leg, own schedule). */
export const addLayer = async (
    deps: EngineDeps,
    sessionId: string,
    layerCmd: StartCommand['layers'][number],
    actor: string
): Promise<RangeLayer> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    if (TERMINAL_SESSION_STATUSES.has(session.status)) throw new EngineError('Session is terminal.', 'TERMINAL');
    const layers = await deps.store.listLayers(sessionId);
    // The layer cap bounds CONCURRENT layers: retired legs (stopped, sold,
    // completed) free their slot for a replacement instead of permanently
    // locking the session. Sequences keep increasing across all records so
    // labels and audit history never collide or get reused.
    const retiredStatuses = ['stopped', 'manually_sold', 'completed'];
    const activeLayers = layers.filter(item => !retiredStatuses.includes(item.status));
    if (activeLayers.length >= session.strategy.max_layers)
        throw new EngineError(`Layer cap (${session.strategy.max_layers}) reached.`, 'LAYER_CAP');
    const nowIso = toUtcIso(deps.clock.nowMs());
    const nextSeq = layers.reduce((max, item) => Math.max(max, Number(item.seq) || 0), 0) + 1;
    const layer: RangeLayer = {
        id: makeId(),
        session_id: session.id,
        seq: nextSeq,
        label: `L${nextSeq}`,
        config: {
            symbol: layerCmd.symbol,
            contract_type: layerCmd.contract_type,
            direction: layerCmd.direction,
            barrier: layerCmd.barrier ?? null,
            ...(layerCmd.barrier2 == null ? {} : { barrier2: layerCmd.barrier2 }),
            barrier_offset: layerCmd.barrier_offset ?? null,
            account_kind: session.account_kind,
            deriv_connection_id: session.deriv_connection_id,
            loginid: session.loginid,
            currency: session.currency,
            // §3: a new layer snapshots the user's actual form at activation
            // and becomes the owner of its own policy from then on.
            ...(layerCmd.settings ? {
                settings: {
                    duration_value: session.strategy.duration_value,
                    duration_unit: session.strategy.duration_unit,
                    base_stake: session.strategy.base_stake,
                    money_management: session.strategy.money_management,
                    max_trades: session.strategy.max_trades_per_session,
                    stop_loss: session.strategy.stop_loss,
                    take_profit: session.strategy.take_profit,
                    max_recovery_rounds: session.strategy.max_recovery_rounds,
                    recovery_enabled: session.strategy.recovery_enabled,
                    recovery_multiplier: session.strategy.recovery_multiplier,
                    settings_revision: 1,
                    ...layerCmd.settings,
                } as import('./types').LayerSettings,
            } : {}),
        },
        status: 'waiting_boundary',
        is_bridge: false,
        bridge_target_boundary_utc: null,
        suppress_auto_replace: false,
        boundary_seconds: session.strategy.grid_seconds,
        next_boundary_utc: null,
        last_entry_utc: null,
        trade_count: 0,
        cumulative_pl: 0,
        recovery_level: 0,
        generation: session.generation,
        created_at: nowIso,
        updated_at: nowIso,
    };
    await deps.store.saveLayer(layer);
    await journal(deps, session.id, layer.id, 'layer_added', { symbol: layer.config.symbol, grid_seconds: layer.boundary_seconds });
    await scheduleNextEntry(deps, session, layer);
    await deps.store.putCommandAudit(session.id, actor, 'add_layer', { symbol: layer.config.symbol });
    return layer;
};

/**
 * Stop one layer only (Addendum): its future purchases are blocked —
 * scheduled entry, Force Sync, recovery, retry, replacement and
 * post-settlement continuation — and its queued purchase work is cancelled.
 * The fence is persisted BEFORE the caller acknowledges, and it is enforced
 * again in the final submission path (attemptPurchase re-checks the stored
 * layer after proposal). An open broker contract keeps its accepted terms and
 * continues reconciling through its settlement event. Sibling layers and the
 * session are untouched.
 */
export const stopLayer = async (
    deps: EngineDeps,
    sessionId: string,
    layerId: string,
    actor: string
): Promise<{ layer: RangeLayer; openContract: RangeContract | null }> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    if (TERMINAL_SESSION_STATUSES.has(session.status))
        throw new EngineError('Session is terminal.', 'TERMINAL');
    const layer = (await deps.store.listLayers(sessionId)).find(l => l.id === layerId);
    if (!layer) throw new EngineError('Unknown layer', 'NOT_FOUND');
    const alreadyStopped = layer.suppress_auto_replace || layer.status === 'stopped';
    layer.suppress_auto_replace = true;
    layer.status = 'stopped';
    layer.updated_at = toUtcIso(deps.clock.nowMs());
    await deps.store.saveLayer(layer);
    await deps.store.cancelEvents({ session_id: sessionId, layer_id: layerId, kinds: ['entry_due', 'prepare_entry', 'bridge_due'] });
    // Prepared proposals are invalidated by fence + intent re-check; queued
    // purchase events are cancelled above. Settlement reconciliation for an
    // already-transmitted buy is intentionally kept — the outcome is
    // reconciled and recorded exactly once, then the layer stays stopped.
    const openContract = (await deps.store.listOpenContracts(sessionId))
        .find(c => c.layer_id === layerId) ?? null;
    await journal(deps, sessionId, layerId, 'layer_stopped', {
        detail: {
            scope: 'layer',
            repeat_ack: alreadyStopped,
            open_contract_kept: openContract ? openContract.broker_contract_id : null,
            message: openContract
                ? 'Future trades stopped. Current contract remains open.'
                : 'Future trades stopped for this layer.',
        },
    });
    await deps.store.putCommandAudit(sessionId, actor, 'stop_layer', { layer_id: layerId });
    return { layer, openContract };
};

/**
 * Per-contract Stop (operator): only THIS contract is affected. Its open
 * broker position keeps its accepted terms and keeps reconciling through
 * settlement; when it settles, its chain is severed — no expiry-bound
 * continuation, no replacement — and the settled row clears from the layer's
 * positions while the layer keeps its own grid cadence, ready for new
 * activities. Sibling contracts, sibling layers and the session are
 * untouched. Stop never triggers a sale, and a fully settled contract needs
 * no resume — it simply cleans away (idempotent ack).
 */
export const stopContract = async (
    deps: EngineDeps,
    sessionId: string,
    contractRowId: string,
    actor: string
): Promise<{ stopped: boolean; already_settled: boolean; broker_contract_id: string | null }> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    if (TERMINAL_SESSION_STATUSES.has(session.status))
        throw new EngineError('Session is terminal.', 'TERMINAL');
    const open = (await deps.store.listOpenContracts(sessionId)).find(c => c.id === contractRowId);
    if (!open) return { stopped: true, already_settled: true, broker_contract_id: null };
    const layer = (await deps.store.listLayers(sessionId)).find(l => l.id === open.layer_id);
    if (!layer) throw new EngineError('Unknown layer', 'NOT_FOUND');
    const stopped = new Set(layer.config.stopped_contracts ?? []);
    stopped.add(contractRowId);
    layer.config.stopped_contracts = [...stopped];
    layer.updated_at = toUtcIso(deps.clock.nowMs());
    await deps.store.saveLayer(layer);
    await journal(deps, sessionId, layer.id, 'contract_stopped', {
        broker_contract_id: open.broker_contract_id,
        detail: {
            contract_row_id: contractRowId,
            open_contract_kept: open.broker_contract_id,
            message: 'This contract is stopped. It stays open and reconciles; when it settles it clears from positions while the layer keeps trading.',
        },
    });
    await deps.store.putCommandAudit(sessionId, actor, 'stop_contract', { contract_row_id: contractRowId });
    return { stopped: true, already_settled: false, broker_contract_id: open.broker_contract_id };
};

/**
 * Explicit user Resume for one stopped layer (Addendum §6). Nothing else —
 * not a win, loss, settings save, reset, reconnect, restart or delayed
 * callback — may clear a layer Stop. If an existing contract is still open,
 * the resume restores future scheduling only; the open position keeps its
 * terms and the normal open-position guard still governs Force Sync.
 */
export const resumeLayer = async (
    deps: EngineDeps,
    sessionId: string,
    layerId: string,
    actor: string
): Promise<RangeLayer> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    if (TERMINAL_SESSION_STATUSES.has(session.status) || session.status === 'stop_requested')
        throw new EngineError('The session is stopped — resume the session first.', 'SESSION_STOPPED');
    const layer = (await deps.store.listLayers(sessionId)).find(l => l.id === layerId);
    if (!layer) throw new EngineError('Unknown layer', 'NOT_FOUND');
    if (!layer.suppress_auto_replace && layer.status !== 'stopped')
        throw new EngineError('This layer is not stopped.', 'NOT_STOPPED');
    layer.suppress_auto_replace = false;
    layer.status = 'waiting_boundary';
    layer.updated_at = toUtcIso(deps.clock.nowMs());
    await deps.store.saveLayer(layer);
    await journal(deps, sessionId, layerId, 'layer_resumed', { detail: { scope: 'layer' } });
    await deps.store.putCommandAudit(sessionId, actor, 'resume_layer', { layer_id: layerId });
    const openContract = (await deps.store.listOpenContracts(sessionId))
        .find(c => c.layer_id === layerId) ?? null;
    if (!openContract) await scheduleNextEntry(deps, session, layer);
    // With an open contract the next entry is scheduled by the settlement
    // continuation — the normal open-position guard applies.
    return layer;
};

/**
 * Save one layer's future-purchase settings (§5): validated, revision-bumped,
 * race-safe against stale editors, and never touching sibling layers or the
 * session template. An open broker contract keeps its accepted terms; the
 * saved revision governs the next eligible purchase. A stopped layer stays
 * stopped after an edit.
 */
export const editLayerSettings = async (
    deps: EngineDeps,
    sessionId: string,
    layerId: string,
    actor: string,
    settingsInput: {
        duration_value: number;
        duration_unit: import('./types').DurationUnit;
        base_stake: number;
        money_management?: RangeSession['strategy']['money_management'];
        max_trades: number;
        stop_loss: number | null;
        take_profit: number | null;
        expected_revision?: number;
    }
): Promise<LayerSettings> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) throw new EngineError('Unknown session', 'NOT_FOUND');
    const layer = (await deps.store.listLayers(sessionId)).find(l => l.id === layerId);
    if (!layer) throw new EngineError('Unknown layer', 'NOT_FOUND');
    const current = layer.config.settings;
    if (settingsInput.expected_revision != null && current &&
        settingsInput.expected_revision !== current.settings_revision)
        throw new EngineError('This layer’s settings changed elsewhere — reload the latest before saving.', 'STALE_SETTINGS');
    if (!(settingsInput.duration_value > 0) || !Number.isSafeInteger(settingsInput.duration_value))
        throw new EngineError('Duration must be a positive whole number of units.', 'BAD_DURATION');
    if (!(settingsInput.duration_value * UNIT_MS[settingsInput.duration_unit] / 1000 >= RANGE_MIN_SECONDS))
        throw new EngineError(
            `Offline scheduled contracts require at least ${RANGE_MIN_SECONDS / 60} minutes.`,
            'SUB_GRID_MIN'
        );
    if (!(settingsInput.base_stake >= 0.35))
        throw new EngineError('Base stake must be at least 0.35.', 'MIN_STAKE');
    if (settingsInput.max_trades < 0 || !Number.isSafeInteger(settingsInput.max_trades))
        throw new EngineError('Max trades must be zero (inherit session) or a positive whole number.', 'BAD_MAX_TRADES');
    if (settingsInput.stop_loss != null && settingsInput.stop_loss <= 0)
        throw new EngineError('Stop loss must be positive.', 'BAD_LIMIT');
    if (settingsInput.take_profit != null && settingsInput.take_profit <= 0)
        throw new EngineError('Take profit must be positive.', 'BAD_LIMIT');
    const saved: LayerSettings = {
        duration_value: settingsInput.duration_value,
        duration_unit: settingsInput.duration_unit,
        base_stake: round2(settingsInput.base_stake),
        money_management: settingsInput.money_management ?? current?.money_management,
        max_trades: settingsInput.max_trades,
        stop_loss: settingsInput.stop_loss,
        take_profit: settingsInput.take_profit,
        max_recovery_rounds: current?.max_recovery_rounds ?? session.strategy.max_recovery_rounds,
        recovery_enabled: current?.recovery_enabled ?? session.strategy.recovery_enabled,
        recovery_multiplier: current?.recovery_multiplier ?? session.strategy.recovery_multiplier,
        settings_revision: (current?.settings_revision ?? 0) + 1,
    };
    layer.config.settings = saved;
    // An incompatible method change starts a fresh progression sequence:
    // drop the stored progression so a delayed settlement under the old
    // method cannot advance the newly selected one.
    const systemChanged = (current?.money_management?.system ?? undefined) !== (saved.money_management?.system ?? undefined);
    if (systemChanged) layer.config.money_management = { contract_id: '', next_stake: null };
    layer.updated_at = toUtcIso(deps.clock.nowMs());
    await deps.store.saveLayer(layer);
    await journal(deps, sessionId, layerId, 'settings_updated', {
        detail: {
            settings_revision: saved.settings_revision,
            duration: `${saved.duration_value}${saved.duration_unit}`,
            base_stake: saved.base_stake,
            money_management: saved.money_management?.system ?? 'none',
            max_trades: saved.max_trades,
            governs: 'next eligible purchase',
            layer_stopped: layer.suppress_auto_replace || layer.status === 'stopped',
        },
    });
    await deps.store.putCommandAudit(sessionId, actor, 'edit_layer', {
        layer_id: layerId,
        settings_revision: saved.settings_revision,
    });
    return saved;
};

export const sessionSnapshot = async (
    deps: EngineDeps,
    sessionId: string
): Promise<{ session: RangeSession; layers: RangeLayer[]; open: RangeContract[]; entitlement: EntitlementSnapshot; account: AccountSnapshot } | null> => {
    const session = await deps.store.loadSession(sessionId);
    if (!session) return null;
    const layers = await deps.store.listLayers(sessionId);
    const open = await deps.store.listOpenContracts(sessionId);
    const entitlement = await deps.store.getEntitlement(session.user_id);
    const account = await deps.store.getAccount(session.loginid);
    return { session, layers, open, entitlement, account };
};

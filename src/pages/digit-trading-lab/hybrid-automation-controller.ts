// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — HYBRID AUTOMATION CONTROLLER (blueprint §5–§9)
//
// Deps-injected execution coordinator for the Hybrid Automation tool —
// the SAME architecture the Signal Seeker controller established: all
// broker I/O, money management, risk stops, journal and settlement
// transport arrive through `deps`/`callbacks` (no direct store or DOM
// access), so the coordinator is fully testable against fakes while
// running on the REAL shared engine in production.
//
// Guarantees enforced here (blueprint §1/§7/§8):
//   • ONE live execution at a time — the loop parks until the open
//     contract settles; a purchase is submitted only with an atomic
//     in-flight guard.
//   • newTrade.market != lastSettledTrade.market for EVERY sequential
//     trade — signals on the excluded market are dropped, never forced.
//   • Every purchase is signal-qualified: a real captured-snapshot +
//     breakout event consumed exactly once (tick-id dedupe).
//   • Stage transitions happen ONLY after confirmed settlement, exactly
//     once per settlement.
//   • Money management + TP/SL/trade-limit ride the shared engine
//     (calculateNextStake / processTradeResult / evaluateSessionRiskStops).
//
// Execution latency (latency-optimization spec §1–§4): the purchase and
// settlement lifecycle REUSES the standard Over/Under tool's mechanisms —
// the pre-warmed hot-proposal stream (useHotProposal) so an accepted
// signal's buy consumes an already-quoted proposal instead of paying a
// fresh proposal round trip, and the shared settlement transport with
// the SAME tuning (speed-adaptive poll, refreshOnExpiry, expiry-anchor
// backstop). The signal→purchase path never blocks on network lookups
// (contract-support caches are pre-warmed at feed subscription), and a
// lightweight recorder (hybrid-automation-latency.ts) timestamps each
// stage without touching React renders or the journal.
// ═══════════════════════════════════════════════════════════════════════

import type {
    ContractTypeConfig,
    DigitContractPurchaseResult,
    DurationUnit,
    SessionState,
    TickSpeed,
} from './digit-trading-engine';
import { getSettlementPollInterval } from './digit-trading-engine';
import {
    clampHybridMinDigits,
    clampHybridOverPrediction,
    clampHybridRecoveryAttempts,
    clampHybridUnderPrediction,
    createHybridRecoveryCycle,
    hybridRecoveryDecision,
    createHybridMarketTracker,
    HYBRID_OVER_BARRIER_DEFAULT,
    HYBRID_OVER_MIN_DIGITS_DEFAULT,
    HYBRID_UNDER_BARRIER_DEFAULT,
    HYBRID_UNDER_MIN_DIGITS_DEFAULT,
    normalizeHybridRecoveryMode,
    recordHybridRecoverySettlement,
    type HybridCandidate,
    hybridCandidateFor,
    type HybridPhase,
    type HybridRecoveryMode,
    hybridRunStateLabel,
    type HybridSignal,
    observeHybridTick,
    rankHybridCandidates,
    resetHybridMarketTracker,
    setHybridTrackerBarriers,
    transitionHybrid,
} from './hybrid-automation-engine';
import {
    markHybridPurchaseAccepted,
    markHybridPurchaseRequest,
    markHybridSettlementProcessed,
    markHybridSettlementSubscribed,
    startHybridLatencyTrace,
} from './hybrid-automation-latency';

// ───────────── Types ─────────────

export type HybridContractType = 'DIGITDIFF' | 'DIGITOVER' | 'DIGITUNDER';

export type HybridPurchaseParams = {
    symbol: string;
    currency: string;
    stake: number;
    contractType: HybridContractType;
    /** DIGITDIFF: the least-appearing digit to differ from. DIGITOVER /
     * DIGITUNDER: the tool's configured recovery barrier. */
    barrier: number;
    duration: number;
    durationUnit: DurationUnit;
};

export type HybridPurchaseControl = {
    shouldContinue?: () => boolean;
    signal?: AbortSignal;
    /** The standard Over/Under tool's proven proposal mechanism: buy
     * from the pre-warmed subscribed proposal stream (re-primed after
     * every accepted buy) instead of a fresh proposal round trip; the
     * engine's fresh-request fallback stays intact. */
    useHotProposal?: boolean;
};

/** One live per-market feed the lab scanner exposes (single subscription
 * per market — the controller and the monitor share it). */
export type HybridMarketEvent =
    | { type: 'seed'; digits: number[]; observedAt: number }
    | { type: 'tick'; digit: number; tickId: number; observedAt: number }
    | { type: 'stale' }
    | { type: 'unavailable' };

export type HybridEngineDeps = {
    generation: number;
    signal: AbortSignal;
    isRunActive(): boolean;
    getConfig(): ContractTypeConfig;
    getSession(): SessionState;
    commitSession(session: SessionState): void;
    getBalance(): number;
    getCurrency(): string;
    getTickWindow(): number;
    getEligibleMarkets(): { symbol: string; displayName: string }[];
    getMarketContractTypes(symbol: string): Promise<string[]>;
    subscribeMarket(symbol: string, count: number, onEvent: (event: HybridMarketEvent) => void): () => void;
    fetchRecentDigits(symbol: string, count: number): Promise<number[]>;
    calculateStake(config: ContractTypeConfig, session: SessionState, balance: number): number;
    processResult(
        profit: number,
        config: ContractTypeConfig,
        session: SessionState,
        balance: number
    ): {
        session: SessionState;
        shouldStop: boolean;
        stopReason: string | null;
        mmCycleJustReset: boolean;
    };
    evaluateStops(
        config: ContractTypeConfig,
        session: SessionState
    ): { shouldStop: boolean; stopReason: string | null };
    isPurchaseBlocked(isInFlight: boolean, speed: TickSpeed, isWaitingForSettlement: boolean): boolean;
    purchase(params: HybridPurchaseParams, control: HybridPurchaseControl): Promise<DigitContractPurchaseResult>;
    waitForRetry(ms: number, control: HybridPurchaseControl): Promise<boolean>;
    shouldRetryPurchase(error: string): boolean;
    computeExpiry(buyTimeEpoch: number, duration: number, durationUnit: DurationUnit): number | null;
    subscribeSettlement(
        contractId: string,
        onSettled: (profit: number, settledContract: Record<string, unknown> | null) => void,
        pollInterval: number,
        onLiveUpdate?: (contract: Record<string, unknown>) => void,
        expectedSettleEpoch?: number | null,
        options?: Record<string, unknown>
    ): { unsubscribe: () => void };
    reviveConnection?: (reason: string) => void;
    /** The standard tool's `?lab_settlement_timing=1` virtual-account
     * gate — enables the settlement transport's built-in trace and the
     * controller's one-line per-trade console timing. Diagnostics only. */
    traceSettlementTiming?: boolean;
};

export type HybridTradeRecord = {
    seq: number;
    symbol: string;
    marketName: string;
    kind: 'differs' | 'recovery';
    contractType: HybridContractType;
    barrier: number;
    stake: number;
    pattern?: 'A' | 'B' | 'C';
    streakLength?: number;
    profit: number | null;
    outcome: 'WIN' | 'LOSS' | 'PENDING';
};

export type HybridControllerSnapshot = {
    running: boolean;
    phase: HybridPhase;
    runState: string;
    marketSymbol: string | null;
    marketName: string | null;
    contractType: HybridContractType | null;
    barrier: number | null;
    stake: number | null;
    waitingForSettlement: boolean;
    purchaseInFlight: boolean;
    lastResult: { outcome: 'WIN' | 'LOSS'; profit: number; symbol: string } | null;
    recent: HybridTradeRecord[];
    eligibleCount: number;
    /** The market that MUST NOT repeat on the next trade. */
    excludedMarket: string | null;
    reason: string | null;
    lastDigit: number | null;
    /** The active recovery cycle (null outside recovery). Mode + limit
     * are frozen at cycle initialization (recovery spec §4). */
    recovery: {
        mode: HybridRecoveryMode;
        attemptsCompleted: number;
        attemptsTotal: number;
        cycleNetPl: number;
    } | null;
};

export type HybridCallbacks = {
    setPurchaseInFlight(inFlight: boolean): void;
    markOpenContract(open: boolean): void;
    setActiveContract(expiryEpoch: number | null, isTicks: boolean, tickCount?: number): void;
    publishLiveContract(contract: Record<string, unknown>): void;
    publishSettledContract(contract: Record<string, unknown>): void;
    journalPurchase(payload: { longcode: string; transaction_id: string | number | undefined }): void;
    journalResult(profit: number): void;
    playSettlementSound(profit: number): void;
    reportError(message: string): void;
    notify(message: string, replaceKey?: string): void;
    requestStop(reason: string): void;
    onSnapshot(snapshot: HybridControllerSnapshot): void;
};

export type HybridController = {
    id: string;
    start(): void;
    stop(): void;
    destroy(): void;
    getSnapshot(): HybridControllerSnapshot;
};

// ───────────── Constants ─────────────

const PURCHASE_MAX_ATTEMPTS = 5;
const SCAN_IDLE_WAIT_MS = 250;
/** Settlement transport tuning mirrors the standard Over/Under tool:
 * tick contracts poll at the speed-adaptive lab interval, time-based
 * contracts at the established 5 s fallback. The push channel resolves
 * settlements first; these intervals only bound the fallback. */
const TIME_CONTRACT_SETTLEMENT_POLL_MS = 5_000;
const CONTRACT_SUPPORT_TTL_MS = 120_000;
/** Support types pre-warmed when a market feed subscribes — the
 * signal→purchase path must never block on this network lookup. */
const PREWARM_CONTRACT_TYPES: HybridContractType[] = ['DIGITDIFF', 'DIGITOVER', 'DIGITUNDER'];
/** Definitive purchase errors — never retried, never a paused condition
 * (the lab's established list). The run STOPS with a clear reason. */
const isDefinitiveHybridPurchaseError = (message: string): boolean =>
    message.includes('InputValidationFailed') ||
    message.includes('InvalidContractProposal') ||
    message.includes('Insufficient funds') ||
    message.includes('MinMax') ||
    message.includes('Authorization required');

let controllerSequence = 0;

// ───────────── Controller factory ─────────────

export const createHybridAutomationController = (
    engine: HybridEngineDeps,
    callbacks: HybridCallbacks
): HybridController => {
    const id = `hybrid-${++controllerSequence}-${Date.now()}`;

    let destroyed = false;
    let active = false;
    let stopRequested = false;
    let phase: HybridPhase = 'STOPPED';
    let purchaseInFlight = false;
    let waitingForSettlement = false;
    let lastSettledMarket: string | null = null; // rotation invariant
    let seq = 0;
    let lastEmittedSnapshot = '';
    /** The market currently executing / being scanned for display. */
    let currentMarketSymbol: string | null = null;
    let currentContract: { contractType: HybridContractType; barrier: number } | null = null;
    let currentStake: number | null = null;

    const trackers = new Map<string, ReturnType<typeof createHybridMarketTracker>>();
    const marketNames = new Map<string, string>();
    const unsubscribes = new Map<string, () => void>();
    const contractSupport = new Map<string, { at: number; types: string[] }>();
    /** The signal currently selected for execution (consumed once). */
    const recentRecords: HybridTradeRecord[] = [];
    let lastResult: HybridControllerSnapshot['lastResult'] = null;
    /** The active recovery cycle — created ONLY by a confirmed Differs
     * loss, updated ONLY by authoritative recovery settlements, cleared
     * on return to Differs (and on every fresh start). */
    let recoveryCycle: ReturnType<typeof createHybridRecoveryCycle> | null = null;
    let lastReason: string | null = null;
    let lastDigitValue: number | null = null;
    let wakeScan: (() => void) | undefined;
    let settlementUnsubscribe: (() => void) | null = null;

    const canRun = (): boolean =>
        !destroyed && !stopRequested && active && engine.isRunActive() && !engine.signal.aborted;

    const trackerFor = (symbol: string): ReturnType<typeof createHybridMarketTracker> => {
        let tracker = trackers.get(symbol);
        if (!tracker) {
            // New trackers adopt the CURRENTLY configured predictions —
            // never stale defaults (prediction settings spec §5).
            const config = engine.getConfig();
            tracker = createHybridMarketTracker(
                symbol,
                engine.getTickWindow(),
                clampHybridOverPrediction(config.hybridOverBarrier ?? HYBRID_OVER_BARRIER_DEFAULT),
                clampHybridUnderPrediction(config.hybridUnderBarrier ?? HYBRID_UNDER_BARRIER_DEFAULT),
                clampHybridMinDigits(config.hybridOverMinDigits ?? HYBRID_OVER_MIN_DIGITS_DEFAULT),
                clampHybridMinDigits(config.hybridUnderMinDigits ?? HYBRID_UNDER_MIN_DIGITS_DEFAULT)
            );
            trackers.set(symbol, tracker);
        }
        return tracker;
    };

    /** Adopt the CURRENTLY configured predictions before observing a
     * tick: setHybridTrackerBarriers is a no-op when the tracker already
     * matches, so this is a per-tick settings sync — a prediction change
     * retunes detection (streaks recomputed from the market's own
     * window) with no reset and no stale signal. */
    const retuned = (
        tracker: ReturnType<typeof createHybridMarketTracker>
    ): ReturnType<typeof createHybridMarketTracker> => {
        const config = engine.getConfig();
        return setHybridTrackerBarriers(
            tracker,
            clampHybridOverPrediction(config.hybridOverBarrier ?? HYBRID_OVER_BARRIER_DEFAULT),
            clampHybridUnderPrediction(config.hybridUnderBarrier ?? HYBRID_UNDER_BARRIER_DEFAULT),
            clampHybridMinDigits(config.hybridOverMinDigits ?? HYBRID_OVER_MIN_DIGITS_DEFAULT),
            clampHybridMinDigits(config.hybridUnderMinDigits ?? HYBRID_UNDER_MIN_DIGITS_DEFAULT)
        );
    };

    const emit = (force = false): void => {
        const current = trackers.get(currentMarketSymbol ?? '');
        const snapshot: HybridControllerSnapshot = {
            running: active && !stopRequested && !destroyed,
            phase,
            runState: hybridRunStateLabel(phase),
            marketSymbol: currentMarketSymbol,
            marketName: currentMarketSymbol ? (marketNames.get(currentMarketSymbol) ?? currentMarketSymbol) : null,
            contractType: currentContract?.contractType ?? null,
            barrier: currentContract?.barrier ?? null,
            stake: currentStake,
            waitingForSettlement,
            purchaseInFlight,
            lastResult,
            recent: recentRecords.slice(-12),
            eligibleCount: engine.getEligibleMarkets().length,
            excludedMarket: lastSettledMarket,
            reason: lastReason,
            lastDigit: current?.lastDigit ?? lastDigitValue,
            recovery: recoveryCycle
                ? {
                      mode: recoveryCycle.mode,
                      attemptsCompleted: recoveryCycle.attemptsCompleted,
                      attemptsTotal: recoveryCycle.attemptsTotal,
                      cycleNetPl: recoveryCycle.cycleNetPl,
                  }
                : null,
        };
        const key = JSON.stringify({
            s: snapshot.runState,
            p: snapshot.phase,
            m: snapshot.marketSymbol,
            c: snapshot.contractType,
            b: snapshot.barrier,
            st: snapshot.stake,
            w: snapshot.waitingForSettlement,
            i: snapshot.purchaseInFlight,
            lr: snapshot.lastResult,
            r: snapshot.reason,
            e: snapshot.eligibleCount,
            x: snapshot.excludedMarket,
            d: snapshot.lastDigit,
            rec: snapshot.recent.length,
            rv: snapshot.recovery,
        });
        if (!force && key === lastEmittedSnapshot) return;
        lastEmittedSnapshot = key;
        callbacks.onSnapshot(snapshot);
    };

    // ── Market feed wiring ──
    const subscribeMarketFeed = (symbol: string): void => {
        if (unsubscribes.has(symbol)) return;
        const count = Math.max(1, Math.round(engine.getTickWindow() || 1000));
        const tracker = trackerFor(symbol);
        tracker.windowLimit = count;
        const unsubscribe = engine.subscribeMarket(symbol, count, event => {
            if (destroyed) return;
            if (event.type === 'seed') {
                // Historical context builds the window/arm/streaks but
                // NEVER fires executable signals (no stale-breakout
                // replay — blueprint §10.15). The arm state the seed's
                // last tick left behind is legitimate: it arms the
                // tracker for a REAL future live breakout.
                let next = resetHybridMarketTracker(tracker, count);
                let tickCursor = -event.digits.length;
                for (const digit of event.digits) {
                    next = observeHybridTick(next, digit, tickCursor, event.observedAt).tracker;
                    tickCursor += 1;
                }
                trackers.set(symbol, next);
                lastDigitValue = next.lastDigit;
                emit();
                wakeScan?.();
                return;
            }
            if (event.type === 'tick') {
                const current = retuned(trackers.get(symbol) ?? tracker);
                const { tracker: next, signals } = observeHybridTick(
                    current,
                    event.digit,
                    event.tickId,
                    event.observedAt
                );
                trackers.set(symbol, next);
                lastDigitValue = event.digit;
                for (const signal of signals) queueSignal(signal);
                emit();
                wakeScan?.();
                return;
            }
            if (event.type === 'unavailable') {
                contractSupport.delete(symbol);
                emit();
            }
        });
        unsubscribes.set(symbol, unsubscribe);
    };

    const closeMarketFeed = (symbol: string): void => {
        const unsubscribe = unsubscribes.get(symbol);
        if (unsubscribe) {
            unsubscribe();
            unsubscribes.delete(symbol);
        }
        trackers.delete(symbol);
        contractSupport.delete(symbol);
    };

    const closeAllFeeds = (): void => {
        for (const symbol of [...unsubscribes.keys()]) closeMarketFeed(symbol);
    };

    // ── Signal intake (one-shot, per market AND kind) ──
    // Key = `${symbol}:${kind}`: a differs breakout and a recovery
    // breakout completing on the SAME tick are two independent signals
    // (the active phase consumes its own kind). A newer breakout of the
    // same kind on the same market supersedes the older one (stale by
    // then). While a contract is OPEN the coordinator is busy — new
    // signals EXPIRE (blueprint §5: "If the signal expires or an order
    // cannot be placed safely, skip it and resume scanning" — never a
    // stale replay).
    const queuedSignals = new Map<string, { signal: HybridSignal; queuedAt: number }>();
    const queueSignal = (signal: HybridSignal): void => {
        if (waitingForSettlement || purchaseInFlight) return;
        const key = `${signal.symbol}:${signal.kind}`;
        const existing = queuedSignals.get(key);
        if (existing && existing.signal.tickId >= signal.tickId) return;
        queuedSignals.set(key, { signal, queuedAt: Date.now() });
        lastReason = `Signal on ${signal.symbol}: ${
            signal.kind === 'differs'
                ? `Pattern ${signal.pattern} breakout from least digit ${signal.leastDigit}`
                : `${signal.side === 'over' ? 'Over' : 'Under'} streak ${signal.streakLength} breakout`
        }`;
        emit();
    };

    // ── Candidate selection ──

    const supportsContract = async (symbol: string, needed: HybridContractType[]): Promise<boolean> => {
        const cached = contractSupport.get(symbol);
        const now = Date.now();
        if (cached && now - cached.at <= CONTRACT_SUPPORT_TTL_MS) {
            return needed.every(type => cached.types.includes(type));
        }
        let types: string[] = [];
        try {
            types = await engine.getMarketContractTypes(symbol);
        } catch {
            types = [];
        }
        // Cache only POSITIVE lookups — a transient failure must never
        // poison a market's support state for the TTL window.
        if (types.length) contractSupport.set(symbol, { at: now, types });
        return needed.every(type => types.includes(type));
    };

    const selectCandidate = async (): Promise<HybridCandidate | null> => {
        const eligible = engine.getEligibleMarkets();
        for (const market of eligible) marketNames.set(market.symbol, market.displayName);
        const needed: HybridContractType[] =
            phase === 'SCANNING_RECOVERY' ? ['DIGITOVER', 'DIGITUNDER'] : ['DIGITDIFF'];
        const candidates: HybridCandidate[] = [];
        for (const [key, entry] of [...queuedSignals]) {
            const signal = entry.signal;
            const symbol = signal.symbol;
            // Signals that cannot be acted on RIGHT NOW expire — the
            // rotation invariant (blueprint §1.5/§7), the live
            // eligibility and the phase decide together; a skipped
            // signal is never re-played later.
            if (lastSettledMarket && symbol === lastSettledMarket) {
                queuedSignals.delete(key);
                continue;
            }
            if (!eligible.some(market => market.symbol === symbol)) {
                queuedSignals.delete(key);
                continue;
            }
            const signalContract: HybridContractType = signal.kind === 'differs' ? 'DIGITDIFF' : signal.contractType;
            if (!needed.includes(signalContract)) continue;
            if (!(await supportsContract(symbol, [signalContract]))) {
                queuedSignals.delete(key);
                continue;
            }
            // Task §6: a settings change invalidates incompatible pending
            // entry signals — a recovery signal armed under the OLD
            // minimum digits must not execute under the NEW ones. The
            // purchase barrier already reads the CURRENT config at
            // execution; only the threshold can disqualify a queued
            // signal here. No subscription, window, other market's
            // analysis, or phase state is touched.
            if (signal.kind === 'recovery') {
                const config = engine.getConfig();
                const required =
                    signal.side === 'over'
                        ? clampHybridMinDigits(config.hybridOverMinDigits ?? HYBRID_OVER_MIN_DIGITS_DEFAULT)
                        : clampHybridMinDigits(config.hybridUnderMinDigits ?? HYBRID_UNDER_MIN_DIGITS_DEFAULT);
                if (signal.streakLength < required) {
                    queuedSignals.delete(key);
                    continue;
                }
            }
            candidates.push(hybridCandidateFor(signal));
        }
        if (!candidates.length) return null;
        const ranked = rankHybridCandidates(candidates);
        return ranked[0];
    };

    // ── Purchase + settlement ──
    const purchaseControl = (): HybridPurchaseControl => ({
        shouldContinue: () => canRun(),
        signal: engine.signal,
        // The standard Over/Under tool's proposal mechanism: consume the
        // pre-warmed subscribed quote the moment the buy is authorized
        // (re-primed automatically after every accepted buy) — no fresh
        // proposal round trip on the hot path; the engine's fresh-request
        // fallback stays intact for a cold/missing quote.
        useHotProposal: true,
    });

    const executeCandidate = async (candidate: HybridCandidate): Promise<void> => {
        const signal = candidate.signal;
        const config = engine.getConfig();
        const balance = engine.getBalance();
        const stake = engine.calculateStake(config, engine.getSession(), balance);
        if (!(stake > 0)) {
            callbacks.reportError('Hybrid Automation: the money-management engine returned no stake — run stopped.');
            callbacks.requestStop('No stake available');
            stopRequested = true;
            return;
        }
        const contractType: HybridContractType = signal.kind === 'differs' ? 'DIGITDIFF' : signal.contractType;
        const barrier =
            signal.kind === 'differs'
                ? signal.leastDigit
                : signal.side === 'over'
                  ? (config.hybridOverBarrier ?? HYBRID_OVER_BARRIER_DEFAULT)
                  : (config.hybridUnderBarrier ?? HYBRID_UNDER_BARRIER_DEFAULT);
        // Consume the signal exactly once — before the buy leaves. Every
        // OTHER simultaneously-queued signal expires too: the execution
        // moment has passed, and a stale breakout must never replay
        // after this contract settles (blueprint §5/§10.15).
        // The queued arrival time anchors the signal→request latency
        // measurement (latency spec §5).
        const signalQueuedAt = queuedSignals.get(`${signal.symbol}:${signal.kind}`)?.queuedAt ?? Date.now();
        queuedSignals.clear();
        const latencyTrace = startHybridLatencyTrace(
            signal.symbol,
            contractType,
            signalQueuedAt,
            engine.traceSettlementTiming === true
        );
        currentMarketSymbol = signal.symbol;
        currentContract = { contractType, barrier };
        currentStake = stake;
        const record: HybridTradeRecord = {
            seq: ++seq,
            symbol: signal.symbol,
            marketName: marketNames.get(signal.symbol) ?? signal.symbol,
            kind: signal.kind,
            contractType,
            barrier,
            stake,
            pattern: signal.kind === 'differs' ? signal.pattern : undefined,
            streakLength: signal.kind === 'recovery' ? signal.streakLength : undefined,
            profit: null,
            outcome: 'PENDING',
        };
        recentRecords.push(record);
        phase = signal.kind === 'differs' ? 'DIFFERS_OPEN' : 'RECOVERY_OPEN';
        purchaseInFlight = true;
        callbacks.setPurchaseInFlight(true);
        lastReason = `Purchasing ${contractType} ${barrier} on ${signal.symbol} (stake ${stake})`;
        emit(true);

        // Purchase retry burst (the lab's established shape).
        let result: DigitContractPurchaseResult | null = null;
        let lastError = '';
        for (let attempt = 1; attempt <= PURCHASE_MAX_ATTEMPTS; attempt += 1) {
            if (!canRun()) break;
            // The request leaves IMMEDIATELY — no artificial pacing between
            // the confirmed signal and the broker call (latency spec §2).
            markHybridPurchaseRequest(latencyTrace);
            result = await engine.purchase(
                {
                    symbol: signal.symbol,
                    currency: engine.getCurrency(),
                    stake,
                    contractType,
                    barrier,
                    duration: Math.max(1, Math.round(config.purchaseDuration || 1)),
                    durationUnit: config.durationUnit || 't',
                },
                purchaseControl()
            );
            if (result && !result.error) break;
            lastError = result?.error || 'No purchase response';
            if (isDefinitiveHybridPurchaseError(lastError)) break;
            if (attempt < PURCHASE_MAX_ATTEMPTS) {
                const proceed = await engine.waitForRetry(600 * attempt, purchaseControl());
                if (!proceed || !canRun()) break;
            }
        }

        purchaseInFlight = false;
        callbacks.setPurchaseInFlight(false);

        if (!result || result.error) {
            // The order never became a contract — no settlement, no
            // transition. Record the failure honestly and resume
            // scanning (or stop on definitive errors).
            record.outcome = 'PENDING';
            record.profit = null;
            currentContract = null;
            currentStake = null;
            callbacks.reportError(`Hybrid Automation purchase failed on ${signal.symbol}: ${lastError}`);
            if (isDefinitiveHybridPurchaseError(lastError)) {
                callbacks.requestStop(`Purchase rejected: ${lastError}`);
                stopRequested = true;
            }
            phase = phase === 'DIFFERS_OPEN' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
            emit(true);
            return;
        }

        // Contract accepted — one live execution; park until settled.
        markHybridPurchaseAccepted(latencyTrace);
        waitingForSettlement = true;
        callbacks.markOpenContract(true);
        const duration = Math.max(1, Math.round(config.purchaseDuration || 1));
        callbacks.setActiveContract(
            engine.computeExpiry(Date.now(), duration, config.durationUnit || 't'),
            (config.durationUnit || 't') === 't',
            duration
        );
        callbacks.journalPurchase({
            longcode: `${contractType} ${barrier} — Hybrid Automation`,
            transaction_id: result.transaction_ids?.buy ?? result.contract_id,
        });
        callbacks.publishLiveContract({
            ...result,
            symbol: signal.symbol,
            contract_type: contractType,
            barrier,
            stake,
        } as unknown as Record<string, unknown>);
        emit(true);

        await new Promise<void>(resolve => {
            let settled = false;
            const finish = (): void => {
                if (settled) return;
                settled = true;
                try {
                    settlementUnsubscribe?.();
                } catch {
                    /* best-effort */
                }
                settlementUnsubscribe = null;
                resolve();
            };
            // The standard Over/Under tool's settlement tuning: the
            // speed-adaptive lab poll interval for tick contracts (5000 ms
            // fallback for time-based), refreshOnExpiry so a missed final
            // push is recovered at expiry, and the expiry-anchor backstop.
            // Settlement resolution itself stays EXCLUSIVELY on real
            // broker data (push or poll) — never timers or tick counts.
            const durationUnit = config.durationUnit || 't';
            const settlementPollMs =
                durationUnit === 't' ? getSettlementPollInterval(config.tickSpeed) : TIME_CONTRACT_SETTLEMENT_POLL_MS;
            const expectedSettleEpoch = engine.computeExpiry(result.buy_time ?? Date.now(), duration, durationUnit);
            const subscription = engine.subscribeSettlement(
                result.contract_id,
                (profit, settledContract) => {
                    const settledNotificationAt = Date.now();
                    finalizeSettlement(record, result, profit, settledContract);
                    markHybridSettlementProcessed(latencyTrace, settledNotificationAt);
                    finish();
                },
                settlementPollMs,
                contract => callbacks.publishLiveContract(contract),
                expectedSettleEpoch,
                {
                    // The standard Over/Under contract's tuning: settle at
                    // the broker's authoritative is_expired push (finite
                    // profit already final for digit contracts) instead of
                    // waiting one more poll cycle for the sale ledger.
                    // Exactly-once stays guaranteed by the engine's
                    // settled-once guard; refreshOnExpiry still reconciles.
                    completeOnExpiry: true,
                    refreshOnExpiry: true,
                    traceTiming: engine.traceSettlementTiming === true,
                }
            );
            markHybridSettlementSubscribed(latencyTrace);
            settlementUnsubscribe = subscription?.unsubscribe ?? null;
        });

        waitingForSettlement = false;
        callbacks.markOpenContract(false);
        callbacks.setActiveContract(null, false);
        currentContract = null;
        currentStake = null;
        currentMarketSymbol = null;
        emit(true);
    };

    const finalizeSettlement = (
        record: HybridTradeRecord,
        result: DigitContractPurchaseResult,
        profit: number,
        settledContract: Record<string, unknown> | null
    ): void => {
        const config = engine.getConfig();
        const outcome: 'WIN' | 'LOSS' = profit > 0 ? 'WIN' : profit < 0 ? 'LOSS' : 'LOSS';
        record.profit = profit;
        record.outcome = outcome;
        lastResult = { outcome, profit, symbol: record.symbol };
        // The rotation invariant commits from the ACTUAL settled trade.
        lastSettledMarket = record.symbol;
        // Shared money management — the SAME engine every tool uses.
        const processed = engine.processResult(profit, config, engine.getSession(), engine.getBalance());
        engine.commitSession(processed.session);
        callbacks.publishSettledContract({
            ...(settledContract ?? {}),
            contract_id: result.contract_id,
            symbol: record.symbol,
            contract_type: record.contractType,
            barrier: record.barrier,
            stake: record.stake,
            profit,
            is_sold: true,
        } as unknown as Record<string, unknown>);
        callbacks.journalResult(profit);
        callbacks.playSettlementSound(profit);
        // Exactly ONE transition per confirmed settlement (blueprint §7),
        // extended with the recovery-cycle decision (recovery spec §2/§3):
        // a confirmed Differs loss STARTS a cycle with the mode + attempt
        // limit FROZEN at initialization (settings changes apply from the
        // NEXT cycle); each authoritative recovery settlement is recorded
        // (rejected purchases and unpurchased signals never reach this
        // path) and the decision — attempt count for Manual, cumulative
        // cycle P/L for Full — decides the phase. Money management /
        // TP-SL / stop handling below still run AFTER the decision and
        // can stop the run at any point.
        if (record.kind === 'differs' && outcome === 'LOSS') {
            recoveryCycle = createHybridRecoveryCycle(
                normalizeHybridRecoveryMode(config.hybridRecoveryMode),
                clampHybridRecoveryAttempts(config.hybridRecoveryAttempts),
                profit
            );
        }
        if (record.kind === 'recovery' && recoveryCycle) {
            recoveryCycle = recordHybridRecoverySettlement(recoveryCycle, profit);
        }
        let nextPhase = transitionHybrid(record.kind, outcome);
        let recoveryNote = '';
        if (record.kind === 'recovery' && recoveryCycle) {
            const decision = hybridRecoveryDecision(
                recoveryCycle.mode,
                recoveryCycle.attemptsCompleted,
                recoveryCycle.attemptsTotal,
                recoveryCycle.cycleNetPl
            );
            nextPhase = decision === 'return_to_differs' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
            recoveryNote =
                recoveryCycle.mode === 'manual'
                    ? ` — recovery ${recoveryCycle.attemptsCompleted}/${recoveryCycle.attemptsTotal} (Manual)`
                    : ` — full recovery net ${recoveryCycle.cycleNetPl < 0 ? '-' : '+'}$${Math.abs(
                          recoveryCycle.cycleNetPl
                      ).toFixed(2)} (target $0.00+)`;
            if (decision === 'return_to_differs') recoveryCycle = null;
        } else if (record.kind === 'differs' && outcome === 'LOSS' && recoveryCycle) {
            recoveryNote =
                recoveryCycle.mode === 'manual'
                    ? ` — Manual recovery x${recoveryCycle.attemptsTotal}`
                    : ` — Full recovery from -$${Math.abs(recoveryCycle.triggerPl).toFixed(2)}`;
        }
        if (record.kind === 'differs' && outcome === 'WIN') recoveryCycle = null;
        phase = nextPhase;
        lastReason = `${record.contractType} ${record.barrier} on ${record.symbol} settled ${outcome} (${profit}) — ${
            phase === 'SCANNING_DIFFERS' ? 'returning to Differs scanning' : 'recovery continues on a different market'
        }${recoveryNote}`;
        if (processed.shouldStop) {
            callbacks.requestStop(processed.stopReason ?? 'Risk limit reached');
            stopRequested = true;
        }
        emit(true);
    };

    // ── Main loop ──
    const runLoop = async (): Promise<void> => {
        while (canRun()) {
            // 1. Risk limits immediately before EVERY purchase decision.
            const stops = engine.evaluateStops(engine.getConfig(), engine.getSession());
            if (stops.shouldStop) {
                callbacks.requestStop(stops.stopReason ?? 'Risk limit reached');
                stopRequested = true;
                break;
            }
            // 2. Keep feeds aligned with the current eligible selection.
            const eligible = engine.getEligibleMarkets();
            for (const market of eligible) {
                marketNames.set(market.symbol, market.displayName);
                subscribeMarketFeed(market.symbol);
                // Pre-warm the contract-support cache PROACTIVELY (latency
                // spec §2): by the time a signal reaches the purchase
                // decision the lookup is a cache hit — the buy submits
                // without a network wait. A cached pass costs a Map read;
                // the TTL bounds re-validation.
                void supportsContract(market.symbol, PREWARM_CONTRACT_TYPES);
            }
            for (const symbol of [...unsubscribes.keys()]) {
                if (!eligible.some(market => market.symbol === symbol)) closeMarketFeed(symbol);
            }
            // 3. One live execution at a time — while a contract is
            //    open (DIFFERS_OPEN/RECOVERY_OPEN) the loop waits.
            if (waitingForSettlement || purchaseInFlight) {
                await new Promise<void>(resolve => {
                    const timer = setTimeout(finishWait, SCAN_IDLE_WAIT_MS);
                    function finishWait() {
                        clearTimeout(timer);
                        if (wakeScan === finishWait) wakeScan = undefined;
                        resolve();
                    }
                    wakeScan = finishWait;
                });
                continue;
            }
            // 4. Select the strongest rotation-eligible candidate.
            phase =
                phase === 'RECOVERY_OPEN' ? 'SCANNING_RECOVERY' : phase === 'DIFFERS_OPEN' ? 'SCANNING_DIFFERS' : phase;
            if (phase !== 'SCANNING_DIFFERS' && phase !== 'SCANNING_RECOVERY') phase = 'SCANNING_DIFFERS';
            const candidate = await selectCandidate();
            if (!canRun()) break;
            if (!candidate) {
                const waiting =
                    eligible.length <= 1 && lastSettledMarket
                        ? 'Waiting for another eligible market (rotation requires a different market).'
                        : 'No qualified breakout yet — monitoring all enabled markets.';
                if (lastReason !== waiting) {
                    lastReason = waiting;
                    emit();
                }
                await new Promise<void>(resolve => {
                    const timer = setTimeout(finishWait, SCAN_IDLE_WAIT_MS);
                    function finishWait() {
                        clearTimeout(timer);
                        if (wakeScan === finishWait) wakeScan = undefined;
                        resolve();
                    }
                    wakeScan = finishWait;
                });
                continue;
            }
            // 5. Execute — purchase, settlement, transition (in-method).
            await executeCandidate(candidate);
        }
        phase = stopRequested || !engine.isRunActive() ? 'STOPPED' : phase;
        emit(true);
    };

    // ── Public controls ──
    const start = (): void => {
        if (destroyed || active) return;
        active = true;
        stopRequested = false;
        recoveryCycle = null;
        phase = 'SCANNING_DIFFERS';
        lastReason = 'Scanning Differs — monitoring enabled markets for a qualified breakout.';
        emit(true);
        void runLoop();
    };

    const stop = (): void => {
        if (!active) return;
        stopRequested = true;
        wakeScan?.();
        // Broker capabilities are re-validated when the next run starts —
        // a restarted session must not inherit a stale support cache.
        contractSupport.clear();
        // An open contract still settles through its subscription; the
        // settlement callback records it before the loop exits.
    };

    const destroy = (): void => {
        if (destroyed) return;
        destroyed = true;
        stopRequested = true;
        active = false;
        try {
            settlementUnsubscribe?.();
        } catch {
            /* best-effort */
        }
        settlementUnsubscribe = null;
        closeAllFeeds();
        trackers.clear();
        queuedSignals.clear();
        wakeScan = undefined;
    };

    return {
        id,
        start,
        stop,
        destroy,
        getSnapshot: (): HybridControllerSnapshot => {
            // A fresh, always-current snapshot for polling callers.
            return {
                running: active && !stopRequested && !destroyed,
                phase,
                runState: hybridRunStateLabel(phase),
                marketSymbol: currentMarketSymbol,
                marketName: currentMarketSymbol ? (marketNames.get(currentMarketSymbol) ?? currentMarketSymbol) : null,
                contractType: currentContract?.contractType ?? null,
                barrier: currentContract?.barrier ?? null,
                stake: currentStake,
                waitingForSettlement,
                purchaseInFlight,
                lastResult,
                recent: recentRecords.slice(-12),
                eligibleCount: engine.getEligibleMarkets().length,
                excludedMarket: lastSettledMarket,
                reason: lastReason,
                lastDigit: lastDigitValue,
                recovery: recoveryCycle
                    ? {
                          mode: recoveryCycle.mode,
                          attemptsCompleted: recoveryCycle.attemptsCompleted,
                          attemptsTotal: recoveryCycle.attemptsTotal,
                          cycleNetPl: recoveryCycle.cycleNetPl,
                      }
                    : null,
            };
        },
    };
};

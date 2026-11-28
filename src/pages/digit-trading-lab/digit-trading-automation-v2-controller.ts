// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — DIGIT TRADING AUTOMATION V2 CONTROLLER (spec §8–§9)
//
// Deps-injected execution coordinator in the EXACT architecture the
// Hybrid Automation / Signal Seeker controllers established: all broker
// I/O, money management, risk stops, journal and settlement transport
// arrive through deps/callbacks (no direct store or DOM access), so the
// coordinator is fully testable against fakes while running on the REAL
// shared engine in production.
//
// Guarantees enforced here (V2 spec §4/§8/§9):
//   • ONE live execution at a time — the loop parks until the open
//     contract settles; the purchase carries an atomic in-flight guard.
//   • ROTATION INVARIANT: every executed trade lands on a DIFFERENT
//     market than the immediately previous EXECUTED trade, across every
//     phase and repeat mode; signals on the excluded market are dropped,
//     never forced (spec §8.1).
//   • The EDITABLE SEQUENCE drives execution: a signal only ever executes
//     on an EXISTING row of its kind (sequence priority order) — a
//     removed row can never execute, an added row participates.
//   • Every purchase is signal-qualified: a real captured-snapshot
//     breakout consumed exactly once (tick-id dedupe; seeds never fire).
//   • Stage transitions happen ONLY after confirmed settlement, exactly
//     once per settlement; errors/refunds/break-evens are never losses.
//   • Money management + TP/SL/trade-limit ride the shared engine
//     (calculateNextStake / processTradeResult / evaluateSessionRiskStops)
//     — ONE update per confirmed settlement, across markets and phases.
// ═══════════════════════════════════════════════════════════════════════

import {
    clampDtv2RecoveryAttempts,
    createDtv2MarketTracker,
    createDtv2RecoveryCycle,
    describeDtv2SequenceEntry,
    type Dtv2Candidate,
    dtv2CandidateFor,
    type Dtv2Detection,
    dtv2DetectionProblems,
    type Dtv2EnabledPatterns,
    type Dtv2Outcome,
    type Dtv2Phase,
    type Dtv2RecoveryCycle,
    dtv2RecoveryDecision,
    type Dtv2RecoveryPolicy,
    dtv2RunStateLabel,
    type Dtv2SequenceEntry,
    type Dtv2Signal,
    normalizeDtv2Detection,
    normalizeDtv2EnabledPatterns,
    normalizeDtv2RecoveryPolicy,
    normalizeDtv2Sequence,
    observeDtv2Tick,
    rankDtv2Candidates,
    recordDtv2RecoverySettlement,
    resetDtv2MarketTracker,
    setDtv2TrackerDetection,
    transitionDtv2,
    validateDtv2Sequence,
} from './digit-trading-automation-v2-engine';
import type {
    ContractTypeConfig,
    DigitContractPurchaseResult,
    DurationUnit,
    SessionState,
    TickSpeed,
} from './digit-trading-engine';
import { getSettlementPollInterval } from './digit-trading-engine';

// ───────────── Types ─────────────

export type Dtv2ContractType = 'DIGITDIFF' | 'DIGITOVER' | 'DIGITUNDER';

export interface Dtv2PurchaseParams {
    symbol: string;
    currency: string;
    stake: number;
    contractType: Dtv2ContractType;
    barrier: number;
    duration: number;
    durationUnit: DurationUnit;
}

export interface Dtv2PurchaseControl {
    shouldContinue?: () => boolean;
    signal?: AbortSignal;
    /** The standard tool's pre-warmed hot-proposal mechanism (reused
     * unchanged — spec §9: reuse the proven production path). */
    useHotProposal?: boolean;
}

/** One live per-market feed event the lab scanner exposes (ONE
 * subscription per market, shared with the monitor). */
export type Dtv2MarketEvent =
    | { type: 'seed'; digits: number[]; observedAt: number }
    | { type: 'tick'; digit: number; tickId: number; observedAt: number }
    | { type: 'stale' }
    | { type: 'unavailable' };

export interface Dtv2EngineDeps {
    /** The shared lab run generation (runContextRef) this run belongs to. */
    generation: number;
    /** The shared lab run AbortController's signal — the application's
     * authoritative cancellation mechanism (drawer Stop, global Stop,
     * overrides all abort it). A settled abort can never be un-aborted. */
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
    subscribeMarket(symbol: string, count: number, onEvent: (event: Dtv2MarketEvent) => void): () => void;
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
    /** The shared lab purchase gate (speed/settlement policy). */
    isPurchaseBlocked(isInFlight: boolean, speed: TickSpeed, isWaitingForSettlement: boolean): boolean;
    purchase(params: Dtv2PurchaseParams, control: Dtv2PurchaseControl): Promise<DigitContractPurchaseResult | null>;
    waitForRetry(ms: number, control: Dtv2PurchaseControl): Promise<boolean>;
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
    traceSettlementTiming?: boolean;
}

export interface Dtv2TradeRecord {
    seq: number;
    symbol: string;
    marketName: string;
    kind: 'differs' | 'recovery';
    contractType: Dtv2ContractType;
    barrier: number;
    stake: number;
    rowLabel: string;
    pattern?: string;
    patterns?: string[];
    streakLength?: number;
    profit: number | null;
    outcome: 'WIN' | 'LOSS' | 'PENDING';
}

export interface Dtv2ControllerSnapshot {
    running: boolean;
    phase: Dtv2Phase;
    runState: string;
    marketSymbol: string | null;
    marketName: string | null;
    contractType: Dtv2ContractType | null;
    barrier: number | null;
    stake: number | null;
    rowLabel: string | null;
    waitingForSettlement: boolean;
    purchaseInFlight: boolean;
    lastResult: { outcome: 'WIN' | 'LOSS'; profit: number; symbol: string } | null;
    recent: Dtv2TradeRecord[];
    eligibleCount: number;
    /** The market that MUST NOT repeat on the next executed trade. */
    excludedMarket: string | null;
    reason: string | null;
    lastDigit: number | null;
    /** Evidence of the most recent consumed signal (journal/monitor aid). */
    lastSignal: string | null;
    /** The active recovery cycle (null outside recovery). */
    recovery: {
        policy: Dtv2RecoveryPolicy;
        attemptsCompleted: number;
        attemptsTotal: number;
        cycleNetPl: number;
    } | null;
}

export interface Dtv2Callbacks {
    setPurchaseInFlight(inFlight: boolean): void;
    markOpenContract(open: boolean): void;
    setActiveContract(expiryEpoch: number | null, isTicks: boolean, tickCount?: number): void;
    publishLiveContract(contract: Record<string, unknown>): void;
    publishSettledContract(contract: Record<string, unknown>): void;
    journalPurchase(payload: { longcode: string; transaction_id: string | number | undefined }): void;
    journalResult(profit: number): void;
    /** BOT_START journal entry (the shared 'Automation started' format). */
    journalStart(details: string): void;
    /** BOT_STOP journal entry (the shared 'Automation stopped' format). */
    journalStop(details: string): void;
    /** BOT_STATUS journal entry — recovery transitions, risk stops,
     * rejections and other lifecycle statuses. */
    journalStatus(message: string): void;
    playSettlementSound(profit: number): void;
    reportError(message: string): void;
    notify(message: string, replaceKey?: string): void;
    requestStop(reason: string): void;
    onSnapshot(snapshot: Dtv2ControllerSnapshot): void;
}

export interface Dtv2Controller {
    id: string;
    start(): void;
    stop(): void;
    destroy(): void;
    getSnapshot(): Dtv2ControllerSnapshot;
}

// ───────────── Constants ─────────────

const PURCHASE_MAX_ATTEMPTS = 5;
const SCAN_IDLE_WAIT_MS = 250;
/** Settlement transport tuning mirrors the standard Over/Under tool:
 * speed-adaptive poll for tick contracts, 5 s fallback for time-based. */
const TIME_CONTRACT_SETTLEMENT_POLL_MS = 5_000;
const CONTRACT_SUPPORT_TTL_MS = 120_000;
const PREWARM_CONTRACT_TYPES: Dtv2ContractType[] = ['DIGITDIFF', 'DIGITOVER', 'DIGITUNDER'];
/** Definitive purchase errors — never retried, never a paused condition
 * (the lab's established list). The run STOPS with a clear reason. */
const isDefinitiveDtv2PurchaseError = (message: string): boolean =>
    message.includes('InputValidationFailed') ||
    message.includes('InvalidContractProposal') ||
    message.includes('Insufficient funds') ||
    message.includes('MinMax') ||
    message.includes('Authorization required');

let controllerSequence = 0;

/** Human duration suffix for journal longcodes ('2 tick(s)', '30 s'). */
const durationUnitForLabel = (unit: DurationUnit | undefined): string => {
    if (!unit || unit === 't') return ' tick(s)';
    return ` ${unit}`;
};

/** The V2-relevant slice of the live ContractTypeConfig, normalized. */
export const readDtv2Config = (
    config: ContractTypeConfig
): {
    sequence: Dtv2SequenceEntry[];
    patterns: Dtv2EnabledPatterns;
    over: Dtv2Detection;
    under: Dtv2Detection;
    policy: Dtv2RecoveryPolicy;
    attempts: number;
} => ({
    sequence: normalizeDtv2Sequence(config.dtv2Sequence),
    patterns: normalizeDtv2EnabledPatterns(config.dtv2Patterns),
    over: normalizeDtv2Detection(config.dtv2OverDetection, 'over'),
    under: normalizeDtv2Detection(config.dtv2UnderDetection, 'under'),
    policy: normalizeDtv2RecoveryPolicy(config.dtv2RecoveryPolicy),
    attempts: clampDtv2RecoveryAttempts(config.dtv2RecoveryAttempts),
});

// ───────────── Controller factory ─────────────

export const createDtv2AutomationController = (engine: Dtv2EngineDeps, callbacks: Dtv2Callbacks): Dtv2Controller => {
    const id = `dtv2-${++controllerSequence}-${Date.now()}`;

    let destroyed = false;
    let active = false;
    let stopRequested = false;
    let phase: Dtv2Phase = 'STOPPED';
    let purchaseInFlight = false;
    let waitingForSettlement = false;
    /** ROTATION INVARIANT reference — the market of the last EXECUTED
     * (bought AND settled) trade; committed from the actual settlement. */
    let lastSettledMarket: string | null = null;
    let seq = 0;
    let lastEmittedSnapshot = '';
    let currentMarketSymbol: string | null = null;
    let currentContract: { contractType: Dtv2ContractType; barrier: number; rowLabel: string } | null = null;
    let currentStake: number | null = null;
    /** Sequence pointer among DIFFERS rows: the entry the next Differs
     * trade prefers (advance-on-win, V1 wrap semantics preserved). */
    let differsRowIndex = 0;
    /** Where the Differs phase resumes after the recovery policy completes:
     * the differs row AFTER the originally losing one (stable id + index). */
    let resumeDiffersEntryId: string | null = null;
    let resumeDiffersFallbackIndex = 0;
    /** The active recovery cycle — created ONLY by a confirmed Differs
     * loss, updated ONLY by authoritative recovery settlements. */
    let recoveryCycle: Dtv2RecoveryCycle | null = null;

    const trackers = new Map<string, ReturnType<typeof createDtv2MarketTracker>>();
    const marketNames = new Map<string, string>();
    const unsubscribes = new Map<string, () => void>();
    const contractSupport = new Map<string, { at: number; types: string[] }>();
    const recentRecords: Dtv2TradeRecord[] = [];
    let lastResult: Dtv2ControllerSnapshot['lastResult'] = null;
    let lastReason: string | null = null;
    let lastSignalEvidence: string | null = null;
    let lastDigitValue: number | null = null;
    let wakeScan: (() => void) | undefined;
    let settlementUnsubscribe: (() => void) | null = null;

    // Authoritative execution gate. EVERY layer checks it immediately
    // before any purchase submission: the loop condition, the candidate
    // selection, the per-attempt retry guard, and the purchase control's
    // shouldContinue (the shared purchase path consults it as well). The
    // shared run AbortController's signal is part of the gate — the
    // application's drawer Stop, global Stop and every trading override
    // cancel runs through it, and an aborted signal never un-aborts.
    const canRun = (): boolean =>
        !destroyed && !stopRequested && active && !engine.signal.aborted && engine.isRunActive();

    const trackerFor = (symbol: string): ReturnType<typeof createDtv2MarketTracker> => {
        let tracker = trackers.get(symbol);
        if (!tracker) {
            const config = readDtv2Config(engine.getConfig());
            tracker = createDtv2MarketTracker(
                symbol,
                engine.getTickWindow(),
                config.patterns,
                config.over,
                config.under
            );
            trackers.set(symbol, tracker);
        }
        return tracker;
    };

    /** Adopt the CURRENTLY configured detection/patterns before observing
     * a tick (no-op when unchanged) — a settings change retunes detection
     * with no reset and no stale signal (the existing retune convention). */
    const retuned = (
        tracker: ReturnType<typeof createDtv2MarketTracker>
    ): ReturnType<typeof createDtv2MarketTracker> => {
        const config = readDtv2Config(engine.getConfig());
        return setDtv2TrackerDetection(tracker, config.patterns, config.over, config.under);
    };

    const emit = (force = false): void => {
        const current = trackers.get(currentMarketSymbol ?? '');
        const snapshot: Dtv2ControllerSnapshot = {
            running: active && !stopRequested && !destroyed,
            phase,
            runState: dtv2RunStateLabel(phase),
            marketSymbol: currentMarketSymbol,
            marketName: currentMarketSymbol ? (marketNames.get(currentMarketSymbol) ?? currentMarketSymbol) : null,
            contractType: currentContract?.contractType ?? null,
            barrier: currentContract?.barrier ?? null,
            stake: currentStake,
            rowLabel: currentContract?.rowLabel ?? null,
            waitingForSettlement,
            purchaseInFlight,
            lastResult,
            recent: recentRecords.slice(-12),
            eligibleCount: engine.getEligibleMarkets().length,
            excludedMarket: lastSettledMarket,
            reason: lastReason,
            lastDigit: current?.lastDigit ?? lastDigitValue,
            lastSignal: lastSignalEvidence,
            recovery: recoveryCycle
                ? {
                      policy: recoveryCycle.policy,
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
            r: snapshot.rowLabel,
            st: snapshot.stake,
            w: snapshot.waitingForSettlement,
            i: snapshot.purchaseInFlight,
            lr: snapshot.lastResult,
            reason: snapshot.reason,
            e: snapshot.eligibleCount,
            x: snapshot.excludedMarket,
            d: snapshot.lastDigit,
            sig: snapshot.lastSignal,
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
                // replay — spec §6.1: seeds use negative cursor ids the
                // controller never consumes).
                let next = resetDtv2MarketTracker(tracker, count);
                let tickCursor = -event.digits.length;
                for (const digit of event.digits) {
                    next = observeDtv2Tick(next, digit, tickCursor, event.observedAt).tracker;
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
                const { tracker: next, signals } = observeDtv2Tick(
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

    // ── Signal intake (one-shot, per market AND side) ──
    // A newer breakout of the same kind on the same market supersedes the
    // older one. While a contract is OPEN the coordinator is busy — new
    // signals EXPIRE (never a stale replay after settlement, spec §9).
    const queuedSignals = new Map<string, { signal: Dtv2Signal; queuedAt: number }>();
    /** Exactly-once settlement ledger (the DTA convention) — a settlement
     * callback for an already-recorded contract is dropped. */
    const settledContractIds = new Set<string>();
    const queueSignal = (signal: Dtv2Signal): void => {
        if (waitingForSettlement || purchaseInFlight) return;
        // Seeds never reach this path; negative ids are history cursors.
        if (signal.tickId < 0) return;
        const key = `${signal.symbol}:${signal.kind === 'differs' ? 'differs' : signal.side}`;
        const existing = queuedSignals.get(key);
        if (existing && existing.signal.tickId >= signal.tickId) return;
        queuedSignals.set(key, { signal, queuedAt: Date.now() });
        lastSignalEvidence = describeSignal(signal);
        lastReason = `Signal on ${signal.symbol}: ${lastSignalEvidence}`;
        emit();
    };

    const describeSignal = (signal: Dtv2Signal): string => {
        if (signal.kind === 'differs') {
            const all = signal.patterns.length > 1 ? ` (${signal.patterns.join('+')})` : '';
            return `Pattern ${signal.pattern}${all} breakout from least digit ${signal.leastDigit}`;
        }
        return `${signal.side === 'over' ? 'Over' : 'Under'} streak ${signal.streakLength}× breakout`;
    };

    // ── Sequence-driven row resolution ──

    /** The differs row the CURRENT pointer prefers, or the first differs
     * row when the pointer is stale (edit mid-run). */
    const currentDiffersRow = (sequence: Dtv2SequenceEntry[]): Dtv2SequenceEntry | null => {
        const differsRows = sequence.filter(entry => entry.kind === 'differs');
        if (!differsRows.length) return null;
        const clamped = Math.min(differsRows.length - 1, Math.max(0, Math.round(differsRowIndex)));
        return differsRows[clamped] ?? differsRows[0];
    };

    /** The FIRST row of the given recovery kind (sequence priority). */
    const firstRecoveryRow = (sequence: Dtv2SequenceEntry[], side: 'over' | 'under'): Dtv2SequenceEntry | null =>
        sequence.find(entry => entry.kind === side) ?? null;

    const rowIndexInSequence = (sequence: Dtv2SequenceEntry[], entryId: string): number => {
        const index = sequence.findIndex(entry => entry.id === entryId);
        return index >= 0 ? index : Number.MAX_SAFE_INTEGER;
    };

    /** Advance the differs pointer PAST the executed row (wrap among
     * differs rows — the V1 advance-on-win semantics inside the phase). */
    const advanceDiffersPointer = (sequence: Dtv2SequenceEntry[], executedEntryId: string | null): void => {
        const differsRows = sequence.filter(entry => entry.kind === 'differs');
        if (!differsRows.length) {
            differsRowIndex = 0;
            return;
        }
        const executedDiffersIndex = executedEntryId
            ? differsRows.findIndex(entry => entry.id === executedEntryId)
            : -1;
        differsRowIndex =
            executedDiffersIndex >= 0
                ? (executedDiffersIndex + 1) % differsRows.length
                : Math.min(differsRowIndex, differsRows.length - 1);
    };

    // ── Candidate selection ──

    const supportsContract = async (symbol: string, needed: Dtv2ContractType[]): Promise<boolean> => {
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

    const selectCandidate = async (): Promise<Dtv2Candidate | null> => {
        const eligible = engine.getEligibleMarkets();
        for (const market of eligible) marketNames.set(market.symbol, market.displayName);
        const config = readDtv2Config(engine.getConfig());
        const sequence = config.sequence;
        const candidates: Dtv2Candidate[] = [];
        for (const [key, entry] of [...queuedSignals]) {
            const signal = entry.signal;
            const symbol = signal.symbol;
            // Signals that cannot be acted on RIGHT NOW expire — the
            // rotation invariant (spec §8.1), the live eligibility, the
            // phase and the EDITED SEQUENCE decide together; a skipped
            // signal is never re-played later.
            if (lastSettledMarket && symbol === lastSettledMarket) {
                queuedSignals.delete(key);
                continue;
            }
            if (!eligible.some(market => market.symbol === symbol)) {
                queuedSignals.delete(key);
                continue;
            }
            if (phase === 'SCANNING_DIFFERS' && signal.kind !== 'differs') continue;
            if (phase === 'SCANNING_RECOVERY' && signal.kind !== 'recovery') continue;
            // The EDITABLE SEQUENCE gates execution: the signal must map
            // onto an EXISTING row (removed rows never execute, spec §4.2).
            let row: Dtv2SequenceEntry | null = null;
            let contractType: Dtv2ContractType = 'DIGITDIFF';
            if (signal.kind === 'differs') {
                row = currentDiffersRow(sequence);
                contractType = 'DIGITDIFF';
            } else if (signal.side === 'over') {
                row = firstRecoveryRow(sequence, 'over');
                contractType = 'DIGITOVER';
            } else {
                row = firstRecoveryRow(sequence, 'under');
                contractType = 'DIGITUNDER';
            }
            if (!row) {
                queuedSignals.delete(key);
                continue;
            }
            if (!(await supportsContract(symbol, [contractType]))) {
                queuedSignals.delete(key);
                continue;
            }
            // A settings change invalidates incompatible pending recovery
            // signals — a signal armed under the OLD minimum streak must
            // not execute under the NEW one (the existing convention).
            if (signal.kind === 'recovery') {
                const detection = signal.side === 'over' ? config.over : config.under;
                if (signal.streakLength < detection.minStreak) {
                    queuedSignals.delete(key);
                    continue;
                }
            }
            candidates.push(dtv2CandidateFor(signal, rowIndexInSequence(sequence, row.id), row.id));
        }
        if (!candidates.length) return null;
        const ranked = rankDtv2Candidates(candidates);
        return ranked[0];
    };

    // ── Purchase + settlement ──
    const purchaseControl = (): Dtv2PurchaseControl => ({
        shouldContinue: () => canRun(),
        signal: engine.signal,
        useHotProposal: true,
    });

    const executeCandidate = async (candidate: Dtv2Candidate): Promise<void> => {
        const signal = candidate.signal;
        const config = engine.getConfig();
        const view = readDtv2Config(config);
        const balance = engine.getBalance();
        const stake = engine.calculateStake(config, engine.getSession(), balance);
        if (!(stake > 0)) {
            callbacks.reportError(
                'Digit Trading Automation V2: the money-management engine returned no stake — run stopped.'
            );
            callbacks.requestStop('No stake available');
            stopRequested = true;
            return;
        }
        const sequence = view.sequence;
        let contractType: Dtv2ContractType = 'DIGITDIFF';
        let barrier = 0;
        let rowLabel = '';
        if (signal.kind === 'differs') {
            contractType = 'DIGITDIFF';
            barrier = signal.leastDigit;
            const row = currentDiffersRow(sequence);
            rowLabel = row ? describeDtv2SequenceEntry(row) : 'Differs';
        } else {
            const row = firstRecoveryRow(sequence, signal.side);
            if (!row || row.barrier === null) {
                // The row disappeared between selection and dispatch — the
                // edited sequence wins; the signal expires (spec §4.2).
                return;
            }
            contractType = signal.side === 'over' ? 'DIGITOVER' : 'DIGITUNDER';
            barrier = row.barrier;
            rowLabel = describeDtv2SequenceEntry(row);
        }
        // Consume the signal exactly once — before the buy leaves. Every
        // OTHER simultaneously-queued signal expires too: the execution
        // moment has passed, and a stale breakout must never replay after
        // this contract settles (spec §9).
        queuedSignals.clear();
        currentMarketSymbol = signal.symbol;
        currentContract = { contractType, barrier, rowLabel };
        currentStake = stake;
        const record: Dtv2TradeRecord = {
            seq: ++seq,
            symbol: signal.symbol,
            marketName: marketNames.get(signal.symbol) ?? signal.symbol,
            kind: signal.kind === 'differs' ? 'differs' : 'recovery',
            contractType,
            barrier,
            stake,
            rowLabel,
            pattern: signal.kind === 'differs' ? signal.pattern : undefined,
            patterns: signal.kind === 'differs' ? signal.patterns : undefined,
            streakLength: signal.kind === 'recovery' ? signal.streakLength : undefined,
            profit: null,
            outcome: 'PENDING',
        };
        recentRecords.push(record);
        // Freeze the entry the sequence advance uses after settlement.
        const executedEntryId = candidate.entryId;
        phase = signal.kind === 'differs' ? 'DIFFERS_OPEN' : 'RECOVERY_OPEN';
        purchaseInFlight = true;
        callbacks.setPurchaseInFlight(true);
        lastReason = `Purchasing ${contractType} ${barrier} on ${signal.symbol} — ${rowLabel} (stake ${stake})`;
        emit(true);

        // Purchase retry burst (the lab's established shape).
        let result: DigitContractPurchaseResult | null = null;
        let lastError = '';
        for (let attempt = 1; attempt <= PURCHASE_MAX_ATTEMPTS; attempt += 1) {
            if (!canRun()) break;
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
            if (isDefinitiveDtv2PurchaseError(lastError)) break;
            if (attempt < PURCHASE_MAX_ATTEMPTS) {
                const proceed = await engine.waitForRetry(600 * attempt, purchaseControl());
                if (!proceed || !canRun()) break;
            }
        }

        purchaseInFlight = false;
        callbacks.setPurchaseInFlight(false);

        if (!result || result.error) {
            // The order never became a contract — no settlement, no
            // transition, no MM update (a rejected order is not a loss).
            record.outcome = 'PENDING';
            record.profit = null;
            currentContract = null;
            currentStake = null;
            currentMarketSymbol = null;
            callbacks.reportError(`Digit Trading Automation V2 purchase failed on ${signal.symbol}: ${lastError}`);
            callbacks.journalStatus(
                `Digit Trading Automation V2 — purchase rejected on ${signal.symbol}: ${lastError}`
            );
            if (isDefinitiveDtv2PurchaseError(lastError)) {
                callbacks.requestStop(`Purchase rejected: ${lastError}`);
                stopRequested = true;
            }
            phase = phase === 'DIFFERS_OPEN' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
            emit(true);
            return;
        }

        // Contract accepted — one live execution; park until settled.
        waitingForSettlement = true;
        callbacks.markOpenContract(true);
        const duration = Math.max(1, Math.round(config.purchaseDuration || 1));
        callbacks.setActiveContract(
            engine.computeExpiry(Date.now(), duration, config.durationUnit || 't'),
            (config.durationUnit || 't') === 't',
            duration
        );
        // Journal PURCHASE convention (the shared format-message contract:
        // a descriptive longcode + the buy transaction id) — the same
        // shape DTA and Hybrid publish.
        callbacks.journalPurchase({
            longcode: `${rowLabel} (${contractType} ${barrier}) on ${signal.symbol} · payout ${result.payout} ${engine.getCurrency()} · ${duration}${durationUnitForLabel(config.durationUnit)}`,
            transaction_id: result.transaction_ids?.buy ?? result.contract_id,
        });
        callbacks.publishLiveContract({
            ...result,
            id: result.contract_id,
            symbol: signal.symbol,
            underlying_symbol: signal.symbol,
            contract_type: contractType,
            shortcode: contractType,
            barrier,
            stake,
            currency: engine.getCurrency(),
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
            // speed-adaptive lab poll interval for tick contracts, the
            // expiry-anchor backstop and the is_expired push completion —
            // the SAME transport every other tool uses (spec §9). The
            // settlement watcher stays alive until the contract settles
            // even after a Stop (the in-flight trade still reports).
            const durationUnit = config.durationUnit || 't';
            const settlementPollMs =
                durationUnit === 't' ? getSettlementPollInterval(config.tickSpeed) : TIME_CONTRACT_SETTLEMENT_POLL_MS;
            const expectedSettleEpoch = engine.computeExpiry(result.buy_time ?? Date.now(), duration, durationUnit);
            const subscription = engine.subscribeSettlement(
                result.contract_id,
                (profit, settledContract) => {
                    finalizeSettlement(record, result, profit, settledContract, executedEntryId);
                    finish();
                },
                settlementPollMs,
                contract => {
                    // Live open-contract updates feed the shared summary
                    // card — only while the run is actually active (the
                    // DTA convention: a stopped run's stale live updates
                    // are not published; the settlement itself still is).
                    if (canRun() && contract) callbacks.publishLiveContract(contract);
                },
                expectedSettleEpoch,
                {
                    completeOnExpiry: true,
                    refreshOnExpiry: true,
                    traceTiming: engine.traceSettlementTiming === true,
                }
            );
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
        record: Dtv2TradeRecord,
        result: DigitContractPurchaseResult,
        profit: number,
        settledContract: Record<string, unknown> | null,
        executedEntryId: string | null
    ): void => {
        // Exactly-once settlement processing (the DTA convention): a
        // duplicate settlement callback for an already-recorded contract
        // is dropped — no duplicated journal entries, MM updates or
        // transaction records can ever result from it.
        if (settledContractIds.has(result.contract_id)) return;
        settledContractIds.add(result.contract_id);
        if (settledContractIds.size > 200) {
            const first = settledContractIds.values().next().value;
            if (first) settledContractIds.delete(first);
        }
        const config = engine.getConfig();
        const view = readDtv2Config(config);
        // Zero-profit outcomes follow the existing settlement policy: a
        // confirmed positive profit is a WIN, everything else a LOSS —
        // refunds/break-evens never activate recovery as fake losses via
        // a separate path (the broker's profit figure is authoritative).
        const outcome: Dtv2Outcome = profit > 0 ? 'WIN' : 'LOSS';
        record.profit = profit;
        record.outcome = outcome;
        lastResult = { outcome, profit, symbol: record.symbol };
        // The rotation invariant commits from the ACTUAL settled trade.
        lastSettledMarket = record.symbol;
        // Shared money management — the SAME engine every tool uses, ONE
        // update per confirmed settlement. Recorded even after a Stop:
        // the trade already ran and its result is real.
        const processed = engine.processResult(profit, config, engine.getSession(), engine.getBalance());
        engine.commitSession(processed.session);
        // The canonical settled record — the SAME shape every tool
        // publishes (id/contract_id/shortcode/underlying_symbol/currency/
        // buy_price/payout/profit + is_sold/is_completed) so the drawer's
        // Summary, Transactions and P/L surfaces recognize it.
        callbacks.publishSettledContract({
            ...(settledContract ?? {}),
            id: result.contract_id,
            contract_id: result.contract_id,
            contract_type: record.contractType,
            shortcode: record.contractType,
            underlying_symbol: record.symbol,
            currency: engine.getCurrency(),
            buy_price: result.buy_price,
            payout: result.payout,
            barrier: record.barrier,
            stake: record.stake,
            profit,
            is_sold: true,
            is_completed: true,
        } as unknown as Record<string, unknown>);
        callbacks.journalResult(profit);
        callbacks.playSettlementSound(profit);
        // Exactly ONE phase transition per confirmed settlement (spec §8).
        const sequence = view.sequence;
        if (record.kind === 'differs') {
            if (outcome === 'WIN') {
                // Advance to the next DIFFERS row (wrap) — the V1 advance
                // semantics; a Differs win NEVER activates recovery.
                advanceDiffersPointer(sequence, executedEntryId);
                recoveryCycle = null;
                callbacks.journalStatus(
                    `Differs won on ${record.symbol} — next Differs row: ${
                        currentDiffersRow(sequence)?.id ? describeRowById(sequence) : 'sequence start'
                    }`
                );
            } else {
                // Confirmed Differs LOSS → recovery phase. With NO
                // recovery row configured the run stops safely with the
                // reason — deleted rows are never resurrected (spec §4.2).
                const hasRecoveryRows = sequence.some(entry => entry.kind === 'over' || entry.kind === 'under');
                if (!hasRecoveryRows) {
                    callbacks.journalStatus('Differs lost — the sequence has no recovery contract; stopping safely.');
                    callbacks.requestStop('No eligible recovery contract in the sequence after the Differs loss.');
                    stopRequested = true;
                    phase = 'STOPPED';
                    emit(true);
                    return;
                }
                if (!recoveryCycle) {
                    // Policy + attempts frozen at cycle initialization.
                    recoveryCycle = createDtv2RecoveryCycle(view.policy, view.attempts, profit);
                    // Resume point AFTER recovery: the DIFFERS row that
                    // follows the losing one (stable id + fallback index).
                    resumeDiffersEntryId = nextDiffersEntryIdAfter(sequence, executedEntryId);
                    resumeDiffersFallbackIndex = Math.min(
                        Math.max(0, differsRowIndex),
                        Math.max(0, sequence.filter(entry => entry.kind === 'differs').length - 1)
                    );
                }
                callbacks.journalStatus(
                    `Differs lost on ${record.symbol} — recovery scanning (policy: ${recoveryCycle.policy})`
                );
            }
        } else if (recoveryCycle) {
            recoveryCycle = recordDtv2RecoverySettlement(recoveryCycle, profit, outcome);
            const decision = dtv2RecoveryDecision(recoveryCycle);
            // The recovery POLICY decides the next phase — a Manual cycle
            // completed by a LOSS also returns to Differs, and a Manual
            // cycle with attempts remaining continues after a WIN.
            phase = decision === 'return_to_differs' ? 'SCANNING_DIFFERS' : 'SCANNING_RECOVERY';
            if (decision === 'return_to_differs') {
                if (outcome === 'WIN') {
                    callbacks.journalStatus(
                        `Recovery won on ${record.symbol} (${recoveryCycle.policy}) — returning to Differs scanning`
                    );
                } else {
                    callbacks.journalStatus(
                        `Recovery policy ${recoveryCycle.policy} completed on ${record.symbol} — returning to Differs scanning`
                    );
                }
                // Resume the Differs pointer at the row AFTER the original
                // losing entry (never an automatic retry of the loser).
                differsRowIndex = differsRowIndexFor(sequence, resumeDiffersEntryId, resumeDiffersFallbackIndex);
                recoveryCycle = null;
            } else {
                callbacks.journalStatus(
                    `Recovery ${outcome === 'WIN' ? 'won' : 'lost'} on ${record.symbol} — continuing recovery (${
                        recoveryCycle.policy
                    }${recoveryCycle.policy === 'manual' ? ` ${recoveryCycle.attemptsCompleted}/${recoveryCycle.attemptsTotal}` : ''})`
                );
            }
        }
        if (record.kind === 'differs') {
            // Differs: WIN → Scanning Differs, LOSS → Scanning Recovery
            // (the §8 transition table; the no-recovery case returned above).
            phase = transitionDtv2('differs', outcome);
        }
        lastReason = `${record.contractType} ${record.barrier} on ${record.symbol} settled ${outcome} (${profit}) — ${
            phase === 'SCANNING_DIFFERS' ? 'returning to Differs scanning' : 'recovery continues on a different market'
        }`;
        if (processed.shouldStop) {
            // Take-profit / stop-loss / trade-limit — journal the override
            // so the shared Journal records WHY the session ended (the
            // risk reason text comes from the shared risk engine).
            callbacks.journalStatus(
                `Digit Trading Automation V2 — ${processed.stopReason ?? 'risk limit reached'}; stopping.`
            );
            callbacks.requestStop(processed.stopReason ?? 'Risk limit reached');
            stopRequested = true;
        }
        emit(true);
    };

    const describeRowById = (sequence: Dtv2SequenceEntry[]): string => {
        const row = currentDiffersRow(sequence);
        return row ? describeDtv2SequenceEntry(row) : 'sequence start';
    };

    /** The stable id of the differs row AFTER `entryId` (wrap). */
    const nextDiffersEntryIdAfter = (sequence: Dtv2SequenceEntry[], entryId: string | null): string | null => {
        const differsRows = sequence.filter(entry => entry.kind === 'differs');
        if (!differsRows.length) return null;
        const index = entryId ? differsRows.findIndex(entry => entry.id === entryId) : -1;
        const nextIndex = index >= 0 ? (index + 1) % differsRows.length : 0;
        return differsRows[nextIndex]?.id ?? null;
    };

    const differsRowIndexFor = (
        sequence: Dtv2SequenceEntry[],
        entryId: string | null,
        fallbackIndex: number
    ): number => {
        const differsRows = sequence.filter(entry => entry.kind === 'differs');
        if (!differsRows.length) return 0;
        const index = entryId ? differsRows.findIndex(entry => entry.id === entryId) : -1;
        if (index >= 0) return index;
        return Math.min(differsRows.length - 1, Math.max(0, Math.round(fallbackIndex)));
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
            // 1b. The shared lab purchase gate (speed/settlement policy).
            if (engine.isPurchaseBlocked(purchaseInFlight, engine.getConfig().tickSpeed, waitingForSettlement)) {
                await idleWait();
                continue;
            }
            // 2. Keep feeds aligned with the current eligible selection.
            const eligible = engine.getEligibleMarkets();
            for (const market of eligible) {
                marketNames.set(market.symbol, market.displayName);
                subscribeMarketFeed(market.symbol);
                // Pre-warm the contract-support cache PROACTIVELY (the
                // signal→purchase path never blocks on a lookup).
                void supportsContract(market.symbol, PREWARM_CONTRACT_TYPES);
            }
            for (const symbol of [...unsubscribes.keys()]) {
                if (!eligible.some(market => market.symbol === symbol)) closeMarketFeed(symbol);
            }
            // 3. One live execution at a time — while a contract is open
            //    the loop waits.
            if (waitingForSettlement || purchaseInFlight) {
                await idleWait();
                continue;
            }
            // 4. Select the strongest rotation-eligible candidate.
            phase =
                phase === 'RECOVERY_OPEN' ? 'SCANNING_RECOVERY' : phase === 'DIFFERS_OPEN' ? 'SCANNING_DIFFERS' : phase;
            if (phase !== 'SCANNING_DIFFERS' && phase !== 'SCANNING_RECOVERY') phase = 'SCANNING_DIFFERS';
            const candidate = await selectCandidate();
            if (!canRun()) break;
            if (!candidate) {
                const eligibleCount = engine.getEligibleMarkets().length;
                const waiting =
                    eligibleCount <= 1 && lastSettledMarket
                        ? 'Waiting for another eligible market — the rotation invariant requires a different market for the next executed trade.'
                        : phase === 'SCANNING_DIFFERS'
                          ? 'No qualified Differs breakout yet — monitoring all enabled markets.'
                          : 'No qualified Over/Under breakout yet — monitoring all enabled markets.';
                if (lastReason !== waiting) {
                    lastReason = waiting;
                    emit();
                }
                await idleWait();
                continue;
            }
            // 5. Execute — purchase, settlement, transition (in-method).
            await executeCandidate(candidate);
        }
        phase = stopRequested || !engine.isRunActive() ? 'STOPPED' : phase;
        emit(true);
    };

    const idleWait = (): Promise<void> =>
        new Promise<void>(resolve => {
            const timer = setTimeout(finishWait, SCAN_IDLE_WAIT_MS);
            function finishWait() {
                clearTimeout(timer);
                if (wakeScan === finishWait) wakeScan = undefined;
                resolve();
            }
            wakeScan = finishWait;
        });

    // ── Public controls ──
    const start = (): void => {
        if (destroyed || active) return; // duplicate-Start protection
        // Configuration validation BEFORE anything starts (spec §4.2):
        // an invalid or unsupported row prevents Start with the exact
        // reason — never a silent substitution or fallback.
        const config = readDtv2Config(engine.getConfig());
        const validation = validateDtv2Sequence(config.sequence);
        const detectionProblems = [
            ...dtv2DetectionProblems('over', config.over, config.sequence),
            ...dtv2DetectionProblems('under', config.under, config.sequence),
        ];
        const problems = [...validation.problems.map(problem => problem.reason), ...detectionProblems];
        if (problems.length) {
            callbacks.reportError(
                `Digit Trading Automation V2 cannot start — ${problems[0]}${
                    problems.length > 1 ? ` (${problems.length - 1} more issue(s) — fix the sequence/rules)` : ''
                }`
            );
            return;
        }
        active = true;
        stopRequested = false;
        recoveryCycle = null;
        resumeDiffersEntryId = null;
        resumeDiffersFallbackIndex = 0;
        differsRowIndex = 0;
        phase = 'SCANNING_DIFFERS';
        lastReason = 'Scanning Differs — monitoring enabled markets for a qualified breakout.';
        // Journal BOT_START: the run is registered in the shared Journal
        // immediately (the drawer's running indicator + message stream),
        // with V2 strategy context in the established details format.
        callbacks.journalStart(
            `Digit Trading Automation V2 · ${engine.getEligibleMarkets().length} market(s) monitored · ${engine.getCurrency()}`
        );
        emit(true);
        void runLoop();
    };

    const stop = (): void => {
        if (!active) return;
        stopRequested = true;
        wakeScan?.();
        contractSupport.clear();
        queuedSignals.clear();
        // Journal BOT_STOP: the session ended — requested through ANY
        // surface (tool card, floating control, drawer Stop, global Stop,
        // Journal Stop or a Bubble Lab stop) and through the shared
        // abort as well (guarded by the still-active flag so stop is
        // journaled exactly once per run).
        const session = engine.getSession();
        callbacks.journalStop(
            `Digit Trading Automation V2 · ${session.totalTrades} trade(s) · P/L ${session.sessionPnl.toFixed(2)} ${engine.getCurrency()}${waitingForSettlement ? ' · open contract still settling' : ''}`
        );
        // An open contract still settles through its subscription; the
        // settlement callback records it before the loop exits. NO
        // settlement callback can restart the run: every post-settlement
        // continuation re-enters the loop, whose condition re-checks the
        // stopped state first.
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

    const buildSnapshot = (): Dtv2ControllerSnapshot => {
        const current = trackers.get(currentMarketSymbol ?? '');
        return {
            running: active && !stopRequested && !destroyed,
            phase,
            runState: dtv2RunStateLabel(phase),
            marketSymbol: currentMarketSymbol,
            marketName: currentMarketSymbol ? (marketNames.get(currentMarketSymbol) ?? currentMarketSymbol) : null,
            contractType: currentContract?.contractType ?? null,
            barrier: currentContract?.barrier ?? null,
            stake: currentStake,
            rowLabel: currentContract?.rowLabel ?? null,
            waitingForSettlement,
            purchaseInFlight,
            lastResult,
            recent: recentRecords.slice(-12),
            eligibleCount: engine.getEligibleMarkets().length,
            excludedMarket: lastSettledMarket,
            reason: lastReason,
            lastDigit: current?.lastDigit ?? lastDigitValue,
            lastSignal: lastSignalEvidence,
            recovery: recoveryCycle
                ? {
                      policy: recoveryCycle.policy,
                      attemptsCompleted: recoveryCycle.attemptsCompleted,
                      attemptsTotal: recoveryCycle.attemptsTotal,
                      cycleNetPl: recoveryCycle.cycleNetPl,
                  }
                : null,
        };
    };

    return {
        id,
        start,
        stop,
        destroy,
        getSnapshot: buildSnapshot,
    };
};

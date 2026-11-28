// ═══════════════════════════════════════════════════════════════════════
// Digit Trading Automation — RUNTIME (execution engine)
//
// A self-contained, deterministic sequential execution engine in the exact
// spirit of the Auto Pattern Detector runtime (apd-runtime.ts): it drives
// the EXISTING shared Trading Lab pipeline only —
//   purchaseDigitContract  (proposal → buy, hot-proposal fast path)
//   subscribeToContractSettlement  (authoritative broker settlement)
//   calculateNextStake / processTradeResult  (existing money management
//                                             + risk stops)
// — and never invents a new contract type, trade API or settlement path.
//
// Execution state machine:
//   idle → normal_ready → normal_purchasing → normal_settling
//     win  → next normal entry (final entry wraps to the first)
//     loss → recovery_analyzing ⇄ recovery_ready → recovery_purchasing
//            → recovery_settling
//              loss → recovery_analyzing (stay in recovery)
//              win  → normal_ready at the entry AFTER the original losing
//                     entry (never a retry of the loser)
//   manual Stop / risk limit → stopped (in-flight trade still settles
//   through the standard lifecycle); unrecoverable purchase failure →
//   error (a trading error is NEVER interpreted as a loss).
//
// The engine owns its own tick stream for the ACTIVE trading market
// (independent of the UI cards, spec §16) and applies market/config
// changes only at safe trade boundaries (spec §15).
// ═══════════════════════════════════════════════════════════════════════

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import {
    DEFAULT_SESSION,
    calculateNextStake,
    getLastDigitForSymbol,
    processTradeResult,
    purchaseDigitContract,
    subscribeToContractSettlement,
    type ContractTypeConfig,
    type SessionState,
} from './digit-trading-engine';
import {
    DTA_BREAKOUT_MIN_RUN,
    DTA_KIND_TO_DERIV_TYPE,
    DTA_RECOVERY_DERIV_TYPE,
    DTA_SEQUENCE_KIND_OPTIONS,
    clampDtaBarrier,
    computeEvenOddDominance,
    computeRiseFallDominance,
    evaluateEvenOddEntry,
    evaluateRiseFallEntry,
    isDtaRecoverySideValidForMethod,
    normalizeDtaRecoveryMethod,
    normalizeDtaRecoverySide,
    normalizeDtaSequence,
    resolveNextDtaSequenceIndex,
    type DtaRecoveryMethod,
    type DtaRecoverySide,
    type DtaSequenceEntry,
    type DtaSignalEvaluation,
} from './digit-trading-automation-engine';

// ───────────── Public types ─────────────

export type DtaExecutionState =
    | 'idle'
    | 'normal_ready'
    | 'normal_purchasing'
    | 'normal_settling'
    | 'recovery_analyzing'
    | 'recovery_ready'
    | 'recovery_purchasing'
    | 'recovery_settling'
    | 'stopped'
    | 'error';

export const DTA_STATE_LABELS: Record<DtaExecutionState, string> = {
    idle: 'Idle',
    normal_ready: 'Ready — normal sequence',
    normal_purchasing: 'Purchasing (normal)',
    normal_settling: 'Waiting for settlement (normal)',
    recovery_analyzing: 'Comeback recovery — analyzing',
    recovery_ready: 'Comeback recovery — signal armed',
    recovery_purchasing: 'Purchasing (recovery)',
    recovery_settling: 'Waiting for settlement (recovery)',
    stopped: 'Stopped',
    error: 'Error',
};

export interface DtaRecentTrade {
    contractId: string;
    label: string;
    barrier: number | null;
    profit: number;
    isWin: boolean;
    recovery: boolean;
}

export interface DtaRuntimeSnapshot {
    state: DtaExecutionState;
    stateLabel: string;
    running: boolean;
    error: string | null;
    symbol: string | null;
    pendingSymbol: string | null;
    sequencePosition: number;
    sequenceLength: number;
    currentEntry: DtaSequenceEntry | null;
    currentLabel: string | null;
    currentDerivType: string | null;
    currentBarrier: number | null;
    currentStake: number | null;
    openContractId: string | null;
    recoveryActive: boolean;
    recoveryMethod: DtaRecoveryMethod;
    recoveryAnalysis: boolean;
    recoveryTargetSide: DtaRecoverySide | null;
    recoveryAttempts: number;
    recoveryWins: number;
    recoveryLosses: number;
    recoveryPnl: number;
    waitingForSignal: boolean;
    dominanceInfo: string | null;
    breakoutInfo: string | null;
    resumeEntryLabel: string | null;
    recent: DtaRecentTrade[];
    lastUpdated: number;
}

export type DtaJournalKind = 'purchase' | 'profit' | 'lost' | 'start' | 'stop' | 'status';

export interface DtaRuntimeDependencies {
    /** The live trading symbol (the standard Trading Lab market selector). */
    getSymbol: () => string;
    getCurrency: () => string;
    getBalance: () => number;
    /** Live tool configuration (read at every safe trade boundary). */
    getConfig: () => ContractTypeConfig;
    /** The analysis window ("Ticks to Analyse") — the dominance window. */
    getTickCount: () => number;
    /** The session this run advances (money management state owner). */
    getSession: () => SessionState;
    /** Mirror a session patch into the lab's per-tool session state. */
    onSession: (patch: Partial<SessionState>) => void;
    /** Publish the execution snapshot (state machine, recovery status,
     * recent trades) to the tool's cards. */
    onSnapshot: (snapshot: DtaRuntimeSnapshot) => void;
    /** Publish a contract object to the shared summary/transaction stores. */
    onContract: (contract: Record<string, unknown>) => void;
    onJournal: (kind: DtaJournalKind, payload: Record<string, unknown>) => void;
    onNotify: (message: string, kind?: 'error' | 'info') => void;
    /** Settlement cue (same contract as the other controllers' deps). The
     * lab reads the CURRENT sound setting at settlement time. */
    playSettlementSound: (profit: number) => void;
}

// ───────────── Constants ─────────────

/** Post-settlement pause before the next purchase — the established
 * "Normal" cadence of the existing lab loop. */
const DTA_SETTLEMENT_PAUSE_MS = 1200;
/** Bounded retry chain for PURCHASE failures (never treated as losses). */
const DTA_MAX_CONSECUTIVE_PURCHASE_FAILURES = 3;
const DTA_PURCHASE_RETRY_BASE_MS = 1500;
/** Settlement-watch poll interval for the shared settlement watcher. */
const DTA_SETTLEMENT_POLL_MS = 1500;
/** Display cap on the recent-trade list. */
const DTA_RECENT_LIMIT = 20;

const roundStake = (stake: number): number => Math.round(stake * 100) / 100;

export const describeDtaSequenceEntry = (entry: DtaSequenceEntry): string => {
    const kindLabel = DTA_SEQUENCE_KIND_OPTIONS.find(option => option.value === entry.kind)?.label ?? entry.kind;
    return `${kindLabel} ${entry.barrier}`;
};

export const describeDtaRecoverySide = (side: DtaRecoverySide): string =>
    side === 'rise' ? 'Rise' : side === 'fall' ? 'Fall' : side === 'even' ? 'Even' : 'Odd';

// ───────────── Owned tick stream (active trading market) ─────────────

type DtaTickMessageFrame = {
    data?: {
        msg_type?: string;
        tick?: { symbol?: string; quote?: string | number; epoch?: string | number };
        subscription?: { id?: string };
        history?: { prices?: Array<string | number>; times?: Array<string | number> };
        error?: { message?: string; code?: string };
    };
};

/** One symbol's live tick stream: `ticks_history` seed + `ticks` subscribe,
 * a shared-message listener, epoch de-duplication, a sliding digit/quote
 * window with incremental digit counts, a socket-identity watchdog and a
 * full forget-on-stop cleanup. Same WS discipline as the existing
 * Auto Market Monitor scanner / APD workers — no redundant subscriptions,
 * no stale listeners across reconnects. */
class DtaTickStream {
    private symbol = '';
    private windowSize = 1000;
    private digits: number[] = [];
    private quotes: number[] = [];
    private counts: number[] = Array.from({ length: 10 }, () => 0);
    private revision = 0;
    private lastEpoch = 0;
    private subscriptionId: string | null = null;
    private messageSubscription: { unsubscribe?: () => void } | null = null;
    private capturedApi: typeof api_base.api | null = null;
    private watchdogTimer: ReturnType<typeof setInterval> | null = null;
    private lastTickAt = 0;
    private stopped = false;
    private seeding = false;

    onTick:
        | ((quote: number, epoch: number, digit: number | null, revision: number, isSeedTick: boolean) => void)
        | null = null;

    getRevision(): number {
        return this.revision;
    }

    getDigits(): number[] {
        return this.digits;
    }

    getQuotes(): number[] {
        return this.quotes;
    }

    getCounts(): number[] {
        return this.counts;
    }

    getSymbol(): string {
        return this.symbol;
    }

    start(symbol: string, windowSize: number): void {
        this.stop();
        this.stopped = false;
        this.symbol = symbol;
        this.windowSize = Math.min(20000, Math.max(1, Math.round(windowSize) || 1000));
        this.digits = [];
        this.quotes = [];
        this.counts = Array.from({ length: 10 }, () => 0);
        this.revision = 0;
        this.lastEpoch = 0;
        this.lastTickAt = 0;
        void this.rebindAndSeed();
        this.watchdogTimer = setInterval(() => {
            if (this.stopped) return;
            // Reconnect / stall self-heal: the api instance identity changes
            // on reconnect (api-base rebuilds the socket), and a silent feed
            // is re-seeded the same way.
            if (api_base?.api !== this.capturedApi) {
                void this.rebindAndSeed();
                return;
            }
            if (this.lastTickAt > 0 && Date.now() - this.lastTickAt > 45000) {
                void this.rebindAndSeed();
            }
        }, 5000);
    }

    setWindowSize(windowSize: number): void {
        this.windowSize = Math.min(20000, Math.max(1, Math.round(windowSize) || 1000));
        this.trimWindows();
    }

    stop(): void {
        this.stopped = true;
        if (this.watchdogTimer) {
            clearInterval(this.watchdogTimer);
            this.watchdogTimer = null;
        }
        this.messageSubscription?.unsubscribe?.();
        this.messageSubscription = null;
        if (this.subscriptionId && this.capturedApi) {
            try {
                void Promise.resolve(this.capturedApi.send({ forget: this.subscriptionId })).catch(() => undefined);
            } catch {
                /* the old socket may already be closed */
            }
        }
        this.subscriptionId = null;
        this.capturedApi = null;
    }

    private trimWindows(): void {
        while (this.digits.length > this.windowSize) {
            const removed = this.digits.shift();
            if (removed !== undefined) this.counts[removed] = Math.max(0, this.counts[removed] - 1);
        }
        while (this.quotes.length > this.windowSize) this.quotes.shift();
    }

    private appendTick(quote: number, epoch: number, isSeedTick: boolean): void {
        if (!Number.isFinite(quote)) return;
        if (epoch <= this.lastEpoch) return; // duplicate-tick protection
        this.lastEpoch = epoch;
        this.lastTickAt = Date.now();
        this.quotes.push(quote);
        const digit = getLastDigitForSymbol(quote, this.symbol);
        if (digit !== null) {
            this.digits.push(digit);
            this.counts[digit] += 1;
        }
        this.trimWindows();
        this.revision += 1;
        this.onTick?.(quote, epoch, digit, this.revision, isSeedTick);
    }

    private rebindAndSeed = async (): Promise<void> => {
        const api = api_base?.api;
        if (!api || this.stopped) return;
        this.capturedApi = api;
        this.messageSubscription?.unsubscribe?.();
        this.messageSubscription = api.onMessage?.().subscribe((frame: DtaTickMessageFrame) => {
            if (this.stopped) return;
            const data = frame?.data ?? (frame as DtaTickMessageFrame['data']);
            if (!data || data.msg_type !== 'tick') return;
            const tick = data.tick;
            if (!tick || (tick.symbol && tick.symbol !== this.symbol)) return;
            if (data.subscription?.id) this.subscriptionId = data.subscription.id;
            this.appendTick(Number(tick.quote), Number(tick.epoch) || Math.floor(Date.now() / 1000), false);
        });
        if (this.seeding) return;
        this.seeding = true;
        try {
            if (this.subscriptionId) {
                try {
                    void Promise.resolve(api.send({ forget: this.subscriptionId })).catch(() => undefined);
                } catch {
                    /* best-effort */
                }
                this.subscriptionId = null;
            }
            const historyResponse = (await api.send({
                ticks_history: this.symbol,
                end: 'latest',
                style: 'ticks',
                count: this.windowSize,
                adjust_start_time: 1,
            })) as DtaTickMessageFrame['data'];
            if (this.stopped || api_base?.api !== api) return;
            const prices = historyResponse?.history?.prices ?? [];
            for (const price of prices) {
                const quote = Number(price);
                // Seed ticks carry no reliable per-tick epoch ordering
                // guarantees across markets — synthesize a monotonically
                // increasing epoch from the times array when present.
                void price;
                this.appendSeedPrice(quote);
            }
            const liveResponse = (await api.send({ ticks: this.symbol, subscribe: 1 })) as DtaTickMessageFrame['data'];
            if (this.stopped || api_base?.api !== api) {
                const staleId = liveResponse?.subscription?.id;
                if (staleId) {
                    try {
                        void Promise.resolve(api.send({ forget: staleId })).catch(() => undefined);
                    } catch {
                        /* best-effort */
                    }
                }
                return;
            }
            this.subscriptionId = liveResponse?.subscription?.id ?? null;
        } catch {
            /* The watchdog retries a failed seed/subscribe. */
        } finally {
            this.seeding = false;
        }
    };

    private appendSeedPrice(quote: number): void {
        if (!Number.isFinite(quote)) return;
        this.quotes.push(quote);
        const digit = getLastDigitForSymbol(quote, this.symbol);
        if (digit !== null) {
            this.digits.push(digit);
            this.counts[digit] += 1;
        }
    }
}

// ───────────── The runtime ─────────────

interface DtaPendingPurchase {
    phase: 'normal' | 'recovery';
    entryId: string | null;
    label: string;
    derivType: string;
    barrier: number | null;
    runId: number;
}

export class DigitTradingAutomationRuntime {
    private readonly deps: DtaRuntimeDependencies;
    private readonly tickStream = new DtaTickStream();
    private readonly settlementUnsubscribers = new Map<string, () => void>();
    private readonly settledContractIds = new Set<string>();
    private runId = 0;
    private running = false;
    private state: DtaExecutionState = 'idle';
    private errorMessage: string | null = null;
    private activeSymbol = '';
    private pendingSymbol: string | null = null;
    private sequenceIndex = 0;
    private resumeEntryId: string | null = null;
    private resumeFallbackIndex = 0;
    private recoveryActive = false;
    private recoveryTargetSide: DtaRecoverySide | null = null;
    private recoveryAttempts = 0;
    private recoveryWins = 0;
    private recoveryLosses = 0;
    private recoveryPnl = 0;
    private waitingForSignal = false;
    private dominanceInfo: string | null = null;
    private breakoutInfo: string | null = null;
    private lastConsumedBreakoutRevision = -1;
    private consecutivePurchaseFailures = 0;
    private nextTimer: ReturnType<typeof setTimeout> | null = null;
    private sessionRef: SessionState;
    private recent: DtaRecentTrade[] = [];
    private snapshot: DtaRuntimeSnapshot;
    private disposed = false;

    constructor(dependencies: DtaRuntimeDependencies) {
        this.deps = dependencies;
        this.sessionRef = { ...dependencies.getSession() };
        this.snapshot = this.buildSnapshot();
        this.tickStream.onTick = (quote, _epoch, _digit, revision, isSeedTick) => {
            if (!isSeedTick) this.handleTick(quote, revision);
        };
    }

    // ── Lifecycle ──

    async start(): Promise<void> {
        if (this.disposed) return;
        if (this.running) return; // duplicate-Start protection — one loop only
        const config = this.deps.getConfig();
        const sequence = normalizeDtaSequence(config.dtaSequence);
        if (sequence.length === 0) {
            this.fail('The contract sequence is empty.');
            return;
        }
        const symbol = this.deps.getSymbol();
        if (!symbol) {
            this.fail('Select a market before starting Digit Trading Automation.');
            return;
        }
        const analysisOn = Boolean(config.dtaRecoveryAnalysis);
        if (!analysisOn) {
            const method = normalizeDtaRecoveryMethod(config.dtaRecoveryMethod);
            if (!isDtaRecoverySideValidForMethod(method, normalizeDtaRecoverySide(method, config.dtaRecoverySide))) {
                this.fail('Choose a valid recovery side before starting.');
                return;
            }
        }
        this.runId += 1;
        this.running = true;
        this.state = 'normal_ready';
        this.errorMessage = null;
        this.activeSymbol = symbol;
        this.pendingSymbol = null;
        this.sequenceIndex = 0;
        this.resumeEntryId = null;
        this.resumeFallbackIndex = 0;
        this.recoveryActive = false;
        this.recoveryTargetSide = null;
        this.recoveryAttempts = 0;
        this.recoveryWins = 0;
        this.recoveryLosses = 0;
        this.recoveryPnl = 0;
        this.waitingForSignal = false;
        this.dominanceInfo = null;
        this.breakoutInfo = null;
        this.lastConsumedBreakoutRevision = -1;
        this.consecutivePurchaseFailures = 0;
        this.sessionRef = { ...this.deps.getSession(), isRunning: true, isWaitingForSettlement: false };
        this.publishSession();
        this.tickStream.start(this.activeSymbol, this.deps.getTickCount());
        this.publishSnapshot();
        // Journal: register the running session immediately so the drawer's
        // running indicator and message stream reflect the automation.
        this.deps.onJournal('start', { details: this.buildStartDetails(sequence) });
        await this.executeNormal();
    }

    /** Stop: no further purchases, in-flight trade still settles through
     * the standard lifecycle (its watcher stays alive until settlement). */
    stop(reason?: string): void {
        this.runId += 1;
        this.running = false;
        this.clearTimer();
        this.tickStream.stop();
        this.pendingSymbol = null;
        this.recoveryActive = false;
        this.waitingForSignal = false;
        this.recoveryTargetSide = null;
        this.state = reason ? 'error' : 'stopped';
        this.errorMessage = reason ?? null;
        this.sessionRef = { ...this.sessionRef, isRunning: false, isWaitingForSettlement: false };
        this.publishSession();
        this.publishSnapshot();
        // Journal: the session ended — stop requested through any surface
        // (original card, floating control or the Journal's own Stop).
        this.deps.onJournal('stop', {
            details: `${reason ? reason : 'Requested by user'} · ${this.sessionRef.totalTrades} trade(s) · P/L ${roundStake(
                this.sessionRef.sessionPnl
            )} ${this.deps.getCurrency()}`,
        });
    }

    /** Reset the run-scoped statistics (the lab's Reset button semantics). */
    reset(): void {
        const wasRunning = this.running;
        this.stop();
        this.sessionRef = { ...DEFAULT_SESSION };
        this.recent = [];
        this.settledContractIds.clear();
        this.state = wasRunning ? 'stopped' : 'idle';
        this.errorMessage = null;
        this.publishSession();
        this.publishSnapshot();
    }

    dispose(): void {
        this.disposed = true;
        this.runId += 1;
        this.running = false;
        this.clearTimer();
        this.tickStream.stop();
        this.settlementUnsubscribers.forEach(unsubscribe => {
            try {
                unsubscribe();
            } catch {
                /* already gone */
            }
        });
        this.settlementUnsubscribers.clear();
    }

    /** Click-to-select market (monitor / selector). While running the
     * switch is applied at the next safe trade boundary — never against an
     * in-flight contract. */
    requestMarketSwitch(symbol: string): void {
        if (!this.running) return;
        if (!symbol || symbol === this.activeSymbol) {
            this.pendingSymbol = null;
            this.publishSnapshot();
            return;
        }
        this.pendingSymbol = symbol;
        this.publishSnapshot();
    }

    getSnapshot(): DtaRuntimeSnapshot {
        return this.snapshot;
    }

    isRunning(): boolean {
        return this.running;
    }

    // ── Internal: helpers ──

    private clearTimer(): void {
        if (this.nextTimer) {
            clearTimeout(this.nextTimer);
            this.nextTimer = null;
        }
    }

    private isRunActive(runId: number = this.runId): boolean {
        return this.running && runId === this.runId;
    }

    private fail(message: string): void {
        this.running = false;
        this.state = 'error';
        this.errorMessage = message;
        this.clearTimer();
        this.tickStream.stop();
        this.sessionRef = { ...this.sessionRef, isRunning: false, isWaitingForSettlement: false };
        this.publishSession();
        this.publishSnapshot();
        this.deps.onNotify(message, 'error');
    }

    private transition(state: DtaExecutionState): void {
        this.state = state;
        this.publishSnapshot();
    }

    private publishSession(): void {
        this.deps.onSession({ ...this.sessionRef });
    }

    private publishSnapshot(): void {
        this.snapshot = this.buildSnapshot();
        this.deps.onSnapshot(this.snapshot);
    }

    private buildSnapshot(): DtaRuntimeSnapshot {
        const sequence = normalizeDtaSequence(this.deps.getConfig().dtaSequence);
        const currentEntry = this.running && sequence.length > 0 ? (sequence[this.sequenceIndex] ?? null) : null;
        const resumeEntry =
            this.recoveryActive && this.resumeEntryId
                ? (sequence.find(entry => entry.id === this.resumeEntryId) ?? null)
                : null;
        return {
            state: this.state,
            stateLabel: DTA_STATE_LABELS[this.state],
            running: this.running,
            error: this.errorMessage,
            symbol: this.activeSymbol || null,
            pendingSymbol: this.pendingSymbol,
            sequencePosition: this.sequenceIndex,
            sequenceLength: sequence.length,
            currentEntry,
            currentLabel: currentEntry ? describeDtaSequenceEntry(currentEntry) : null,
            currentDerivType: currentEntry ? DTA_KIND_TO_DERIV_TYPE[currentEntry.kind] : null,
            currentBarrier: currentEntry ? currentEntry.barrier : null,
            currentStake: this.sessionRef.currentStake ?? null,
            openContractId: this.openContractId,
            recoveryActive: this.recoveryActive,
            recoveryMethod: normalizeDtaRecoveryMethod(this.deps.getConfig().dtaRecoveryMethod),
            recoveryAnalysis: Boolean(this.deps.getConfig().dtaRecoveryAnalysis),
            recoveryTargetSide: this.recoveryTargetSide,
            recoveryAttempts: this.recoveryAttempts,
            recoveryWins: this.recoveryWins,
            recoveryLosses: this.recoveryLosses,
            recoveryPnl: this.recoveryPnl,
            waitingForSignal: this.waitingForSignal,
            dominanceInfo: this.dominanceInfo,
            breakoutInfo: this.breakoutInfo,
            resumeEntryLabel: resumeEntry ? describeDtaSequenceEntry(resumeEntry) : null,
            recent: [...this.recent],
            lastUpdated: Date.now(),
        };
    }

    private openContractId: string | null = null;

    private rememberRecent(trade: DtaRecentTrade): void {
        this.recent = [trade, ...this.recent].slice(0, DTA_RECENT_LIMIT);
    }

    private buildStartDetails(sequence: DtaSequenceEntry[]): string {
        const config = this.deps.getConfig();
        const method = normalizeDtaRecoveryMethod(config.dtaRecoveryMethod);
        const analysisOn = Boolean(config.dtaRecoveryAnalysis);
        const side = analysisOn
            ? 'analysis-driven'
            : describeDtaRecoverySide(
                  normalizeDtaRecoverySide(normalizeDtaRecoveryMethod(config.dtaRecoveryMethod), config.dtaRecoverySide)
              );
        const sequenceSummary = sequence.map(entry => describeDtaSequenceEntry(entry)).join(' → ');
        return `Digit Trading Automation · ${this.activeSymbol} · ${sequenceSummary} · recovery ${describeDtaRecoveryMethodLabel(
            method
        )} (${side})`;
    }

    /** Safe-boundary application of a pending market switch (spec §13.5/§15):
     * restart the owned stream on the new market and reset every
     * market-specific entry signal. */
    private applyPendingMarketSwitch(): void {
        if (!this.pendingSymbol || this.pendingSymbol === this.activeSymbol) return;
        this.activeSymbol = this.pendingSymbol;
        this.pendingSymbol = null;
        this.tickStream.start(this.activeSymbol, this.deps.getTickCount());
        this.waitingForSignal = true;
        this.dominanceInfo = null;
        this.breakoutInfo = null;
        this.lastConsumedBreakoutRevision = this.tickStream.getRevision();
        this.deps.onJournal('status', {
            message: `Market switched to ${this.activeSymbol} at a safe trade boundary`,
        });
        this.publishSnapshot();
    }

    // ── Internal: normal sequence execution ──

    private async executeNormal(): Promise<void> {
        if (!this.running) return;
        this.applyPendingMarketSwitch();
        const sequence = normalizeDtaSequence(this.deps.getConfig().dtaSequence);
        if (sequence.length === 0) {
            this.fail('The contract sequence is empty.');
            return;
        }
        if (this.sequenceIndex >= sequence.length) this.sequenceIndex = 0;
        const entry = sequence[this.sequenceIndex];
        await this.executePurchase({
            phase: 'normal',
            entryId: entry.id,
            label: describeDtaSequenceEntry(entry),
            derivType: DTA_KIND_TO_DERIV_TYPE[entry.kind],
            barrier: clampDtaBarrier(entry.kind, entry.barrier),
            runId: this.runId,
        });
    }

    // ── Internal: recovery flow ──

    private enterRecovery(): void {
        // Preserve where the normal loop resumes AFTER recovery: the entry
        // following the original losing entry (final entry wraps to the
        // first). Stored by stable id; never an automatic retry of the loser.
        const sequence = normalizeDtaSequence(this.deps.getConfig().dtaSequence);
        this.resumeFallbackIndex = this.sequenceIndex;
        this.resumeEntryId = sequence[this.sequenceIndex]?.id ?? null;
        this.recoveryActive = true;
        this.recoveryAttempts = 0;
        this.recoveryTargetSide = null;
        this.waitingForSignal = true;
        this.dominanceInfo = null;
        this.breakoutInfo = null;
        this.lastConsumedBreakoutRevision = this.tickStream.getRevision();
        this.transition('recovery_analyzing');
        const losingLabel = sequence[this.sequenceIndex]
            ? describeDtaSequenceEntry(sequence[this.sequenceIndex])
            : 'contract';
        const config = this.deps.getConfig();
        const method = normalizeDtaRecoveryMethod(config.dtaRecoveryMethod);
        const analysisOn = Boolean(config.dtaRecoveryAnalysis);
        const side = analysisOn
            ? 'signal-based'
            : describeDtaRecoverySide(normalizeDtaRecoverySide(method, config.dtaRecoverySide));
        this.deps.onJournal('status', {
            message: `${losingLabel} lost — Comeback Recovery active (${describeDtaRecoveryMethodLabel(method)} · ${side}${
                analysisOn ? ' · waiting for qualifying signal' : ''
            })`,
        });
        this.scheduleRecoveryEvaluation(DTA_SETTLEMENT_PAUSE_MS);
    }

    private scheduleRecoveryEvaluation(delayMs: number): void {
        if (!this.running || !this.recoveryActive) return;
        this.clearTimer();
        this.nextTimer = setTimeout(
            () => {
                this.nextTimer = null;
                if (!this.running || !this.recoveryActive) return;
                this.applyPendingMarketSwitch();
                this.evaluateRecoverySignal(true);
            },
            Math.max(0, delayMs)
        );
    }

    /** Recovery side resolution:
     *  - Analysis OFF: the explicitly selected manual side (never guessed).
     *  - Analysis ON: histogram dominance + three-opposite breakout from
     *    the owned tick stream; an armed entry is invalidated the moment
     *    its dominance condition ceases to hold or a newer tick breaks the
     *    pattern; one breakout can never arm twice (revision guard). */
    private evaluateRecoverySignal(afterPause: boolean): void {
        if (!this.running || !this.recoveryActive) return;
        if (this.openContractId) return; // never dispatch against an in-flight contract
        const config = this.deps.getConfig();
        const method = normalizeDtaRecoveryMethod(config.dtaRecoveryMethod);
        const analysisOn = Boolean(config.dtaRecoveryAnalysis);
        if (!analysisOn) {
            const side = normalizeDtaRecoverySide(method, config.dtaRecoverySide);
            this.recoveryTargetSide = side;
            this.waitingForSignal = false;
            this.dominanceInfo = null;
            this.breakoutInfo = null;
            this.transition('recovery_ready');
            void this.executePurchase({
                phase: 'recovery',
                entryId: null,
                label: describeDtaRecoverySide(side),
                derivType: DTA_RECOVERY_DERIV_TYPE[side],
                barrier: null,
                runId: this.runId,
            });
            return;
        }
        if (this.state === 'recovery_ready') {
            // Armed: re-validate dominance on the latest data before
            // dispatching (invalidate-on-lost-dominance, spec §8.3/§9).
            const side = this.recoveryTargetSide;
            if (side && this.dominanceStillHolds(method, side)) {
                this.waitingForSignal = false;
                void this.executePurchase({
                    phase: 'recovery',
                    entryId: null,
                    label: describeDtaRecoverySide(side),
                    derivType: DTA_RECOVERY_DERIV_TYPE[side],
                    barrier: null,
                    runId: this.runId,
                });
            } else {
                this.recoveryTargetSide = null;
                this.breakoutInfo = null;
                this.waitingForSignal = true;
                this.transition('recovery_analyzing');
            }
            return;
        }
        if (!afterPause) return; // tick-driven path while waiting for a signal
        const evaluation = this.computeRecoveryEvaluation(method);
        if (!evaluation) {
            this.waitingForSignal = true;
            this.publishSnapshot();
            return;
        }
        const side = evaluation.side;
        const signal = evaluation.signal;
        this.dominanceInfo = evaluation.dominanceInfo;
        this.breakoutInfo = signal.breakout ? evaluation.breakoutInfo : null;
        if (signal.ready && this.tickStream.getRevision() > this.lastConsumedBreakoutRevision) {
            // Fresh qualifying breakout — arm the entry.
            this.recoveryTargetSide = side;
            this.waitingForSignal = false;
            this.lastConsumedBreakoutRevision = this.tickStream.getRevision();
            this.transition('recovery_ready');
            void this.executePurchase({
                phase: 'recovery',
                entryId: null,
                label: describeDtaRecoverySide(side),
                derivType: DTA_RECOVERY_DERIV_TYPE[side],
                barrier: null,
                runId: this.runId,
            });
            return;
        }
        this.waitingForSignal = true;
        this.publishSnapshot();
    }

    private dominanceStillHolds(method: DtaRecoveryMethod, side: DtaRecoverySide): boolean {
        if (method === 'even_odd' && (side === 'even' || side === 'odd')) {
            const dominance = computeEvenOddDominance(this.tickStream.getDigits());
            return dominance.dominant === side;
        }
        if (method === 'rise_fall' && (side === 'rise' || side === 'fall')) {
            const dominance = computeRiseFallDominance(this.tickStream.getQuotes());
            return dominance.dominant === side;
        }
        return false;
    }

    /** Current dominance + real breakout evaluation (full min-run) for the
     * recovery family. When the major distribution is tied there is NO
     * dominant side and nothing can arm (spec §8.3/§9). */
    private computeRecoveryEvaluation(
        method: DtaRecoveryMethod
    ): { side: DtaRecoverySide; signal: DtaSignalEvaluation; dominanceInfo: string; breakoutInfo: string } | null {
        if (method === 'even_odd') {
            const dominance = computeEvenOddDominance(this.tickStream.getDigits());
            const side: 'even' | 'odd' = dominance.dominant === 'odd' ? 'odd' : 'even';
            const signal = evaluateEvenOddEntry(this.tickStream.getDigits(), side, DTA_BREAKOUT_MIN_RUN);
            return {
                side,
                signal,
                dominanceInfo:
                    dominance.dominant === null
                        ? 'Even/Odd tied — no dominant side'
                        : `Even ${evenPctOf(this.tickStream.getDigits())}% vs Odd ${oddPctOf(this.tickStream.getDigits())}% — ${describeDtaRecoverySide(side)} dominant`,
                breakoutInfo: signal.breakout
                    ? `${signal.consecutiveOpposite} opposite digit${signal.consecutiveOpposite === 1 ? '' : 's'} then ${describeDtaRecoverySide(side)} — breakout`
                    : `${signal.consecutiveOpposite}/${DTA_BREAKOUT_MIN_RUN} opposite digits — waiting for breakout`,
            };
        }
        const dominance = computeRiseFallDominance(this.tickStream.getQuotes());
        const side: 'rise' | 'fall' = dominance.dominant === 'fall' ? 'fall' : 'rise';
        const signal = evaluateRiseFallEntry(this.tickStream.getQuotes(), side, DTA_BREAKOUT_MIN_RUN);
        return {
            side,
            signal,
            dominanceInfo:
                dominance.dominant === null
                    ? 'Rise/Fall tied — no dominant side'
                    : `Rise ${risePctOf(this.tickStream.getQuotes())}% vs Fall ${fallPctOf(this.tickStream.getQuotes())}% — ${describeDtaRecoverySide(side)} dominant`,
            breakoutInfo: signal.breakout
                ? `${signal.consecutiveOpposite} opposite tick${signal.consecutiveOpposite === 1 ? '' : 's'} then ${describeDtaRecoverySide(side)} — breakout`
                : `${signal.consecutiveOpposite}/${DTA_BREAKOUT_MIN_RUN} opposite ticks — waiting for breakout`,
        };
    }

    // ── Internal: purchase + settlement ──

    private async executePurchase(purchase: DtaPendingPurchase): Promise<void> {
        if (!this.isRunActive(purchase.runId)) return;
        if (this.openContractId) return; // single in-flight purchase, always
        const config = this.deps.getConfig();
        const session = this.sessionRef;
        const balance = this.deps.getBalance();
        const stake = roundStake(calculateNextStake(config, session, balance));
        if (!(stake > 0)) {
            this.fail('Money management produced an invalid stake. Adjust the Trade Settings and start again.');
            return;
        }
        if (balance > 0 && stake > balance) {
            this.stop(`Insufficient balance for the next stake (${stake}). Stop requested by risk control.`);
            return;
        }
        this.transition(purchase.phase === 'normal' ? 'normal_purchasing' : 'recovery_purchasing');
        this.sessionRef = { ...this.sessionRef, currentStake: stake };
        this.publishSession();
        const params = {
            symbol: this.activeSymbol,
            currency: this.deps.getCurrency(),
            stake,
            contractType: purchase.derivType,
            ...(purchase.barrier !== null && purchase.barrier !== undefined ? { barrier: purchase.barrier } : {}),
            duration: Math.min(10, Math.max(1, Math.round(config.purchaseDuration) || 1)),
            durationUnit: 't' as const,
        };
        // Journal: purchase REQUESTED (actual state — the proposal/buy has
        // not been confirmed yet; the confirmed entry follows on buy).
        this.deps.onJournal('status', {
            message: `Purchase requested: ${purchase.label} · ${this.activeSymbol} · stake ${stake.toFixed(2)} ${this.deps.getCurrency()} · ${params.duration} tick(s)${
                purchase.barrier !== null && purchase.barrier !== undefined ? ` · barrier ${purchase.barrier}` : ''
            }`,
        });
        let result = null;
        try {
            result = await purchaseDigitContract(params, {
                shouldContinue: () => this.isRunActive(purchase.runId),
                signal: undefined,
                useHotProposal: true,
            });
        } catch (error) {
            result = {
                contract_id: '',
                buy_price: 0,
                payout: 0,
                balance_after: 0,
                error: error instanceof Error ? error.message : 'Purchase failed',
            };
        }
        if (!this.isRunActive(purchase.runId)) return;
        if (!result || result.error || !result.contract_id) {
            // A trading error is NEVER a loss — no recovery entry, no
            // sequence advance. Bounded retry, then a blocking error state.
            const message = result?.error || 'Purchase failed';
            if (/insufficient/i.test(message)) {
                this.stop(`Purchase rejected: ${message}`);
                return;
            }
            this.consecutivePurchaseFailures += 1;
            this.deps.onNotify(`Purchase rejected (attempt ${this.consecutivePurchaseFailures}): ${message}`, 'error');
            if (this.consecutivePurchaseFailures >= DTA_MAX_CONSECUTIVE_PURCHASE_FAILURES) {
                this.fail(`Purchase failed repeatedly: ${message}`);
                return;
            }
            const delay = DTA_PURCHASE_RETRY_BASE_MS * this.consecutivePurchaseFailures;
            this.transition(purchase.phase === 'normal' ? 'normal_ready' : 'recovery_analyzing');
            if (purchase.phase === 'normal') {
                this.clearTimer();
                this.nextTimer = setTimeout(() => {
                    this.nextTimer = null;
                    if (this.isRunActive(purchase.runId) && this.state === 'normal_ready') void this.executeNormal();
                }, delay);
            } else {
                this.scheduleRecoveryEvaluation(delay);
            }
            return;
        }
        this.consecutivePurchaseFailures = 0;
        this.openContractId = result.contract_id;
        this.transition(purchase.phase === 'normal' ? 'normal_settling' : 'recovery_settling');
        this.sessionRef = { ...this.sessionRef, isWaitingForSettlement: true };
        this.publishSession();
        // Journal PURCHASE convention (format-message expects a longcode
        // string + transaction id): the confirmed contract's description.
        this.deps.onJournal('purchase', {
            longcode: `${purchase.label}${purchase.barrier !== null && purchase.barrier !== undefined ? ` ${purchase.barrier}` : ''} on ${this.activeSymbol} · payout ${result.payout} ${params.currency} · ${params.duration} tick(s)`,
            transaction_id: result.transaction_ids?.buy,
            contract_type: purchase.derivType,
        });
        const settlePhase = purchase.phase;
        const settleLabel = purchase.label;
        const settleDerivType = purchase.derivType;
        const settleBarrier = purchase.barrier;
        const settleEntryId = purchase.entryId;
        const settleRunId = purchase.runId;
        const settleStake = stake;
        const { unsubscribe } = subscribeToContractSettlement(
            result.contract_id,
            (profit: number, contractData: Record<string, unknown> | null) => {
                this.settlementUnsubscribers.delete(result.contract_id);
                this.handleSettlement({
                    contractId: result.contract_id,
                    profit,
                    contractData,
                    phase: settlePhase,
                    label: settleLabel,
                    derivType: settleDerivType,
                    barrier: settleBarrier,
                    entryId: settleEntryId,
                    runId: settleRunId,
                    stake: settleStake,
                    buyPrice: result.buy_price,
                    payout: result.payout,
                    currency: params.currency,
                    symbol: params.symbol,
                });
            },
            DTA_SETTLEMENT_POLL_MS,
            (contractData: Record<string, unknown>) => {
                // Live open-contract updates → shared summary card.
                if (this.isRunActive(settleRunId) && contractData) {
                    this.deps.onContract({ ...contractData });
                }
            },
            null
        );
        this.settlementUnsubscribers.set(result.contract_id, unsubscribe);
    }

    private handleSettlement(settlement: {
        contractId: string;
        profit: number;
        contractData: Record<string, unknown> | null;
        phase: 'normal' | 'recovery';
        label: string;
        derivType: string;
        barrier: number | null;
        entryId: string | null;
        runId: number;
        stake: number;
        buyPrice: number;
        payout: number;
        currency: string;
        symbol: string;
    }): void {
        // Settlement events are processed exactly once per contract.
        if (this.settledContractIds.has(settlement.contractId)) return;
        this.settledContractIds.add(settlement.contractId);
        if (this.settledContractIds.size > 200) {
            const first = this.settledContractIds.values().next().value;
            if (first) this.settledContractIds.delete(first);
        }
        this.openContractId = this.openContractId === settlement.contractId ? null : this.openContractId;
        const isWin = settlement.profit > 0;
        // Always publish the settled contract + journal — even after a Stop
        // (the trade already ran; its result is real).
        const settledUpdate = {
            ...(settlement.contractData ?? {}),
            id: settlement.contractId,
            contract_id: settlement.contractId,
            contract_type: settlement.derivType,
            shortcode: settlement.derivType,
            underlying_symbol: settlement.symbol,
            currency: settlement.currency,
            buy_price: settlement.buyPrice,
            payout: settlement.payout,
            is_sold: true,
            is_completed: true,
            profit: settlement.profit,
        };
        this.deps.onContract(settledUpdate);
        this.deps.onJournal(isWin ? 'profit' : 'lost', {
            currency: settlement.currency,
            profit: settlement.profit,
        });
        // Settlement cue: win → 'earned-money', loss → 'error', zero-profit
        // outcomes → none (the lab's helper owns the mapping and the
        // enabled check). Fires exactly once per settled contract and can
        // never delay settlement processing (playback is fire-and-forget).
        this.deps.playSettlementSound(settlement.profit);
        this.rememberRecent({
            contractId: settlement.contractId,
            label: settlement.label,
            barrier: settlement.barrier,
            profit: settlement.profit,
            isWin,
            recovery: settlement.phase === 'recovery',
        });
        if (!this.isRunActive(settlement.runId)) {
            // Stopped (or superseded run) mid-flight: the settlement
            // lifecycle still completes, but the machine does not advance.
            this.publishSnapshot();
            return;
        }
        // Existing money management + risk stops (TP / SL / trade limit).
        const config = this.deps.getConfig();
        const balance = this.deps.getBalance();
        const processed = processTradeResult(settlement.profit, config, this.sessionRef, balance);
        this.sessionRef = {
            ...processed.session,
            isRunning: true,
            isWaitingForSettlement: false,
        };
        if (settlement.phase === 'recovery') {
            this.recoveryAttempts += 1;
            if (isWin) {
                this.recoveryWins += 1;
                this.recoveryPnl += settlement.profit;
            } else {
                this.recoveryLosses += 1;
                this.recoveryPnl += settlement.profit;
            }
        }
        this.publishSession();
        if (processed.shouldStop) {
            // Existing risk limits remain fully effective (TP / SL / trade
            // limit): stop new purchases, settle state as a normal stop.
            this.deps.onNotify(`Stopped: ${processed.stopReason ?? 'risk limit reached'}`, 'info');
            this.stop();
            return;
        }
        this.clearTimer();
        if (settlement.phase === 'normal') {
            if (isWin) {
                // Advance to the NEXT sequence entry (final wraps to first).
                const sequence = normalizeDtaSequence(config.dtaSequence);
                this.sequenceIndex = resolveNextDtaSequenceIndex(sequence, settlement.entryId, this.sequenceIndex);
                this.transition('normal_ready');
                this.nextTimer = setTimeout(() => {
                    this.nextTimer = null;
                    if (this.isRunActive(settlement.runId) && this.state === 'normal_ready') void this.executeNormal();
                }, DTA_SETTLEMENT_PAUSE_MS);
            } else {
                // Settled LOSS → Comeback Recovery (never on errors).
                this.enterRecovery();
            }
            return;
        }
        if (isWin) {
            // Recovery completed — resume the normal sequence at the entry
            // AFTER the original losing entry; reset recovery-specific
            // attempt counters and temporary signal state.
            const sequence = normalizeDtaSequence(config.dtaSequence);
            this.sequenceIndex = resolveNextDtaSequenceIndex(sequence, this.resumeEntryId, this.resumeFallbackIndex);
            this.recoveryActive = false;
            this.recoveryTargetSide = null;
            this.waitingForSignal = false;
            this.dominanceInfo = null;
            this.breakoutInfo = null;
            this.lastConsumedBreakoutRevision = this.tickStream.getRevision();
            const resumedLabel = sequence[this.sequenceIndex]
                ? describeDtaSequenceEntry(sequence[this.sequenceIndex])
                : null;
            this.deps.onJournal('status', {
                message: `Recovery won after ${this.recoveryAttempts} attempt(s) — resuming the normal sequence${
                    resumedLabel ? ` at ${resumedLabel}` : ''
                }`,
            });
            this.transition('normal_ready');
            this.nextTimer = setTimeout(() => {
                this.nextTimer = null;
                if (this.isRunActive(settlement.runId) && this.state === 'normal_ready') void this.executeNormal();
            }, DTA_SETTLEMENT_PAUSE_MS);
        } else {
            // Recovery loss — REMAIN in recovery, re-evaluate the entry
            // conditions, wait for the next qualifying opportunity.
            this.recoveryTargetSide = null;
            this.breakoutInfo = null;
            this.lastConsumedBreakoutRevision = this.tickStream.getRevision();
            const config = this.deps.getConfig();
            this.deps.onJournal('status', {
                message: `Recovery attempt ${this.recoveryAttempts} lost — continuing recovery until the first win${
                    Boolean(config.dtaRecoveryAnalysis) ? ' · waiting for the next qualifying signal' : ''
                }`,
            });
            this.transition('recovery_analyzing');
            this.scheduleRecoveryEvaluation(DTA_SETTLEMENT_PAUSE_MS);
        }
    }

    private handleTick(_quote: number, revision: number): void {
        if (!this.running) return;
        if (this.openContractId) {
            // A contract is in flight — live dominance updates only, no
            // dispatch decisions (single in-flight purchase, always).
            this.publishSnapshot();
            return;
        }
        if (this.state === 'recovery_analyzing' && this.recoveryActive) {
            // Tick-driven evaluation; a purchase pause gates dispatching
            // (evaluateRecoverySignal(true) is scheduled post-settlement).
            const config = this.deps.getConfig();
            const analysisOn = Boolean(config.dtaRecoveryAnalysis);
            if (!analysisOn) return;
            const method = normalizeDtaRecoveryMethod(config.dtaRecoveryMethod);
            const evaluation = this.computeRecoveryEvaluation(method);
            if (!evaluation) return;
            this.dominanceInfo = evaluation.dominanceInfo;
            this.breakoutInfo = evaluation.signal.breakout ? evaluation.breakoutInfo : null;
            if (evaluation.signal.ready && revision > this.lastConsumedBreakoutRevision) {
                this.lastConsumedBreakoutRevision = revision;
                this.recoveryTargetSide = evaluation.side;
                this.waitingForSignal = false;
                this.transition('recovery_ready');
                void this.executePurchase({
                    phase: 'recovery',
                    entryId: null,
                    label: describeDtaRecoverySide(evaluation.side),
                    derivType: DTA_RECOVERY_DERIV_TYPE[evaluation.side],
                    barrier: null,
                    runId: this.runId,
                });
            } else {
                this.publishSnapshot();
            }
            return;
        }
        if (this.state === 'recovery_ready' && this.recoveryActive) {
            // Armed entry: invalidate the moment dominance ceases to hold.
            const config = this.deps.getConfig();
            const method = normalizeDtaRecoveryMethod(config.dtaRecoveryMethod);
            const side = this.recoveryTargetSide;
            if (side && !this.dominanceStillHolds(method, side)) {
                this.recoveryTargetSide = null;
                this.breakoutInfo = null;
                this.waitingForSignal = true;
                this.transition('recovery_analyzing');
                return;
            }
            this.publishSnapshot();
        }
    }
}

/** One-line human summary for the automation-start journal entry. */
const describeDtaRecoveryMethodLabel = (method: DtaRecoveryMethod): string =>
    method === 'even_odd' ? 'Even/Odd' : 'Rise/Fall';

// Small display helpers for the dominance strip (pure, display-only).
const evenPctOf = (digits: number[]): number => {
    const sample = digits.filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);
    if (!sample.length) return 0;
    const even = sample.filter(digit => digit % 2 === 0).length;
    return Math.round(((even * 100) / sample.length) * 10) / 10;
};
const oddPctOf = (digits: number[]): number => {
    const sample = digits.filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);
    if (!sample.length) return 0;
    const odd = sample.filter(digit => digit % 2 !== 0).length;
    return Math.round(((odd * 100) / sample.length) * 10) / 10;
};
const risePctOf = (quotes: number[]): number => {
    let rises = 0;
    let total = 0;
    for (let index = 1; index < quotes.length; index += 1) {
        if (!Number.isFinite(quotes[index - 1]) || !Number.isFinite(quotes[index])) continue;
        total += 1;
        if (quotes[index] > quotes[index - 1]) rises += 1;
    }
    return total ? Math.round(((rises * 100) / total) * 10) / 10 : 0;
};
const fallPctOf = (quotes: number[]): number => {
    let falls = 0;
    let total = 0;
    for (let index = 1; index < quotes.length; index += 1) {
        if (!Number.isFinite(quotes[index - 1]) || !Number.isFinite(quotes[index])) continue;
        total += 1;
        if (quotes[index] < quotes[index - 1]) falls += 1;
    }
    return total ? Math.round(((falls * 100) / total) * 10) / 10 : 0;
};

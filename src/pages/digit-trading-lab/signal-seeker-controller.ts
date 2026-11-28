// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — SIGNAL SEEKER CONTROLLER (isolated trade sequencer)
//
// Orchestrates the Signal Seeker strategy through the lab's EXISTING
// trading services (master spec §8–§9). It owns NO WebSocket, NO purchase
// pipeline and NO money-management mathematics of its own: every side
// effect is injected —
//
//   • purchase            → the shared `purchaseDigitContract` pipeline
//   • settlement          → the shared `subscribeToContractSettlement`
//   • stake + MM          → the shared `calculateNextStake` /
//                           `processTradeResult` on the tool's OWN session
//   • limits              → the shared `evaluateSessionRiskStops` /
//                           `isPurchaseBlocked`
//   • sounds / journal /
//     drawer / errors     → the lab's existing emitters
//
// Hard rules enforced here (spec §4.2, §7, §8):
//   • ONE owned open contract / in-flight buy at a time; the next step
//     never starts before the previous contract's terminal outcome.
//   • `transitionSignalSeeker` runs EXACTLY ONCE per confirmed terminal
//     settlement — buy failures, disconnects and cancellations are never
//     transitions and never synthetic losses.
//   • Stake progression lives in the single tool session — a market or
//     contract switch NEVER resets it.
//   • Stop prevents every new purchase promptly; an already-accepted
//     contract is still tracked to its real settlement (drawer + journal)
//     with no next auto-buy.
//   • Risk limits are evaluated immediately before EVERY purchase.
// ═══════════════════════════════════════════════════════════════════════

import { LIVE_FEED_STALE_AFTER_MS, LIVE_FEED_WATCHDOG_INTERVAL_MS } from '@/utils/live-feed-health';

import type {
    ContractTypeConfig,
    DigitContractPurchaseResult,
    DurationUnit,
    SessionState,
    TickSpeed,
} from './digit-trading-engine';
import {
    buildSignalSeekerQueue,
    type SignalSeekerMarketStatus,
    type SignalSeekerQueueEntry,
} from './signal-seeker-monitor';
import {
    createSignalSeekerRotation,
    currentSignalSeekerMarket,
    type SignalSeekerRotation,
    withSignalSeekerIndex,
} from './signal-seeker-rotation';
import {
    evaluateSignalSeekerOffQualification,
    normalizeSignalSeekerPredictionBarriers,
    normalizeSignalSeekerPredictionSides,
    selectSignalSeekerOffStage1,
    SIGNAL_SEEKER_INITIAL_PHASE,
    signalSeekerOffGateFor,
    signalSeekerQualificationDigits,
    type SignalSeekerContract,
    signalSeekerContractForSide,
    type SignalSeekerOffStage1Candidate,
    type SignalSeekerOffThresholds,
    type SignalSeekerPhase,
    type SignalSeekerStageKey,
    type SignalSeekerQualification,
    type SignalSeekerSeries,
    signalSeekerSeriesDefaults,
    type SignalSeekerSettledResult,
    signalSeekerStageForPhase,
    transitionSignalSeeker,
} from './signal-seeker-strategy';

// ───────────── Public types ─────────────

/** The config fields the sequencer reads (a pick of ContractTypeConfig). */
export type SignalSeekerTradeConfig = Pick<
    ContractTypeConfig,
    | 'baseStake'
    | 'stakeMode'
    | 'percentageStake'
    | 'mmType'
    | 'stakeList'
    | 'takeProfit'
    | 'stopLoss'
    | 'tradeLimit'
    | 'purchaseDuration'
    | 'durationUnit'
    | 'tickSpeed'
    | 'predictionBarriers'
    | 'predictionSides'
    | 'predictionBarriersB'
    | 'predictionSidesB'
    | 'predictionSideEnhancedA'
    | 'predictionBarrierEnhancedA'
    | 'predictionSideEnhancedB'
    | 'predictionBarrierEnhancedB'
    | 'filterOffStandardAvgA'
    | 'filterOffEnhancedAvgA'
    | 'filterOffEnhancedCapA'
    | 'filterOffStandardAvgB'
    | 'filterOffEnhancedAvgB'
    | 'filterOffEnhancedCapB'
>;

export type SignalSeekerPurchaseParams = {
    symbol: string;
    currency: string;
    stake: number;
    contractType: 'DIGITOVER' | 'DIGITUNDER';
    /** Numeric exclusive barrier (the engine's DigitContractPurchaseParams.barrier). */
    barrier: number;
    duration: number;
    durationUnit: DurationUnit;
};

export type SignalSeekerPurchaseControl = {
    shouldContinue?: () => boolean;
    signal?: AbortSignal;
};

export type SignalSeekerTradeRecord = {
    seq: number;
    symbol: string;
    displayName: string;
    displayLabel: string;
    contractType: string;
    barrier: string;
    stake: number;
    contractId: string;
    outcome: SignalSeekerSettledResult | null;
    profit: number | null;
    phaseBefore: SignalSeekerPhase;
    advanced: boolean | null;
    at: number;
};

export type SignalSeekerControllerSnapshot = {
    running: boolean;
    pausedReason: string | null;
    phase: SignalSeekerPhase;
    /** The recovery cycle's active series (dual-series spec §3) — null
     * only while a filter-ON fresh Stage 1 awaits its first qualifying
     * signal (§10). The series is locked for the whole cycle. */
    series: SignalSeekerSeries | null;
    contract: SignalSeekerContract | null;
    marketSymbol: string | null;
    marketName: string | null;
    marketStatus: SignalSeekerMarketStatus;
    position: number;
    eligibleCount: number;
    nextMarket: { symbol: string; displayName: string } | null;
    waitingForSettlement: boolean;
    purchaseInFlight: boolean;
    lastResult: { symbol: string; displayLabel: string; outcome: SignalSeekerSettledResult; profit: number } | null;
    recent: SignalSeekerTradeRecord[];
    tickStatus: 'subscribed' | 'subscribing' | 'idle';
    lastDigit: number | null;
    /** The active stage's percentage-qualification state on the current
     * market (unified §8 path — no filter modes anymore). */
    qualification: SignalSeekerQualification | null;
};

/** Trading services the sequencer consumes (all injected — no direct I/O). */
export type SignalSeekerEngineDeps = {
    generation: number;
    signal: AbortSignal;
    isRunActive(): boolean;
    getConfig(): SignalSeekerTradeConfig;
    getSession(): SessionState;
    commitSession(session: SessionState): void;
    getBalance(): number;
    getCurrency(): string;
    getTickWindow(): number;
    getEligibleMarkets(): { symbol: string; displayName: string }[];
    getMarketContractTypes(symbol: string): Promise<string[]>;
    openTickStream(symbol: string, onTick: (info: { digit: number | null; active: boolean }) => void): () => void;
    /** ONE bounded tick-history seed for the ACTIVE market's analysis
     * window (master spec §2 performance rules — no parallel history
     * calls, no duplicate subscriptions). */
    openMarketWindow?(
        symbol: string,
        count: number,
        onWindow: (digits: readonly number[], observedAt: number) => void
    ): () => void;
    fetchRecentDigits(symbol: string, count: number): Promise<number[]>;
    calculateStake(config: SignalSeekerTradeConfig, session: SessionState, balance: number): number;
    processResult(
        profit: number,
        config: SignalSeekerTradeConfig,
        session: SessionState,
        balance: number
    ): {
        session: SessionState;
        shouldStop: boolean;
        stopReason: string | null;
        mmCycleJustReset: boolean;
    };
    evaluateStops(
        config: SignalSeekerTradeConfig,
        session: SessionState
    ): { shouldStop: boolean; stopReason: string | null };
    isPurchaseBlocked(isInFlight: boolean, speed: TickSpeed, isWaitingForSettlement: boolean): boolean;
    purchase(
        params: SignalSeekerPurchaseParams,
        control: SignalSeekerPurchaseControl
    ): Promise<DigitContractPurchaseResult>;
    waitForRetry(ms: number, control: SignalSeekerPurchaseControl): Promise<boolean>;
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
    /** The hard read budget for the scan-time market-data reads
     * (ticks_history / contracts_for) — the settlement transport's
     * established zombie-socket protection applied to the scan path.
     * Defaults to the transport's 8 s budget. */
    scanReadTimeoutMs?: number;
    /** The app's standard connection revival (api_base.init(true)) —
     * invoked after repeated bounded scan-read failures so one zombie
     * socket can never park the execution loop forever. */
    reviveConnection?: (reason: string) => void;
};

/** Lab emitters the sequencer calls (all injected — no direct DOM/store access). */
export type SignalSeekerCallbacks = {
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
    onSnapshot(snapshot: SignalSeekerControllerSnapshot): void;
};

// ───────────── Constants ─────────────

const PURCHASE_MAX_ATTEMPTS = 5; // the lab's established retry burst
const PAUSE_BASE_DELAY_MS = 5_000; // bounded backoff while paused
const PAUSE_MAX_DELAY_MS = 60_000;
const SETTLEMENT_POLL_FAST_MS = 1_000;
const SETTLEMENT_POLL_MS = 3_000;
const RECENT_LIMIT = 30;

// ── Scan-read transport budget ──
// The execution loop awaits ticks_history seeds/refreshes and
// contracts_for availability checks between purchases. A half-open
// ("zombie") socket keeps readyState OPEN while a read waits FOREVER —
// the exact failure mode the settlement transport documents and bounds
// (8 s hard read budget, 3 consecutive failures → revival). The scan
// reads ride the SAME shared socket; without the same bound, ONE hung
// read after a settlement parks the whole sequencer silently while the
// run still shows RUNNING (the Stage 1-loss → Stage 2 deadlock). Every
// scan read is raced against the same hard budget; consecutive failures
// revive the connection through the app's standard reconnect path
// (rate-limited) and the wait is surfaced honestly (spec §5/§7/§8/§12).
const SIGNAL_SEEKER_SCAN_READ_TIMEOUT_MS = 8_000;
const SIGNAL_SEEKER_SCAN_READ_FAILURES_TO_REVIVE = 3;
const SIGNAL_SEEKER_SCAN_REVIVAL_MIN_INTERVAL_MS = 5_000;
const SCAN_STREAM_REBIND_DELAY_MS = 2_000;

/**
 * Errors that must never be retried and never treated as a paused market
 * condition — the established definitive list (lab purchase loop). A
 * definitive error STOPS the run with a clear reason.
 */
export const isDefinitiveSignalSeekerPurchaseError = (message: string): boolean =>
    message.includes('InputValidationFailed') ||
    message.includes('InvalidContractProposal') ||
    message.includes('Insufficient funds') ||
    message.includes('MinMax') ||
    message.includes('Authorization required');

/**
 * A buy whose acceptance status is UNKNOWN (network drop after the buy
 * request left). Never retried, never a loss — the run stops so the user
 * can reconcile broker transactions (spec §8.2: never blindly rebuy).
 */
export const isAmbiguousBuyError = (message: string): boolean =>
    /^Buy failed:/.test(message) || message === 'No buy response: missing contract ID';

// ───────────── Controller ─────────────

export type SignalSeekerController = {
    id: string;
    start(): void;
    stop(): void;
    destroy(): void;
    getSnapshot(): SignalSeekerControllerSnapshot;
};

let controllerSequence = 0;

export const createSignalSeekerController = (
    engine: SignalSeekerEngineDeps,
    callbacks: SignalSeekerCallbacks
): SignalSeekerController => {
    const id = `signal_seeker:${engine.generation}:${++controllerSequence}`;

    // ── Mutable sequencer state ──
    let active = false;
    let destroyed = false;
    // Bumped on EVERY start: in-flight awaits of a stopped run carry their
    // own token, so a stop→restart can never resume the OLD loop (the
    // classic double-loop race) nor block the new one (continuous
    // execution, spec §4/§5).
    let runId = 0;
    let phase: SignalSeekerPhase = SIGNAL_SEEKER_INITIAL_PHASE;
    // The recovery cycle's ACTIVE series (dual-series spec §3): chosen at
    // each fresh Stage 1 by the deterministic four-candidate selection
    // (§8.3) and then LOCKED for the whole cycle (never hopping
    // mid-cycle) — until Stage 3 rebinds it to its actual winning side.
    let series: SignalSeekerSeries | null = null;
    // §9 rotation record — the most recently successfully PURCHASED trade.
    // Reset only by a new run (§9.3: a run's first purchase is
    // unrestricted); never by settlement, win/loss, series change, stage
    // change or cycle completion.
    let lastPurchase: { market: string; direction: 'over' | 'under'; barrier: string; tradeId: string } | null = null;
    let rotation: SignalSeekerRotation | null = null;
    let pausedReason: string | null = null;
    let pauseAttempts = 0;
    let pauseTimer: ReturnType<typeof setTimeout> | null = null;
    let marketStatus: SignalSeekerMarketStatus = 'queued';
    let waitingForSettlement = false;
    let purchaseInFlight = false;
    let lastDigit: number | null = null;
    let tickActive = false;
    let qualificationState: SignalSeekerQualification | null = null;
    let lastEmittedQualification = '';
    let seq = 0;
    let lastResult: SignalSeekerControllerSnapshot['lastResult'] = null;
    const recent: SignalSeekerTradeRecord[] = [];
    /** §9 — availability cache. Broker-CONFIRMED availability persists
     * for the session; a NEGATIVE result (a transient contracts_for
     * failure, an API/reconnect gap) expires after 30 s so one hiccup
     * can never permanently exclude a market from every scan — the
     * silent no-purchase failure this repair removes. */
    const AVAILABILITY_NEGATIVE_TTL_MS = 30_000;
    const availabilityCache = new Map<string, boolean>();
    const availabilityCheckedAt = new Map<string, number>();
    const settlementUnsubs = new Set<() => void>();
    let closeTickStream: (() => void) | null = null;
    let tickEmitTimer: ReturnType<typeof setTimeout> | null = null;
    let tickDirty = false;

    const canDispatch = (): boolean => active && !destroyed && !engine.signal.aborted && engine.isRunActive();

    // ── Snapshot ──
    const displayNameFor = (symbol: string): string => {
        const market = engine.getEligibleMarkets().find(entry => entry.symbol === symbol);
        return market?.displayName || symbol;
    };

    // ── Purchase-time barrier resolution (dual-series spec §2) ─────────
    // The stage identity is the PHASE — the transition table is keyed by
    // phase and NEVER compares barrier digits — while the side + digit are
    // read from the LATEST committed per-series settings on every call.
    // The purchase payload and the displayed contract therefore stay in
    // lockstep, and an edit can only influence future matching-stage
    // purchases (the open contract and its settlement record are already
    // fixed at buy time). Each series sanitizes against ITS OWN defaults.
    const seriesSettings = (config: SignalSeekerTradeConfig, activeSeries: SignalSeekerSeries) => {
        const defaults = signalSeekerSeriesDefaults(activeSeries);
        const sides = normalizeSignalSeekerPredictionSides(
            activeSeries === 'B' ? config?.predictionSidesB : config?.predictionSides,
            defaults.sides
        );
        const barriers = normalizeSignalSeekerPredictionBarriers(
            activeSeries === 'B' ? config?.predictionBarriersB : config?.predictionBarriers,
            sides,
            defaults.barriers
        );
        return { sides, barriers };
    };

    const contractForSeriesStage = (
        config: SignalSeekerTradeConfig,
        activeSeries: SignalSeekerSeries,
        currentPhase: SignalSeekerPhase
    ): SignalSeekerContract => {
        const stageKey = signalSeekerStageForPhase(currentPhase);
        const { sides, barriers } = seriesSettings(config, activeSeries);
        return signalSeekerContractForSide(sides[stageKey], barriers[stageKey]);
    };

    /** Fresh Stage 1 = a NEW recovery cycle (dynamic Stage-1 spec §3):
     * BOTH modes leave the series unlocked (null) — the filter-ON gate
     * locks it on the first qualifying Stage-1 signal (§10), and the
     * filter-OFF gate locks it when the deterministic four-candidate
     * selection picks the Stage 1 opportunity (§8.3). */
    const beginFreshStage1 = (): void => {
        series = null;
    };

    // ── Adaptive Stage 1 selection and tier gates (§8) ─────────────────
    /** One evaluated candidate list per selected market, refreshed at
     * most once per rescan window — no redundant polling (§10). Cleared
     * on every new run. */
    const OFF_SCAN_STALE_MS = 1000;
    const offScanCache = new Map<
        string,
        {
            at: number;
            percentages: number[];
            sampleSize: number;
            liveDigits?: readonly number[];
            candidates: SignalSeekerOffStage1Candidate[];
        }
    >();
    // Fingerprint of every saved setting the §8 gates read — a committed
    // edit (barrier, side, threshold) invalidates the cached candidate
    // evaluations immediately, so the next scan uses LIVE config (§8.3.1).
    let offScanConfigFingerprint = '';
    const offScanConfigKey = (config: SignalSeekerTradeConfig): string =>
        JSON.stringify([
            config?.predictionSides,
            config?.predictionBarriers,
            config?.predictionSidesB,
            config?.predictionBarriersB,
            config?.predictionSideEnhancedA,
            config?.predictionBarrierEnhancedA,
            config?.predictionSideEnhancedB,
            config?.predictionBarrierEnhancedB,
            config?.filterOffStandardAvgA,
            config?.filterOffEnhancedAvgA,
            config?.filterOffEnhancedCapA,
            config?.filterOffStandardAvgB,
            config?.filterOffEnhancedAvgB,
            config?.filterOffEnhancedCapB,
        ]);

    /** Unrounded per-digit percentages from a market's OWN tick sample (§8.1). */
    const percentagesFromSample = (digits: readonly number[]): { percentages: number[]; sampleSize: number } => {
        const window = Math.max(1, Math.round(engine.getTickWindow() || 1000));
        const recent = digits.slice(-window);
        const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (const digit of recent) counts[digit] += 1;
        const sampleSize = recent.length;
        return {
            percentages: counts.map(count => (sampleSize > 0 ? (count * 100) / sampleSize : 0)),
            sampleSize,
        };
    };

    /** The SAVED Filter-OFF thresholds for one series (§8.2/§8.4). */
    const offThresholdsFor = (
        config: SignalSeekerTradeConfig,
        activeSeries: SignalSeekerSeries
    ): SignalSeekerOffThresholds =>
        activeSeries === 'B'
            ? {
                  standardAverageMax: config?.filterOffStandardAvgB ?? 10.0,
                  enhancedAverageMax: config?.filterOffEnhancedAvgB ?? 9.8,
                  enhancedDigitCap: config?.filterOffEnhancedCapB ?? 10.0,
              }
            : {
                  standardAverageMax: config?.filterOffStandardAvgA ?? 10.0,
                  enhancedAverageMax: config?.filterOffEnhancedAvgA ?? 9.8,
                  enhancedDigitCap: config?.filterOffEnhancedCapA ?? 10.0,
              };

    /** The FOUR Stage 1 candidates for one market (§8.2/§14.5): each
     * series' STANDARD candidate (its existing Stage 1 settings) and its
     * ENHANCED candidate (its own independent slot — never Stage 3). */
    const offStage1CandidatesFor = (
        config: SignalSeekerTradeConfig,
        market: string
    ): SignalSeekerOffStage1Candidate[] => {
        const settingsA = seriesSettings(config, 'A');
        const settingsB = seriesSettings(config, 'B');
        return [
            {
                series: 'A',
                tier: 'standard',
                side: settingsA.sides.stage_1_initial_over,
                barrier: settingsA.barriers.stage_1_initial_over,
                market,
                average: 0,
            },
            {
                series: 'B',
                tier: 'standard',
                side: settingsB.sides.stage_1_initial_over,
                barrier: settingsB.barriers.stage_1_initial_over,
                market,
                average: 0,
            },
            {
                series: 'A',
                tier: 'enhanced',
                side: config?.predictionSideEnhancedA ?? 'over',
                barrier: config?.predictionBarrierEnhancedA ?? 2,
                market,
                average: 0,
            },
            {
                series: 'B',
                tier: 'enhanced',
                side: config?.predictionSideEnhancedB ?? 'under',
                barrier: config?.predictionBarrierEnhancedB ?? 7,
                market,
                average: 0,
            },
        ];
    };

    /** Evaluate one candidate's §8.1 tier gate on given market data and
     * carry the candidate's unrounded losing-digit average for the §8.3
     * selection. */
    const evaluateOffCandidate = (
        candidate: SignalSeekerOffStage1Candidate,
        config: SignalSeekerTradeConfig,
        percentages: number[] | null,
        sampleSize: number,
        requiredSample: number
    ): { candidate: SignalSeekerOffStage1Candidate; qualification: SignalSeekerQualification } => {
        const qualification = evaluateSignalSeekerOffQualification(
            candidate.side,
            candidate.barrier,
            percentages,
            sampleSize,
            requiredSample,
            signalSeekerOffGateFor(candidate.tier, offThresholdsFor(config, candidate.series))
        );
        const losing = signalSeekerQualificationDigits(candidate.side, candidate.barrier);
        const average =
            percentages && sampleSize > 0
                ? losing.reduce((sum, digit) => sum + (percentages[digit] ?? 0), 0) / losing.length
                : Number.POSITIVE_INFINITY;
        return { candidate: { ...candidate, average }, qualification };
    };

    /** RECOVERY SPEC — the recovery-stage candidates for ONE market.
     * Stage 2 and Stage 4 scan the recovery series' OWN contract (Stage
     * 2 = the series Stage 1 locked; Stage 4 = the series whose side
     * Stage 3 actually executed) against the STANDARD tier — the
     * losing-digit average <= that series' saved standard maximum
     * (default 10%). Stage 3 evaluates BOTH series' Stage 3 contracts
     * INDEPENDENTLY — Over 2 (series A) and Under 7 (series B), each
     * with its own saved enhanced thresholds (average <= 9.8%, every
     * losing digit <= 10%) and the user-customized side/barrier — so
     * the strongest currently qualified side wins regardless of the
     * Stage-1 direction. */
    const offRecoveryCandidatesFor = (
        config: SignalSeekerTradeConfig,
        market: string,
        stage: SignalSeekerStageKey,
        recoverySeries: SignalSeekerSeries | null,
        currentPhase: SignalSeekerPhase
    ): SignalSeekerOffStage1Candidate[] => {
        if (stage === 'stage_3_recovery_over') {
            return (['A', 'B'] as const).map(activeSeries => {
                const stageContract = contractForSeriesStage(config, activeSeries, currentPhase);
                return {
                    series: activeSeries,
                    tier: 'enhanced' as const,
                    side: stageContract.contractType === 'DIGITUNDER' ? ('under' as const) : ('over' as const),
                    barrier: Number(stageContract.barrier),
                    market,
                    average: 0,
                };
            });
        }
        if (!recoverySeries) return [];
        const stageContract = contractForSeriesStage(config, recoverySeries, currentPhase);
        return [
            {
                series: recoverySeries,
                tier: 'standard' as const,
                side: stageContract.contractType === 'DIGITUNDER' ? ('under' as const) : ('over' as const),
                barrier: Number(stageContract.barrier),
                market,
                average: 0,
            },
        ];
    };

    const buildSnapshot = (): SignalSeekerControllerSnapshot => {
        const markets = rotation?.markets ?? [];
        const currentIndex = rotation?.currentIndex ?? 0;
        // The displayed contract ALWAYS reflects the user's currently
        // committed per-series, per-stage prediction setting (dual-series
        // spec §2) — read live, never a hard-coded default. Null while a
        // filter-ON fresh Stage 1 has not yet locked its series.
        const contract = series ? contractForSeriesStage(engine.getConfig(), series, phase) : null;
        const queue: SignalSeekerQueueEntry[] = markets.length
            ? buildSignalSeekerQueue(markets, currentIndex, displayNameFor, symbol => {
                  if (symbol === currentSignalSeekerMarket(rotation!)) return marketStatus;
                  if (
                      availabilityCache.get(symbol) === false &&
                      Date.now() - (availabilityCheckedAt.get(symbol) ?? 0) <= AVAILABILITY_NEGATIVE_TTL_MS
                  )
                      return 'unavailable';
                  return 'queued';
              })
            : [];
        const activeStatuses = [
            'active_subscribed',
            'active_subscribing',
            'active_trading',
            'active_settlement',
            'active_paused',
            'error',
        ];
        const nextEntry = queue.find(entry => !activeStatuses.includes(entry.status));
        return {
            running: active,
            pausedReason,
            phase,
            series,
            contract,
            marketSymbol: rotation ? currentSignalSeekerMarket(rotation) : null,
            marketName: rotation ? displayNameFor(currentSignalSeekerMarket(rotation) ?? '') : null,
            marketStatus,
            position: markets.length ? currentIndex + 1 : 0,
            eligibleCount: markets.length,
            nextMarket: nextEntry ? { symbol: nextEntry.symbol, displayName: nextEntry.displayName } : null,
            waitingForSettlement,
            purchaseInFlight,
            lastResult,
            recent: [...recent],
            tickStatus: tickActive ? 'subscribed' : markets.length && active ? 'subscribing' : 'idle',
            lastDigit,
            qualification: qualificationState,
        };
    };

    const emit = (): void => {
        if (destroyed) return;
        callbacks.onSnapshot(buildSnapshot());
    };

    const emitTickThrottled = (): void => {
        tickDirty = true;
        if (tickEmitTimer) return;
        tickEmitTimer = setTimeout(() => {
            tickEmitTimer = null;
            if (!tickDirty) return;
            tickDirty = false;
            emit();
        }, 500);
    };

    // ── Bounded scan reads (the loop's own zombie-socket protection) ──
    // Race every scan-time market-data read against the hard budget. A
    // timeout is counted; the caller receives the safe transient answer
    // (empty sample / unavailable) so the loop keeps cycling and the
    // scan reports an honest DATA wait instead of parking forever.
    // Consecutive timeouts surface the stall once and then revive the
    // connection through the app's standard reconnect path — the same
    // protection the settlement transport applies to its own reads.
    let scanReadFailures = 0;
    let scanStallNotified = false;
    let lastScanRevivalAt = 0;
    let scanRebindTimer: ReturnType<typeof setTimeout> | null = null;

    const boundScanRead = async <T>(label: string, read: Promise<T>, onTimeout: () => T): Promise<T> => {
        const budget = Math.max(1, Math.round(engine.scanReadTimeoutMs ?? SIGNAL_SEEKER_SCAN_READ_TIMEOUT_MS));
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
            const timeout = new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(`scan read timeout: ${label}`)), budget);
            });
            const value = await Promise.race([read, timeout]);
            scanReadFailures = 0; // a healthy read resets the streak
            if (scanStallNotified) {
                scanStallNotified = false;
                emit();
            }
            return value;
        } catch (error) {
            if (!(error instanceof Error) || !error.message.startsWith('scan read timeout:')) {
                throw error; // a real fast reject — the caller's handler treats it as transient
            }
            scanReadFailures += 1;
            if (!scanStallNotified) {
                scanStallNotified = true;
                callbacks.notify(
                    'Signal Seeker — a market data read timed out; the run keeps monitoring and revives the connection if it persists.',
                    'signal_seeker_data_stall'
                );
                emit();
            }
            if (scanReadFailures >= SIGNAL_SEEKER_SCAN_READ_FAILURES_TO_REVIVE) {
                scanReadFailures = 0;
                const now = Date.now();
                if (now - lastScanRevivalAt >= SIGNAL_SEEKER_SCAN_REVIVAL_MIN_INTERVAL_MS) {
                    lastScanRevivalAt = now;
                    callbacks.notify(
                        'Signal Seeker — market data stopped responding; reviving the connection.',
                        'signal_seeker_data_revival'
                    );
                    try {
                        engine.reviveConnection?.(`scan read timeout: ${label}`);
                    } catch {
                        /* revival is best-effort — the bounded reads keep retrying */
                    }
                    // The revival replaces the api instance the owned tick
                    // stream's listener is welded to (the settlement
                    // transport re-binds for the same reason) — re-open
                    // the current market's stream once init settles.
                    if (scanRebindTimer) clearTimeout(scanRebindTimer);
                    scanRebindTimer = setTimeout(() => {
                        scanRebindTimer = null;
                        if (!canDispatch()) return;
                        ensureTickStream(rotation ? (currentSignalSeekerMarket(rotation) ?? '') : '');
                    }, SCAN_STREAM_REBIND_DELAY_MS);
                }
            }
            return onTimeout();
        } finally {
            if (timer) clearTimeout(timer);
        }
    };

    // ── Owned tick stream (the ACTIVE market only — never one per row) ──
    // Selection display data only: the stage qualification itself runs on
    // each market's OWN independently fetched tick sample (the §8 scan).
    const ensureTickStream = (symbol: string): void => {
        if (engine.openMarketWindow) {
            const window = marketWindows.get(symbol);
            tickActive = isCurrentWindow(symbol);
            lastDigit = window?.digits[window.digits.length - 1] ?? null;
            return;
        }
        closeTickStream?.();
        closeTickStream = null;
        tickActive = false;
        lastDigit = null;
        lastEmittedQualification = '';
        if (!symbol || !canDispatch()) {
            emit();
            return;
        }
        marketStatus = 'active_subscribing';
        emit();
        closeTickStream = engine.openTickStream(symbol, ({ digit, active: streamActive }) => {
            if (streamActive && !tickActive) {
                tickActive = true;
                if (marketStatus === 'active_subscribing') marketStatus = 'active_subscribed';
                emit();
            } else if (!streamActive && tickActive) {
                tickActive = false;
                emit();
            }
            if (digit !== null) {
                lastDigit = digit;
                emitTickThrottled();
            }
        });
    };

    const closeOwnedStreams = (): void => {
        closeTickStream?.();
        closeTickStream = null;
        tickActive = false;
        if (tickEmitTimer) {
            clearTimeout(tickEmitTimer);
            tickEmitTimer = null;
        }
    };

    // ── Availability (per-run cache; the engine's contracts_for cache backs it) ──
    const isMarketAvailable = async (symbol: string): Promise<boolean> => {
        const cached = availabilityCache.get(symbol);
        if (cached !== undefined) {
            // Positives persist; negatives expire so the market re-joins
            // the scan automatically once the transient cause clears.
            if (cached || Date.now() - (availabilityCheckedAt.get(symbol) ?? 0) <= AVAILABILITY_NEGATIVE_TTL_MS) {
                return cached;
            }
        }
        let available = false;
        try {
            const types = await boundScanRead(
                'contracts_for',
                engine.getMarketContractTypes(symbol),
                () => [] as string[]
            );
            available = types.includes('DIGITOVER') && types.includes('DIGITUNDER');
        } catch {
            available = false;
        }
        availabilityCache.set(symbol, available);
        availabilityCheckedAt.set(symbol, Date.now());
        return available;
    };

    /**
     * Re-sync the rotation to the CURRENT eligible selection (the user may
     * add or remove markets mid-run — dual-series spec §14.8 requires an
     * automatic resume when an alternative becomes eligible). The current
     * market keeps its position when still eligible; otherwise the first
     * eligible market takes over. Returns false when nothing is eligible.
     */
    const refreshRotationFromSelection = (): boolean => {
        const eligible = engine.getEligibleMarkets().map(entry => entry.symbol);
        if (!eligible.length) {
            rotation = null;
            return false;
        }
        const current = rotation ? currentSignalSeekerMarket(rotation) : null;
        const keepIndex = current ? eligible.indexOf(current) : -1;
        rotation = createSignalSeekerRotation(eligible);
        if (keepIndex >= 0) rotation = withSignalSeekerIndex(rotation, keepIndex);
        return true;
    };

    /**
     * Advance the rotation to the next AVAILABLE market (skipping
     * unavailable symbols without trades or losses — spec §5.2). Returns
     * null + reason when no distinct eligible market is available. The
     * user's CURRENT selection is re-synced before giving up, so a market
     * added mid-wait resumes the run automatically (§14.8).
     */
    const advanceToNextAvailable = async (): Promise<string | null> => {
        if (!rotation && !refreshRotationFromSelection()) return 'No eligible markets selected';
        const seek = async (source: SignalSeekerRotation): Promise<string | null> => {
            for (let step = 1; step <= source.markets.length; step += 1) {
                const index = (source.currentIndex + step) % source.markets.length;
                if (index === source.currentIndex) break; // only one market exists
                if (await isMarketAvailable(source.markets[index])) {
                    rotation = { ...source, currentIndex: index };
                    return null;
                }
            }
            return source.markets.length > 1
                ? 'No next eligible market: all other selected markets are unavailable'
                : 'No next eligible market: only one market is selected';
        };
        const first = await seek(rotation!);
        if (first === null) return null;
        // The selection may have changed since the rotation was built —
        // re-sync once and retry before pausing (§14.8). When nothing
        // changed the retry is cheap (availability is cached) and returns
        // the same explicit reason.
        if (!refreshRotationFromSelection() || !rotation) return 'No eligible markets selected';
        return seek(rotation!);
    };

    /** One paced gate-scan step shared by BOTH filter modes: advance the
     * rotation to the next available market (one step per pass, one full
     * cycle per stage, then a periodic rescan so data stays current) — a
     * blocked market never executes blind. When no distinct other market
     * exists the caller keeps waiting in place, monitoring (§8.5/§9.2). */
    // ── Pause (bounded backoff; never spins, never a synthetic loss) ──
    /** §9 — an UNEXPECTED rejection inside the sequencer loop must
     * NEVER kill execution silently (the loop is fired with `void`):
     * surface it as a paused run — notify + emit + the existing bounded
     * backoff retry — so the user sees it and the run recovers on its
     * own when the transient cause clears. */
    const reportLoopFailure = (error: unknown, run: number): void => {
        if (destroyed || runId !== run) return;
        pause(`Unexpected execution error: ${error instanceof Error ? error.message : String(error)}`, run);
    };
    const pause = (reason: string, run: number): void => {
        if (!canDispatch()) return;
        pausedReason = reason;
        marketStatus = 'active_paused';
        // Surface the reason once (replace_key keeps repeated pauses calm)
        // — the run stays alive and retries with a bounded backoff.
        callbacks.notify(
            `Signal Seeker paused — ${reason}. The session keeps running and retries with a bounded backoff; it never trades while paused.`,
            'signal_seeker_paused'
        );
        emit();
        const delay = Math.min(PAUSE_MAX_DELAY_MS, PAUSE_BASE_DELAY_MS * 2 ** Math.min(pauseAttempts, 5));
        pauseAttempts += 1;
        pauseTimer = setTimeout(() => {
            pauseTimer = null;
            if (!canDispatch() || runId !== run) return;
            pausedReason = null;
            void runLoop().catch((error: unknown) => reportLoopFailure(error, run));
        }, delay);
    };

    /** Stake selection — the EXISTING lab semantics, byte-identical. */
    const stakeForTrade = (config: SignalSeekerTradeConfig, session: SessionState, balance: number): number =>
        config.stakeMode === 'percentage' && config.mmType === 'none'
            ? engine.calculateStake(config, session, balance)
            : session.currentStake;

    // ── Settlement of one owned contract ──
    const awaitSettlement = (
        purchase: DigitContractPurchaseResult,
        contract: SignalSeekerContract
    ): Promise<{ profit: number; settledContract: Record<string, unknown> | null }> =>
        new Promise(resolve => {
            let settled = false;
            const finish = (profit: number, settledContractData: Record<string, unknown> | null) => {
                if (settled) return;
                settled = true; // first-wins — duplicate events are ignored (spec test 11)
                settlementUnsubs.delete(unsubscribe);
                resolve({ profit, settledContract: settledContractData });
            };
            const expiryEpoch = purchase.buy_time
                ? engine.computeExpiry(
                      purchase.buy_time,
                      engine.getConfig().purchaseDuration,
                      engine.getConfig().durationUnit
                  )
                : null;
            const { unsubscribe } = engine.subscribeSettlement(
                purchase.contract_id,
                (profit, settledContract) => {
                    settlementUnsubs.delete(unsubscribe);
                    finish(profit, settledContract);
                },
                engine.getConfig().durationUnit === 't' ? SETTLEMENT_POLL_FAST_MS : SETTLEMENT_POLL_MS,
                liveContract => {
                    // Live updates reach the drawer only while the run owns
                    // the contract — a stopped run never re-attaches.
                    if (canDispatch())
                        callbacks.publishLiveContract({
                            ...liveContract,
                            id: (liveContract as Record<string, unknown>).contract_id || purchase.contract_id,
                            contract_type: contract.contractType,
                            shortcode: contract.contractType,
                        });
                },
                expiryEpoch,
                { completeOnExpiry: true, refreshOnExpiry: true }
            );
            settlementUnsubs.add(unsubscribe);
        });

    // ── The sequencer loop ──
    const runLoop = async (): Promise<void> => {
        // Run-scoped liveness: every await in this loop re-checks ITS OWN
        // generation. A stopped-then-restarted session therefore cannot
        // resume the old loop's awaits (duplicate trades) and cannot be
        // blocked by them either.
        const myRun = runId;
        const loopActive = (): boolean => canDispatch() && myRun === runId;
        const waitForCandidate = () =>
            engine.openMarketWindow ? waitForMarket() : new Promise<void>(resolve => setTimeout(resolve, 250));
        /** §8 shared scan refresh — ONE fetch per selected market per
         * rescan window, cached together with the market's OWN window
         * percentages so the Stage-1 selection AND the recovery-stage
         * scans reuse the same independent per-market data (statistics
         * are never combined across markets; the engine's own
         * rate-limited fetcher and subscriptions do the polling).
         * Returns false when the run ended. */
        const ensureOffScanFresh = async (
            activeConfig: SignalSeekerTradeConfig,
            scannable: string[],
            requiredSample: number
        ): Promise<boolean> => {
            const now = Date.now();
            const fingerprint = offScanConfigKey(activeConfig);
            if (fingerprint !== offScanConfigFingerprint) {
                // A committed settings edit — every cached evaluation
                // is stale; recompute from the current config.
                offScanConfigFingerprint = fingerprint;
                offScanCache.clear();
            }
            for (const scanned of scannable) {
                // Only AVAILABLE markets take part in any selection
                // (unavailable ones are skipped without a loss, exactly
                // like the pre-purchase check).
                const available = engine.openMarketWindow
                    ? marketWindows.get(scanned)?.available
                    : await isMarketAvailable(scanned);
                if (!available) {
                    offScanCache.delete(scanned);
                    continue;
                }
                const cached = offScanCache.get(scanned);
                if (!engine.openMarketWindow && cached && now - cached.at <= OFF_SCAN_STALE_MS) continue;
                const window = marketWindows.get(scanned);
                if (engine.openMarketWindow && !isCurrentWindow(scanned)) {
                    offScanCache.delete(scanned);
                    continue;
                }
                const sample = window
                    ? window.digits
                    : await boundScanRead(
                          'tick history',
                          engine.fetchRecentDigits(scanned, requiredSample),
                          () => [] as number[]
                      );
                if (!loopActive()) return false;
                const { percentages, sampleSize } = percentagesFromSample(sample);
                offScanCache.set(scanned, {
                    at: Date.now(),
                    liveDigits: window?.digits,
                    percentages,
                    sampleSize,
                    candidates: offStage1CandidatesFor(activeConfig, scanned).map(original => {
                        const evaluated = evaluateOffCandidate(
                            original,
                            activeConfig,
                            percentages,
                            sampleSize,
                            requiredSample
                        );
                        return {
                            ...evaluated.candidate,
                            qualified: evaluated.qualification.state === 'ready',
                            average:
                                evaluated.qualification.state === 'ready'
                                    ? evaluated.candidate.average
                                    : Number.POSITIVE_INFINITY,
                        };
                    }),
                });
            }
            return true;
        };
        while (loopActive()) {
            refreshMarketWindows();
            const config = engine.getConfig();

            // 1. Risk limits immediately before EVERY purchase (spec §7).
            const stops = engine.evaluateStops(config, engine.getSession());
            if (stops.shouldStop) {
                callbacks.notify(`Signal Seeker stopped — ${stops.stopReason}.`);
                callbacks.requestStop(stops.stopReason ?? 'risk limit');
                return;
            }

            // 2. Serialize: never while a purchase is in flight or a
            //    settlement is still owed — INCLUDING one tracked by a
            //    PREVIOUS run of this session after a stop→restart. A
            //    completed trade always triggers the next execution, but
            //    overlapping purchases are forbidden (spec §2/§5).
            if (
                purchaseInFlight ||
                waitingForSettlement ||
                engine.isPurchaseBlocked(purchaseInFlight, config.tickSpeed, engine.getSession().isWaitingForSettlement)
            ) {
                await new Promise(resolve => setTimeout(resolve, 250));
                continue;
            }

            // 3. Rotation bootstrap (first eligible selected market).
            if (!rotation) {
                const eligible = engine.getEligibleMarkets();
                if (!eligible.length) {
                    pause('No eligible markets selected — choose markets in the Auto Market Monitor', myRun);
                    return;
                }
                rotation = createSignalSeekerRotation(eligible.map(entry => entry.symbol));
                ensureTickStream(currentSignalSeekerMarket(rotation) ?? '');
                continue; // re-enter with the tick status resolved
            }

            let symbol = currentSignalSeekerMarket(rotation);
            if (!symbol) {
                pause('No eligible markets selected', myRun);
                return;
            }
            marketStatus = purchaseInFlight ? marketStatus : 'active_subscribed';

            // 4. Verify the market supports the exact digit contracts before
            //    attempting purchase (spec §5.1) — skip unavailable markets
            //    WITHOUT a loss or a phase change (spec test 13).
            if (!engine.openMarketWindow && !(await isMarketAvailable(symbol))) {
                if (!loopActive()) return;
                const skipReason = await advanceToNextAvailable();
                if (!loopActive()) return;
                if (skipReason) {
                    pause(skipReason, myRun);
                    return;
                }
                ensureTickStream(currentSignalSeekerMarket(rotation!) ?? '');
                emit();
                continue;
            }

            // Purchase-time contract resolution (dual-series spec §2): the
            // stage comes from the state machine; the side + digit are read
            // from the LATEST committed settings of the ACTIVE series —
            // never a stale closure or default. At a fresh Stage 1 with the
            // filter ON the series is not locked yet (null): the gate below
            // assesses BOTH series' Stage 1 contracts and the first ready
            // signal locks the series for the whole recovery cycle (§10).
            let selectedCandidate: SignalSeekerOffStage1Candidate | undefined;
            let contract: SignalSeekerContract | null = series ? contractForSeriesStage(config, series, phase) : null;

            // 4.5 THE ONE CONSISTENT PERCENTAGE QUALIFICATION (dual-series
            //     spec §8 — the former Market Qualification Filter and its
            //     conditional execution were removed entirely): Stage 1
            //     ALWAYS runs the deterministic four-candidate selection
            //     (§8.3) and recovery stages ALWAYS run the fast qualified
            //     recovery scan (§8.4) — each market's OWN independently
            //     collected sample against its tier average gates, strict
            //     rotation, strongest-qualified selection, revalidation
            //     before the order. No pointer breakout, no per-digit
            //     gate, no filter-mode branches anywhere.
            qualificationState = null;
            if (signalSeekerStageForPhase(phase) === 'stage_1_initial_over') {
                // §8.3 — Stage 1: ALWAYS the DETERMINISTIC four-candidate
                // selection. Scan every ready selected market
                // OTHER than the immediately previously purchased one,
                // evaluate all four configured Stage 1 candidates against
                // their own tier gates, then choose: the ENHANCED tier when
                // ANY enhanced candidate qualifies, otherwise the STANDARD
                // tier; within the tier the LOWEST unrounded losing-digit
                // average; exact ties by cyclic market order beginning
                // after the last purchased market, then Series A before B.
                // No randomness, no forced alternation (§14.11).
                const requiredSample = Math.max(1, Math.round(engine.getTickWindow() || 1000));
                const eligibleSymbols = engine.getEligibleMarkets().map(entry => entry.symbol);
                const lastMarket = lastPurchase?.market ?? null;
                const scannable = eligibleSymbols.filter(entry => !lastMarket || entry !== lastMarket);
                if (!(await ensureOffScanFresh(config, scannable, requiredSample))) return;
                const collectQualified = (): SignalSeekerOffStage1Candidate[] =>
                    scannable.flatMap(scanned =>
                        (offScanCache.get(scanned)?.candidates ?? []).filter(entry => entry.qualified)
                    );
                let winner = selectSignalSeekerOffStage1(collectQualified(), eligibleSymbols, lastMarket);
                // §8.3.4 — revalidate the winner against a FRESH same-market
                // sample immediately before the order; on failure remove it
                // and recompute the selection from current data — never the
                // blind runner-up.
                while (winner && !engine.openMarketWindow) {
                    const fresh = await boundScanRead(
                        'tick history',
                        engine.fetchRecentDigits(winner.market, requiredSample),
                        () => null as number[] | null
                    );
                    if (!loopActive()) return;
                    if (!fresh) {
                        // The revalidation read hung — NEVER order on the
                        // cached sample: drop to the honest wait below and
                        // let the next pass rescan with fresh data.
                        winner = null;
                        break;
                    }
                    const { percentages, sampleSize } = percentagesFromSample(fresh);
                    const revalidated = evaluateOffCandidate(winner, config, percentages, sampleSize, requiredSample);
                    if (revalidated.qualification.state === 'ready') break;
                    offScanCache.set(winner.market, {
                        at: Date.now(),
                        percentages,
                        sampleSize,
                        candidates: offStage1CandidatesFor(config, winner.market).map(original => {
                            const evaluated = evaluateOffCandidate(
                                original,
                                config,
                                percentages,
                                sampleSize,
                                requiredSample
                            );
                            return {
                                ...evaluated.candidate,
                                qualified: evaluated.qualification.state === 'ready',
                                average:
                                    evaluated.qualification.state === 'ready'
                                        ? evaluated.candidate.average
                                        : Number.POSITIVE_INFINITY,
                            };
                        }),
                    });
                    winner = selectSignalSeekerOffStage1(collectQualified(), eligibleSymbols, lastMarket);
                }
                if (!winner) {
                    // §8.5 — RUNNING but WAITING: keep every selected market
                    // under monitoring; resume the same stage when a valid
                    // different market qualifies. Never lower a threshold.
                    qualificationState = {
                        state: 'waiting',
                        reason: 'Waiting for a qualified Stage 1 candidate',
                    };
                    const key = `${qualificationState.state}:${qualificationState.reason}`;
                    if (key !== lastEmittedQualification) {
                        lastEmittedQualification = key;
                        emit();
                    }
                    await waitForCandidate();
                    continue;
                }
                // Lock the winner's series and jump the rotation to its
                // market so the purchase and the UI reflect the choice.
                // The rotation is re-synced first: the user's selection may
                // have changed since it was built (§14.8 auto-resume).
                series = winner.series;
                selectedCandidate = winner;
                contract = signalSeekerContractForSide(winner.side, winner.barrier);
                const winnerIndex = eligibleSymbols.indexOf(winner.market);
                if (rotation && winnerIndex >= 0) {
                    if (!rotation.markets.includes(winner.market)) refreshRotationFromSelection();
                    const syncedIndex = rotation ? rotation.markets.indexOf(winner.market) : -1;
                    if (rotation && syncedIndex >= 0) rotation = withSignalSeekerIndex(rotation, syncedIndex);
                }
                ensureTickStream(winner.market);
                // The pass-local symbol must track the jump — the §9.2
                // purchase-time rotation check below evaluates the market
                // the purchase will ACTUALLY use (the winner's), never the
                // stale pass-entry market.
                symbol = winner.market;
                qualificationState = { state: 'ready', reason: '' };
            } else {
                // RECOVERY SPEC — STAGES 2/3/4: the FAST
                // QUALIFIED RECOVERY SCAN. Immediately after the confirmed
                // loss, scan every OTHER eligible selected market (never
                // the immediately preceding purchased market) on its OWN
                // independently maintained digit distribution and pick the
                // STRONGEST currently qualified candidate:
                //   Stage 2 — the recovery series' OWN Stage 2 contract
                //     (Over series → Under 6; Under series → Over 3; the
                //     user's saved side/barrier), qualified when the
                //     relevant digit percentage average <= the series'
                //     saved standard maximum (default 10%).
                //   Stage 3 — BOTH Stage 3 sides evaluated independently:
                //     Over 2 (series A) and Under 7 (series B), each on
                //     its own saved enhanced gate (average <= 9.8%, every
                //     losing digit <= 10%) — the winning side REBINDS the
                //     recovery series so Stage 4 follows the side that
                //     actually executed, never the Stage-1 direction.
                //   Stage 4 — the rebound series' Stage 4 contract
                //     (Stage 3 Over 2 loss → Under 6; Stage 3 Under 7 loss
                //     → Over 3) with the same fast standard-tier scan.
                // Lower qualifying averages execute first; the best
                // available candidate is taken immediately (no waiting for
                // a possibly better one, no pointer breakouts, no extra
                // confirmation). When NOTHING qualifies the run stays
                // RUNNING and keeps monitoring — it never pauses, never
                // buys unqualified, and executes automatically the moment
                // a valid different market qualifies. The purchase uses
                // the scan statistics ALREADY MAINTAINED (<=1 s old and
                // fully qualified) — no extra pre-order fetch: the v2
                // reference executed the moment its live window
                // qualified, and an additional sequential round-trip only
                // delayed recovery trades (§10). Stage 1's §8.3.4
                // fresh-sample revalidation is signal-seeking and stays
                // untouched. Every consecutive trade uses a different
                // market (§9.2 below enforces it at purchase time too).
                const recoveryStage = signalSeekerStageForPhase(phase);
                const stageLabel =
                    recoveryStage === 'stage_2_first_under'
                        ? 'Stage 2'
                        : recoveryStage === 'stage_3_recovery_over'
                          ? 'Stage 3'
                          : 'Stage 4';
                const requiredSample = Math.max(1, Math.round(engine.getTickWindow() || 1000));
                const eligibleSymbols = engine.getEligibleMarkets().map(entry => entry.symbol);
                const lastMarket = lastPurchase?.market ?? null;
                const scannable = eligibleSymbols.filter(entry => !lastMarket || entry !== lastMarket);
                if (!(await ensureOffScanFresh(config, scannable, requiredSample))) return;
                // §10 — the scan evaluates every candidate against its
                // tier gate and reports WHY nothing qualified, so the run
                // can differentiate a data wait from a qualification wait
                // (§9) instead of one opaque label.
                const scanRecovery = (): {
                    qualified: SignalSeekerOffStage1Candidate[];
                    dataPending: number;
                    blockedCount: number;
                    bestAverage: number | null;
                } => {
                    const qualified: SignalSeekerOffStage1Candidate[] = [];
                    let dataPending = 0;
                    let blockedCount = 0;
                    let bestAverage: number | null = null;
                    for (const scanned of scannable) {
                        const cached = offScanCache.get(scanned);
                        if (!cached) continue;
                        for (const original of offRecoveryCandidatesFor(
                            config,
                            scanned,
                            recoveryStage,
                            series,
                            phase
                        )) {
                            const evaluated = evaluateOffCandidate(
                                original,
                                config,
                                cached.percentages,
                                cached.sampleSize,
                                requiredSample
                            );
                            if (evaluated.qualification.state === 'waiting') {
                                dataPending += 1;
                                continue;
                            }
                            if (evaluated.qualification.state === 'ready') {
                                qualified.push({
                                    ...evaluated.candidate,
                                    qualified: true,
                                    average: evaluated.candidate.average,
                                });
                                continue;
                            }
                            blockedCount += 1;
                            if (bestAverage === null || evaluated.candidate.average < bestAverage) {
                                bestAverage = evaluated.candidate.average;
                            }
                        }
                    }
                    return { qualified, dataPending, blockedCount, bestAverage };
                };
                const { qualified, dataPending, blockedCount, bestAverage } = scanRecovery();
                const winner = selectSignalSeekerOffStage1(qualified, eligibleSymbols, lastMarket);
                if (!winner) {
                    // No qualified DIFFERENT market yet: remain RUNNING,
                    // keep every selected market under monitoring, and
                    // execute automatically when one qualifies. Never
                    // lower a threshold, never pause, never buy unqualified.
                    // §9 — the wait is DIFFERENTIATED and honest: when every
                    // scanned candidate still lacks a full analysis window
                    // the run reports a DATA wait; otherwise it surfaces
                    // the strongest unqualified average so the user sees
                    // how far the best market is from qualifying.
                    const waitSuffix =
                        qualified.length === 0 && blockedCount === 0 && dataPending > 0
                            ? ' — analysis windows still filling'
                            : bestAverage !== null
                              ? ` — best average ${bestAverage.toFixed(2)}%`
                              : '';
                    qualificationState = {
                        state: 'waiting',
                        reason: `Waiting for a qualified ${stageLabel} market${waitSuffix}`,
                    };
                    const key = `${qualificationState.state}:${qualificationState.reason}`;
                    if (key !== lastEmittedQualification) {
                        lastEmittedQualification = key;
                        emit();
                    }
                    await waitForCandidate();
                    continue;
                }
                // Stage 3 REBINDS the recovery series to the side that
                // actually qualified strongest — Stage 4 then follows the
                // EXECUTED side (Over 2 → Under 6; Under 7 → Over 3).
                // Stages 2/4 keep their inherited series. This changes
                // ONLY the series binding: the stage progression, the
                // transition table and Stage 1 itself are untouched.
                if (recoveryStage === 'stage_3_recovery_over') {
                    series = winner.side === 'over' ? 'A' : 'B';
                }
                selectedCandidate = winner;
                contract = signalSeekerContractForSide(winner.side, winner.barrier);
                const winnerIndex = eligibleSymbols.indexOf(winner.market);
                if (rotation && winnerIndex >= 0) {
                    if (!rotation.markets.includes(winner.market)) refreshRotationFromSelection();
                    const syncedIndex = rotation ? rotation.markets.indexOf(winner.market) : -1;
                    if (rotation && syncedIndex >= 0) rotation = withSignalSeekerIndex(rotation, syncedIndex);
                }
                ensureTickStream(winner.market);
                // The pass-local symbol tracks the jump — the §9.2
                // purchase-time check below evaluates the market the
                // purchase will ACTUALLY use.
                symbol = winner.market;
                qualificationState = { state: 'ready', reason: '' };
            }
            if (!contract) {
                // Unreachable: the scan path always locks a series before
                // resolving its contract. Kept total for the type system.
                pause('No active series contract — retrying', myRun);
                return;
            }

            // 4.6 §9 rotation — enforced at PURCHASE TIME so every path
            // (fresh passes, post-settlement, pause retries) obeys it:
            // NO purchase — Stage 1 through Stage 4 — may repeat the most
            // recently purchased market, regardless of direction. The
            // scans already exclude it and select the strongest
            // qualifying DIFFERENT market; this check remains as the
            // final safety net (a previously traded market may be reused
            // once another market has been purchased in between).
            const rotationBlocked = lastPurchase !== null && symbol === lastPurchase.market;
            if (rotationBlocked) {
                const skipReason = await advanceToNextAvailable();
                if (!loopActive()) return;
                if (skipReason) {
                    pause(skipReason, myRun);
                    return;
                }
                ensureTickStream(currentSignalSeekerMarket(rotation!) ?? '');
                emit();
                continue; // re-enter on the new market — full safeguards re-run
            }

            // A scan can outlive a settings edit or market deselection.
            // Re-enter selection before sending an order from the old snapshot.
            if (!loopActive()) return;
            if (engine.getConfig() !== config) continue;
            if (!engine.getEligibleMarkets().some(market => market.symbol === symbol)) {
                refreshRotationFromSelection();
                continue;
            }

            const liveSnapshot = offScanCache.get(symbol)?.liveDigits;
            const isSelectionCurrent = () => {
                if (
                    !loopActive() ||
                    engine.getConfig() !== config ||
                    !engine.getEligibleMarkets().some(market => market.symbol === symbol)
                )
                    return false;
                if (!engine.openMarketWindow) return true;
                const window = marketWindows.get(symbol);
                if (
                    !window?.available ||
                    !isCurrentWindow(symbol) ||
                    !selectedCandidate ||
                    monitorCount !== Math.max(1, Math.round(engine.getTickWindow() || 1000))
                )
                    return false;
                if (liveSnapshot === window.digits) return true;
                const { percentages, sampleSize } = percentagesFromSample(window.digits);
                return (
                    evaluateOffCandidate(selectedCandidate, config, percentages, sampleSize, monitorCount).qualification
                        .state === 'ready'
                );
            };
            if (!isSelectionCurrent()) continue;

            const session = engine.getSession();
            if (engine.evaluateStops(config, session).shouldStop) continue;

            // 5. Stake from the shared MM engine on the ONE tool session.
            const balance = engine.getBalance();
            const stake = stakeForTrade(config, session, balance);
            if (!(stake > 0)) {
                callbacks.reportError(
                    'Signal Seeker stopped — the computed stake is not a positive amount. Check Trade Settings.'
                );
                callbacks.requestStop('invalid stake');
                return;
            }
            const currency = engine.getCurrency();
            const displayName = displayNameFor(symbol);

            // 6. Purchase exactly once (retry burst per the engine's policy).
            purchaseInFlight = true;
            marketStatus = 'active_trading';
            emit();
            callbacks.setPurchaseInFlight(true);
            const control: SignalSeekerPurchaseControl = { shouldContinue: isSelectionCurrent, signal: engine.signal };
            const record: SignalSeekerTradeRecord = {
                seq: ++seq,
                symbol,
                displayName,
                displayLabel: contract.displayLabel,
                contractType: contract.contractType,
                barrier: contract.barrier,
                stake,
                contractId: '',
                outcome: null,
                profit: null,
                phaseBefore: phase,
                advanced: null,
                at: Date.now(),
            };
            let result: DigitContractPurchaseResult | null = null;
            let lastError = '';
            for (let attempt = 1; attempt <= PURCHASE_MAX_ATTEMPTS; attempt += 1) {
                if (!isSelectionCurrent()) break;
                result = await engine.purchase(
                    {
                        symbol,
                        currency,
                        stake,
                        contractType: contract.contractType,
                        barrier: Number(contract.barrier),
                        duration: config.purchaseDuration,
                        durationUnit: config.durationUnit,
                    },
                    control
                );
                if (result && !result.error) break;
                lastError = result?.error || 'Unknown error';
                if (isDefinitiveSignalSeekerPurchaseError(lastError)) break;
                if (isAmbiguousBuyError(lastError)) break; // never rebuy an ambiguous buy (spec §8.2)
                if (!engine.shouldRetryPurchase(lastError) || attempt === PURCHASE_MAX_ATTEMPTS) break;
                const mayRetry = await engine.waitForRetry(1000 * 2 ** (attempt - 1), control);
                if (!mayRetry) break;
            }
            purchaseInFlight = false;
            callbacks.setPurchaseInFlight(false);
            if (!loopActive()) {
                // Stopped mid-flight. An ACCEPTED contract is still real:
                // track its settlement with no next auto-buy (spec §8.2).
                // The loop also OWNS a settlement from here on, so a later
                // restart waits for it instead of overlapping purchases.
                if (result && !result.error) {
                    record.contractId = result.contract_id;
                    rememberRecord(record);
                    rememberPurchaseRecord(symbol, contract, result.contract_id);
                    marketStatus = 'active_settlement';
                    waitingForSettlement = true;
                    emit();
                    const { profit, settledContract } = await awaitSettlement(result, contract);
                    if (destroyed) return;
                    waitingForSettlement = false;
                    callbacks.publishSettledContract({
                        ...(settledContract ?? buildFallbackSettled(result, profit)),
                        id: result.contract_id,
                        contract_type: contract.contractType,
                        shortcode: contract.contractType,
                        underlying_symbol: symbol,
                        display_name: displayName,
                        is_sold: true,
                        is_completed: true,
                        buy_price: result.buy_price,
                        payout: result.payout,
                        profit,
                    });
                    callbacks.journalResult(profit);
                    marketStatus = 'queued';
                    emit();
                }
                return;
            }
            if (!result || result.error || !result.contract_id) {
                if (isAmbiguousBuyError(lastError) || (result && !result.error && !result.contract_id)) {
                    // Reconciliation before any retry — never blindly rebuy.
                    callbacks.reportError(
                        'Signal Seeker stopped — purchase status unknown. Verify broker transactions before starting a new session.'
                    );
                    callbacks.requestStop('purchase status unknown');
                    return;
                }
                if (!isSelectionCurrent()) continue;
                if (isDefinitiveSignalSeekerPurchaseError(lastError)) {
                    callbacks.reportError(`Signal Seeker stopped — purchase rejected: ${lastError}`);
                    callbacks.requestStop(lastError);
                    return;
                }
                // Technical fault (not a loss, no rotation): bounded backoff,
                // then retry the SAME step (spec §8.2).
                pause(`purchase error — ${lastError}; retrying`, myRun);
                return;
            }

            // 7. Accepted — attach the canonical settlement tracking.
            record.contractId = result.contract_id;
            rememberRecord(record);
            rememberPurchaseRecord(symbol, contract, result.contract_id);
            callbacks.markOpenContract(true);
            callbacks.journalPurchase({
                longcode: describePurchasedContract(
                    contract,
                    symbol,
                    stake,
                    config.durationUnit,
                    config.purchaseDuration
                ),
                transaction_id: result.transaction_ids?.buy,
            });
            const expiryEpoch = result.buy_time
                ? engine.computeExpiry(result.buy_time, config.purchaseDuration, config.durationUnit)
                : null;
            callbacks.setActiveContract(
                expiryEpoch,
                config.durationUnit === 't',
                config.durationUnit === 't' ? config.purchaseDuration : undefined
            );
            // Initial open-contract snapshot for the Summary drawer (the
            // same first-emit the shared pipeline makes; live updates follow
            // through the settlement stream's onLiveUpdate).
            callbacks.publishLiveContract({
                contract_id: result.contract_id,
                id: result.contract_id,
                contract_type: contract.contractType,
                shortcode: contract.contractType,
                longcode: describePurchasedContract(
                    contract,
                    symbol,
                    stake,
                    config.durationUnit,
                    config.purchaseDuration
                ),
                underlying_symbol: symbol,
                display_name: displayName,
                purchase_time: result.buy_time,
                date_start: result.buy_time,
                date_expiry: expiryEpoch,
                tick_count: config.durationUnit === 't' ? config.purchaseDuration : undefined,
                tick_passed: 0,
                is_sold: 0,
                is_expired: 0,
                status: 'open',
                buy_price: result.buy_price,
                payout: result.payout,
                bid_price: result.buy_price,
                profit: 0,
                sell_price: 0,
                transaction_ids: result.transaction_ids ? { ...result.transaction_ids } : undefined,
            });
            waitingForSettlement = true;
            marketStatus = 'active_settlement';
            engine.commitSession({ ...engine.getSession(), isWaitingForSettlement: true });
            emit();

            const { profit, settledContract } = await awaitSettlement(result, contract);
            if (destroyed) return;
            callbacks.markOpenContract(false);
            callbacks.setActiveContract(null, true);
            waitingForSettlement = false;

            // ── Canonical settled record → drawer (correction spec §4) ──
            // The engine deliberately forwards only NON-terminal updates to
            // onLiveUpdate; the standard tools emit the settled contract to
            // the drawer from their onSettled (lab settlement path). Signal
            // Seeker MUST do the same on EVERY path, or Transactions keeps
            // the row open (is_completed false → profit 0) — the reported
            // shadow records. The settled broker payload carries the entry/
            // exit spots, sell time and terminal status the drawer renders.
            const publishSettled = (): void => {
                callbacks.publishSettledContract({
                    ...(settledContract ?? buildFallbackSettled(result, profit)),
                    id: result.contract_id,
                    contract_type: contract.contractType,
                    shortcode: contract.contractType,
                    underlying_symbol: symbol,
                    display_name: displayName,
                    is_sold: true,
                    is_completed: true,
                    buy_price: result.buy_price,
                    payout: result.payout,
                    profit,
                    transaction_ids: {
                        ...((settledContract as Record<string, unknown> | null)?.transaction_ids ?? {}),
                        ...(result.transaction_ids ?? {}),
                    },
                });
            };

            // Stopped while the contract was open — or settled under a run
            // that a stop→restart already superseded: track truthfully, no
            // sound, no MM, no transition, no next auto-buy from THIS loop
            // (spec §8.2). The session's settlement lock is RELEASED either
            // way — a stale lock would leave the next start visually active
            // yet silently blocked from every purchase (spec §4).
            if (!loopActive()) {
                publishSettled();
                callbacks.journalResult(profit);
                waitingForSettlement = false;
                engine.commitSession({ ...engine.getSession(), isWaitingForSettlement: false });
                marketStatus = 'queued';
                emit();
                return;
            }

            // 8. Settlement processing FIRST (MM/TP/SL), then the sequencer
            //    transition (spec §8.1 #6).
            callbacks.playSettlementSound(profit);
            callbacks.journalResult(profit);
            publishSettled();
            const settleBalance = engine.getBalance();
            const settleConfig = engine.getConfig();
            const processed = engine.processResult(profit, settleConfig, engine.getSession(), settleBalance);
            const newSession = processed.session;
            newSession.isWaitingForSettlement = false;
            engine.commitSession(newSession);
            record.profit = profit; // the REAL realized amount — never a 0.00 placeholder
            record.outcome = profit > 0 ? 'WIN' : 'LOSS';
            lastResult = { symbol, displayLabel: contract.displayLabel, outcome: record.outcome, profit };
            pauseAttempts = 0; // a full cycle completed — reset the backoff

            if (processed.shouldStop) {
                callbacks.notify(`Signal Seeker stopped — ${processed.stopReason}.`);
                callbacks.requestStop(processed.stopReason ?? 'risk limit');
                emit();
                return;
            }

            // 9. Apply the transition table EXACTLY ONCE (spec §4.2).
            const action = transitionSignalSeeker(phase, record.outcome!);
            phase = action.nextPhase;
            // A fresh Stage 1 is a NEW recovery cycle (dynamic Stage-1
            // spec §3): the series unlocks and the deterministic four-
            // candidate selection picks the next Stage 1 opportunity
            // (§8.3 — no randomness).
            if (phase === SIGNAL_SEEKER_INITIAL_PHASE) {
                beginFreshStage1();
            }
            // §9 rotation — the IMMEDIATE next purchase is evaluated
            // against the last-purchase record (never reset by settlement,
            // win/loss, series change, stage change or cycle completion):
            // NO post-settlement rotation move is imposed — the recovery
            // scan itself selects the next market (the strongest
            // qualifying one that is NOT the immediately preceding
            // purchase), so a temporary lack of qualifying markets leaves
            // the run RUNNING and monitoring instead of pausing, and a
            // single selected market simply waits. Stage 1's own scan
            // handles its exclusion.
            record.advanced = false;
            marketStatus = 'active_subscribed';
            ensureTickStream(currentSignalSeekerMarket(rotation!) ?? '');
            emit();
            // Loop continues — back-to-back as soon as permitted after
            // settlement (no artificial delay, one contract at a time).
        }
    };

    const rememberRecord = (record: SignalSeekerTradeRecord): void => {
        recent.unshift(record);
        if (recent.length > RECENT_LIMIT) recent.length = RECENT_LIMIT;
    };

    /** §9.3 + §6.1 — remember a broker-ACCEPTED purchase: the rotation
     * record (the most recent successful purchase, evaluated by the
     * IMMEDIATE next purchase) and the consumed pointer pair (that exact
     * pair can never trigger another entry). */
    const rememberPurchaseRecord = (
        purchasedSymbol: string,
        purchased: SignalSeekerContract,
        contractId: string
    ): void => {
        lastPurchase = {
            market: purchasedSymbol,
            direction: purchased.contractType === 'DIGITUNDER' ? 'under' : 'over',
            barrier: purchased.barrier,
            tradeId: contractId,
        };
    };

    const describePurchasedContract = (
        contract: SignalSeekerContract,
        symbol: string,
        stake: number,
        unit: DurationUnit,
        duration: number
    ): string =>
        `${contract.displayLabel} — final digit ${contract.contractType === 'DIGITOVER' ? 'above' : 'below'} ${contract.barrier} on ${symbol}, ${duration}${unit} @ ${stake.toFixed(2)} ${engine.getCurrency()}`;

    const buildFallbackSettled = (purchase: DigitContractPurchaseResult, profit: number): Record<string, unknown> => ({
        contract_id: purchase.contract_id,
        id: purchase.contract_id,
        buy_price: purchase.buy_price,
        payout: purchase.payout,
        profit,
        is_sold: true,
        is_completed: true,
    });

    const marketWindows = new Map<
        string,
        {
            digits: readonly number[];
            observedAt: number;
            startedAt: number;
            available: boolean | undefined;
            close: () => void;
        }
    >();
    let monitorTimer: ReturnType<typeof setInterval> | undefined;
    const lastWindowAttempt = new Map<string, number>();
    let monitorCount = 0;
    let wakeSelection: (() => void) | undefined;

    const waitForMarket = (): Promise<void> =>
        new Promise(resolve => {
            const timer = setTimeout(finish, 250);
            function finish() {
                clearTimeout(timer);
                if (wakeSelection === finish) wakeSelection = undefined;
                resolve();
            }
            wakeSelection = finish;
        });

    const refreshMarketWindows = (): void => {
        if (!engine.openMarketWindow || !canDispatch()) return;
        const count = Math.max(1, Math.round(engine.getTickWindow() || 1000));
        const selected = new Set(engine.getEligibleMarkets().map(entry => entry.symbol));
        const now = Date.now();
        for (const [symbol, window] of marketWindows) {
            if (
                count === monitorCount &&
                selected.has(symbol) &&
                (window.available !== false || now - window.startedAt < AVAILABILITY_NEGATIVE_TTL_MS) &&
                now - (window.observedAt || window.startedAt) < LIVE_FEED_STALE_AFTER_MS
            )
                continue;
            marketWindows.delete(symbol);
            window.close();
        }
        monitorCount = count;
        // Bound concurrent bootstrap work to the history adapter's existing three slots.
        let pending = [...marketWindows.values()].filter(
            window => !window.observedAt || window.available === undefined
        ).length;
        const ordered = [...selected].sort((a, b) => (lastWindowAttempt.get(a) ?? 0) - (lastWindowAttempt.get(b) ?? 0));
        for (const symbol of ordered) {
            if (pending >= 3) break;
            if (marketWindows.has(symbol)) continue;
            const window = {
                digits: [] as readonly number[],
                observedAt: 0,
                startedAt: now,
                available: undefined as boolean | undefined,
                close: () => {},
            };
            marketWindows.set(symbol, window);
            lastWindowAttempt.set(symbol, now);
            pending += 1;
            void isMarketAvailable(symbol).then(available => {
                if (marketWindows.get(symbol) !== window) return;
                window.available = available;
                wakeSelection?.();
            });
            window.close = engine.openMarketWindow(symbol, count, (digits, observedAt) => {
                if (!canDispatch() || marketWindows.get(symbol) !== window) return;
                window.digits = digits;
                window.observedAt = observedAt;
                if (rotation && currentSignalSeekerMarket(rotation) === symbol) {
                    tickActive = !!observedAt;
                    lastDigit = digits[digits.length - 1] ?? null;
                    emitTickThrottled();
                }
                wakeSelection?.();
            });
        }
    };

    const isCurrentWindow = (symbol: string): boolean => {
        const window = marketWindows.get(symbol);
        return !!window?.observedAt && Date.now() - window.observedAt < LIVE_FEED_STALE_AFTER_MS;
    };

    // ── Public controls ──
    const start = (): void => {
        if (destroyed || active) return;
        // A start with NO live settlement tracking must never inherit a
        // stale isWaitingForSettlement lock (left by a destroyed run or a
        // killed connection) — it would silently block every purchase and
        // look "running" while never trading (spec §4). When a settlement
        // IS still being tracked (stop→restart while a contract was open),
        // the lock stays: the serialization guard holds the new loop until
        // that settlement resolves — never an overlapping purchase.
        if (engine.getSession().isWaitingForSettlement && settlementUnsubs.size === 0 && !waitingForSettlement) {
            engine.commitSession({ ...engine.getSession(), isWaitingForSettlement: false });
        }
        // §9.3 — a run's FIRST purchase carries no previous-market
        // restriction: the rotation record is scoped to the run.
        lastPurchase = null;
        // The run starts at an unlocked fresh Stage 1: the deterministic
        // four-candidate selection locks it (§8.3).
        beginFreshStage1();
        offScanCache.clear();
        runId += 1;
        active = true;
        if (engine.openMarketWindow) monitorTimer = setInterval(refreshMarketWindows, LIVE_FEED_WATCHDOG_INTERVAL_MS);
        emit();
        const run = runId;
        void runLoop().catch((error: unknown) => reportLoopFailure(error, run));
    };

    const stop = (): void => {
        // Stop prevents every NEW purchase promptly; an owned open contract
        // keeps its settlement subscription (self-completes, no next buy).
        active = false;
        clearInterval(monitorTimer);
        monitorTimer = undefined;
        const windows = [...marketWindows.values()];
        marketWindows.clear();
        lastWindowAttempt.clear();
        windows.forEach(window => window.close());
        wakeSelection?.();
        if (pauseTimer) {
            clearTimeout(pauseTimer);
            pauseTimer = null;
        }
        if (scanRebindTimer) {
            clearTimeout(scanRebindTimer);
            scanRebindTimer = null;
        }
        scanReadFailures = 0;
        scanStallNotified = false;
        pausedReason = null;
        qualificationState = null;
        lastEmittedQualification = '';
        closeOwnedStreams();
        marketStatus = 'queued';
        emit();
    };

    const destroy = (): void => {
        stop();
        destroyed = true;
        settlementUnsubs.forEach(unsubscribe => unsubscribe());
        settlementUnsubs.clear();
    };

    return { id, start, stop, destroy, getSnapshot: buildSnapshot };
};

import {
    type DigitContractPurchaseResult,
    discoverStrategyMarkets,
    getLastDigitForSymbol,
    type PredictionSide,
    purchaseDigitContract,
    subscribeToContractSettlement,
} from '../digit-trading-lab/digit-trading-engine';
import { APDExecutionArbiter } from './engine/execution-arbiter';
import { APDPatternEngine } from './engine/pattern-engine';
import { APDRecoveryLedgerStore, calculateSystematicRecoveryStake, makeRecoveryKey } from './engine/recovery-ledger';
import type { AnyDigitTrendState, DigitTrendSnapshot } from './trend/types';
import { compareAutoModeSignals, describeAutoSignalRoute } from './auto-mode';
import {
    contractTypeForPrediction,
    getEnabledPredictions,
    getSignalQualificationTargetId,
    isAPDMarketEnabled,
    isAPDSignalQualityEligible,
    validateAPDConfig,
} from './configuration';
import { globalSocketScheduler } from './socket-scheduler';
import { DigitTrendEngine, evaluateTrendEntry, filterTrendEligiblePatterns, selectUserEligibleTrend } from './trend';
import type {
    APDConfig,
    APDEvent,
    APDMarketSnapshot,
    APDPattern,
    APDPredictionTarget,
    APDRecoveryLedger,
    APDSessionSummary,
    APDSignal,
    APDTick,
} from './types';

type APDRawTick = {
    quote: number | string;
    epoch: number | string;
    symbol?: string;
};

type DerivResponse = {
    error?: { message?: string };
    history?: { prices?: Array<number | string>; times?: Array<number | string> };
    subscription?: { id?: string | number };
    tick?: APDRawTick;
};

type DerivSocketPayload = DerivResponse & { msg_type?: string };
type DerivMessage = DerivSocketPayload & { data?: DerivSocketPayload };

export type DerivApi = {
    send: (request: Record<string, unknown>) => Promise<DerivResponse>;
    onMessage?: () => {
        subscribe: (callback: (message: DerivMessage) => void) => { unsubscribe?: () => void };
    };
    connection?: {
        addEventListener?: (event: string, callback: () => void) => void;
        removeEventListener?: (event: string, callback: () => void) => void;
    };
};

/** ES2021 String.prototype.replaceAll is outside the ES2020 lib target; model it locally for message formatting. */
type ReplaceAllCapableString = string & { replaceAll(searchValue: string, replaceValue: string): string };

type APDRuntimeDependencies = {
    api: () => DerivApi | null | undefined;
    getBalance: () => number;
    getCurrency: () => string;
    getLoginId: () => string;
    onSummary: (summary: APDSessionSummary) => void;
    onEvent: (event: APDEvent) => void;
    onContract: (contract: Record<string, unknown>) => void;
    onContractStatus: (contract: Record<string, unknown>) => void;
};

type MarketWorker = {
    symbol: string;
    displayName: string;
    engine: APDPatternEngine;
    trendEngine: DigitTrendEngine | null;
    trendSnapshot: DigitTrendSnapshot | null;
    trendState: AnyDigitTrendState | null;
    trendTargets: APDPredictionTarget[];
    subscriptionId: string | null;
    generation: number;
    state: APDMarketSnapshot['state'];
    latestDigit: number | null;
    lastUpdatedAt: number;
};

type ActiveExecution = {
    signal: APDSignal;
    round: number;
    reservationRelease: () => void;
    contractId: string | null;
};

type PendingImmediateRecovery = {
    source: APDSignal;
    ledger: APDRecoveryLedger;
};

type SystematicRecoveryState = {
    active: boolean;
    cycleId: number;
    cyclePnl: number;
    lossCount: number;
    recoveryTrades: number;
    resetAfterNextRecoveryTrade: boolean;
    pendingActivationId: string | null;
    lastLossMarket: string | null;
};

const makeSystematicRecoveryState = (): SystematicRecoveryState => ({
    active: false,
    cycleId: 0,
    cyclePnl: 0,
    lossCount: 0,
    recoveryTrades: 0,
    resetAfterNextRecoveryTrade: false,
    pendingActivationId: null,
    lastLossMarket: null,
});

const HISTORY_BATCH_LIMIT = 1_000;
const HISTORY_BATCH_DELAY_MS = 250;
const SIGNAL_BATCH_DELAY_MS = 35;
const SUMMARY_RENDER_INTERVAL_MS = 250;
const MARKET_RETRY_DELAY_MS = 3_000;
const RECOVERY_RETRY_DELAY_MS = 750;

const yieldToRenderer = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

const waitForAbortableDelay = (milliseconds: number, signal?: AbortSignal): Promise<void> =>
    new Promise(resolve => {
        if (signal?.aborted) {
            resolve();
            return;
        }
        const finish = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', finish);
            resolve();
        };
        const timer = setTimeout(finish, milliseconds);
        signal?.addEventListener('abort', finish, { once: true });
    });

const makeSessionId = (): string => `apd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Builds the pattern engine's analysis plan.
 *
 * Baseline (commit a37c6ada behaviour): every prediction analyses its own
 * user-configured barrier and executes itself.
 *
 * Advanced signal qualification: when a prediction carries an explicit
 * qualification digit, the QUALIFICATION boundary becomes the sole analysis
 * root for it — the prediction barrier is never self-analysed — while the
 * trigger still purchases the user's own prediction contract. Executors are
 * therefore returned separately so the engine can resolve their contract
 * configuration at signal time without analysing them.
 */
export const collectSignalRouting = (
    predictions: APDPredictionTarget[]
): {
    targets: APDPredictionTarget[];
    bindings: Map<string, string[]>;
    executorTargets: Map<string, APDPredictionTarget>;
} => {
    const targets: APDPredictionTarget[] = [];
    const rootIds = new Set<string>();
    const bindings = new Map<string, string[]>();
    const executorTargets = new Map<string, APDPredictionTarget>();
    const synthesizedRoots = new Map<string, APDPredictionTarget>();
    predictions.forEach(target => {
        const qualificationId = getSignalQualificationTargetId(target);
        const executors = bindings.get(qualificationId);
        if (executors) executors.push(target.id);
        else bindings.set(qualificationId, [target.id]);
        if (qualificationId !== target.id) {
            // Advanced mode: this prediction is executed from its
            // qualification analysis; it must never analyse itself.
            executorTargets.set(target.id, target);
            if (!rootIds.has(qualificationId)) {
                if (!synthesizedRoots.has(qualificationId)) {
                    const [kind, digit] = qualificationId.split(':');
                    synthesizedRoots.set(qualificationId, {
                        ...target,
                        id: qualificationId,
                        kind: kind as APDPredictionTarget['kind'],
                        barrier: Number(digit),
                        rank: undefined,
                        signalQualificationDigit: undefined,
                        signalQualificationKind: undefined,
                        enabled: true,
                        moneyManagement: { ...target.moneyManagement },
                    });
                }
            }
        }
    });
    predictions.forEach(target => {
        const qualificationId = getSignalQualificationTargetId(target);
        if (qualificationId === target.id) {
            // Plain prediction — analyses its own barrier exactly as before.
            if (!rootIds.has(target.id)) {
                rootIds.add(target.id);
                targets.push(target);
            }
        }
    });
    synthesizedRoots.forEach((root, id) => {
        if (!rootIds.has(id)) {
            rootIds.add(id);
            targets.push(root);
        }
    });
    return { targets, bindings, executorTargets };
};

const cloneSummary = (summary: APDSessionSummary): APDSessionSummary => ({
    ...summary,
    markets: summary.markets.map(market => ({
        ...market,
        patterns: market.patterns.map(pattern => ({
            ...pattern,
            context: [...pattern.context],
            distribution: [...pattern.distribution],
        })),
        trend: market.trend ? (JSON.parse(JSON.stringify(market.trend)) as AnyDigitTrendState) : null,
    })),
});

export class APDRuntime {
    private config: APDConfig | null = null;
    private sessionId: string | null = null;
    private controller: AbortController | null = null;
    private readonly workers = new Map<string, MarketWorker>();
    private readonly arbiter = new APDExecutionArbiter();
    private readonly recovery = new APDRecoveryLedgerStore();
    private readonly predictionById = new Map<string, APDPredictionTarget>();
    private readonly activeExecutions = new Map<string, ActiveExecution>();
    private readonly pendingImmediateRecoveries = new Map<string, PendingImmediateRecovery>();
    private immediateRecoveryOwnerKey: string | null = null;
    private systematicRecovery = makeSystematicRecoveryState();
    private systematicRecoveryCycleSequence = 0;
    private readonly systematicPendingSettlements = new Set<string>();
    private readonly settlementUnsubscribers = new Map<string, () => void>();
    private messageSubscription: { unsubscribe?: () => void } | null = null;
    private signalQueue: APDSignal[] = [];
    private signalQueueTimer: ReturnType<typeof setTimeout> | null = null;
    private retryTimers = new Set<ReturnType<typeof setTimeout>>();
    private publishTimer: ReturnType<typeof setTimeout> | null = null;
    private lastPublishedAt = 0;
    private connectionOpenHandler: (() => void) | null = null;
    private connectionCloseHandler: (() => void) | null = null;
    private summary: APDSessionSummary = {
        runState: 'stopped',
        sessionId: null,
        startedAt: null,
        stoppedAt: null,
        stopReason: null,
        markets: [],
        activeTrades: 0,
        totalTrades: 0,
        wins: 0,
        losses: 0,
        sessionPnl: 0,
    };

    constructor(private readonly dependencies: APDRuntimeDependencies) {}

    setTrendFilterEnabled(enabled: boolean): boolean {
        if (
            !this.config ||
            this.config.runtimeMode !== 'auto' ||
            !this.sessionId ||
            !this.isSessionActive(this.sessionId) ||
            !['warming_up', 'scanning'].includes(this.summary.runState) ||
            this.summary.activeTrades > 0
        ) {
            return false;
        }
        if (this.config.trendFilterEnabled === enabled) return true;

        // A queued signal was qualified under the previous policy. Discard it
        // instead of allowing a policy change to revive or reinterpret it.
        this.clearSignalQueue();
        this.config.trendFilterEnabled = enabled;
        this.workers.forEach(worker => {
            if (enabled) {
                const trendEngine = new DigitTrendEngine({ historySize: this.config!.historySize });
                const trendSnapshot = trendEngine.seed(worker.engine.getTicks());
                worker.trendEngine = trendEngine;
                worker.trendSnapshot = trendSnapshot;
                worker.trendState = selectUserEligibleTrend(trendSnapshot, worker.trendTargets).state;
            } else {
                worker.trendEngine = null;
                worker.trendSnapshot = null;
                worker.trendState = null;
            }
            worker.state = this.getVisiblePatterns(worker).some(pattern => pattern.state === 'armed')
                ? 'armed'
                : 'scanning';
        });
        this.syncMarketSummaries();
        this.publishSummary(true);
        this.emit({
            name: 'APD_TREND_FILTER_CHANGED',
            timestamp: Date.now(),
            sessionId: this.sessionId,
            message: enabled
                ? 'Digit Trend Filter enabled for current Auto scanning. Existing market histories were reused.'
                : 'Digit Trend Filter disabled for current Auto scanning. Baseline APD qualification is active.',
            details: { enabled },
        });
        return true;
    }

    async start(config: APDConfig): Promise<void> {
        const errors = validateAPDConfig(config);
        if (errors.length) throw new Error(errors.join(' '));
        if (!this.dependencies.api()) throw new Error('Deriv connection is not ready.');
        if (!this.dependencies.getLoginId()) throw new Error('Connect a Deriv account before starting APD.');

        this.stop('Starting a new APD session.', false);
        this.config = JSON.parse(JSON.stringify(config)) as APDConfig;
        this.sessionId = makeSessionId();
        this.controller = new AbortController();
        const enabledPredictions = getEnabledPredictions(this.config);
        const marketDiscovery = discoverStrategyMarkets(
            Array.from(new Set(enabledPredictions.map(target => target.kind as PredictionSide)))
        );
        this.workers.clear();
        this.recovery.clear();
        this.systematicRecovery = makeSystematicRecoveryState();
        this.systematicPendingSettlements.clear();
        this.predictionById.clear();
        getEnabledPredictions(this.config).forEach(target => this.predictionById.set(target.id, target));
        this.arbiter.start(this.sessionId);
        this.summary = {
            runState: 'starting',
            sessionId: this.sessionId,
            startedAt: Date.now(),
            stoppedAt: null,
            stopReason: null,
            markets: [],
            activeTrades: 0,
            totalTrades: 0,
            wins: 0,
            losses: 0,
            sessionPnl: 0,
        };
        this.publishSummary(true);

        this.installTransportHandlers();
        const {
            targets: enginePredictions,
            bindings: signalBindings,
            executorTargets,
        } = collectSignalRouting(enabledPredictions);
        const discoveredMarkets = await marketDiscovery;
        if (!this.isSessionActive(this.sessionId)) return;
        const markets = discoveredMarkets.filter(market => isAPDMarketEnabled(this.config!, market.symbol));
        if (!markets.length) throw new Error('No supported digit markets are currently available.');

        markets.forEach(market => {
            const marketContractTypes = new Set(market.contractTypes);
            const supportedPredictions = enginePredictions.filter(target =>
                marketContractTypes.has(contractTypeForPrediction(target))
            );
            if (!supportedPredictions.length) return;
            const supportedRootIds = new Set(supportedPredictions.map(target => target.id));
            // Executors may only ride on a root this market actually analyses,
            // and their own contract type must be tradable on it as well.
            const marketExecutorTargets = new Map<string, APDPredictionTarget>();
            executorTargets.forEach((config, executorId) => {
                if (
                    supportedRootIds.has(getSignalQualificationTargetId(config)) &&
                    marketContractTypes.has(contractTypeForPrediction(config))
                ) {
                    marketExecutorTargets.set(executorId, config);
                }
            });
            const engine = new APDPatternEngine({
                sessionId: this.sessionId!,
                symbol: market.symbol,
                displayName: market.display_name,
                historySize: this.config!.historySize,
                duration: this.config!.duration,
                maximumNormalRounds: this.config!.maximumNormalRounds,
                targets: supportedPredictions,
                detector: this.config!.detector,
                signalBindings,
                executorTargetsById: marketExecutorTargets,
                onEvent: event => this.emit(event),
            });
            const trendEngine = this.config!.trendFilterEnabled
                ? new DigitTrendEngine({ historySize: this.config!.historySize })
                : null;
            const trendSnapshot = trendEngine?.getSnapshot() ?? null;
            this.workers.set(market.symbol, {
                symbol: market.symbol,
                displayName: market.display_name,
                engine,
                trendEngine,
                trendSnapshot,
                trendState: trendSnapshot ? selectUserEligibleTrend(trendSnapshot, supportedPredictions).state : null,
                trendTargets: supportedPredictions,
                subscriptionId: null,
                generation: 0,
                state: 'warming_up',
                latestDigit: null,
                lastUpdatedAt: Date.now(),
            });
        });
        this.syncMarketSummaries();
        this.summary.runState = 'warming_up';
        this.publishSummary(true);
        await this.warmWorkers(this.sessionId);
        if (!this.isSessionActive(this.sessionId)) return;
        this.summary.runState = 'scanning';
        this.publishSummary(true);
        this.emit({
            name: 'APD_MARKET_WARMED',
            timestamp: Date.now(),
            sessionId: this.sessionId,
            message: `APD is scanning ${this.workers.size} supported digit markets independently.`,
            details: { markets: this.workers.size },
        });
    }

    stop(reason = 'Stopped by user.', publish = true): void {
        const stoppedSessionId = this.sessionId;
        if (this.summary.runState !== 'stopped') this.summary.runState = 'stopping';
        this.controller?.abort();
        this.controller = null;
        this.arbiter.stop();
        this.activeExecutions.forEach((execution, activationId) => {
            if (execution.contractId !== null) return;
            execution.reservationRelease();
            this.activeExecutions.delete(activationId);
        });
        this.clearSignalQueue();
        this.pendingImmediateRecoveries.clear();
        this.immediateRecoveryOwnerKey = null;
        this.systematicRecovery = makeSystematicRecoveryState();
        this.systematicPendingSettlements.clear();
        this.retryTimers.forEach(timer => clearTimeout(timer));
        this.retryTimers.clear();
        this.messageSubscription?.unsubscribe?.();
        this.messageSubscription = null;
        this.removeTransportHandlers();

        const api = this.dependencies.api();
        this.workers.forEach(worker => {
            worker.generation += 1;
            worker.state = 'disconnected';
            if (worker.subscriptionId && api) {
                try {
                    void api.send({ forget: worker.subscriptionId });
                } catch {
                    /* best effort */
                }
            }
            worker.subscriptionId = null;
        });
        this.workers.clear();
        this.signalQueue = [];
        this.sessionId = null;
        this.config = null;
        this.predictionById.clear();
        this.recovery.clear();
        this.summary.runState = 'stopped';
        this.summary.sessionId = null;
        this.summary.stoppedAt = Date.now();
        this.summary.stopReason = reason;
        this.summary.markets = [];
        this.summary.activeTrades = 0;
        if (publish) {
            this.emit({
                name: 'APD_SESSION_STOPPED',
                timestamp: Date.now(),
                sessionId: stoppedSessionId || undefined,
                message: reason,
            });
            this.publishSummary(true);
        }
    }

    dispose(): void {
        this.stop('APD workspace closed.', false);
        this.settlementUnsubscribers.forEach(unsubscribe => unsubscribe());
        this.settlementUnsubscribers.clear();
        if (this.publishTimer) clearTimeout(this.publishTimer);
        this.publishTimer = null;
    }

    getSummary(): APDSessionSummary {
        return cloneSummary(this.summary);
    }

    private isSessionActive(sessionId: string | null): boolean {
        return Boolean(
            sessionId &&
            this.sessionId === sessionId &&
            this.controller &&
            !this.controller.signal.aborted &&
            this.summary.runState !== 'stopped' &&
            this.summary.runState !== 'stopping'
        );
    }

    private installTransportHandlers(): void {
        const api = this.dependencies.api();
        if (!api) return;
        this.messageSubscription =
            api.onMessage?.()?.subscribe(message => this.handleTransportMessage(message)) || null;
        this.connectionCloseHandler = () => this.handleDisconnect();
        this.connectionOpenHandler = () => this.handleReconnect();
        api.connection?.addEventListener?.('close', this.connectionCloseHandler);
        api.connection?.addEventListener?.('open', this.connectionOpenHandler);
    }

    private removeTransportHandlers(): void {
        const api = this.dependencies.api();
        if (this.connectionCloseHandler) api?.connection?.removeEventListener?.('close', this.connectionCloseHandler);
        if (this.connectionOpenHandler) api?.connection?.removeEventListener?.('open', this.connectionOpenHandler);
        this.connectionCloseHandler = null;
        this.connectionOpenHandler = null;
    }

    private handleDisconnect(): void {
        if (!this.sessionId) return;
        // P2: report the chaos event to the shared scheduler so BOTH this
        // runtime's retry pacing and the standalone manager's queue spacing
        // stretch together — the close→refetch→close loop cannot sustain.
        globalSocketScheduler.noteSocketClose();
        this.clearSignalQueue();
        this.workers.forEach(worker => {
            worker.generation += 1;
            worker.subscriptionId = null;
            worker.state = 'disconnected';
            worker.engine.reset();
            worker.trendEngine?.reset();
            worker.trendSnapshot = worker.trendEngine?.getSnapshot() ?? null;
            worker.trendState = worker.trendSnapshot
                ? selectUserEligibleTrend(worker.trendSnapshot, worker.trendTargets).state
                : null;
        });
        this.syncMarketSummaries();
        this.publishSummary(true);
    }

    private handleReconnect(): void {
        const sessionId = this.sessionId;
        if (!this.isSessionActive(sessionId)) return;
        this.summary.runState = 'warming_up';
        this.publishSummary(true);
        void this.warmWorkers(sessionId!).then(() => {
            if (!this.isSessionActive(sessionId)) return;
            this.summary.runState = 'scanning';
            this.publishSummary(true);
        });
    }

    private async warmWorkers(sessionId: string): Promise<void> {
        const workers = Array.from(this.workers.values());
        if (!this.isSessionActive(sessionId)) return;
        // Queue every independent worker immediately. The global socket
        // scheduler still spaces all network operations, while one slow market
        // can no longer prevent later markets from beginning their warm-up.
        await Promise.all(workers.map(worker => this.warmWorker(worker, sessionId)));
    }

    private async warmWorker(worker: MarketWorker, sessionId: string): Promise<void> {
        // P1: the transport phase (history fetch + subscribe) runs through
        // the GLOBAL governed scheduler's priority lane, so reconnects can
        // never burst requests regardless of how many layers are active.
        // Scheduling only changes WHEN bytes hit the wire — the warm
        // sequence itself is byte-for-byte the protected baseline flow.
        await globalSocketScheduler.enqueuePriority(() => this.performWarmWorker(worker, sessionId));
    }

    private async performWarmWorker(worker: MarketWorker, sessionId: string): Promise<void> {
        const generation = ++worker.generation;
        worker.state = 'warming_up';
        try {
            const history = await this.fetchHistory(worker.symbol, this.config!.historySize, sessionId, generation);
            if (!this.isWorkerCurrent(worker, sessionId, generation)) return;
            await yieldToRenderer();
            if (!this.isWorkerCurrent(worker, sessionId, generation)) return;
            worker.engine.seed(history);
            worker.trendSnapshot = worker.trendEngine?.seed(history) ?? null;
            worker.trendState = worker.trendSnapshot
                ? selectUserEligibleTrend(worker.trendSnapshot, worker.trendTargets).state
                : null;
            await yieldToRenderer();
            if (!this.isWorkerCurrent(worker, sessionId, generation)) return;
            worker.latestDigit = history.at(-1)?.digit ?? null;
            worker.state = 'scanning';
            worker.lastUpdatedAt = Date.now();
            await this.subscribeWorker(worker, sessionId, generation);
        } catch (error) {
            if (!this.isWorkerCurrent(worker, sessionId, generation)) return;
            worker.state = 'disconnected';
            this.scheduleWorkerRetry(worker, sessionId);
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId,
                market: worker.symbol,
                message: `${worker.displayName} is temporarily unavailable; APD will retry it.`,
                details: { reason: error instanceof Error ? error.message : String(error) },
            });
        } finally {
            this.syncMarketSummaries();
            this.publishSummary();
        }
    }

    private async fetchHistory(
        symbol: string,
        count: number,
        sessionId: string,
        generation: number
    ): Promise<APDTick[]> {
        const rows: APDTick[] = [];
        let end: number | 'latest' = 'latest';
        while (rows.length < count) {
            const worker = this.workers.get(symbol);
            if (!worker || !this.isWorkerCurrent(worker, sessionId, generation))
                throw new Error('History request cancelled.');
            const response = await this.dependencies.api()?.send({
                ticks_history: symbol,
                end,
                style: 'ticks',
                count: Math.min(HISTORY_BATCH_LIMIT, count - rows.length),
                adjust_start_time: 1,
            });
            if (response?.error) throw new Error(response.error.message || 'Tick history request failed.');
            const prices = response?.history?.prices || [];
            const times = response?.history?.times || [];
            if (!prices.length || prices.length !== times.length) break;
            for (let index = 0; index < prices.length; index += 1) {
                const digit = getLastDigitForSymbol(prices[index], symbol);
                const epoch = Number(times[index]);
                const price = Number(prices[index]);
                if (digit === null || !Number.isFinite(epoch) || !Number.isFinite(price)) continue;
                rows.push({ digit, epoch, price });
            }
            const earliest = Math.min(...times.map(Number).filter(Number.isFinite));
            if (!Number.isFinite(earliest)) break;
            end = earliest - 1;
            if (rows.length < count) await waitForAbortableDelay(HISTORY_BATCH_DELAY_MS, this.controller?.signal);
        }
        const unique = new Map<string, APDTick>();
        rows.forEach(tick => unique.set(`${tick.epoch}|${tick.price}`, tick));
        const ticks = Array.from(unique.values())
            .sort((left, right) => left.epoch - right.epoch)
            .slice(-count);
        if (ticks.length < Math.min(count, this.config!.detector.minimumObservations * 3)) {
            throw new Error(`Only ${ticks.length} valid ticks were available.`);
        }
        return ticks;
    }

    private async subscribeWorker(worker: MarketWorker, sessionId: string, generation: number): Promise<void> {
        const api = this.dependencies.api();
        if (!api || !this.isWorkerCurrent(worker, sessionId, generation)) return;
        // P3 (F-D): never leave the previous server subscription orphaned —
        // forget it BEFORE requesting a new one so only one live stream for
        // this symbol can feed the null-id acceptance window below.
        if (worker.subscriptionId) {
            const staleId = worker.subscriptionId;
            worker.subscriptionId = null;
            try {
                void api.send({ forget: staleId });
            } catch {
                /* best-effort */
            }
        }
        const response = await api.send({ ticks: worker.symbol, subscribe: 1 });
        const subscriptionId = response?.subscription?.id ? String(response.subscription.id) : null;
        if (!this.isWorkerCurrent(worker, sessionId, generation) || response?.error) {
            if (subscriptionId) void api.send({ forget: subscriptionId });
            if (response?.error) throw new Error(response.error.message || 'Tick subscription failed.');
            return;
        }
        if (!subscriptionId) throw new Error('Tick subscription did not return an identifier.');
        worker.subscriptionId = subscriptionId;
        if (response?.tick?.quote !== undefined) this.processWorkerTick(worker, response.tick, sessionId, generation);
    }

    private handleTransportMessage(message: DerivMessage): void {
        const data = message?.data || message;
        if (data?.msg_type !== 'tick' || !data?.tick?.symbol) return;
        const worker = this.workers.get(String(data.tick.symbol));
        if (!worker || !this.sessionId || !this.isSessionActive(this.sessionId)) return;
        if (worker.subscriptionId && String(data?.subscription?.id || '') !== worker.subscriptionId) return;
        this.processWorkerTick(worker, data.tick, this.sessionId, worker.generation);
    }

    private processWorkerTick(worker: MarketWorker, rawTick: APDRawTick, sessionId: string, generation: number): void {
        if (!this.isWorkerCurrent(worker, sessionId, generation)) return;
        const digit = getLastDigitForSymbol(rawTick.quote, worker.symbol);
        const epoch = Number(rawTick.epoch);
        const price = Number(rawTick.quote);
        if (digit === null || !Number.isFinite(epoch) || !Number.isFinite(price)) return;
        worker.latestDigit = digit;
        worker.lastUpdatedAt = Date.now();
        const tick = { digit, epoch, price };
        worker.trendSnapshot = worker.trendEngine?.ingest(tick) ?? null;
        worker.trendState = worker.trendSnapshot
            ? selectUserEligibleTrend(worker.trendSnapshot, worker.trendTargets).state
            : null;
        const signals = worker.engine.ingest(tick);
        worker.state = this.getVisiblePatterns(worker).some(pattern => pattern.state === 'armed')
            ? 'armed'
            : 'scanning';
        signals.forEach(signal => this.queueSignal(signal));
        this.syncMarketSummaries();
        this.publishSummary();
    }

    private isWorkerCurrent(worker: MarketWorker, sessionId: string, generation: number): boolean {
        return (
            this.isSessionActive(sessionId) &&
            worker.generation === generation &&
            this.workers.get(worker.symbol) === worker
        );
    }

    private scheduleWorkerRetry(worker: MarketWorker, sessionId: string): void {
        // P2: chaos-aware retry — repeated closes stretch the retry window
        // (base 3 s × current backoff factor) so the loop cannot sustain.
        const delay = MARKET_RETRY_DELAY_MS * Math.max(1, Math.round(globalSocketScheduler.chaosMultiplier()));
        const timer = setTimeout(() => {
            this.retryTimers.delete(timer);
            if (!this.isSessionActive(sessionId) || this.workers.get(worker.symbol) !== worker) return;
            void this.warmWorker(worker, sessionId);
        }, delay);
        this.retryTimers.add(timer);
    }

    private queueSignal(signal: APDSignal): void {
        if (!this.isSessionActive(signal.sessionId)) return;
        if (this.config?.recoveryMode === 'immediate' && this.immediateRecoveryOwnerKey) return;
        const worker = this.workers.get(signal.market);
        if (!worker) return;
        if (this.config?.trendFilterEnabled) {
            const trendTarget =
                this.config.runtimeMode === 'auto' ? (signal.qualificationTarget ?? signal.target) : signal.target;
            const trendDecision = worker.trendSnapshot
                ? evaluateTrendEntry(worker.trendSnapshot, trendTarget)
                : ({ allowed: false, state: null, reason: 'insufficient-evidence' } as const);
            if (!trendDecision.allowed) {
                this.emitTrendRejection(signal, trendDecision);
                return;
            }
            this.signalQueue.push({
                ...signal,
                trendPolicyVersion: worker.trendSnapshot!.policyVersion,
                trendSequence: worker.trendSnapshot!.sequence,
                trendAlignment: trendDecision.reason === 'trend-aligned' ? 'aligned' : 'countertrend',
            });
        } else {
            this.signalQueue.push(signal);
        }
        if (this.signalQueueTimer) return;
        this.signalQueueTimer = setTimeout(() => {
            this.signalQueueTimer = null;
            this.flushSignalQueue();
        }, SIGNAL_BATCH_DELAY_MS);
    }

    private clearSignalQueue(): void {
        if (this.signalQueueTimer) clearTimeout(this.signalQueueTimer);
        this.signalQueueTimer = null;
        this.signalQueue = [];
    }

    private flushSignalQueue(): void {
        const now = Date.now();
        const signals = this.signalQueue
            .splice(0)
            .filter(signal => this.isSessionActive(signal.sessionId))
            .sort((left, right) =>
                this.config?.runtimeMode === 'auto'
                    ? compareAutoModeSignals(left, right, now, this.config.autoRiskPreference ?? 'low')
                    : this.signalPriority(right) - this.signalPriority(left) || right.createdAt - left.createdAt
            );
        signals.forEach(signal => void this.executeSignal(signal, 1));
    }

    private signalPriority(signal: APDSignal): number {
        const sampleStrength = Math.min(1, signal.sampleSize / 250);
        const freshness = Math.max(0, 1 - (Date.now() - signal.createdAt) / 5_000);
        const trendAlignment =
            signal.trendAlignment === 'aligned' ? 0.05 : signal.trendAlignment === 'countertrend' ? -0.05 : 0;
        return (
            signal.confidence * 0.55 + signal.hitRate * 0.25 + sampleStrength * 0.15 + freshness * 0.05 + trendAlignment
        );
    }

    private emitTrendRejection(signal: APDSignal, trendDecision: ReturnType<typeof evaluateTrendEntry>): void {
        this.emit({
            name: 'APD_EXECUTION_REJECTED',
            timestamp: Date.now(),
            sessionId: signal.sessionId,
            market: signal.market,
            targetId: signal.target.targetId,
            activationId: signal.activationId,
            message: `${signal.marketName}: the current digit trend is ${(
                trendDecision.reason as unknown as ReplaceAllCapableString
            ).replaceAll('-', ' ')}; scanning continues without a trade.`,
            details: {
                trendDecision: trendDecision.reason,
                trendDirection: trendDecision.state?.direction ?? null,
                trendStrength: trendDecision.state?.strength ?? null,
                trendConfidence: trendDecision.state?.confidence ?? null,
                trendHorizonAgreement: trendDecision.state?.horizonAgreement ?? null,
                trendWindows: trendDecision.state?.evaluatedWindows ?? [],
            },
        });
    }

    private async executeSignal(signal: APDSignal, round: number): Promise<void> {
        const config = this.config;
        if (!config || !this.isSessionActive(signal.sessionId)) return;
        const worker = this.workers.get(signal.market);
        const prediction = this.predictionById.get(signal.target.targetId);
        if (!worker || !prediction) return;
        const maximumAllowedRounds = Math.min(
            config.maximumNormalRounds,
            Math.max(1, Math.floor(signal.allowedRounds || 1))
        );
        if (!signal.isRecovery && round > maximumAllowedRounds) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: the configured normal-round limit was already reached; waiting for a fresh qualification.`,
                details: { round, maximumAllowedRounds },
            });
            return;
        }
        if (
            !signal.isRecovery &&
            (Date.now() - signal.createdAt > 5_000 ||
                !worker.engine.isPatternCurrent(signal.patternId, signal.patternVersion))
        ) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: the signal expired before execution; scanning continues for current evidence.`,
            });
            return;
        }
        if (!signal.isRecovery && !isAPDSignalQualityEligible(config, signal.confidence)) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: signal quality ${(signal.confidence * 100).toFixed(1)}% is outside the configured execution range; scanning continues.`,
                details: {
                    confidence: signal.confidence,
                    minimumPercent: config.signalQualityMinimumPercent,
                    maximumPercent: config.signalQualityMaximumPercent,
                },
            });
            return;
        }
        if (config.trendFilterEnabled && !signal.isRecovery) {
            if (!worker.trendSnapshot || !signal.trendPolicyVersion) {
                this.emitTrendRejection(signal, { allowed: false, state: null, reason: 'insufficient-evidence' });
                return;
            }
            if (
                signal.trendPolicyVersion !== worker.trendSnapshot.policyVersion ||
                !Number.isInteger(signal.trendSequence) ||
                signal.trendSequence! > worker.trendSnapshot.sequence
            ) {
                this.emitTrendRejection(signal, { allowed: false, state: null, reason: 'insufficient-evidence' });
                return;
            }
            const trendTarget =
                config.runtimeMode === 'auto' ? (signal.qualificationTarget ?? signal.target) : signal.target;
            const trendDecision = evaluateTrendEntry(worker.trendSnapshot, trendTarget);
            if (!trendDecision.allowed) {
                this.emitTrendRejection(signal, trendDecision);
                return;
            }
        }
        const recoveryKey = signal.recoveryKey || makeRecoveryKey(signal.market, signal.target);
        if (config.recoveryMode === 'immediate' && signal.isRecovery && !this.immediateRecoveryOwnerKey) {
            this.immediateRecoveryOwnerKey = recoveryKey;
        }
        if (
            config.recoveryMode === 'immediate' &&
            this.immediateRecoveryOwnerKey &&
            (!signal.isRecovery || recoveryKey !== this.immediateRecoveryOwnerKey)
        ) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: the signal was discarded while recovery remains locked to its losing market.`,
                details: { recoveryOwner: this.immediateRecoveryOwnerKey },
            });
            return;
        }
        if (
            Array.from(this.activeExecutions.values()).some(
                execution =>
                    execution.signal.sessionId === signal.sessionId && execution.signal.market === signal.market
            )
        ) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: an accepted contract is still open for this market; the newer signal was discarded.`,
            });
            return;
        }
        const existingRecovery = this.recovery.get(recoveryKey);
        const systematicCycleId =
            config.recoveryMode === 'systematic' && this.systematicRecovery.active
                ? this.systematicRecovery.cycleId
                : null;
        if (systematicCycleId !== null && this.systematicPendingSettlements.size > 0) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: systematic recovery is waiting for previously accepted contracts to settle; scanning continues.`,
            });
            return;
        }
        if (
            systematicCycleId !== null &&
            this.systematicRecovery.lastLossMarket !== null &&
            signal.market === this.systematicRecovery.lastLossMarket
        ) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: systematic recovery skipped the market that produced the latest loss; scanning continues for a fresh qualified signal on another market.`,
                details: {
                    systematicRecoveryCycleId: systematicCycleId,
                    avoidedMarket: this.systematicRecovery.lastLossMarket,
                },
            });
            return;
        }
        if (
            systematicCycleId !== null &&
            this.systematicRecovery.pendingActivationId &&
            this.systematicRecovery.pendingActivationId !== signal.activationId
        ) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: another fresh signal already owns the current systematic recovery step.`,
            });
            return;
        }
        const effectiveSignal =
            systematicCycleId !== null
                ? {
                      ...signal,
                      isRecovery: true,
                      recoveryKey: undefined,
                      systematicRecoveryCycleId: systematicCycleId,
                  }
                : existingRecovery?.active && config.recoveryMode === 'matching_signal'
                  ? { ...signal, isRecovery: true, recoveryKey }
                  : signal;
        const reservationResult = this.arbiter.reserve(
            systematicCycleId !== null ? signal : effectiveSignal,
            config,
            this.summary.sessionPnl,
            this.summary.totalTrades,
            candidate => Boolean(worker.engine.isPatternCurrent(candidate.patternId, candidate.patternVersion))
        );
        if (!reservationResult.accepted) {
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: ${reservationResult.reason}`,
            });
            if (
                effectiveSignal.isRecovery &&
                existingRecovery?.active &&
                config.recoveryMode === 'immediate' &&
                reservationResult.reason === 'Maximum active trades reached.'
            ) {
                this.queueImmediateRecovery(effectiveSignal, existingRecovery);
            }
            if (/Take Profit|Stop Loss|Trade limit/.test(reservationResult.reason)) this.stop(reservationResult.reason);
            return;
        }

        const reservation = reservationResult.reservation;
        if (systematicCycleId !== null) this.systematicRecovery.pendingActivationId = signal.activationId;
        const balance = this.dependencies.getBalance();
        const stake =
            config.recoveryMode === 'systematic' && this.systematicRecovery.active
                ? calculateSystematicRecoveryStake(
                      config,
                      prediction,
                      balance,
                      this.systematicRecovery.lossCount,
                      this.systematicRecovery.cyclePnl
                  )
                : this.recovery.getStakeForExecution(signal.market, signal.target, prediction, config, balance);
        this.emit({
            name: 'APD_EXECUTION_REQUESTED',
            timestamp: Date.now(),
            sessionId: signal.sessionId,
            market: signal.market,
            targetId: signal.target.targetId,
            activationId: signal.activationId,
            message:
                config.runtimeMode === 'auto'
                    ? `${signal.marketName}: ${describeAutoSignalRoute(signal)}, round ${round}/${maximumAllowedRounds}.`
                    : `${signal.marketName}: executing ${signal.target.label}, round ${round}/${maximumAllowedRounds}.`,
            details: {
                stake,
                duration: config.duration,
                recovery: Boolean(effectiveSignal.isRecovery),
                recoveryMode: effectiveSignal.isRecovery ? config.recoveryMode : null,
                qualificationBarrier: config.runtimeMode === 'auto' ? signal.qualificationTarget?.barrier : undefined,
                executionBarrier: config.runtimeMode === 'auto' ? signal.target.barrier : undefined,
                autoRiskPreference: config.runtimeMode === 'auto' ? config.autoRiskPreference : undefined,
                autoPolicyVersion: config.runtimeMode === 'auto' ? config.autoPolicyVersion : undefined,
            },
        });

        if (config.dryRun) {
            reservation.release();
            if (this.systematicRecovery.pendingActivationId === signal.activationId) {
                this.systematicRecovery.pendingActivationId = null;
            }
            this.emit({
                name: 'APD_EXECUTION_REJECTED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: `${signal.marketName}: dry run recorded ${signal.target.label}; no purchase was sent.`,
                details: { dryRun: true },
            });
            return;
        }

        worker.state = effectiveSignal.isRecovery ? 'recovery' : 'executing';
        this.summary.runState = 'executing';
        this.activeExecutions.set(signal.activationId, {
            signal: effectiveSignal,
            round,
            reservationRelease: reservation.release,
            contractId: null,
        });
        this.summary.activeTrades = this.arbiter.getActiveCount();
        this.syncMarketSummaries();
        this.publishSummary(true);

        let result: DigitContractPurchaseResult | null;
        try {
            result = await purchaseDigitContract(
                {
                    symbol: signal.market,
                    currency: this.dependencies.getCurrency(),
                    stake,
                    contractType: contractTypeForPrediction(signal.target),
                    barrier: signal.target.barrier,
                    duration: config.duration,
                    durationUnit: 't',
                },
                {
                    signal: this.controller?.signal,
                    shouldContinue: () =>
                        this.isSessionActive(signal.sessionId) &&
                        this.arbiter.isCurrent(signal.sessionId, signal.activationId) &&
                        (config.recoveryMode !== 'systematic' ||
                            (effectiveSignal.isRecovery
                                ? this.systematicRecovery.active &&
                                  this.systematicRecovery.cycleId === effectiveSignal.systematicRecoveryCycleId &&
                                  this.systematicRecovery.pendingActivationId === signal.activationId
                                : !this.systematicRecovery.active)) &&
                        (config.recoveryMode !== 'immediate' ||
                            (effectiveSignal.isRecovery
                                ? this.immediateRecoveryOwnerKey === recoveryKey
                                : !this.immediateRecoveryOwnerKey)),
                }
            );
        } catch (error: unknown) {
            result = {
                contract_id: '',
                buy_price: 0,
                payout: 0,
                balance_after: 0,
                error: error instanceof Error ? error.message : 'Unexpected purchase failure',
            };
        }

        if (!result?.contract_id) {
            reservation.release();
            this.activeExecutions.delete(signal.activationId);
            this.systematicPendingSettlements.delete(signal.activationId);
            if (this.systematicRecovery.pendingActivationId === signal.activationId) {
                this.systematicRecovery.pendingActivationId = null;
            }
            this.summary.activeTrades = this.arbiter.getActiveCount();
            if (this.isSessionActive(signal.sessionId)) {
                worker.state = 'scanning';
                this.summary.runState = 'scanning';
                this.emitPurchaseFailure(signal, result);
                if (effectiveSignal.isRecovery && existingRecovery?.active && config.recoveryMode === 'immediate') {
                    this.scheduleImmediateRecoveryRetry(effectiveSignal, existingRecovery);
                }
                this.publishSummary(true);
            }
            return;
        }
        this.registerPurchasedContract(effectiveSignal, result, round, stake, reservation.release);
    }

    private emitPurchaseFailure(signal: APDSignal, result: DigitContractPurchaseResult | null): void {
        const reason = result?.error || 'No contract was purchased.';
        this.emit({
            name: 'APD_EXECUTION_REJECTED',
            timestamp: Date.now(),
            sessionId: signal.sessionId,
            market: signal.market,
            targetId: signal.target.targetId,
            activationId: signal.activationId,
            message: `${signal.marketName}: purchase was not accepted (${reason}); scanning continues.`,
            details: { reason },
        });
    }

    private registerPurchasedContract(
        signal: APDSignal,
        result: DigitContractPurchaseResult,
        round: number,
        stake: number,
        reservationRelease: () => void
    ): void {
        const rawContractId = result.contract_id;
        const contractId = String(result.contract_id);
        const execution = this.activeExecutions.get(signal.activationId);
        if (execution) execution.contractId = contractId;
        const routeLabel = this.config?.runtimeMode === 'auto' ? describeAutoSignalRoute(signal) : signal.target.label;
        const longcode = `APD ${routeLabel} on ${signal.marketName}; detected trigger ${signal.trigger}; round ${round}/${signal.allowedRounds}`;
        const initialContract: Record<string, unknown> = {
            contract_id: contractId,
            id: contractId,
            accountID: this.dependencies.getLoginId(),
            contract_type: contractTypeForPrediction(signal.target),
            shortcode: contractTypeForPrediction(signal.target),
            longcode,
            underlying_symbol: signal.market,
            display_name: signal.marketName,
            purchase_time: result.buy_time,
            date_start: result.buy_time,
            tick_count: this.config?.duration,
            is_sold: 0,
            status: 'open',
            buy_price: result.buy_price,
            payout: result.payout,
            profit: 0,
            currency: this.dependencies.getCurrency(),
            transaction_ids: result.transaction_ids,
        };
        this.dependencies.onContract(initialContract);
        this.emit({
            name: 'APD_EXECUTION_PURCHASED',
            timestamp: Date.now(),
            sessionId: signal.sessionId,
            market: signal.market,
            targetId: signal.target.targetId,
            activationId: signal.activationId,
            message: `${signal.marketName}: ${routeLabel} purchased at ${stake.toFixed(2)}.`,
            details: {
                contractId,
                transactionId: result.transaction_ids?.buy ?? contractId,
                longcode,
                market: signal.market,
                marketName: signal.marketName,
                round,
                stake,
            },
        });

        const settlement = subscribeToContractSettlement(
            rawContractId,
            (profit, contractData) => {
                this.settlementUnsubscribers.delete(contractId);
                reservationRelease();
                this.activeExecutions.delete(signal.activationId);
                this.handleSettlement(signal, round, contractId, profit, contractData, initialContract);
            },
            1_000,
            contractData => {
                const liveContract = {
                    ...initialContract,
                    ...contractData,
                    contract_id: contractId,
                    id: contractId,
                };
                this.dependencies.onContract(liveContract);
                this.dependencies.onContractStatus(liveContract);
            }
        );
        this.settlementUnsubscribers.set(contractId, settlement.unsubscribe);
    }

    private handleSettlement(
        signal: APDSignal,
        round: number,
        contractId: string,
        profit: number,
        contractData: Record<string, unknown> | null,
        initialContract: Record<string, unknown>
    ): void {
        const settledContract = {
            ...initialContract,
            ...(contractData || {}),
            contract_id: contractId,
            id: contractId,
            accountID: this.dependencies.getLoginId(),
            underlying_symbol: signal.market,
            display_name: signal.marketName,
            is_sold: 1,
            is_completed: true,
            status: contractData?.status || (profit > 0 ? 'won' : profit < 0 ? 'lost' : 'sold'),
            profit,
        };
        this.dependencies.onContract(settledContract);
        this.dependencies.onContractStatus(settledContract);
        const isCurrentSession = this.isSessionActive(signal.sessionId);
        if (!isCurrentSession) return;
        const config = this.config!;
        const prediction = this.predictionById.get(signal.target.targetId);
        if (!prediction) return;
        this.summary.activeTrades = this.arbiter.getActiveCount();
        this.summary.totalTrades += 1;
        this.summary.sessionPnl = roundMoney(this.summary.sessionPnl + profit);
        if (profit > 0) this.summary.wins += 1;
        else this.summary.losses += 1;
        const recoveryResult = this.recovery.recordSettlement(
            signal.market,
            signal.target,
            prediction,
            config,
            profit,
            this.dependencies.getBalance()
        );
        const systematicRecoveryWasActive = this.systematicRecovery.active;
        const systematicResult =
            config.recoveryEnabled !== false && config.recoveryMode === 'systematic'
                ? this.recordSystematicSettlement(signal, profit, recoveryResult.activated)
                : null;
        let settledLedger = recoveryResult.ledger;
        let recoveryCleared = systematicResult?.completed ?? recoveryResult.completed;
        let recoveryAttemptLimitReached = false;
        if (
            config.recoveryMode === 'immediate' &&
            signal.isRecovery &&
            settledLedger.active &&
            settledLedger.recoveryTrades >= config.maximumImmediateRecoveryAttempts
        ) {
            const resetLedger = this.recovery.reset(settledLedger.key, config, this.dependencies.getBalance());
            if (resetLedger) {
                settledLedger = resetLedger;
                recoveryCleared = true;
                recoveryAttemptLimitReached = true;
            }
        }
        this.emit({
            name: 'APD_TRADE_SETTLED',
            timestamp: Date.now(),
            sessionId: signal.sessionId,
            market: signal.market,
            targetId: signal.target.targetId,
            activationId: signal.activationId,
            message: `${signal.marketName}: ${signal.target.label} ${profit > 0 ? 'won' : profit < 0 ? 'lost' : 'finished at break-even'} (${profit.toFixed(2)}).`,
            details: {
                profit,
                sessionPnl: this.summary.sessionPnl,
                recoveryPnl: recoveryResult.ledger.cyclePnl,
                recoveryAttempt: recoveryResult.ledger.recoveryTrades,
            },
        });
        if (systematicResult?.activated) {
            this.emit({
                name: 'APD_RECOVERY_ACTIVATED',
                timestamp: Date.now(),
                sessionId: signal.sessionId,
                market: signal.market,
                targetId: signal.target.targetId,
                activationId: signal.activationId,
                message: 'Systematic recovery armed after a loss. APD is waiting for a fresh qualified signal.',
                details: {
                    cyclePnl: systematicResult.state.cyclePnl,
                    lossCount: systematicResult.state.lossCount,
                },
            });
        } else if (recoveryResult.activated && config.recoveryMode !== 'systematic') {
            this.emitRecoveryEvent(
                'APD_RECOVERY_ACTIVATED',
                recoveryResult.ledger,
                'Recovery activated for this exact market and prediction.'
            );
        }
        if (recoveryCleared) {
            if (systematicResult?.completed) {
                this.emit({
                    name: 'APD_RECOVERY_CLEARED',
                    timestamp: Date.now(),
                    sessionId: signal.sessionId,
                    market: signal.market,
                    targetId: signal.target.targetId,
                    activationId: signal.activationId,
                    message: systematicResult.state.resetAfterNextRecoveryTrade
                        ? 'The configured one-step Martingale application completed; the next stake is back at base and fresh scanning continues.'
                        : 'Systematic recovery completed; all recovery stakes are back at base and fresh scanning continues.',
                    details: {
                        recoveredCyclePnl: systematicResult.state.cyclePnl,
                        recoveryTrades: systematicResult.state.recoveryTrades,
                    },
                });
            } else {
                this.emitRecoveryEvent(
                    'APD_RECOVERY_CLEARED',
                    settledLedger,
                    recoveryAttemptLimitReached
                        ? `The configured ${config.maximumImmediateRecoveryAttempts}-attempt recovery limit was reached; the next stake is back at base and fresh analysis resumes.`
                        : 'Recovery completed; the next stake is back at base and fresh analysis resumes.'
                );
                this.releaseImmediateRecoveryOwner(settledLedger.key);
            }
        }

        const hardStopReason = this.getHardStopReason();
        if (hardStopReason) {
            this.stop(hardStopReason);
            return;
        }

        const worker = this.workers.get(signal.market);
        if (worker) {
            worker.state =
                config.recoveryMode === 'systematic' ? 'scanning' : settledLedger.active ? 'recovery' : 'scanning';
        }
        this.summary.runState = 'scanning';
        this.syncMarketSummaries();
        this.publishSummary(true);

        if (settledLedger.active && config.recoveryMode === 'immediate') {
            this.queueImmediateRecovery(signal, settledLedger);
            return;
        }
        if (
            !signal.isRecovery &&
            !this.immediateRecoveryOwnerKey &&
            !(config.recoveryMode === 'systematic' && systematicRecoveryWasActive) &&
            profit > 0 &&
            round < Math.min(config.maximumNormalRounds, Math.max(1, Math.floor(signal.allowedRounds || 1))) &&
            worker?.engine.isPatternCurrent(signal.patternId, signal.patternVersion)
        ) {
            const nextRound = round + 1;
            const nextSignal: APDSignal = {
                ...signal,
                id: `${signal.id}:round:${nextRound}`,
                activationId: `${signal.activationId}:round:${nextRound}`,
                allowedRounds: Math.min(config.maximumNormalRounds, Math.max(1, Math.floor(signal.allowedRounds || 1))),
                createdAt: Date.now(),
            };
            queueMicrotask(() => void this.executeSignal(nextSignal, nextRound));
        }
        this.flushImmediateRecoveries();
    }

    private recordSystematicSettlement(
        signal: APDSignal,
        profit: number,
        activationApproved: boolean
    ): { activated: boolean; completed: boolean; state: SystematicRecoveryState } {
        let activated = false;
        let completed = false;

        if (!this.systematicRecovery.active && profit < 0 && activationApproved) {
            const prediction = this.predictionById.get(signal.target.targetId);
            const resetAfterNextRecoveryTrade = Boolean(
                this.config?.runtimeMode === 'auto' &&
                this.summary.sessionPnl > 0 &&
                prediction?.moneyManagement.enabled &&
                prediction.moneyManagement.type === 'martingale' &&
                prediction.moneyManagement.activationTrigger === 'loss'
            );
            this.systematicRecoveryCycleSequence += 1;
            this.systematicRecovery = {
                active: true,
                cycleId: this.systematicRecoveryCycleSequence,
                cyclePnl: roundMoney(profit),
                lossCount: 1,
                recoveryTrades: 0,
                resetAfterNextRecoveryTrade,
                pendingActivationId: null,
                lastLossMarket: signal.market,
            };
            this.systematicPendingSettlements.clear();
            this.activeExecutions.forEach((execution, activationId) => {
                if (execution.signal.sessionId === signal.sessionId) {
                    this.systematicPendingSettlements.add(activationId);
                }
            });
            this.clearSignalQueue();
            activated = true;
        } else if (this.systematicRecovery.active) {
            const isCurrentRecoveryTrade =
                signal.isRecovery && signal.systematicRecoveryCycleId === this.systematicRecovery.cycleId;
            const isPendingNormalTrade =
                !signal.isRecovery && this.systematicPendingSettlements.delete(signal.activationId);
            if (isCurrentRecoveryTrade || isPendingNormalTrade) {
                this.systematicRecovery.cyclePnl = roundMoney(this.systematicRecovery.cyclePnl + profit);
                if (isCurrentRecoveryTrade) {
                    this.systematicRecovery.recoveryTrades += 1;
                    if (this.systematicRecovery.pendingActivationId === signal.activationId) {
                        this.systematicRecovery.pendingActivationId = null;
                    }
                }
                if (profit < 0) {
                    this.systematicRecovery.lossCount += 1;
                    this.systematicRecovery.lastLossMarket = signal.market;
                }
                completed =
                    this.systematicPendingSettlements.size === 0 &&
                    (this.systematicRecovery.cyclePnl >= 0 ||
                        (this.systematicRecovery.resetAfterNextRecoveryTrade &&
                            this.systematicRecovery.recoveryTrades >= 1));
            }
        }

        const state = { ...this.systematicRecovery };
        if (completed) {
            const config = this.config;
            if (config) this.recovery.resetAll(config, this.dependencies.getBalance());
            this.systematicRecovery = makeSystematicRecoveryState();
            this.systematicPendingSettlements.clear();
        }
        return { activated, completed, state };
    }

    private queueImmediateRecovery(source: APDSignal, ledger: APDRecoveryLedger): void {
        const activeLedger = this.recovery.get(ledger.key);
        if (!this.isSessionActive(source.sessionId) || !activeLedger?.active) return;
        this.pendingImmediateRecoveries.set(activeLedger.key, { source, ledger: activeLedger });
        if (!this.immediateRecoveryOwnerKey) {
            this.immediateRecoveryOwnerKey = activeLedger.key;
            this.clearSignalQueue();
        }
        queueMicrotask(() => this.flushImmediateRecoveries());
    }

    private flushImmediateRecoveries(): void {
        const config = this.config;
        if (!config || !this.sessionId || !this.isSessionActive(this.sessionId)) return;
        if (!this.immediateRecoveryOwnerKey) {
            const next = Array.from(this.pendingImmediateRecoveries.entries()).find(([key]) =>
                Boolean(this.recovery.get(key)?.active)
            );
            if (!next) return;
            this.immediateRecoveryOwnerKey = next[0];
            this.clearSignalQueue();
        }

        const ownerKey = this.immediateRecoveryOwnerKey;
        const pending = this.pendingImmediateRecoveries.get(ownerKey);
        const activeLedger = this.recovery.get(ownerKey);
        if (!pending || !activeLedger?.active) {
            this.pendingImmediateRecoveries.delete(ownerKey);
            this.immediateRecoveryOwnerKey = null;
            queueMicrotask(() => this.flushImmediateRecoveries());
            return;
        }
        if (Array.from(this.activeExecutions.values()).some(execution => execution.signal.isRecovery)) return;
        if (config.maximumActiveTrades > 0 && this.arbiter.getActiveCount() >= config.maximumActiveTrades) return;

        this.pendingImmediateRecoveries.delete(ownerKey);
        this.executeImmediateRecovery(pending.source, activeLedger);
    }

    private scheduleImmediateRecoveryRetry(source: APDSignal, ledger: APDRecoveryLedger): void {
        const timer = setTimeout(() => {
            this.retryTimers.delete(timer);
            if (!this.immediateRecoveryOwnerKey || this.immediateRecoveryOwnerKey === ledger.key) {
                this.queueImmediateRecovery(source, ledger);
            }
        }, RECOVERY_RETRY_DELAY_MS);
        this.retryTimers.add(timer);
    }

    private executeImmediateRecovery(source: APDSignal, ledger: APDRecoveryLedger): void {
        if (!this.isSessionActive(source.sessionId) || !ledger.active) return;
        const recoverySequence = `${source.sessionId}:recovery:${ledger.key}:${ledger.recoveryTrades + 1}:${Date.now()}`;
        const recoverySignal: APDSignal = {
            ...source,
            id: recoverySequence,
            activationId: recoverySequence,
            patternId: 'recovery',
            patternVersion: 0,
            confidence: 1,
            hitRate: 0,
            sampleSize: 0,
            allowedRounds: 1,
            createdAt: Date.now(),
            isRecovery: true,
            recoveryKey: ledger.key,
        };
        void this.executeSignal(recoverySignal, 1);
    }

    private releaseImmediateRecoveryOwner(key: string): void {
        this.pendingImmediateRecoveries.delete(key);
        if (this.immediateRecoveryOwnerKey !== key) return;
        this.immediateRecoveryOwnerKey = null;
        this.clearSignalQueue();
    }

    private getHardStopReason(): string | null {
        const config = this.config;
        if (!config) return 'APD session ended.';
        if (config.takeProfit > 0 && this.summary.sessionPnl >= config.takeProfit) return 'Take Profit reached.';
        if (config.stopLoss > 0 && this.summary.sessionPnl <= -config.stopLoss) return 'Stop Loss reached.';
        if (config.tradeLimit > 0 && this.summary.totalTrades >= config.tradeLimit) return 'Trade limit reached.';
        return null;
    }

    private emitRecoveryEvent(
        name: 'APD_RECOVERY_ACTIVATED' | 'APD_RECOVERY_CLEARED',
        ledger: APDRecoveryLedger,
        message: string
    ): void {
        this.emit({
            name,
            timestamp: Date.now(),
            sessionId: this.sessionId || undefined,
            market: ledger.market,
            targetId: ledger.target.targetId,
            message: `${ledger.market} ${ledger.target.label}: ${message}`,
            details: { recoveryKey: ledger.key, cyclePnl: ledger.cyclePnl, nextStake: ledger.session.currentStake },
        });
    }

    private syncMarketSummaries(): void {
        this.summary.markets = Array.from(this.workers.values()).map(worker => ({
            symbol: worker.symbol,
            displayName: worker.displayName,
            tickCount: worker.engine.getTickCount(),
            latestDigit: worker.latestDigit,
            state: worker.state,
            patterns: this.getVisiblePatterns(worker),
            trend: worker.trendState,
            lastUpdatedAt: worker.lastUpdatedAt,
        }));
    }

    private getVisiblePatterns(worker: MarketWorker): APDPattern[] {
        const patterns = worker.engine.getPatterns();
        if (!this.config?.trendFilterEnabled) return patterns;
        if (!worker.trendSnapshot) return [];
        return filterTrendEligiblePatterns(worker.trendSnapshot, patterns);
    }

    private publishSummary(immediate = false): void {
        const now = Date.now();
        if (immediate || now - this.lastPublishedAt >= SUMMARY_RENDER_INTERVAL_MS) {
            if (this.publishTimer) clearTimeout(this.publishTimer);
            this.publishTimer = null;
            this.lastPublishedAt = now;
            this.dependencies.onSummary(cloneSummary(this.summary));
            return;
        }
        if (this.publishTimer) return;
        this.publishTimer = setTimeout(
            () => {
                this.publishTimer = null;
                this.lastPublishedAt = Date.now();
                this.dependencies.onSummary(cloneSummary(this.summary));
            },
            SUMMARY_RENDER_INTERVAL_MS - (now - this.lastPublishedAt)
        );
    }

    private emit(event: APDEvent): void {
        this.dependencies.onEvent(event);
    }
}

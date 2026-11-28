import {
    discoverStrategyMarkets,
    purchaseDigitContract,
    subscribeToContractSettlement,
} from '../../digit-trading-lab/digit-trading-engine';
import type { DigitContractPurchaseResult } from '../../digit-trading-lab/digit-trading-engine';
import { APDRuntime, type DerivApi } from '../apd-runtime';
import { DEFAULT_APD_CONFIG } from '../configuration';
import { DigitTrendEngine } from '../trend';
import type { DigitTrendSnapshot } from '../trend/types';
import type { APDConfig, APDPredictionTarget, APDSignal } from '../types';

jest.mock('../../digit-trading-lab/digit-trading-engine', () => {
    const defaultSession = {
        isRunning: false,
        currentStake: 0.35,
        sessionPnl: 0,
        totalTrades: 0,
        wins: 0,
        losses: 0,
        consecutiveWins: 0,
        consecutiveLosses: 0,
        consecutiveWinProfit: 0,
        lossStreakAccumulatedLoss: 0,
        isRecoveryMode: false,
        recoveryWins: 0,
        recoveryCompleted: false,
        mmCycleStartPnl: 0,
        mmCycleStartTrades: 0,
        mmActiveTrades: 0,
        mmResetWins: 0,
        mmResetLosses: 0,
    };
    return {
        DEFAULT_CONFIG: {},
        DEFAULT_SESSION: defaultSession,
        calculateNextStake: (
            config: {
                baseStake?: number;
                stakeMode?: string;
                percentageStake?: number;
                mmType?: string;
                mmParam?: number;
                activationCount?: number;
            },
            session: typeof defaultSession,
            balance = 0
        ) => {
            const baseStake =
                config.stakeMode === 'percentage'
                    ? Math.max(0.35, (balance * (config.percentageStake || 0)) / 100)
                    : config.baseStake || 0.35;
            const activationCount = Math.max(1, config.activationCount || 1);
            if (session.consecutiveLosses < activationCount) return baseStake;
            if (config.mmType === 'percentage') return (balance * (config.mmParam || 0)) / 100;
            if (config.mmType === 'add') return baseStake + (config.mmParam || 0);
            if (config.mmType === 'martingale') return baseStake * (config.mmParam || 1);
            return session.currentStake;
        },
        processTradeResult: (
            profit: number,
            config: { baseStake?: number; mmParam?: number },
            session: typeof defaultSession
        ) => {
            const isWin = profit > 0;
            const baseStake = config.baseStake || 0.35;
            return {
                session: {
                    ...session,
                    sessionPnl: session.sessionPnl + profit,
                    totalTrades: session.totalTrades + 1,
                    consecutiveWins: isWin ? session.consecutiveWins + 1 : 0,
                    consecutiveLosses: isWin ? 0 : session.consecutiveLosses + 1,
                    currentStake: isWin ? baseStake : baseStake * (config.mmParam || 1),
                },
                mmCycleJustReset: false,
            };
        },
        discoverStrategyMarkets: jest.fn(),
        getLastDigitForSymbol: jest.fn((quote: number) => Math.abs(Math.round(Number(quote) * 100)) % 10),
        purchaseDigitContract: jest.fn(),
        subscribeToContractSettlement: jest.fn(),
    };
});

const mockedDiscover = jest.mocked(discoverStrategyMarkets);
const mockedPurchase = jest.mocked(purchaseDigitContract);
const mockedSettlement = jest.mocked(subscribeToContractSettlement);

type RuntimeTestAccess = {
    queueSignal: (signal: APDSignal) => void;
    executeSignal: (signal: APDSignal, round: number) => Promise<void>;
    signalQueue: APDSignal[];
    workers: Map<
        string,
        {
            engine: { isPatternCurrent: (patternId: string, patternVersion: number) => boolean };
            trendEngine: DigitTrendEngine | null;
            trendSnapshot: DigitTrendSnapshot | null;
        }
    >;
};

const alignRuntimeTrend = (runtime: APDRuntime, direction: 'over' | 'under'): void => {
    const access = runtime as unknown as RuntimeTestAccess;
    const digit = direction === 'over' ? 8 : 1;
    access.workers.forEach(worker => {
        worker.trendEngine = new DigitTrendEngine({ historySize: 100 });
        worker.trendSnapshot = worker.trendEngine.seed(
            Array.from({ length: 100 }, (_, index) => ({
                digit,
                epoch: 2_000 + index,
                price: 100 + digit / 100,
            }))
        );
    });
};

const makeConfig = (): APDConfig => ({
    ...JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG)),
    historySize: 100,
    dryRun: false,
    detector: {
        ...DEFAULT_APD_CONFIG.detector,
        minimumObservations: 10,
    },
});

const makeSystematicConfig = (): APDConfig => {
    const config = makeConfig();
    config.recoveryEnabled = true;
    config.recoveryMode = 'systematic';
    config.predictions = config.predictions.map(prediction => ({
        ...prediction,
        moneyManagement: {
            ...prediction.moneyManagement,
            enabled: true,
            type: 'martingale',
            parameter: 2,
            activationTrigger: 'loss',
            activationCount: 1,
        },
    }));
    return config;
};

const makeSignal = (sessionId: string, activationId = 'activation-1'): APDSignal => ({
    id: activationId,
    activationId,
    sessionId,
    market: 'R_10',
    marketName: 'Volatility 10 Index',
    patternId: 'recovery',
    patternVersion: 0,
    target: { targetId: 'over:1', kind: 'over', barrier: 1, label: 'Over 1' },
    trigger: 0,
    context: [0],
    confidence: 1,
    hitRate: 1,
    sampleSize: 100,
    allowedRounds: 1,
    tickIndex: 100,
    epoch: 1_000,
    createdAt: Date.now(),
    isRecovery: true,
    recoveryKey: 'R_10|over:1|1',
});

const makeNormalSignal = (sessionId: string, activationId = 'activation-1'): APDSignal => {
    const signal = makeSignal(sessionId, activationId);
    delete signal.isRecovery;
    delete signal.recoveryKey;
    signal.patternId = 'pattern-1';
    signal.patternVersion = 1;
    return signal;
};

const createHarness = () => {
    let messageHandler: ((message: unknown) => void) | null = null;
    let balance = 1_000;
    const api = {
        send: jest.fn(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                return {
                    history: {
                        prices: Array.from({ length: 100 }, (_, index) => 100 + (index % 10) / 100),
                        times: Array.from({ length: 100 }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        }),
        onMessage: () => ({
            subscribe: (handler: (message: unknown) => void) => {
                messageHandler = handler;
                return { unsubscribe: jest.fn() };
            },
        }),
        connection: { addEventListener: jest.fn(), removeEventListener: jest.fn() },
    };
    const onSummary = jest.fn();
    const onEvent = jest.fn();
    const onContract = jest.fn();
    const onContractStatus = jest.fn();
    const runtime = new APDRuntime({
        api: () => api as unknown as DerivApi,
        getBalance: () => balance,
        getCurrency: () => 'USD',
        getLoginId: () => 'VRTC1',
        onSummary,
        onEvent,
        onContract,
        onContractStatus,
    });
    return {
        runtime,
        api,
        onSummary,
        onEvent,
        onContract,
        onContractStatus,
        getMessageHandler: () => messageHandler,
        setBalance: (nextBalance: number) => {
            balance = nextBalance;
        },
    };
};

describe('APDRuntime safety boundaries', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        mockedDiscover.mockResolvedValue([
            {
                symbol: 'R_10',
                display_name: 'Volatility 10 Index',
                contractTypes: ['DIGITOVER', 'DIGITUNDER', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'],
            },
            {
                symbol: 'R_100',
                display_name: 'Volatility 100 Index',
                contractTypes: ['DIGITOVER', 'DIGITUNDER', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'],
            },
        ]);
        mockedPurchase.mockResolvedValue({
            contract_id: 'contract-1',
            buy_price: 0.35,
            payout: 0.6,
            buy_time: 2_000,
            transaction_ids: { buy: 'buy-1' },
        } as unknown as DigitContractPurchaseResult);
        mockedSettlement.mockReturnValue({ unsubscribe: jest.fn() });
    });

    it('warms and subscribes every market with isolated history requests', async () => {
        const { runtime, api } = createHarness();
        await runtime.start(makeConfig());

        expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ ticks_history: 'R_10' }));
        expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ ticks_history: 'R_100' }));
        expect(api.send).toHaveBeenCalledWith({ ticks: 'R_10', subscribe: 1 });
        expect(api.send).toHaveBeenCalledWith({ ticks: 'R_100', subscribe: 1 });
        expect(runtime.getSummary().markets).toHaveLength(2);

        runtime.dispose();
    });

    it('never creates a worker or subscription for a disabled market group', async () => {
        mockedDiscover.mockResolvedValueOnce([
            {
                symbol: 'R_10',
                display_name: 'Volatility 10 Index',
                contractTypes: ['DIGITOVER'],
            },
            {
                symbol: 'BOOM500',
                display_name: 'Boom 500 Index',
                contractTypes: ['DIGITOVER'],
            },
        ]);
        const { runtime, api } = createHarness();
        const config = makeConfig();
        config.marketGroups.crash_boom = false;

        await runtime.start(config);

        expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ ticks_history: 'R_10' }));
        expect(api.send).not.toHaveBeenCalledWith(expect.objectContaining({ ticks_history: 'BOOM500' }));
        expect(api.send).not.toHaveBeenCalledWith({ ticks: 'BOOM500', subscribe: 1 });
        expect(runtime.getSummary().markets.map(market => market.symbol)).toEqual(['R_10']);
        runtime.dispose();
    });

    it('cancels a queued signal before it can purchase after Stop', async () => {
        const { runtime } = createHarness();
        await runtime.start(makeConfig());
        jest.useFakeTimers();
        const sessionId = runtime.getSummary().sessionId!;

        (runtime as unknown as RuntimeTestAccess).queueSignal(makeSignal(sessionId));
        runtime.stop('Stopped by user.');
        jest.advanceTimersByTime(100);

        expect(mockedPurchase).not.toHaveBeenCalled();
        runtime.dispose();
    });

    it('rejects a genuine queued entry while its market trend is consolidating', async () => {
        const { runtime, onEvent } = createHarness();
        await runtime.start({ ...makeConfig(), trendFilterEnabled: true });
        const sessionId = runtime.getSummary().sessionId!;

        (runtime as unknown as RuntimeTestAccess).queueSignal(makeNormalSignal(sessionId, 'consolidating-entry'));

        expect(mockedPurchase).not.toHaveBeenCalled();
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_REJECTED',
                activationId: 'consolidating-entry',
                details: expect.objectContaining({ trendDecision: 'consolidating' }),
            })
        );
        runtime.dispose();
    });

    it('preserves the baseline signal path when digit trend filtering is off', async () => {
        const { runtime, onEvent } = createHarness();
        await runtime.start({ ...makeConfig(), trendFilterEnabled: false });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;

        expect(Array.from(access.workers.values()).every(worker => worker.trendEngine === null)).toBe(true);
        expect(runtime.getSummary().markets.every(market => market.trend === null)).toBe(true);
        access.queueSignal(makeNormalSignal(sessionId, 'baseline-entry'));

        expect(access.signalQueue).toHaveLength(1);
        expect(access.signalQueue[0]).toEqual(expect.objectContaining({ activationId: 'baseline-entry' }));
        expect(access.signalQueue[0]).not.toHaveProperty('trendPolicyVersion');
        expect(onEvent).not.toHaveBeenCalledWith(
            expect.objectContaining({
                activationId: 'baseline-entry',
                details: expect.objectContaining({ trendDecision: expect.anything() }),
            })
        );
        runtime.dispose();
    });

    it('changes Auto trend filtering during scanning without replacing market workers', async () => {
        const { runtime, onEvent } = createHarness();
        const config = { ...makeConfig(), runtimeMode: 'auto' as const, trendFilterEnabled: false };
        await runtime.start(config);
        const access = runtime as unknown as RuntimeTestAccess;
        const workersBefore = Array.from(access.workers.values());

        expect(runtime.setTrendFilterEnabled(true)).toBe(true);
        expect(Array.from(access.workers.values())).toEqual(workersBefore);
        expect(Array.from(access.workers.values()).every(worker => worker.trendEngine !== null)).toBe(true);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'APD_TREND_FILTER_CHANGED', details: { enabled: true } })
        );

        expect(runtime.setTrendFilterEnabled(false)).toBe(true);
        expect(Array.from(access.workers.values()).every(worker => worker.trendEngine === null)).toBe(true);
        runtime.dispose();
    });

    it('executes a current armed signal when the enabled trend hierarchy is aligned and entry-ready', async () => {
        const { runtime, api, getMessageHandler } = createHarness();
        mockedDiscover.mockResolvedValueOnce([
            { symbol: 'R_10', display_name: 'Volatility 10 Index', contractTypes: ['DIGITOVER'] },
        ]);
        api.send.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                const count = Number(request.count) || 100;
                return {
                    history: {
                        prices: digitCyclePrices([1, 9, 1, 0], count),
                        times: Array.from({ length: count }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        });
        const config = singleTargetConfig({ id: 'over:4', kind: 'over', barrier: 4 });
        config.trendFilterEnabled = true;

        await runtime.start(config);
        alignRuntimeTrend(runtime, 'over');
        await feedLiveTicks(getMessageHandler, 'R_10', [8, 1, 9, 1, 0, 1, 9, 1], 5_000, 75);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(mockedPurchase.mock.calls[0][0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITOVER',
            barrier: 4,
        });
        runtime.dispose();
    });

    it('purchases only once for a duplicate activation', async () => {
        const { runtime } = createHarness();
        await runtime.start(makeConfig());
        const signal = makeSignal(runtime.getSummary().sessionId!);
        const access = runtime as unknown as RuntimeTestAccess;

        await access.executeSignal(signal, 1);
        await access.executeSignal(signal, 1);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        runtime.dispose();
    });

    it('keeps an atomically reserved signal valid while its proposal is in flight', async () => {
        const { runtime } = createHarness();
        await runtime.start({ ...makeConfig(), trendFilterEnabled: true });
        alignRuntimeTrend(runtime, 'over');
        const access = runtime as unknown as RuntimeTestAccess;
        const worker = access.workers.get('R_10')!;
        const patternCurrent = jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true);
        const signal = makeNormalSignal(runtime.getSummary().sessionId!, 'proposal-flight');
        signal.trendPolicyVersion = worker.trendSnapshot!.policyVersion;
        signal.trendSequence = worker.trendSnapshot!.sequence;
        signal.trendAlignment = 'aligned';

        mockedPurchase.mockImplementationOnce(async (_request, control) => {
            patternCurrent.mockReturnValue(false);
            expect(control!.shouldContinue?.()).toBe(true);
            return {
                contract_id: 'proposal-flight-contract',
                buy_price: 0.35,
                payout: 0.6,
                buy_time: 2_000,
                transaction_ids: { buy: 1001 },
            } as unknown as DigitContractPurchaseResult;
        });

        await access.executeSignal(signal, 1);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(runtime.getSummary().activeTrades).toBe(1);
        runtime.dispose();
    });

    it('keeps Stop authoritative while a reserved proposal is in flight', async () => {
        const { runtime } = createHarness();
        await runtime.start(makeConfig());
        const access = runtime as unknown as RuntimeTestAccess;
        const worker = access.workers.get('R_10')!;
        jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true);
        const signal = makeNormalSignal(runtime.getSummary().sessionId!, 'stop-during-proposal');

        mockedPurchase.mockImplementationOnce(async (_request, control) => {
            runtime.stop('Stopped by user.');
            expect(control!.shouldContinue?.()).toBe(false);
            return {
                contract_id: '',
                buy_price: 0,
                payout: 0,
                balance_after: 0,
                error: 'Purchase cancelled before buy',
            };
        });

        await access.executeSignal(signal, 1);

        expect(runtime.getSummary().runState).toBe('stopped');
        expect(runtime.getSummary().activeTrades).toBe(0);
        runtime.dispose();
    });

    it('releases Auto execution after a rejected purchase promise and accepts a fresh signal', async () => {
        const { runtime, onEvent } = createHarness();
        await runtime.start({ ...makeConfig(), runtimeMode: 'auto', maximumActiveTrades: 1 });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));
        mockedPurchase.mockRejectedValueOnce(new Error('Proposal transport unavailable'));

        await access.executeSignal(makeNormalSignal(sessionId, 'failed-request'), 1);

        expect(runtime.getSummary().runState).toBe('scanning');
        expect(runtime.getSummary().activeTrades).toBe(0);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_REJECTED',
                details: { reason: 'Proposal transport unavailable' },
            })
        );
        await access.executeSignal(makeNormalSignal(sessionId, 'fresh-request'), 1);
        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        runtime.dispose();
    });

    it('discards a second signal while the same market still has an open contract', async () => {
        const { runtime, onEvent } = createHarness();
        await runtime.start(makeConfig());
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;

        await access.executeSignal(makeSignal(sessionId, 'activation-1'), 1);
        await access.executeSignal(makeSignal(sessionId, 'activation-2'), 1);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_REJECTED',
                activationId: 'activation-2',
                message: expect.stringContaining('accepted contract is still open'),
            })
        );
        runtime.dispose();
    });

    it('preserves the Deriv contract ID type for settlement matching and logs a usable purchase ID', async () => {
        const { runtime, onEvent } = createHarness();
        mockedPurchase.mockResolvedValueOnce({
            contract_id: 12345 as unknown as string,
            buy_price: 0.35,
            payout: 0.6,
            buy_time: 2_000,
            transaction_ids: { buy: 98765 },
            balance_after: 999.65,
        });
        await runtime.start(makeConfig());

        await (runtime as unknown as RuntimeTestAccess).executeSignal(makeSignal(runtime.getSummary().sessionId!), 1);

        expect(mockedSettlement).toHaveBeenCalledWith(12345, expect.any(Function), 1_000, expect.any(Function));
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_PURCHASED',
                details: expect.objectContaining({
                    contractId: '12345',
                    transactionId: 98765,
                    market: 'R_10',
                }),
            })
        );
        runtime.dispose();
    });

    it('recalculates percentage stake from the latest account balance before every purchase', async () => {
        const { runtime, setBalance } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });

        await runtime.start({ ...makeConfig(), stakeMode: 'percentage', percentageStake: 10 });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal(makeNormalSignal(sessionId, 'percentage-first'), 1);
        expect(mockedPurchase).toHaveBeenNthCalledWith(1, expect.objectContaining({ stake: 100 }), expect.any(Object));

        setBalance(900);
        settlements.get('contract-1')?.(80, { contract_id: 'contract-1', is_sold: 1, status: 'won' });
        await Promise.resolve();
        setBalance(800);

        await access.executeSignal(makeNormalSignal(sessionId, 'percentage-second'), 1);
        expect(mockedPurchase).toHaveBeenNthCalledWith(2, expect.objectContaining({ stake: 80 }), expect.any(Object));
        runtime.dispose();
    });

    it('reports settlement for an accepted contract after Stop without starting another trade', async () => {
        const { runtime, onContract, onContractStatus } = createHarness();
        let settle: ((profit: number, contract: Record<string, unknown> | null) => void) | null = null as ((
            profit: number,
            contract: Record<string, unknown> | null,
        ) => void) | null;
        mockedSettlement.mockImplementation((_contractId, callback) => {
            settle = callback;
            return { unsubscribe: jest.fn() };
        });
        await runtime.start(makeConfig());
        await (runtime as unknown as RuntimeTestAccess).executeSignal(makeSignal(runtime.getSummary().sessionId!), 1);

        runtime.stop('Stopped by user.');
        settle?.(0.25, { contract_id: 'contract-1', is_sold: 1, status: 'won', profit: 0.25 });

        expect(onContractStatus).toHaveBeenCalledWith(
            expect.objectContaining({ contract_id: 'contract-1', is_sold: 1, is_completed: true })
        );
        expect(onContract).toHaveBeenLastCalledWith(
            expect.objectContaining({
                contract_id: 'contract-1',
                underlying_symbol: 'R_10',
                display_name: 'Volatility 10 Index',
                is_sold: 1,
                is_completed: true,
                profit: 0.25,
            })
        );
        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        runtime.dispose();
    });

    it('locks immediate recovery to the losing market and resets after the configured attempt limit', async () => {
        const { runtime, onEvent } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });
        const config = makeConfig();
        config.maximumImmediateRecoveryAttempts = 1;
        config.predictions = config.predictions.map(prediction => ({
            ...prediction,
            moneyManagement: { ...prediction.moneyManagement, enabled: true, type: 'martingale' },
        }));
        await runtime.start(config);
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal(makeNormalSignal(sessionId), 1);
        settlements.get('contract-1')?.(-0.35, { contract_id: 'contract-1', is_sold: 1, status: 'lost' });
        await Promise.resolve();
        await Promise.resolve();

        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        expect(mockedPurchase).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ symbol: 'R_10', contractType: 'DIGITOVER', barrier: 1 }),
            expect.any(Object)
        );

        const competingSignal = {
            ...makeNormalSignal(sessionId, 'activation-other-market'),
            market: 'R_100',
            marketName: 'Volatility 100 Index',
        };
        await access.executeSignal(competingSignal, 1);
        expect(mockedPurchase).toHaveBeenCalledTimes(2);

        settlements.get('contract-2')?.(-0.7, { contract_id: 'contract-2', is_sold: 1, status: 'lost' });
        await Promise.resolve();
        await Promise.resolve();

        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_RECOVERY_CLEARED',
                market: 'R_10',
                message: expect.stringContaining('1-attempt recovery limit'),
            })
        );
        runtime.dispose();
    });

    it('keeps immediate recovery alive when a recovery purchase is not accepted', async () => {
        const { runtime, onEvent } = createHarness();
        let settle: ((profit: number, contract: Record<string, unknown> | null) => void) | null = null as ((
            profit: number,
            contract: Record<string, unknown> | null,
        ) => void) | null;
        mockedPurchase
            .mockResolvedValueOnce({
                contract_id: 'contract-loss',
                buy_price: 0.35,
                payout: 0.6,
                buy_time: 2_000,
                transaction_ids: { buy: 'buy-loss' },
            } as unknown as DigitContractPurchaseResult)
            .mockResolvedValueOnce(null);
        mockedSettlement.mockImplementation((_contractId, callback) => {
            settle = callback;
            return { unsubscribe: jest.fn() };
        });
        const config = makeConfig();
        config.maximumImmediateRecoveryAttempts = 2;
        config.predictions = config.predictions.map(prediction => ({
            ...prediction,
            moneyManagement: { ...prediction.moneyManagement, enabled: true, type: 'martingale' },
        }));
        await runtime.start(config);
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal(makeNormalSignal(runtime.getSummary().sessionId!), 1);
        settle?.(-0.35, { contract_id: 'contract-loss', is_sold: 1, status: 'lost' });
        await Promise.resolve();
        await Promise.resolve();

        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_REJECTED',
                message: expect.stringContaining('purchase was not accepted'),
            })
        );
        expect(runtime.getSummary().activeTrades).toBe(0);
        runtime.dispose();
    });

    it('waits for a fresh signal and uses that signal target money management in systematic recovery', async () => {
        const { runtime, onEvent } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });
        await runtime.start(makeSystematicConfig());
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal(makeNormalSignal(sessionId, 'systematic-loss'), 1);
        settlements.get('contract-1')?.(-0.35, { contract_id: 'contract-1', is_sold: 1, status: 'lost' });
        await Promise.resolve();

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_RECOVERY_ACTIVATED',
                message: expect.stringContaining('waiting for a fresh qualified signal'),
            })
        );

        const freshSignal: APDSignal = {
            ...makeNormalSignal(sessionId, 'systematic-fresh-under'),
            market: 'R_100',
            marketName: 'Volatility 100 Index',
            target: { targetId: 'under:7', kind: 'under', barrier: 7, label: 'Under 7' },
        };
        const competingSignal = makeNormalSignal(sessionId, 'systematic-competing-over');
        await Promise.all([access.executeSignal(freshSignal, 1), access.executeSignal(competingSignal, 1)]);

        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        expect(mockedPurchase).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                symbol: 'R_100',
                contractType: 'DIGITUNDER',
                barrier: 7,
                stake: 0.7,
            }),
            expect.any(Object)
        );
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_REJECTED',
                activationId: 'systematic-competing-over',
                message: expect.stringContaining('market that produced the latest loss'),
            })
        );

        settlements.get('contract-2')?.(0.7, { contract_id: 'contract-2', is_sold: 1, status: 'won' });
        await Promise.resolve();
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_RECOVERY_CLEARED',
                message: expect.stringContaining('all recovery stakes are back at base'),
            })
        );

        await access.executeSignal(makeNormalSignal(sessionId, 'after-systematic-recovery'), 1);
        expect(mockedPurchase).toHaveBeenNthCalledWith(3, expect.objectContaining({ stake: 0.35 }), expect.any(Object));
        runtime.dispose();
    });

    it('does not arm systematic recovery when the target money-management trigger is disabled', async () => {
        const { runtime, onEvent } = createHarness();
        let settle: ((profit: number, contract: Record<string, unknown> | null) => void) | undefined;
        mockedSettlement.mockImplementation((_contractId, callback) => {
            settle = callback;
            return { unsubscribe: jest.fn() };
        });
        await runtime.start({ ...makeConfig(), recoveryEnabled: true, recoveryMode: 'systematic' });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal(makeNormalSignal(sessionId, 'disabled-mm-loss'), 1);
        settle?.(-0.35, { contract_id: 'contract-1', is_sold: 1, status: 'lost' });
        await Promise.resolve();

        await access.executeSignal(
            {
                ...makeNormalSignal(sessionId, 'ordinary-next-signal'),
                market: 'R_100',
                marketName: 'Volatility 100 Index',
            },
            1
        );

        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        expect(mockedPurchase).toHaveBeenLastCalledWith(
            expect.objectContaining({ symbol: 'R_100', stake: 0.35 }),
            expect.any(Object)
        );
        expect(onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'APD_RECOVERY_ACTIVATED' }));
        runtime.dispose();
    });

    it('resets one-step Auto Martingale after one fresh-signal application when session PnL stayed positive', async () => {
        const { runtime, onEvent } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });

        await runtime.start({ ...makeSystematicConfig(), runtimeMode: 'auto' });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal(makeNormalSignal(sessionId, 'positive-session-win'), 1);
        settlements.get('contract-1')?.(1, { contract_id: 'contract-1', is_sold: 1, status: 'won' });
        await Promise.resolve();

        await access.executeSignal(
            {
                ...makeNormalSignal(sessionId, 'positive-session-loss'),
                market: 'R_100',
                marketName: 'Volatility 100 Index',
                target: { targetId: 'under:7', kind: 'under', barrier: 7, label: 'Under 7' },
            },
            1
        );
        settlements.get('contract-2')?.(-0.35, { contract_id: 'contract-2', is_sold: 1, status: 'lost' });
        await Promise.resolve();
        expect(runtime.getSummary().sessionPnl).toBe(0.65);

        await access.executeSignal(makeNormalSignal(sessionId, 'one-step-fresh-signal'), 1);
        expect(mockedPurchase).toHaveBeenNthCalledWith(3, expect.objectContaining({ stake: 0.7 }), expect.any(Object));
        settlements.get('contract-3')?.(-0.7, { contract_id: 'contract-3', is_sold: 1, status: 'lost' });
        await Promise.resolve();

        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_RECOVERY_CLEARED',
                message: expect.stringContaining('one-step Martingale application completed'),
            })
        );

        await access.executeSignal(
            {
                ...makeNormalSignal(sessionId, 'after-one-step-reset'),
                market: 'R_100',
                marketName: 'Volatility 100 Index',
                target: { targetId: 'under:7', kind: 'under', barrier: 7, label: 'Under 7' },
            },
            1
        );
        expect(mockedPurchase).toHaveBeenNthCalledWith(4, expect.objectContaining({ stake: 0.35 }), expect.any(Object));
        runtime.dispose();
    });

    it('avoids the market that produced the latest loss during systematic recovery', async () => {
        const { runtime, onEvent } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });

        await runtime.start(makeSystematicConfig());
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal(makeNormalSignal(sessionId, 'systematic-loss-r10'), 1);
        settlements.get('contract-1')?.(-0.35, { contract_id: 'contract-1', is_sold: 1, status: 'lost' });
        await Promise.resolve();

        await access.executeSignal(makeNormalSignal(sessionId, 'same-market-recovery-candidate'), 1);
        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_REJECTED',
                activationId: 'same-market-recovery-candidate',
                message: expect.stringContaining('market that produced the latest loss'),
                details: expect.objectContaining({ avoidedMarket: 'R_10' }),
            })
        );

        await access.executeSignal(
            {
                ...makeNormalSignal(sessionId, 'different-market-recovery-candidate'),
                market: 'R_100',
                marketName: 'Volatility 100 Index',
            },
            1
        );
        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        expect(mockedPurchase).toHaveBeenLastCalledWith(
            expect.objectContaining({ symbol: 'R_100' }),
            expect.any(Object)
        );
        runtime.dispose();
    });

    it('caps every signal at the configured maximum normal rounds', async () => {
        const { runtime } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });

        await runtime.start({ ...makeConfig(), maximumNormalRounds: 1 });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal({ ...makeNormalSignal(sessionId, 'one-round-only'), allowedRounds: 3 }, 1);
        settlements.get('contract-1')?.(0.25, { contract_id: 'contract-1', is_sold: 1, status: 'won' });
        await Promise.resolve();
        await Promise.resolve();

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        runtime.dispose();
    });

    it('does not let an open contract from a stopped session block a new systematic recovery cycle', async () => {
        const { runtime } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });

        await runtime.start(makeSystematicConfig());
        const firstSessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));
        await access.executeSignal(makeNormalSignal(firstSessionId, 'prior-session-open'), 1);

        runtime.stop('Stopped by user.');
        await runtime.start(makeSystematicConfig());
        const currentSessionId = runtime.getSummary().sessionId!;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));
        await access.executeSignal(
            {
                ...makeNormalSignal(currentSessionId, 'current-session-loss'),
                market: 'R_100',
                marketName: 'Volatility 100 Index',
            },
            1
        );
        settlements.get('contract-2')?.(-0.35, { contract_id: 'contract-2', is_sold: 1, status: 'lost' });
        settlements.get('contract-1')?.(0.25, { contract_id: 'contract-1', is_sold: 1, status: 'won' });
        await Promise.resolve();

        await access.executeSignal(makeNormalSignal(currentSessionId, 'current-session-fresh'), 1);

        expect(mockedPurchase).toHaveBeenCalledTimes(3);
        expect(mockedPurchase).toHaveBeenLastCalledWith(
            expect.objectContaining({ symbol: 'R_10' }),
            expect.any(Object)
        );
        runtime.dispose();
    });

    it('starts a new session at base stake even when an old accepted contract settles as a loss', async () => {
        const { runtime } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });
        const config = makeConfig();
        config.recoveryMode = 'matching_signal';
        config.predictions = config.predictions.map(prediction => ({
            ...prediction,
            moneyManagement: {
                ...prediction.moneyManagement,
                enabled: true,
                type: 'martingale',
                parameter: 2,
                activationTrigger: 'loss',
                activationCount: 1,
            },
        }));

        await runtime.start(config);
        const firstSessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));
        await access.executeSignal(makeNormalSignal(firstSessionId, 'old-session-contract'), 1);

        runtime.stop('Stopped by user.');
        await runtime.start(config);
        const newSessionId = runtime.getSummary().sessionId!;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        settlements.get('contract-1')?.(-0.35, { contract_id: 'contract-1', is_sold: 1, status: 'lost' });
        await Promise.resolve();
        await access.executeSignal(makeNormalSignal(newSessionId, 'new-session-contract'), 1);

        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        expect(mockedPurchase).toHaveBeenLastCalledWith(
            expect.objectContaining({ symbol: 'R_10', stake: 0.35 }),
            expect.any(Object)
        );
        runtime.dispose();
    });

    it('does not replay an old multi-round signal when a pending settlement completes systematic recovery', async () => {
        const { runtime } = createHarness();
        const settlements = new Map<string, (profit: number, contract: Record<string, unknown> | null) => void>();
        let purchaseNumber = 0;
        mockedPurchase.mockImplementation(async request => {
            purchaseNumber += 1;
            return {
                contract_id: `contract-${purchaseNumber}`,
                buy_price: request.stake,
                payout: request.stake * 1.8,
                buy_time: 2_000 + purchaseNumber,
                transaction_ids: { buy: `buy-${purchaseNumber}` },
            } as unknown as DigitContractPurchaseResult;
        });
        mockedSettlement.mockImplementation((contractId, callback) => {
            settlements.set(String(contractId), callback);
            return { unsubscribe: jest.fn() };
        });

        await runtime.start({ ...makeSystematicConfig(), maximumNormalRounds: 2 });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal({ ...makeNormalSignal(sessionId, 'systematic-loss'), allowedRounds: 2 }, 1);
        await access.executeSignal(
            {
                ...makeNormalSignal(sessionId, 'pending-normal-win'),
                market: 'R_100',
                marketName: 'Volatility 100 Index',
                allowedRounds: 2,
            },
            1
        );
        settlements.get('contract-1')?.(-0.35, { contract_id: 'contract-1', is_sold: 1, status: 'lost' });
        settlements.get('contract-2')?.(0.7, { contract_id: 'contract-2', is_sold: 1, status: 'won' });
        await Promise.resolve();
        await Promise.resolve();

        expect(mockedPurchase).toHaveBeenCalledTimes(2);
        runtime.dispose();
    });

    it('rejects signals outside the enabled quality range and accepts its inclusive boundary', async () => {
        const { runtime, onEvent } = createHarness();
        await runtime.start({
            ...makeConfig(),
            signalQualityFilterEnabled: true,
            signalQualityMinimumPercent: 75,
            signalQualityMaximumPercent: 80,
        });
        const sessionId = runtime.getSummary().sessionId!;
        const access = runtime as unknown as RuntimeTestAccess;
        access.workers.forEach(worker => jest.spyOn(worker.engine, 'isPatternCurrent').mockReturnValue(true));

        await access.executeSignal({ ...makeNormalSignal(sessionId, 'quality-low'), confidence: 0.749 }, 1);
        expect(mockedPurchase).not.toHaveBeenCalled();
        expect(onEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'APD_EXECUTION_REJECTED',
                message: expect.stringContaining('outside the configured execution range'),
            })
        );

        await access.executeSignal({ ...makeNormalSignal(sessionId, 'quality-minimum'), confidence: 0.75 }, 1);
        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        runtime.dispose();
    });

    const digitCyclePrices = (digits: number[], count: number): number[] =>
        Array.from({ length: count }, (_, index) => 100 + digits[index % digits.length] / 100);

    const feedLiveTicks = async (
        getMessageHandler: () => ((message: unknown) => void) | null,
        symbol: string,
        digits: number[],
        startEpoch = 5_000,
        perTickDelayMs = 0
    ): Promise<void> => {
        const handler = getMessageHandler();
        if (!handler) throw new Error('missing transport handler');
        for (let index = 0; index < digits.length; index += 1) {
            handler({
                data: {
                    msg_type: 'tick',
                    subscription: { id: `ticks-${symbol}` },
                    tick: { symbol, quote: 100 + digits[index % digits.length] / 100, epoch: startEpoch + index },
                },
            });
            await new Promise(resolve => setTimeout(resolve, perTickDelayMs));
        }
        await new Promise(resolve => setTimeout(resolve, 150));
    };

    const singleTargetConfig = (
        target: Partial<APDPredictionTarget> & Pick<APDPredictionTarget, 'id' | 'kind' | 'barrier'>
    ): APDConfig => {
        const config = makeConfig();
        config.predictions = [
            {
                ...target,
                enabled: true,
                moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
            } as APDPredictionTarget,
        ];
        config.detector = { ...DEFAULT_APD_CONFIG.detector, minimumObservations: 10, confidenceThreshold: 0.55 };
        return config;
    };

    it('seeds trend from existing history and advances it on the canonical tick without extra transport work', async () => {
        const { runtime, api, getMessageHandler } = createHarness();
        mockedDiscover.mockResolvedValueOnce([
            { symbol: 'R_10', display_name: 'Volatility 10 Index', contractTypes: ['DIGITOVER'] },
        ]);
        api.send.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                const count = Number(request.count) || 100;
                return {
                    history: {
                        prices: digitCyclePrices([6], count),
                        times: Array.from({ length: count }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        });

        await runtime.start({
            ...singleTargetConfig({ id: 'over:1', kind: 'over', barrier: 1 }),
            trendFilterEnabled: true,
        });

        expect(runtime.getSummary().markets[0].trend).toMatchObject({
            family: 'over_under',
            direction: 'over',
            strength: 'strong',
            sampleSize: 100,
        });
        const historyRequests = api.send.mock.calls.filter(([request]) => request.ticks_history).length;
        const subscriptionRequests = api.send.mock.calls.filter(([request]) => request.ticks).length;
        const requestCount = api.send.mock.calls.length;
        const handler = getMessageHandler();
        if (!handler) throw new Error('missing transport handler');

        handler({
            data: {
                msg_type: 'tick',
                subscription: { id: 'ticks-R_10' },
                tick: { symbol: 'R_10', quote: 100.08, epoch: 5_000 },
            },
        });
        await new Promise(resolve => setTimeout(resolve, 150));

        expect(api.send).toHaveBeenCalledTimes(requestCount);
        expect(api.send.mock.calls.filter(([request]) => request.ticks_history)).toHaveLength(historyRequests);
        expect(api.send.mock.calls.filter(([request]) => request.ticks)).toHaveLength(subscriptionRequests);
        expect(runtime.getSummary().markets[0]).toMatchObject({ latestDigit: 8 });
        runtime.dispose();
    });

    it('keeps each market trend projection isolated when only one canonical stream advances', async () => {
        const { runtime, api, getMessageHandler } = createHarness();
        api.send.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                const count = Number(request.count) || 100;
                const digit = request.ticks_history === 'R_10' ? 6 : 1;
                return {
                    history: {
                        prices: digitCyclePrices([digit], count),
                        times: Array.from({ length: count }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        });
        const config = makeConfig();
        config.trendFilterEnabled = true;
        config.predictions = [
            {
                id: 'over:1',
                enabled: true,
                kind: 'over',
                barrier: 1,
                moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
            },
            {
                id: 'under:8',
                enabled: true,
                kind: 'under',
                barrier: 8,
                moneyManagement: { ...DEFAULT_APD_CONFIG.predictions[0].moneyManagement },
            },
        ];

        await runtime.start(config);

        const before = new Map(runtime.getSummary().markets.map(market => [market.symbol, market]));
        expect(before.get('R_10')?.trend).toMatchObject({ direction: 'over', strength: 'strong' });
        expect(before.get('R_100')?.trend).toMatchObject({ direction: 'under', strength: 'strong' });
        const untouchedMarket = before.get('R_100');
        const requestCount = api.send.mock.calls.length;
        const handler = getMessageHandler();
        if (!handler) throw new Error('missing transport handler');

        handler({
            data: {
                msg_type: 'tick',
                subscription: { id: 'ticks-R_10' },
                tick: { symbol: 'R_10', quote: 100.08, epoch: 5_000 },
            },
        });
        await new Promise(resolve => setTimeout(resolve, 150));

        const after = new Map(runtime.getSummary().markets.map(market => [market.symbol, market]));
        expect(api.send).toHaveBeenCalledTimes(requestCount);
        expect(after.get('R_10')).toMatchObject({ latestDigit: 8 });
        expect(after.get('R_100')).toEqual(untouchedMarket);
        runtime.dispose();
    });

    it('executes the prediction digit itself when no qualification override is configured', async () => {
        const { runtime, api, getMessageHandler } = createHarness();
        mockedDiscover.mockResolvedValueOnce([
            { symbol: 'R_10', display_name: 'Volatility 10 Index', contractTypes: ['DIGITOVER', 'DIGITUNDER'] },
        ]);
        api.send.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                return {
                    history: {
                        prices: digitCyclePrices([1, 9, 1, 0], Number(request.count) || 100),
                        times: Array.from({ length: Number(request.count) || 100 }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        });

        await runtime.start(singleTargetConfig({ id: 'over:4', kind: 'over', barrier: 4 }));
        alignRuntimeTrend(runtime, 'over');
        await feedLiveTicks(getMessageHandler, 'R_10', [8, 1, 9, 1, 0, 1, 9, 1], 5_000, 75);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(mockedPurchase.mock.calls[0][0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITOVER',
            barrier: 4,
        });
        runtime.dispose();
    });

    it('qualifies Over 2 through the Over 4 path while purchasing Over 2', async () => {
        const { runtime, api, onEvent, getMessageHandler } = createHarness();
        mockedDiscover.mockResolvedValueOnce([
            { symbol: 'R_10', display_name: 'Volatility 10 Index', contractTypes: ['DIGITOVER', 'DIGITUNDER'] },
        ]);
        api.send.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                return {
                    history: {
                        prices: digitCyclePrices([1, 9, 1, 0], Number(request.count) || 100),
                        times: Array.from({ length: Number(request.count) || 100 }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        });

        await runtime.start(
            singleTargetConfig({ id: 'over:2', kind: 'over', barrier: 2, signalQualificationDigit: 4 })
        );
        alignRuntimeTrend(runtime, 'over');
        await feedLiveTicks(getMessageHandler, 'R_10', [8, 1, 9, 1, 0, 1, 9, 1], 5_000, 75);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(mockedPurchase.mock.calls[0][0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITOVER',
            barrier: 2,
        });
        const eventNames = onEvent.mock.calls.map(([event]) => event.name);
        expect(eventNames).toContain('APD_PATTERN_ARMED');
        const armedMessages = onEvent.mock.calls
            .filter(([event]) => event.name === 'APD_PATTERN_ARMED')
            .map(([event]) => event.message as string);
        expect(armedMessages.some(message => message.includes('Over 4'))).toBe(true);
        const triggerMessage = onEvent.mock.calls.find(([event]) => event.name === 'APD_TRIGGER_HIT')?.[0].message;
        expect(triggerMessage).toContain('Over 2');
        runtime.dispose();
    });

    it('qualifies Under 7 through the Under 4 path while purchasing Under 7', async () => {
        const { runtime, api, getMessageHandler } = createHarness();
        mockedDiscover.mockResolvedValueOnce([
            { symbol: 'R_10', display_name: 'Volatility 10 Index', contractTypes: ['DIGITOVER', 'DIGITUNDER'] },
        ]);
        api.send.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                return {
                    history: {
                        prices: digitCyclePrices([8, 0, 8, 9], Number(request.count) || 100),
                        times: Array.from({ length: Number(request.count) || 100 }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        });

        await runtime.start(
            singleTargetConfig({ id: 'under:7', kind: 'under', barrier: 7, signalQualificationDigit: 4 })
        );
        alignRuntimeTrend(runtime, 'under');
        await feedLiveTicks(getMessageHandler, 'R_10', [9, 8, 0, 8, 9, 8, 0, 8], 5_000, 75);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(mockedPurchase.mock.calls[0][0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITUNDER',
            barrier: 7,
        });
        runtime.dispose();
    });

    it('qualifies Over 2 through the cross-direction Under 4 path while purchasing Over 2', async () => {
        const { runtime, api, getMessageHandler } = createHarness();
        mockedDiscover.mockResolvedValueOnce([
            { symbol: 'R_10', display_name: 'Volatility 10 Index', contractTypes: ['DIGITOVER', 'DIGITUNDER'] },
        ]);
        api.send.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.ticks_history) {
                return {
                    history: {
                        prices: digitCyclePrices([9, 9, 9, 1, 1, 1, 0], Number(request.count) || 100),
                        times: Array.from({ length: Number(request.count) || 100 }, (_, index) => 1_000 + index),
                    },
                };
            }
            if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
            return {};
        });

        await runtime.start(
            singleTargetConfig({
                id: 'over:2',
                kind: 'over',
                barrier: 2,
                signalQualificationDigit: 4,
                signalQualificationKind: 'under',
            })
        );
        alignRuntimeTrend(runtime, 'over');
        await feedLiveTicks(getMessageHandler, 'R_10', [0, 9, 9, 9, 1, 1, 1, 0, 9, 9, 9, 1, 1, 1], 5_000, 75);

        expect(mockedPurchase).toHaveBeenCalledTimes(1);
        expect(mockedPurchase.mock.calls[0][0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITOVER',
            barrier: 2,
        });
        runtime.dispose();
    });
});

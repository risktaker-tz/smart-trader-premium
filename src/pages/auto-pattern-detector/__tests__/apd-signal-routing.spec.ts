import {
    discoverStrategyMarkets,
    purchaseDigitContract,
    subscribeToContractSettlement,
} from '../../digit-trading-lab/digit-trading-engine';
import type { DigitContractPurchaseResult } from '../../digit-trading-lab/digit-trading-engine';
import { APDRuntime, collectSignalRouting, type DerivApi } from '../apd-runtime';
import { DEFAULT_APD_CONFIG } from '../configuration';
import { APDPatternEngine } from '../engine/pattern-engine';
import { DigitTrendEngine } from '../trend';
import type { DigitTrendSnapshot } from '../trend/types';
import type { APDConfig, APDDetectorConfig, APDPredictionTarget, APDSignal, APDTick } from '../types';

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
        calculateNextStake: (config: { baseStake?: number }, session: typeof defaultSession) =>
            config.baseStake || session.currentStake,
        processTradeResult: (profit: number, _config: unknown, session: typeof defaultSession) => ({
            session: {
                ...session,
                sessionPnl: session.sessionPnl + profit,
                totalTrades: session.totalTrades + 1,
                consecutiveWins: profit > 0 ? session.consecutiveWins + 1 : 0,
                consecutiveLosses: profit < 0 ? session.consecutiveLosses + 1 : 0,
            },
            mmCycleJustReset: false,
        }),
        discoverStrategyMarkets: jest.fn(),
        getLastDigitForSymbol: jest.fn((quote: number) => Math.abs(Math.round(Number(quote) * 100)) % 10),
        purchaseDigitContract: jest.fn(),
        subscribeToContractSettlement: jest.fn(),
    };
});

const mockedPurchase = jest.mocked(purchaseDigitContract);
const mockedSettlement = jest.mocked(subscribeToContractSettlement);
const mockedDiscover = jest.mocked(discoverStrategyMarkets);

const plainPrediction = (id: string): APDPredictionTarget => {
    const [kind, rawBarrier] = id.split(':');
    return {
        id,
        enabled: true,
        kind: kind as APDPredictionTarget['kind'],
        barrier: Number(rawBarrier),
        moneyManagement: {
            enabled: false,
            type: 'martingale',
            parameter: 2,
            activationTrigger: 'loss',
            activationCount: 1,
            cwrRecoveryMode: 'martingale',
            cwrRecoveryParameter: 2,
        },
    };
};

const rankedPrediction = (id: 'differs:least_1' | 'differs:most_1'): APDPredictionTarget => ({
    ...plainPrediction('differs:x'),
    id,
    kind: 'differs',
    barrier: undefined,
    rank: id.startsWith('differs:least') ? 'least_1' : 'most_1',
});

const parityPrediction = (id: string): APDPredictionTarget =>
    id.startsWith('differs:') ? rankedPrediction(id as 'differs:least_1') : plainPrediction(id);

const qualifiedPrediction = (id: string, qualificationId: string): APDPredictionTarget => {
    const target = plainPrediction(id);
    const [qualificationKind, rawDigit] = qualificationId.split(':');
    return {
        ...target,
        signalQualificationKind: qualificationKind as 'over' | 'under',
        signalQualificationDigit: Number(rawDigit),
    };
};

describe('APD signal qualification routing plan', () => {
    it('never analyses a prediction that carries an explicit qualification digit', () => {
        const routing = collectSignalRouting([qualifiedPrediction('over:2', 'over:7')]);
        expect(routing.targets.map(target => target.id)).toEqual(['over:7']);
        expect(routing.targets[0].barrier).toBe(7);
        expect(routing.bindings.get('over:7')).toEqual(['over:2']);
        expect(routing.executorTargets.get('over:2')?.barrier).toBe(2);
        expect(routing.targets.some(target => target.id === 'over:2')).toBe(false);
    });

    it('keeps the a37c6ada baseline when every prediction stays on Same-as-prediction', () => {
        const predictions = [plainPrediction('over:2'), plainPrediction('under:8'), plainPrediction('odd')];
        const routing = collectSignalRouting(predictions);
        expect(routing.targets.map(target => target.id)).toEqual(['over:2', 'under:8', 'odd']);
        expect(routing.executorTargets.size).toBe(0);
        predictions.forEach(target => expect(routing.bindings.get(target.id)).toEqual([target.id]));
    });

    it('merges multiple executors that share one qualification boundary into a single analysis root', () => {
        const routing = collectSignalRouting([
            qualifiedPrediction('over:2', 'over:7'),
            qualifiedPrediction('under:8', 'over:7'),
        ]);
        expect(routing.targets.map(target => target.id)).toEqual(['over:7']);
        expect(routing.bindings.get('over:7')).toEqual(['over:2', 'under:8']);
        expect(routing.executorTargets.get('over:2')?.kind).toBe('over');
        expect(routing.executorTargets.get('under:8')?.kind).toBe('under');
    });

    it('keeps a standalone boundary prediction analysing itself alongside qualified executors', () => {
        const routing = collectSignalRouting([qualifiedPrediction('over:2', 'over:7'), plainPrediction('over:7')]);
        expect(routing.targets.map(target => target.id)).toEqual(['over:7']);
        expect(routing.bindings.get('over:7')).toEqual(['over:2', 'over:7']);
        expect(routing.executorTargets.has('over:7')).toBe(false);
    });

    it('never lets Differs, Even or Odd carry a qualification — they always self-analyse', () => {
        const routing = collectSignalRouting([
            rankedPrediction('differs:least_1'),
            { ...plainPrediction('even'), barrier: undefined },
            qualifiedPrediction('under:2', 'over:7'),
        ]);
        expect(routing.targets.map(target => target.id)).toEqual(['differs:least_1', 'even', 'over:7']);
        expect(routing.bindings.get('differs:least_1')).toEqual(['differs:least_1']);
        expect(routing.bindings.get('even')).toEqual(['even']);
        expect(routing.executorTargets.has('differs:least_1')).toBe(false);
        expect(routing.executorTargets.has('even')).toBe(false);
    });

    it('reproduces reference-commit extraction identically when no qualification is set', () => {
        const tunedDetector = {
            ...DEFAULT_APD_CONFIG.detector,
            minimumObservations: 20,
            confidenceThreshold: 0.5,
            minimumEdge: 0.05,
            maximumContextDepth: 1,
            maximumPatternAgeTicks: 600,
            regimeChangeThreshold: 0.9,
        };
        const scenario = (predictionId: string, seedDigit: number, outcomeDigit: number) => {
            const predictions = [parityPrediction(predictionId)];
            const routing = collectSignalRouting(predictions);
            const common = {
                sessionId: 'session-parity',
                symbol: 'R_10',
                displayName: 'Volatility 10 Index',
                historySize: 300,
                duration: 1,
                maximumNormalRounds: 1,
                detector: tunedDetector,
            };
            // Reference construction (a37c6ada): targets only, no bindings.
            const reference = new APDPatternEngine({ ...common, targets: predictions });
            // Today's runtime construction for an unqualified plan.
            const current = new APDPatternEngine({
                ...common,
                targets: routing.targets,
                signalBindings: routing.bindings,
                executorTargetsById: new Map(),
            });

            const seed = Array.from({ length: 300 }, (_, index) => ({
                digit: index % 2 === 0 ? seedDigit : outcomeDigit,
                epoch: 1_000 + index * 2,
                price: 1_000,
            }));
            reference.seed(seed);
            current.seed(seed);

            const liveDigits = [seedDigit, outcomeDigit, seedDigit, outcomeDigit];
            const referenceSignals = liveDigits.map((digit, index) =>
                reference.ingest({ digit, epoch: 5_000 + index * 2, price: 1_000 })
            );
            const currentSignals = liveDigits.map((digit, index) =>
                current.ingest({ digit, epoch: 5_000 + index * 2, price: 1_000 })
            );

            expect(current.getPatterns()).toEqual(reference.getPatterns());
            expect(currentSignals.length).toBe(referenceSignals.length);
            referenceSignals.forEach((referenceBatch, batchIndex) => {
                const currentBatch = currentSignals[batchIndex];
                expect(currentBatch.length).toBe(referenceBatch.length);
                referenceBatch.forEach((referenceSignal, signalIndex) => {
                    const referenceRest: Partial<APDSignal> = { ...referenceSignal };
                    const currentRest: Partial<APDSignal> = { ...currentBatch[signalIndex] };
                    const referenceCreatedAt = referenceRest.createdAt;
                    const currentCreatedAt = currentRest.createdAt;
                    delete referenceRest.createdAt;
                    delete currentRest.createdAt;
                    expect(currentRest).toEqual(referenceRest);
                    expect(typeof referenceCreatedAt).toBe('number');
                    expect(typeof currentCreatedAt).toBe('number');
                });
            });
            return referenceSignals.flat().length;
        };

        // Trigger digits deliberately do NOT satisfy their own prediction
        // (3 already wins Over 2, which would poison the window baseline):
        // armed Over 2 fires twice on trigger 1, Under 8 fires twice on 9.
        expect(scenario('over:2', 1, 4)).toBe(2);
        expect(scenario('under:8', 9, 6)).toBe(2);
    });
});

describe('APD pattern engine under advanced qualification', () => {
    const tunedDetector = (): APDDetectorConfig => ({
        ...DEFAULT_APD_CONFIG.detector,
        minimumObservations: 20,
        confidenceThreshold: 0.5,
        minimumEdge: 0.05,
        maximumContextDepth: 1,
        maximumPatternAgeTicks: 600,
        regimeChangeThreshold: 0.9,
    });

    const makeEngine = () =>
        new APDPatternEngine({
            sessionId: 'session-routing',
            symbol: 'R_10',
            displayName: 'Volatility 10 Index',
            historySize: 300,
            duration: 1,
            maximumNormalRounds: 1,
            targets: [qualifiedPrediction('over:7', 'over:7')],
            detector: tunedDetector(),
            signalBindings: new Map([['over:7', ['over:2']]]),
            executorTargetsById: new Map([['over:2', plainPrediction('over:2')]]),
        });

    /**
     * Strict alternation [3, outcome]: the only learnable transition is
     * 3 -> outcome, so a favourable outcome digit arms the prediction-barrier
     * reading while an unfavourable one can never arm the Over 7 boundary.
     */
    const seedTicks = (outcomeDigit: number): APDTick[] =>
        Array.from({ length: 300 }, (_, index) => ({
            digit: index % 2 === 0 ? 3 : outcomeDigit,
            epoch: 1_000 + index * 2,
            price: 1_000,
        }));

    it('analyses only the qualification boundary and purchases the user barrier', () => {
        const engine = makeEngine();
        engine.seed(seedTicks(9));

        const patterns = engine.getPatterns();
        expect(patterns.map(pattern => pattern.targetId)).toEqual(['over:7']);

        const signals = engine.ingest({ digit: 3, epoch: 2_000, price: 1_003 });
        expect(signals).toHaveLength(1);
        expect(signals[0].target.label).toBe('Over 2');
        expect(signals[0].target.barrier).toBe(2);
    });

    it('produces no signal while only the prediction barrier would have qualified', () => {
        const engine = makeEngine();
        // Outcome digit 4 satisfies Over 2 but never Over 7: the qualification
        // boundary must not arm, so nothing may fire even on a trigger digit.
        engine.seed(seedTicks(4));
        expect(engine.getPatterns()).toEqual([]);

        const signals = engine.ingest({ digit: 3, epoch: 2_000, price: 1_003 });
        expect(signals).toHaveLength(0);
    });

    it('executes a cross-kind prediction (Under 2) from its Over 7 qualification analysis', () => {
        const engine = new APDPatternEngine({
            sessionId: 'session-cross',
            symbol: 'R_10',
            displayName: 'Volatility 10 Index',
            historySize: 300,
            duration: 1,
            maximumNormalRounds: 1,
            targets: [qualifiedPrediction('over:7', 'over:7')],
            detector: tunedDetector(),
            signalBindings: new Map([['over:7', ['under:2']]]),
            executorTargetsById: new Map([['under:2', plainPrediction('under:2')]]),
        });
        engine.seed(seedTicks(9));
        expect(engine.getPatterns().map(pattern => pattern.targetId)).toEqual(['over:7']);

        const signals = engine.ingest({ digit: 3, epoch: 2_000, price: 1_003 });
        expect(signals).toHaveLength(1);
        expect(signals[0].target.label).toBe('Under 2');
        expect(signals[0].target.barrier).toBe(2);
    });
});

describe('APD runtime — qualified analysis end to end', () => {
    const alignRuntimeTrend = (runtime: APDRuntime): void => {
        const workers = (
            runtime as unknown as {
                workers: Map<string, { trendEngine: DigitTrendEngine; trendSnapshot: DigitTrendSnapshot }>;
            }
        ).workers;
        workers.forEach(worker => {
            worker.trendEngine = new DigitTrendEngine({ historySize: 200 });
            worker.trendSnapshot = worker.trendEngine.seed(
                Array.from({ length: 200 }, (_, index) => ({
                    digit: 9,
                    epoch: 2_000 + index,
                    price: 0.09,
                }))
            );
        });
    };

    const makeConfig = (outcomeDigit: number): { config: APDConfig; historyPrices: number[] } => {
        const config: APDConfig = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        config.historySize = 200;
        config.duration = 1;
        config.dryRun = false;
        config.predictions = [
            {
                ...plainPrediction('over:2'),
                signalQualificationKind: 'over',
                signalQualificationDigit: 7,
            },
        ];
        config.detector = {
            minimumObservations: 10,
            confidenceThreshold: 0.5,
            minimumEdge: 0.05,
            maximumContextDepth: 1,
            maximumPatternAgeTicks: 400,
            regimeChangeThreshold: 0.9,
        };
        // Strict alternation [3, outcome] — see the engine fixture comment.
        const digits = Array.from({ length: 200 }, (_, index) => (index % 2 === 0 ? 3 : outcomeDigit));
        return { config, historyPrices: digits.map(digit => digit / 100) };
    };

    const createHarness = (historyPrices: number[]) => {
        let messageHandler: ((message: unknown) => void) | null = null;
        const api = {
            send: jest.fn(async (request: Record<string, unknown>) => {
                if (request.ticks_history) {
                    return {
                        history: {
                            prices: historyPrices,
                            times: historyPrices.map((_, index) => 1_000 + index),
                        },
                    };
                }
                if (request.ticks) return { subscription: { id: `ticks-${request.ticks}` } };
                return {};
            }),
            onMessage: () => ({
                subscribe: (handler: (message: unknown) => void) => {
                    messageHandler = handler;
                    return { unsubscribe: () => undefined };
                },
            }),
            connection: { addEventListener: () => undefined, removeEventListener: () => undefined },
        };
        const runtime = new APDRuntime({
            api: () => api as unknown as DerivApi,
            getBalance: () => 1_000,
            getCurrency: () => 'USD',
            getLoginId: () => 'VRTC1',
            onSummary: () => undefined,
            onEvent: () => undefined,
            onContract: () => undefined,
            onContractStatus: () => undefined,
        });
        const pushTick = (digit: number, epoch: number) => {
            messageHandler?.({
                data: {
                    msg_type: 'tick',
                    subscription: { id: 'ticks-R_10' },
                    tick: { symbol: 'R_10', quote: digit / 100, epoch },
                },
            });
        };
        return { runtime, pushTick };
    };

    beforeEach(() => {
        jest.clearAllMocks();
        mockedDiscover.mockResolvedValue([
            {
                symbol: 'R_10',
                display_name: 'Volatility 10 Index',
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
        mockedSettlement.mockReturnValue({ unsubscribe: () => undefined });
    });

    it('executes the user prediction barrier only from qualification-boundary analysis', async () => {
        const { config, historyPrices } = makeConfig(9);
        const { runtime, pushTick } = createHarness(historyPrices);
        await runtime.start(config);
        alignRuntimeTrend(runtime);

        pushTick(3, 5_000);
        await new Promise(resolve => setTimeout(resolve, 75));
        pushTick(1, 5_002);
        await new Promise(resolve => setTimeout(resolve, 75));
        pushTick(3, 5_004);
        await new Promise(resolve => setTimeout(resolve, 160));

        expect(mockedPurchase).toHaveBeenCalled();
        mockedPurchase.mock.calls.forEach(([params]) => {
            expect(params.contractType).toBe('DIGITOVER');
            expect(params.barrier).toBe(2);
        });
        runtime.dispose();
    }, 15_000);

    it('holds execution when only the prediction barrier condition is met but not the qualification', async () => {
        const { config, historyPrices } = makeConfig(4);
        const { runtime, pushTick } = createHarness(historyPrices);
        await runtime.start(config);

        pushTick(3, 6_000);
        pushTick(1, 6_002);
        pushTick(3, 6_004);
        pushTick(1, 6_006);
        await new Promise(resolve => setTimeout(resolve, 160));

        expect(mockedPurchase).not.toHaveBeenCalled();
        runtime.dispose();
    }, 15_000);
});

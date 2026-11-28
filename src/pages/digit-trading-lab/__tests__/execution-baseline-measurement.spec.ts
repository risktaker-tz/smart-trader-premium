// Baseline execution-cadence measurement (master prompt Phase 3.2).
// Drives the REAL Digit Trading Automation runtime state machine through a
// settlement→purchase loop with real timers and reports the observed
// intervals between consecutive purchase dispatches. This measures the
// APPLICATION-CONTROLLABLE cadence (internal processing + scheduling);
// network RTT and broker execution time are excluded by construction (the
// purchase/settlement mocks resolve without IO) and are reported live by
// the traceExecutionTiming events on a real session.
//
// NOTE: a diagnostic spec — it intentionally uses REAL timers so the
// measured numbers reflect the shipped scheduling constants.
import { DigitTradingAutomationRuntime, type DtaRuntimeDependencies } from '../digit-trading-automation-runtime';
import { normalizeDtaSequence } from '../digit-trading-automation-engine';

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({
    api_base: {
        api: {
            send: jest.fn(async (request: Record<string, unknown>) =>
                request?.ticks_history
                    ? { history: { prices: [], times: [] } }
                    : request?.ticks
                      ? { subscription: { id: 'sub-1' } }
                      : {}
            ),
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
        },
        pip_sizes: { R_100: 2 },
    },
}));

jest.mock('../digit-trading-engine', () => ({
    DEFAULT_SESSION: {
        isRunning: false,
        currentStake: 1,
        sessionPnl: 0,
        consecutiveLosses: 0,
        consecutiveWins: 0,
        consecutiveWinProfit: 0,
        isRecoveryMode: false,
        recoveryWins: 0,
        recoveryCompleted: false,
        lossStreakAccumulatedLoss: 0,
        totalTrades: 0,
        wins: 0,
        losses: 0,
        grossWin: 0,
        grossLoss: 0,
        lastProfit: 0,
        isWaitingForSettlement: false,
        mmActiveTrades: 0,
        mmResetWins: 0,
        mmResetLosses: 0,
        mmCycleStartPnl: 0,
        mmCycleStartTrades: 0,
        cwrCompoundedStake: 0,
        cwrRecoveryLevel: 0,
        stakeListPosition: 0,
    },
    calculateNextStake: jest.fn(() => 1),
    getLastDigitForSymbol: jest.fn((quote: number) => Math.floor(Math.abs(quote * 100)) % 10),
    processTradeResult: jest.fn((profit: number, _config: unknown, session: Record<string, number | boolean>) => ({
        session: {
            ...session,
            totalTrades: Number(session.totalTrades) + 1,
            wins: Number(session.wins) + (profit > 0 ? 1 : 0),
            losses: Number(session.losses) + (profit <= 0 ? 1 : 0),
            sessionPnl: Number(session.sessionPnl) + profit,
            isRunning: true,
            isWaitingForSettlement: false,
            isRecoveryMode: profit <= 0,
        },
        shouldStop: false,
        stopReason: null,
        nextStake: 1,
        mmCycleJustReset: false,
    })),
    purchaseDigitContract: jest.fn(),
    subscribeToContractSettlement: jest.fn(),
}));

import { purchaseDigitContract, subscribeToContractSettlement } from '../digit-trading-engine';

interface SettlementCapture {
    contractId: string;
    onSettled: (profit: number, contractData: Record<string, unknown> | null) => void;
}

const settleHandlers: Map<string, SettlementCapture> = new Map();
const purchaseTimes: number[] = [];
const settleTimes: number[] = [];

const buildDeps = (): DtaRuntimeDependencies =>
    ({
        getSymbol: () => 'R_100',
        getCurrency: () => 'USD',
        getBalance: () => 1000,
        getConfig: () =>
            ({
                baseStake: 1,
                purchaseDuration: 1,
                durationUnit: 't',
                dtaSequence: normalizeDtaSequence(undefined),
                dtaRecoveryMethod: 'rise_fall',
                dtaRecoveryAnalysis: false,
                dtaRecoverySide: 'fall',
                takeProfit: 0,
                stopLoss: 0,
                tradeLimit: 0,
            }) as never,
        getTickCount: () => 1000,
        getSession: () =>
            ({
                isRunning: false,
                currentStake: 1,
                sessionPnl: 0,
                consecutiveLosses: 0,
                consecutiveWins: 0,
                consecutiveWinProfit: 0,
                isRecoveryMode: false,
                recoveryWins: 0,
                recoveryCompleted: false,
                lossStreakAccumulatedLoss: 0,
                totalTrades: 0,
                wins: 0,
                losses: 0,
                grossWin: 0,
                grossLoss: 0,
                lastProfit: 0,
                isWaitingForSettlement: false,
                mmActiveTrades: 0,
                mmResetWins: 0,
                mmResetLosses: 0,
                mmCycleStartPnl: 0,
                mmCycleStartTrades: 0,
                cwrCompoundedStake: 0,
                cwrRecoveryLevel: 0,
                stakeListPosition: 0,
            }) as never,
        onSession: jest.fn(),
        onSnapshot: jest.fn(),
        onContract: jest.fn(),
        onJournal: jest.fn(),
        onNotify: jest.fn(),
        playSettlementSound: jest.fn(),
    }) as never;

const flush = async (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

const stats = (samples: number[]) => {
    const sorted = [...samples].sort((a, b) => a - b);
    const sum = sorted.reduce((total, value) => total + value, 0);
    return {
        count: sorted.length,
        averageMs: Math.round(sum / sorted.length),
        medianMs: sorted[Math.floor(sorted.length / 2)],
        minMs: sorted[0],
        maxMs: sorted[sorted.length - 1],
        p95Ms: sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)],
    };
};

describe('baseline execution cadence — measured (DTA scheduling, DTA state machine)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        settleHandlers.clear();
        purchaseTimes.length = 0;
        settleTimes.length = 0;
        (purchaseDigitContract as jest.Mock).mockImplementation(async () => {
            purchaseTimes.push(Date.now());
            const id = `c${purchaseTimes.length}`;
            return { contract_id: id, buy_price: 1, payout: 2, balance_after: 999, transaction_ids: { buy: id } };
        });
        (subscribeToContractSettlement as jest.Mock).mockImplementation(
            (contractId: string, onSettled: SettlementCapture['onSettled']) => {
                settleHandlers.set(contractId, { contractId, onSettled });
                return { unsubscribe: () => settleHandlers.delete(contractId) };
            }
        );
    });

    it('measures consecutive-purchase intervals across a full sequential DTA loop', async () => {
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        const TRADES = 8;
        await runtime.start();
        for (let index = 0; index < TRADES; index += 1) {
            await flush(1300);
            const handler = settleHandlers.get(`c${index + 1}`);
            settleTimes.push(Date.now());
            handler?.onSettled(1, { contract_id: `c${index + 1}` });
        }
        await flush(1300);
        runtime.stop();

        expect(purchaseTimes.length).toBeGreaterThanOrEqual(TRADES);
        expect(settleTimes.length).toBe(TRADES);
        // The honest internal cadence: settlement → NEXT purchase dispatch.
        // = internal processing (state machine + scheduling) + the DTA
        // runtime's own settlement pause. Zero RTT: network/broker excluded.
        const settleToPurchase: number[] = [];
        for (let index = 0; index < TRADES; index += 1) {
            if (purchaseTimes[index + 1] !== undefined) {
                settleToPurchase.push(purchaseTimes[index + 1] - settleTimes[index]);
            }
        }
        const report = stats(settleToPurchase);
        // Loop throughput (flush-gated, for reference only).
        const purchaseIntervals: number[] = [];
        for (let index = 1; index < purchaseTimes.length; index += 1) {
            purchaseIntervals.push(purchaseTimes[index] - purchaseTimes[index - 1]);
        }
        // eslint-disable-next-line no-console -- this spec IS the measurement report
        console.log(
            'MEASURED baseline cadence (ms, zero-RTT harness):',
            JSON.stringify({
                settleToNextPurchase: { ...report, samples: settleToPurchase },
                loopThroughput: stats(purchaseIntervals),
                schedulingConstantMs: 1200,
                note: 'settle-to-next-purchase = internal processing + the DTA runtime\u2019s own settlement pause (DTA_SETTLEMENT_PAUSE_MS = 1200ms, independent of the lab speed ladder); network/broker latency excluded',
            })
        );
        // The measured cadence must MATCH the DTA runtime's shipped scheduling
        // constant (within timer tolerance). NOTE: this is the DTA tool's own
        // internal pause — the lab's Normal/Medium/Fast ladder (tickSpeed)
        // lives in digit-trading-engine.ts and was calibrated separately
        // (NORMAL_POST_SETTLEMENT_DELAY_MS = 1000ms).
        expect(report.count).toBeGreaterThanOrEqual(TRADES - 1);
        expect(report.averageMs).toBeGreaterThanOrEqual(1200);
        expect(report.averageMs).toBeLessThanOrEqual(1260);
        expect(report.maxMs - report.minMs).toBeLessThanOrEqual(60); // consistency
    }, 30000);
});

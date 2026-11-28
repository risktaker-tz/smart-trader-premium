// Digit Trading Automation — runtime state-machine acceptance tests
// (master spec §6/§7/§14/§19). The EXISTING pipeline functions are mocked;
// the runtime's own deterministic behavior is what is under test.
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

import { DigitTradingAutomationRuntime, type DtaRuntimeDependencies } from '../digit-trading-automation-runtime';
import { purchaseDigitContract, subscribeToContractSettlement } from '../digit-trading-engine';
import { normalizeDtaSequence, type DtaSequenceEntry } from '../digit-trading-automation-engine';

type SettlementCapture = {
    contractId: string;
    onSettled: (profit: number, contractData: Record<string, unknown> | null) => void;
};

const settleHandlers: Map<string, SettlementCapture> = new Map();
let purchaseCounter = 0;
let contractBroadcasts: Record<string, unknown>[] = [];

const buildDeps = (overrides: Partial<DtaRuntimeDependencies> = {}): DtaRuntimeDependencies => ({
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
    onContract: jest.fn(contract => contractBroadcasts.push(contract)),
    onJournal: jest.fn(),
    onNotify: jest.fn(),
    playSettlementSound: jest.fn(),
    ...overrides,
});

const flush = async (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

beforeEach(() => {
    jest.clearAllMocks();
    settleHandlers.clear();
    purchaseCounter = 0;
    contractBroadcasts = [];
    (purchaseDigitContract as jest.Mock).mockImplementation(async () => {
        purchaseCounter += 1;
        return {
            contract_id: `c${purchaseCounter}`,
            buy_price: 1,
            payout: 2,
            balance_after: 999,
            transaction_ids: { buy: `tx-${purchaseCounter}` },
        };
    });
    (subscribeToContractSettlement as jest.Mock).mockImplementation(
        (contractId: string, onSettled: SettlementCapture['onSettled']) => {
            settleHandlers.set(contractId, { contractId, onSettled });
            return { unsubscribe: jest.fn() };
        }
    );
});

describe('Digit Trading Automation runtime — normal sequence', () => {
    it('buys the first default contract on Start (Differs 9)', async () => {
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start();
        expect(purchaseDigitContract).toHaveBeenCalledTimes(1);
        const params = (purchaseDigitContract as jest.Mock).mock.calls[0][0];
        expect(params.contractType).toBe('DIGITDIFF');
        expect(params.barrier).toBe(9);
        expect(params.symbol).toBe('R_100');
        runtime.dispose();
    });

    it('advances to the next entry after a WIN and waits for each settlement', async () => {
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start();
        expect(purchaseDigitContract).toHaveBeenCalledTimes(1); // no purchase before settlement
        settleHandlers.get('c1')!.onSettled(1.0, { contract_id: 'c1' });
        await flush(1300); // settlement pause
        expect(purchaseDigitContract).toHaveBeenCalledTimes(2);
        expect((purchaseDigitContract as jest.Mock).mock.calls[1][0].contractType).toBe('DIGITUNDER');
        expect((purchaseDigitContract as jest.Mock).mock.calls[1][0].barrier).toBe(9);
        runtime.dispose();
    });

    it('wraps a single-entry sequence back to itself on every win', async () => {
        const sequence: DtaSequenceEntry[] = [{ id: 'only-1', kind: 'over', barrier: 1 }];
        const single = new DigitTradingAutomationRuntime(
            buildDeps({ getConfig: () => ({ dtaSequence: sequence }) as never })
        );
        await single.start();
        settleHandlers.get('c1')!.onSettled(1, null);
        await flush(1300);
        settleHandlers.get('c2')!.onSettled(1, null);
        await flush(1300);
        const calls = (purchaseDigitContract as jest.Mock).mock.calls;
        expect(calls).toHaveLength(3);
        expect(calls[2][0].contractType).toBe('DIGITOVER');
        expect(calls[2][0].barrier).toBe(1);
        single.dispose();
    });

    it('repeated Start actions cannot create duplicate loops', async () => {
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start();
        await runtime.start();
        await runtime.start();
        expect(purchaseDigitContract).toHaveBeenCalledTimes(1);
        runtime.dispose();
    });

    it('processes settlement exactly once per contract (idempotent)', async () => {
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start();
        const handler = settleHandlers.get('c1')!;
        handler.onSettled(1, { contract_id: 'c1' });
        handler.onSettled(1, { contract_id: 'c1' }); // duplicate settlement event
        await flush(1300);
        expect(purchaseDigitContract).toHaveBeenCalledTimes(2); // advanced once only
        runtime.dispose();
    });
});

describe('Digit Trading Automation runtime — comeback recovery', () => {
    const startAndLoseFirst = async () => {
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start();
        settleHandlers.get('c1')!.onSettled(-1, { contract_id: 'c1' }); // Differs 9 LOSES
        await flush(1300);
        return runtime;
    };

    it('a settled normal loss pauses the sequence and enters recovery (Rise/Fall default, explicit side)', async () => {
        const runtime = await startAndLoseFirst();
        const snapshot = runtime.getSnapshot();
        expect(snapshot.recoveryActive).toBe(true);
        expect(snapshot.recoveryMethod).toBe('rise_fall');
        expect(snapshot.recoveryTargetSide).toBe('fall'); // explicit manual side (Analysis OFF)
        expect(purchaseDigitContract).toHaveBeenCalledTimes(2);
        expect((purchaseDigitContract as jest.Mock).mock.calls[1][0].contractType).toBe('PUT');
        runtime.dispose();
    });

    it('a REJECTED PURCHASE is never a loss — no recovery entry', async () => {
        (purchaseDigitContract as jest.Mock).mockImplementationOnce(async () => ({
            contract_id: '',
            buy_price: 0,
            payout: 0,
            balance_after: 0,
            error: 'Proposal rejected: RateLimit',
        }));
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start();
        const snapshot = runtime.getSnapshot();
        expect(snapshot.recoveryActive).toBe(false);
        expect(purchaseDigitContract).toHaveBeenCalledTimes(1); // bounded retry, no storm
        runtime.dispose();
    });

    it('recovery stays active after a RECOVERY LOSS and repeats', async () => {
        const runtime = await startAndLoseFirst();
        settleHandlers.get('c2')!.onSettled(-1, { contract_id: 'c2' }); // recovery PUT loses
        await flush(1300);
        const snapshot = runtime.getSnapshot();
        expect(snapshot.recoveryActive).toBe(true);
        expect(snapshot.recoveryAttempts).toBe(1);
        expect(snapshot.recoveryLosses).toBe(1);
        expect(snapshot.recoveryPnl).toBe(-1);
        expect(purchaseDigitContract).toHaveBeenCalledTimes(3);
        expect((purchaseDigitContract as jest.Mock).mock.calls[2][0].contractType).toBe('PUT');
        runtime.dispose();
    });

    it('a recovery WIN resumes at the entry AFTER the original loser (Under 8, not Under 9)', async () => {
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start(); // Differs 9
        settleHandlers.get('c1')!.onSettled(1, null); // WIN → next: Under 9
        await flush(1300);
        settleHandlers.get('c2')!.onSettled(-1, null); // Under 9 LOSES → recovery
        await flush(1300);
        settleHandlers.get('c3')!.onSettled(1.5, null); // recovery PUT wins
        await flush(1300);
        const snapshot = runtime.getSnapshot();
        expect(snapshot.recoveryActive).toBe(false);
        expect(snapshot.recoveryWins).toBe(1);
        expect(purchaseDigitContract).toHaveBeenCalledTimes(4);
        const next = (purchaseDigitContract as jest.Mock).mock.calls[3][0];
        expect(next.contractType).toBe('DIGITUNDER');
        expect(next.barrier).toBe(8); // the entry AFTER the original loser — never a retry
        runtime.dispose();
    });

    it('a loss on the FINAL sequence entry resumes at the FIRST entry after recovery', async () => {
        const sequence: DtaSequenceEntry[] = [
            { id: 'a', kind: 'differs', barrier: 5 },
            { id: 'b', kind: 'over', barrier: 2 },
        ];
        const runtime = new DigitTradingAutomationRuntime(
            buildDeps({ getConfig: () => ({ dtaSequence: sequence, dtaRecoverySide: 'rise' }) as never })
        );
        await runtime.start();
        settleHandlers.get('c1')!.onSettled(1, null); // Differs 5 WINS → Over 2
        await flush(1300);
        settleHandlers.get('c2')!.onSettled(-1, null); // Over 2 (FINAL) LOSES → recovery
        await flush(1300);
        settleHandlers.get('c3')!.onSettled(2, null); // recovery CALL wins
        await flush(1300);
        const next = (purchaseDigitContract as jest.Mock).mock.calls[3][0];
        expect(next.contractType).toBe('DIGITDIFF');
        expect(next.barrier).toBe(5); // wrapped to the first entry
        runtime.dispose();
    });

    it('Manual Stop prevents further purchases; the in-flight trade still settles once', async () => {
        const runtime = await startAndLoseFirst();
        expect(purchaseDigitContract).toHaveBeenCalledTimes(2);
        runtime.stop();
        expect(runtime.getSnapshot().running).toBe(false);
        settleHandlers.get('c2')!.onSettled(-1, { contract_id: 'c2' });
        await flush(50);
        expect(purchaseDigitContract).toHaveBeenCalledTimes(2); // no further purchases
        expect(contractBroadcasts.filter(c => c.contract_id === 'c2' && c.is_sold)).toHaveLength(1);
        runtime.dispose();
    });

    it('an existing risk limit (shouldStop from MM) stops the loop', async () => {
        const { processTradeResult } = jest.requireMock('../digit-trading-engine') as {
            processTradeResult: jest.Mock;
        };
        processTradeResult.mockImplementationOnce(
            (_profit: number, _c: unknown, session: Record<string, number | boolean>) => ({
                session: { ...session },
                shouldStop: true,
                stopReason: 'Stop Loss reached',
                nextStake: 1,
                mmCycleJustReset: false,
            })
        );
        const runtime = new DigitTradingAutomationRuntime(buildDeps());
        await runtime.start();
        settleHandlers.get('c1')!.onSettled(-5, null);
        await flush(50);
        const snapshot = runtime.getSnapshot();
        expect(snapshot.running).toBe(false);
        expect(purchaseDigitContract).toHaveBeenCalledTimes(1); // no recovery purchase
        runtime.dispose();
    });
});

describe('Digit Trading Automation runtime — Journal lifecycle events', () => {
    const collectJournal = () => {
        const events: Array<{ kind: string; payload: Record<string, unknown> }> = [];
        const deps = buildDeps({ onJournal: (kind, payload) => events.push({ kind, payload }) });
        return { events, deps };
    };

    it('start registers the automation in the Journal (tool, market, sequence, recovery)', async () => {
        const { events, deps } = collectJournal();
        const runtime = new DigitTradingAutomationRuntime(deps);
        await runtime.start();
        const startEvent = events.find(event => event.kind === 'start');
        expect(startEvent).toBeTruthy();
        expect(String(startEvent!.payload.details)).toContain('Digit Trading Automation');
        expect(String(startEvent!.payload.details)).toContain('R_100');
        expect(String(startEvent!.payload.details)).toContain('Differs 9');
        runtime.dispose();
    });

    it('stop is reported with outcome summary; purchase entries carry a longcode for the drawer', async () => {
        const { events, deps } = collectJournal();
        const runtime = new DigitTradingAutomationRuntime(deps);
        await runtime.start();
        settleHandlers.get('c1')!.onSettled(1, { contract_id: 'c1' });
        await flush(1300);
        runtime.stop();
        const stopEvent = events.find(event => event.kind === 'stop');
        expect(stopEvent).toBeTruthy();
        // Purchase request + confirmation both appear, confirmation with a longcode.
        expect(
            events.some(
                event => event.kind === 'status' && String(event.payload.message).includes('Purchase requested')
            )
        ).toBe(true);
        const purchase = events.find(event => event.kind === 'purchase');
        expect(purchase).toBeTruthy();
        expect(String(purchase!.payload.longcode)).toContain('Differs 9');
        expect(String(purchase!.payload.longcode)).toContain('R_100');
        expect(purchase!.payload.transaction_id).toBeTruthy();
        runtime.dispose();
    });

    it('a settled loss reports the recovery handover; a recovery win reports the resume point', async () => {
        const { events, deps } = collectJournal();
        const runtime = new DigitTradingAutomationRuntime(deps);
        await runtime.start();
        settleHandlers.get('c1')!.onSettled(-1, null); // Differs 9 loses
        await flush(1300);
        expect(
            events.some(
                event => event.kind === 'status' && String(event.payload.message).includes('Comeback Recovery active')
            )
        ).toBe(true);
        settleHandlers.get('c2')!.onSettled(1.5, null); // recovery PUT wins
        await flush(1300);
        expect(
            events.some(
                event =>
                    event.kind === 'status' && String(event.payload.message).includes('resuming the normal sequence')
            )
        ).toBe(true);
        runtime.dispose();
    });
});

describe('Digit Trading Automation runtime — settlement sounds (Phase 4)', () => {
    it('plays the settlement cue exactly once per settled contract (win and loss)', async () => {
        const deps = buildDeps();
        const runtime = new DigitTradingAutomationRuntime(deps);
        const playSettlementSound = deps.playSettlementSound as jest.Mock;
        await runtime.start();
        settleHandlers.get('c1')!.onSettled(1, { contract_id: 'c1' }); // win
        expect(playSettlementSound).toHaveBeenCalledTimes(1);
        expect(playSettlementSound).toHaveBeenLastCalledWith(1);
        await flush(1300);
        settleHandlers.get('c2')!.onSettled(-1, null); // loss
        expect(playSettlementSound).toHaveBeenCalledTimes(2);
        expect(playSettlementSound).toHaveBeenLastCalledWith(-1);
        runtime.dispose();
    });

    it('repeated settlement updates for the SAME contract never duplicate the cue', async () => {
        const deps = buildDeps();
        const runtime = new DigitTradingAutomationRuntime(deps);
        const playSettlementSound = deps.playSettlementSound as jest.Mock;
        await runtime.start();
        settleHandlers.get('c1')!.onSettled(1, { contract_id: 'c1' });
        settleHandlers.get('c1')!.onSettled(1, { contract_id: 'c1' }); // duplicate update
        settleHandlers.get('c1')!.onSettled(1, { contract_id: 'c1' }); // duplicate update
        expect(playSettlementSound).toHaveBeenCalledTimes(1);
        runtime.dispose();
    });

    it('a settlement arriving AFTER Stop still plays its cue (the result is real)', async () => {
        const deps = buildDeps();
        const runtime = new DigitTradingAutomationRuntime(deps);
        const playSettlementSound = deps.playSettlementSound as jest.Mock;
        await runtime.start();
        runtime.stop();
        settleHandlers.get('c1')!.onSettled(-1, null);
        expect(playSettlementSound).toHaveBeenCalledTimes(1);
        expect(playSettlementSound).toHaveBeenLastCalledWith(-1);
        runtime.dispose();
    });
});

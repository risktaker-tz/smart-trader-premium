// ═══════════════════════════════════════════════════════════════════════
// Signal Seeker controller — integration tests with mocked provider
// responses (master spec §10). The controller runs against the REAL
// money-management engine (calculateNextStake / processTradeResult /
// evaluateSessionRiskStops) while purchase / settlement / tick streams
// are injected fakes — proving the sequencer never invents trades and
// never resets money management across market or contract switches.
// ═══════════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import {
    calculateNextStake,
    type ContractTypeConfig,
    DEFAULT_CONFIG,
    DEFAULT_SESSION,
    type DigitContractPurchaseResult,
    evaluateSessionRiskStops,
    isPurchaseBlocked,
    processTradeResult,
    type SessionState,
    shouldRetryPurchaseAttempt,
} from '../digit-trading-engine';
import {
    createSignalSeekerController,
    isAmbiguousBuyError,
    isDefinitiveSignalSeekerPurchaseError,
    type SignalSeekerCallbacks,
    type SignalSeekerController,
    type SignalSeekerControllerSnapshot,
    type SignalSeekerEngineDeps,
    type SignalSeekerPurchaseParams,
} from '../signal-seeker-controller';

type SettlementEntry = {
    contractId: string;
    onSettled: (profit: number, data: Record<string, unknown> | null) => void;
    onLiveUpdate?: (data: Record<string, unknown>) => void;
};

const makeConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
    ...DEFAULT_CONFIG,
    // Risk-neutral defaults for most scenarios (limits covered by test 18).
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
    purchaseDuration: 1,
    durationUnit: 't',
    ...overrides,
    // The per-stage prediction settings are nested objects — each harness
    // gets its OWN copy so a scenario mutating them (e.g. mid-run edits)
    // can never leak into another harness through DEFAULT_CONFIG.
    predictionBarriers: { ...DEFAULT_CONFIG.predictionBarriers, ...overrides.predictionBarriers },
    predictionSides: { ...DEFAULT_CONFIG.predictionSides, ...overrides.predictionSides },
});

const makeSession = (config: ContractTypeConfig, balance = 1000): SessionState => ({
    ...DEFAULT_SESSION,
    isRunning: true,
    currentStake: calculateNextStake(config, DEFAULT_SESSION, balance),
});

const acceptedResult = (stake: number, id: string) => ({
    contract_id: id,
    buy_price: stake,
    payout: stake * 2,
    balance_after: 1000 - stake,
    buy_time: 1700000000,
    transaction_ids: { buy: Number(String(id).replace(/\D/g, '')) || 1 },
});

const errorResult = (message: string) => ({
    contract_id: '',
    buy_price: 0,
    payout: 0,
    balance_after: 0,
    error: message,
});

describe('Signal Seeker controller', () => {
    let harness: {
        controller: SignalSeekerController;
        deps: SignalSeekerEngineDeps;
        callbacks: jest.Mocked<SignalSeekerCallbacks>;
        config: ContractTypeConfig;
        session: SessionState;
        markets: { symbol: string; displayName: string }[];
        unavailable: string[];
        running: boolean;
        settlements: SettlementEntry[];
        tickCleanups: Array<() => void>;
        purchaseResults: Array<Record<string, unknown>>;
        lastSnapshot: SignalSeekerControllerSnapshot | null;
        purchases: Array<SignalSeekerPurchaseParams>;
        flush: () => Promise<void>;
        settleLast: (profit: number) => Promise<void>;
        confirmTick: (digit?: number) => void;
        /** The filter window's per-market history seed — each market gets
         * its OWN data (isolation is exactly what the tests assert). */
        seedBySymbol: Record<string, number[]>;
        seedCalls: string[];
        waitMs: (ms: number) => Promise<void>;
        waitForPurchases: (count: number, capMs?: number) => Promise<void>;
    };

    /** Default Filter-OFF sample (percentages: 0→9.0, 1→9.0, 2→10.0,
     * 3/4→10.7, 5→10.6, 6..9→10.0): every Series-A stage gate passes —
     * standard Over 1 avg 9.0, enhanced Over 2 (Stage 1 AND Stage 3)
     * avg 9.333 <= 9.8 with all losing digits <= 10, Under 6 avg 10.0.
     * §8.3.2 therefore selects the ENHANCED Over 2 at Stage 1 — the
     * stage number and routing are unchanged (loss → Stage 2). */
    const DEFAULT_SS_SEED = [
        ...Array(90).fill(0),
        ...Array(90).fill(1),
        ...Array(100).fill(2),
        ...Array(107).fill(3),
        ...Array(107).fill(4),
        ...Array(106).fill(5),
        ...Array(100).fill(6),
        ...Array(100).fill(7),
        ...Array(100).fill(8),
        ...Array(100).fill(9),
    ];

    const buildHarness = (configOverrides: Partial<ContractTypeConfig> = {}, markets = ['A', 'B', 'C', 'D', 'E']) => {
        const config = makeConfig(configOverrides);
        const session = makeSession(config);
        const settlements: SettlementEntry[] = [];
        const tickCleanups: Array<() => void> = [];
        const purchaseResults: Array<DigitContractPurchaseResult> = [];
        const purchases: Array<SignalSeekerPurchaseParams> = [];
        const seedBySymbol: Record<string, number[]> = {};
        const seedCalls: string[] = [];

        const callbacks = {
            setPurchaseInFlight: jest.fn(),
            markOpenContract: jest.fn(),
            setActiveContract: jest.fn(),
            publishLiveContract: jest.fn(),
            publishSettledContract: jest.fn(),
            journalPurchase: jest.fn(),
            journalResult: jest.fn(),
            playSettlementSound: jest.fn(),
            reportError: jest.fn(),
            notify: jest.fn(),
            requestStop: jest.fn(),
            onSnapshot: jest.fn(),
        } as unknown as jest.Mocked<SignalSeekerCallbacks>;

        const deps: SignalSeekerEngineDeps = {
            generation: 1,
            signal: new AbortController().signal,
            isRunActive: () => harness.running,
            getConfig: () => harness.config,
            getSession: () => harness.session,
            commitSession: next => {
                harness.session = next;
            },
            getBalance: () => 1000,
            getCurrency: () => 'USD',
            getTickWindow: () => 1000,
            getEligibleMarkets: () => harness.markets,
            getMarketContractTypes: jest.fn(async (symbol: string) =>
                harness.unavailable.includes(symbol) ? [] : ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD']
            ),
            openTickStream: jest.fn(
                (_symbol: string, _onTick: (info: { digit: number | null; active: boolean }) => void) => {
                    const cleanup = jest.fn();
                    tickCleanups.push(cleanup);
                    (
                        harness as unknown as {
                            lastTickHandler?: (info: { digit: number | null; active: boolean }) => void;
                        }
                    ).lastTickHandler = _onTick;
                    return cleanup;
                }
            ),
            fetchRecentDigits: jest.fn(async (symbol: string) => {
                seedCalls.push(symbol);
                return [...(seedBySymbol[symbol] ?? DEFAULT_SS_SEED)];
            }),
            calculateStake: calculateNextStake,
            processResult: processTradeResult,
            evaluateStops: evaluateSessionRiskStops,
            isPurchaseBlocked,
            purchase: jest.fn(async (params: SignalSeekerPurchaseParams) => {
                purchases.push(params);
                const next = purchaseResults.shift();
                if (next) return next;
                return acceptedResult(params.stake, `C${purchases.length}`);
            }),
            waitForRetry: jest.fn(async () => true),
            shouldRetryPurchase: shouldRetryPurchaseAttempt,
            computeExpiry: () => null,
            subscribeSettlement: jest.fn(
                (
                    contractId: string,
                    onSettled: SettlementEntry['onSettled'],
                    _poll: number,
                    onLiveUpdate?: SettlementEntry['onLiveUpdate']
                ) => {
                    settlements.push({ contractId, onSettled, onLiveUpdate });
                    return {
                        unsubscribe: () => {
                            const index = settlements.findIndex(entry => entry.contractId === contractId);
                            if (index >= 0) settlements.splice(index, 1);
                        },
                    };
                }
            ),
        };

        const callbacksRef = callbacks;
        const controller = createSignalSeekerController(deps, {
            ...callbacksRef,
            onSnapshot: snapshot => {
                callbacksRef.onSnapshot(snapshot);
                (harness as unknown as { lastSnapshot: SignalSeekerControllerSnapshot | null }).lastSnapshot = snapshot;
            },
        });

        const flush = async () => {
            for (let index = 0; index < 200; index += 1) await Promise.resolve();
        };

        const harnessLocal = {
            controller,
            deps,
            callbacks,
            get config() {
                return config;
            },
            set config(next: ContractTypeConfig) {
                Object.assign(config, next);
            },
            get session() {
                return session;
            },
            set session(next: SessionState) {
                Object.assign(session, next);
            },
            markets: markets.map(symbol => ({ symbol, displayName: `Market ${symbol}` })),
            unavailable: [] as string[],
            running: true,
            settlements,
            tickCleanups,
            purchaseResults,
            lastSnapshot: null as SignalSeekerControllerSnapshot | null,
            purchases,
            seedBySymbol,
            seedCalls,
            flush,
            waitMs: async (ms: number) => {
                await new Promise(resolve => setTimeout(resolve, ms));
            },
            waitForPurchases: async (count: number, capMs = 10000) => {
                const deadline = Date.now() + capMs;
                while (Date.now() < deadline && purchases.length < count) {
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
            },
            settleLast: async (profit: number) => {
                const entry = settlements[settlements.length - 1];
                expect(entry).toBeTruthy();
                entry.onSettled(profit, { contract_id: entry.contractId, profit, is_sold: 1, status: 'sold' });
                await flush();
            },
            confirmTick: (digit = 5) => {
                const handler = (
                    harnessLocal as unknown as {
                        lastTickHandler?: (info: { digit: number | null; active: boolean }) => void;
                    }
                ).lastTickHandler;
                handler?.({ digit, active: true });
            },
        };
        harness = harnessLocal as never;
        return harnessLocal;
    };

    beforeEach(() => {
        jest.useFakeTimers();
        // Deterministic fresh-cycle series selection (dual-series spec
        // §8.1): random() = 0 → Series A. Tests exercising Series B or
        // the randomness itself override the mock locally.
        jest.spyOn(Math, 'random').mockReturnValue(0);
    });

    afterEach(() => {
        // A failing assertion must never leak a RUNNING controller into
        // the next test (its loop would steal the shared tick-handler
        // slot and starve the next harness of ticks).
        try {
            harness?.controller.destroy();
        } catch {
            /* already destroyed */
        }
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    // ─── Test 01: start on A with Over 1, correct barrier ───
    it('test 01: starts on the first eligible market with the enhanced Over 2 (barrier 2) at Stage 1', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({
            symbol: 'A',
            contractType: 'DIGITOVER',
            barrier: 2,
            duration: 1,
            durationUnit: 't',
            currency: 'USD',
        });
        expect(local.lastSnapshot?.phase).toBe('NORMAL_OVER_1');
    });

    // ─── The §4.3 walkthrough end-to-end through the controller
    // ─── (recovery optimization: every recovery stage
    // ─── fast-scans the OTHER markets and buys the strongest qualified
    // ─── one; Stage 3 evaluates BOTH sides independently) ───
    it('§4.3 walkthrough: A WIN, B WIN, C LOSS→D Under 6 LOSS→E Over 2 LOSS→A Under 6 → B Over 2', async () => {
        jest.useRealTimers(); // the §8 scan's paced passes need wall-clock time
        const local = buildHarness();
        local.controller.start();
        await local.waitForPurchases(1);

        // A Over 2 WIN → B Over 2 (cyclic Stage-1 scan).
        await local.settleLast(0.35);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 2 });

        // B Over 2 WIN → C Over 2.
        await local.settleLast(0.35);
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'C', contractType: 'DIGITOVER', barrier: 2 });

        // C Over 2 LOSS → Stage 2 fast-scans the OTHER markets (never the
        // preceding one): all average 10.0 <= 10, cyclic-first after C →
        // D Under 6.
        await local.settleLast(-0.35);
        await local.waitForPurchases(4);
        expect(local.purchases[3]).toMatchObject({ symbol: 'D', contractType: 'DIGITUNDER', barrier: 6 });

        // D Under 6 LOSS → Stage 3 evaluates BOTH sides independently
        // (Over 2 avg 9.333 qualifies; Under 7 avg 10.0 does not) → the
        // strongest qualified market after D: E Over 2.
        await local.settleLast(-0.7);
        await local.waitForPurchases(5);
        expect(local.purchases[4]).toMatchObject({ symbol: 'E', contractType: 'DIGITOVER', barrier: 2 });

        // E Over 2 LOSS → Stage 4 (series A — the side Stage 3 executed)
        // scans again: A Under 6 (never the preceding E).
        await local.settleLast(-1.4);
        await local.waitForPurchases(6);
        expect(local.purchases[5]).toMatchObject({ symbol: 'A', contractType: 'DIGITUNDER', barrier: 6 });

        // A final Under 6 WIN → fresh Stage 1 scan (excludes A) → B Over 2.
        await local.settleLast(2.8);
        await local.waitForPurchases(7);
        expect(local.purchases[6]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 2 });

        // Every purchase settled exactly once in MM: 7 trades.
        expect(local.session.totalTrades).toBe(6);
        expect(local.callbacks.playSettlementSound).toHaveBeenCalledTimes(6);
    }, 30000);

    // ─── RECOVERY EXECUTION FIX — acceptance criteria ───
    it('REC-01 (§REC): Filter OFF — Stage 2 fast-scans the OTHER markets, skips a market whose average FAILS, and prioritizes the LOWEST qualifying average; Stage 3 picks its side on merit; Stage 4 follows the actual Stage 3 side', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // B: Under 6's average is 15% — FAILS the 10% standard gate.
        local.seedBySymbol.B = [
            ...Array(90).fill(0),
            ...Array(90).fill(1),
            ...Array(100).fill(2),
            ...Array(40).fill(3),
            ...Array(40).fill(4),
            ...Array(40).fill(5),
            ...Array(150).fill(6),
            ...Array(150).fill(7),
            ...Array(150).fill(8),
            ...Array(150).fill(9),
        ];
        // D: Under 6's average is 7.125% (digit 6 absent) — the STRONGEST
        // qualifying Stage 2 market — while its Under 7 average (9.5%)
        // stays ABOVE Over 2's 9.333% so the Stage-1 enhanced pool still
        // selects Over 2 on A.
        local.seedBySymbol.D = [
            ...Array(90).fill(0),
            ...Array(90).fill(1),
            ...Array(100).fill(2),
            ...Array(145).fill(3),
            ...Array(145).fill(4),
            ...Array(145).fill(5),
            ...Array(95).fill(7),
            ...Array(95).fill(8),
            ...Array(95).fill(9),
        ];
        local.controller.start();
        await local.waitForPurchases(1);
        // Stage 1: the enhanced tier (avg 9.333 <= 9.8, cap 10) → A Over 2.
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });

        // S1 LOSS → Stage 2 scans the OTHER markets: B FAILS (15% > 10),
        // C/E sit at 10.0 and D at 5.0 — the LOWEST average wins even
        // though C is cyclically first. Never the preceding market A.
        await local.settleLast(-0.35);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'D', contractType: 'DIGITUNDER', barrier: 6 });
        expect(local.lastSnapshot?.phase).toBe('FIRST_UNDER_6');

        // S2 LOSS → Stage 3 evaluates BOTH sides: Under 7 (avg 9.5+)
        // never beats Over 2's 9.333% on merit → the strongest Over 2
        // market after D: E (never the preceding D).
        await local.settleLast(-0.7);
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'E', contractType: 'DIGITOVER', barrier: 2 });

        // S3 LOSS → Stage 4 follows the ACTUAL Stage 3 side (series A →
        // Under 6) and again prioritizes the lowest average: D (7.125)
        // beats C/E (10.0) — and B is excluded by its failing gate.
        await local.settleLast(-1.4);
        await local.waitForPurchases(4);
        expect(local.purchases[3]).toMatchObject({ symbol: 'D', contractType: 'DIGITUNDER', barrier: 6 });

        // S4 WIN → fresh Stage 1 scan (excludes D) → E Over 2.
        await local.settleLast(2.8);
        await local.waitForPurchases(5);
        expect(local.purchases[4]).toMatchObject({ symbol: 'E', contractType: 'DIGITOVER', barrier: 2 });

        // Every consecutive trade used a DIFFERENT market, and the
        // harness's flat MM kept every stake at base through the
        // cross-market recovery (martingale continuity is pinned by
        // test 16).
        for (let index = 1; index < local.purchases.length; index += 1) {
            expect(local.purchases[index].symbol).not.toBe(local.purchases[index - 1].symbol);
        }
        expect(local.purchases.map(row => row.stake)).toEqual([0.35, 0.35, 0.35, 0.35, 0.35]);
        local.controller.stop();
    }, 30000);

    it('REC-02 (§REC): Filter OFF — when NO other market qualifies, Stage 3 stays RUNNING and monitoring and resumes automatically the moment the user commits a threshold that admits one', async () => {
        jest.useRealTimers();
        // The enhanced-tier average maximum is slashed to 5%: Over 2's
        // real 9.333% average cannot qualify on ANY market, and Under 7
        // (10.0%) fails its own 9.8% gate — Stage 3 has NO side.
        const local = buildHarness({ filterOffEnhancedAvgA: 5.0 });
        local.controller.start();
        await local.waitForPurchases(1);
        // Stage 1 falls back to the STANDARD tier (avg 9.0 <= 10): A Over 1.
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 1 });

        // S1 LOSS → Stage 2 scans the other markets (all 10.0 <= 10,
        // cyclic-first after A): B Under 6 — never the preceding market.
        await local.settleLast(-0.5);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });

        // S2 LOSS → Stage 3 CANNOT qualify on either side: it stays
        // RUNNING, keeps monitoring and buys NOTHING unqualified.
        await local.settleLast(-0.7);
        {
            const t0 = Date.now();
            while (Date.now() - t0 < 2500) {
                await new Promise(r => setTimeout(r, 500));
                // eslint-disable-next-line no-console
                console.log(
                    'DIAG',
                    Date.now() - t0,
                    'purchases',
                    local.purchases.length,
                    'fetches',
                    local.seedCalls.length
                );
            }
        }
        expect(local.purchases).toHaveLength(2);
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.lastSnapshot?.pausedReason).toBeNull();
        expect(local.lastSnapshot?.qualification?.state).toBe('waiting');

        // The user commits the default threshold — the next scan pass
        // qualifies the Over 2 side and the run resumes by itself on a
        // DIFFERENT market (C is cyclic-first after B).
        local.config.filterOffEnhancedAvgA = 9.8;
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'C', contractType: 'DIGITOVER', barrier: 2 });
        local.controller.stop();
    }, 40000);

    it('REC-03 (§REC): Filter OFF — Stage 3 is NOT locked to the Stage-1 series: it executes the strongest qualifying side (here Under 7) and Stage 4 follows the ACTUAL Stage 3 side (Over 3)', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // The markets start on the default sample, so Stage 1 selects the
        // enhanced Over 2 on A (avg 9.333, cap 10) — the OVER side of
        // series A. The Under-7 opportunity is introduced MID-RUN, after
        // Stage 1 has executed, proving the Stage-3 side choice is made
        // on LIVE per-market data, not the Stage-1 binding.
        local.controller.start();
        await local.waitForPurchases(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.series).toBe('A');

        // S1 LOSS → introduce D's profile (digit 6 absent → Under 6 avg
        // 7.125%, the strongest; digit 2 at 15% blocks Over 2 there) →
        // Stage 2 scans and picks D.
        local.seedBySymbol.D = [
            ...Array(90).fill(0),
            ...Array(90).fill(1),
            ...Array(150).fill(2),
            ...Array(10).fill(3),
            ...Array(235).fill(4),
            ...Array(235).fill(5),
            ...Array(95).fill(7),
            ...Array(95).fill(8),
            ...Array(95).fill(9),
        ];
        await local.waitMs(1100); // let the one-second scan cache go stale
        await local.settleLast(-0.35);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'D', contractType: 'DIGITUNDER', barrier: 6 });

        // S2 LOSS → introduce E's profile (digits 7/8/9 at 5% → Under 7
        // avg 5.0, Over 2 blocked at 11% there) → Stage 3 evaluates BOTH
        // sides INDEPENDENTLY of the Stage-1 direction: Over 2 (avg 9.333
        // on A/B/C) versus Under 7 (10.0 on A/B/C, 5.0 on E) — Under 7
        // on E wins on merit and the series REBINDS to the UNDER side.
        local.seedBySymbol.E = [
            ...Array(90).fill(0),
            ...Array(90).fill(1),
            ...Array(150).fill(2),
            ...Array(107).fill(3),
            ...Array(186).fill(4),
            ...Array(187).fill(5),
            ...Array(40).fill(6),
            ...Array(50).fill(7),
            ...Array(50).fill(8),
            ...Array(50).fill(9),
        ];
        await local.waitMs(1100); // let the one-second scan cache go stale
        await local.settleLast(-0.7);
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'E', contractType: 'DIGITUNDER', barrier: 7 });
        expect(local.lastSnapshot?.series).toBe('B'); // rebounded to the UNDER side

        // S3 LOSS → Stage 4 follows the ACTUAL Stage 3 side (series B →
        // Over 3), NOT series A's Under 6: D's 8.5% average wins (digit 3
        // at 1% on D).
        await local.settleLast(-1.4);
        await local.waitForPurchases(4);
        expect(local.purchases[3]).toMatchObject({ symbol: 'D', contractType: 'DIGITOVER', barrier: 3 });
        expect(local.lastSnapshot?.series).toBe('B');

        // S4 WIN → fresh Stage 1 (both modes unlock the series); the
        // enhanced scan prefers the strongest candidate: E Under 7.
        await local.settleLast(5.6);
        await local.waitForPurchases(5);
        expect(local.purchases[4]).toMatchObject({ symbol: 'E', contractType: 'DIGITUNDER', barrier: 7 });

        for (let index = 1; index < local.purchases.length; index += 1) {
            expect(local.purchases[index].symbol).not.toBe(local.purchases[index - 1].symbol);
        }
        local.controller.stop();
    }, 30000);

    it('REC-04 (§REC): Filter OFF — the user’s customized Stage 3 barrier changes the qualification math, and committing the default resumes the run', async () => {
        jest.useRealTimers();
        // A customized Stage 3 barrier of 4 (Over 4): the required digits
        // 0..4 average 9.88% — ABOVE the 9.8% gate, so the Over side is
        // blocked by the USER's own setting (the default barrier 2 would
        // pass at 9.333%).
        const local = buildHarness({
            predictionBarriers: {
                stage_1_initial_over: 1,
                stage_2_first_under: 6,
                stage_3_recovery_over: 4,
                stage_4_final_under: 6,
            },
        });
        local.controller.start();
        await local.waitForPurchases(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });

        await local.settleLast(-0.35);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });

        // S2 LOSS → Stage 3: Over 4 blocked by the customized barrier,
        // Under 7 by its 9.8% gate → monitoring, no unqualified purchase.
        await local.settleLast(-0.7);
        await local.waitMs(2000);
        expect(local.purchases).toHaveLength(2);
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.lastSnapshot?.qualification?.state).toBe('waiting');

        // Committing the default barrier 2 re-qualifies the Over side on
        // the SAME saved thresholds — the run resumes by itself.
        local.config.predictionBarriers = {
            ...local.config.predictionBarriers,
            stage_3_recovery_over: 2,
        };
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'C', contractType: 'DIGITOVER', barrier: 2 });
        local.controller.stop();
    }, 40000);

    // ─── EXECUTION RELIABILITY REPAIR (reference-commit investigation
    // ─── d9bbb232..HEAD): the silent no-purchase root causes and their
    // ─── deterministic reproductions ───
    it('AV-01 (§8-C/§8-D): a transient contracts_for failure at startup can NEVER permanently exclude markets — the run waits RUNNING, self-heals and purchases', async () => {
        const local = buildHarness();
        // Simulate the bot starting BEFORE the contracts_for data is
        // ready: every availability query fails while the gap lasts (the
        // pre-repair code cached these failures forever — the exact
        // silent no-purchase regression).
        local.unavailable.push('A', 'B', 'C', 'D', 'E');
        local.controller.start();
        await local.flush();
        await jest.advanceTimersByTimeAsync(2000);
        expect(local.purchases).toHaveLength(0); // nothing scannable yet
        expect(local.lastSnapshot?.running).toBe(true); // a RUNNING wait — never a silent death

        // The transient cause clears; after the negative-result TTL (30 s)
        // the markets re-join the scan automatically and Stage 1 executes.
        local.unavailable.length = 0;
        // The bounded pause backoff retries at +5 s/+15 s/+35 s (5 s base,
        // doubling) — advance past the third retry so the TTL-expired
        // re-query heals the availability cache and the scan proceeds.
        await jest.advanceTimersByTimeAsync(70_000);
        await local.flush();
        expect(local.purchases.length).toBeGreaterThanOrEqual(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });
        local.controller.stop();
    });

    it('LOOP-01 (§9): an unexpected sequencer rejection NEVER kills execution silently — it surfaces as a paused run and the bounded backoff recovers it', async () => {
        const local = buildHarness();
        // One transient rejection on the first SCAN fetch (call 2 — call 1
        // is the tick-stream window seed). The pre-repair code stopped the
        // loop silently here while the UI kept showing "running".
        const fetchCalls: string[] = [];
        (local.deps.fetchRecentDigits as jest.Mock).mockImplementation(async (symbol: string) => {
            fetchCalls.push(symbol);
            if (fetchCalls.length === 2) throw new Error('transient socket drop');
            return [...(local.seedBySymbol[symbol] ?? DEFAULT_SS_SEED)];
        });
        local.controller.start();
        await local.flush();
        expect(local.callbacks.notify).toHaveBeenCalledWith(
            expect.stringContaining('Unexpected execution error'),
            'signal_seeker_paused'
        );
        // The existing bounded backoff retries the loop; the transient
        // cause is gone (only call 2 rejected) and Stage 1 executes.
        await jest.advanceTimersByTimeAsync(12_000);
        await local.flush();
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.running).toBe(true);
        local.controller.stop();
    });

    it('does not buy a recovery contract on a market deselected during its history request', async () => {
        const local = buildHarness({}, ['A', 'B']);
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        await jest.advanceTimersByTimeAsync(1001);

        let resolveHistory!: (digits: number[]) => void;
        const history = new Promise<number[]>(resolve => {
            resolveHistory = resolve;
        });
        (local.deps.fetchRecentDigits as jest.Mock).mockImplementation(async (symbol: string) =>
            symbol === 'B' ? history : DEFAULT_SS_SEED
        );
        await local.settleLast(-0.5);
        local.markets.splice(1, 1);
        resolveHistory(DEFAULT_SS_SEED);
        await local.flush();

        expect(local.purchases).toHaveLength(1);
        expect(local.lastSnapshot?.running).toBe(true);
        local.markets.push({ symbol: 'C', displayName: 'Market C' });
        await jest.advanceTimersByTimeAsync(250);
        await local.flush();
        expect(local.purchases).toHaveLength(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'C', contractType: 'DIGITUNDER', barrier: 6 });
        local.controller.stop();
    });

    it('ranks independent live windows without waiting for a stalled market and keeps them open through settlement', async () => {
        const local = buildHarness({}, ['A', 'B', 'C']);
        const update = new Map<string, (digits: readonly number[], observedAt: number) => void>();
        const closes: jest.Mock[] = [];
        local.deps.openMarketWindow = (symbol, count, listener) => {
            expect(count).toBe(1000);
            update.set(symbol, listener);
            const close = jest.fn();
            closes.push(close);
            return close;
        };
        local.controller.start();
        await local.flush();
        update.get('B')!(DEFAULT_SS_SEED, Date.now());
        update.get('C')!(
            [
                ...Array(70).fill(0),
                ...Array(70).fill(1),
                ...Array(70).fill(2),
                ...Array(460).fill(5),
                ...Array(110).fill(7),
                ...Array(110).fill(8),
                ...Array(110).fill(9),
            ],
            Date.now()
        );
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'C', barrier: 2 });
        update.get('B')!(DEFAULT_SS_SEED, Date.now());
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        await local.settleLast(-0.5);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });
        expect(local.seedCalls).toHaveLength(0);
        local.controller.stop();
        expect(closes).toHaveLength(3);
        closes.forEach(close => expect(close).toHaveBeenCalledTimes(1));
    });

    it('rejects stale and superseded live windows after the watchdog renews a stream', async () => {
        const local = buildHarness({}, ['A']);
        const listeners: Array<(digits: readonly number[], observedAt: number) => void> = [];
        local.deps.openMarketWindow = (_symbol, _count, listener) => {
            listeners.push(listener);
            return jest.fn();
        };
        local.controller.start();
        await local.flush();
        listeners[0](DEFAULT_SS_SEED, Date.now() - 20_000);
        await local.flush();
        expect(local.purchases).toHaveLength(0);

        await jest.advanceTimersByTimeAsync(5000);
        expect(listeners).toHaveLength(2);
        listeners[0](DEFAULT_SS_SEED, Date.now());
        await local.flush();
        expect(local.purchases).toHaveLength(0);
        listeners[1](DEFAULT_SS_SEED, Date.now());
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        local.controller.stop();
    });

    it('PROMPT-01 (§10): recovery executes on the ALREADY-MAINTAINED scan statistics — no extra pre-order fetch of the winner', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        local.controller.start();
        await local.waitForPurchases(1);
        await local.settleLast(-0.5);
        await local.waitForPurchases(2);
        // The Stage-2 winner appears in the fetch log exactly ONCE: the
        // Stage-1 scan fetch that built its ALREADY-MAINTAINED cache
        // (the owned tick stream no longer fetches any window seed — the
        // filter's analysis window is gone). The Stage-2 pass reused the
        // fresh cache and bought WITHOUT a scan fetch of its own — a
        // pre-order revalidation would have added a SECOND sequential
        // round-trip right before the order.
        expect(local.seedCalls.filter(entry => entry === local.purchases[1].symbol)).toHaveLength(1);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });
        local.controller.stop();
    }, 30000);

    it('WAIT-01 (§9): the recovery wait is DIFFERENTIATED — analysis windows filling vs. the best unqualified average — and resumes automatically', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        local.controller.start();
        await local.waitForPurchases(1);
        // Every OTHER market's analysis window is not ready (short samples).
        for (const symbol of ['B', 'C', 'D', 'E']) local.seedBySymbol[symbol] = Array(100).fill(5);
        await local.waitMs(1100); // scan cache goes stale → the next pass refetches
        await local.settleLast(-0.35);
        await local.waitMs(400);
        expect(local.purchases).toHaveLength(1);
        expect(local.lastSnapshot?.qualification?.reason).toContain('analysis windows still filling');

        // Data ready but NOTHING qualifies (Under 6 averages 25%) → the
        // wait surfaces the best unqualified average; still RUNNING.
        for (const symbol of ['B', 'C', 'D', 'E']) {
            local.seedBySymbol[symbol] = [
                ...Array(250).fill(6),
                ...Array(250).fill(7),
                ...Array(250).fill(8),
                ...Array(250).fill(9),
            ];
        }
        await local.waitMs(1100);
        await local.waitMs(400);
        expect(local.purchases).toHaveLength(1);
        expect(local.lastSnapshot?.qualification?.reason).toContain('best average');
        expect(local.lastSnapshot?.running).toBe(true);

        // A qualified market appears → the run resumes by itself.
        for (const symbol of ['B', 'C', 'D', 'E']) delete local.seedBySymbol[symbol];
        await local.waitMs(1100);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });
        local.controller.stop();
    }, 45000);

    it('STOP-REC (§12): a manual Stop during a recovery-stage wait exits cleanly — no purchase, no stale locks', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        local.controller.start();
        await local.waitForPurchases(1);
        for (const symbol of ['B', 'C', 'D', 'E']) {
            local.seedBySymbol[symbol] = [
                ...Array(250).fill(6),
                ...Array(250).fill(7),
                ...Array(250).fill(8),
                ...Array(250).fill(9),
            ];
        }
        await local.waitMs(1100);
        await local.settleLast(-0.35);
        await local.waitMs(600); // Stage 2 is waiting (nothing qualifies)
        expect(local.purchases).toHaveLength(1);
        local.controller.stop();
        await local.waitMs(300);
        expect(local.purchases).toHaveLength(1); // the stop prevented the recovery purchase
        expect(local.lastSnapshot?.running).toBe(false);
    }, 30000);

    it('RESTART-CYCLE (§12): a restart after a completed Stage-4 cycle begins a FRESH Stage 1 with no stale locks and no duplicate purchases', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        local.controller.start();
        // Full cycle on the default seeds: A O2 → B O2 → C O2 → D U6 →
        // E O2 → A U6 (the S4 win completes the cycle back to Stage 1).
        const settles = [0.35, 0.35, -0.35, -0.7, -1.4];
        for (let index = 0; index < settles.length; index += 1) {
            await local.waitForPurchases(index + 1);
            await local.settleLast(settles[index]);
        }
        await local.waitForPurchases(6);
        expect(local.purchases[5]).toMatchObject({ symbol: 'A', contractType: 'DIGITUNDER', barrier: 6 });
        // Make every OTHER market fail ALL FOUR Stage-1 candidates: the
        // losing digits 0/1/2 (Over 1 and Over 2) and 7/8/9 (Under 7 AND
        // Under 8) all sit at 15% — every average above its gate → after
        // the S4 win the fresh Stage-1 scan WAITS: no purchase is open,
        // a clean stop point.
        for (const symbol of ['B', 'C', 'D', 'E']) {
            local.seedBySymbol[symbol] = [
                ...Array(150).fill(0),
                ...Array(150).fill(1),
                ...Array(150).fill(2),
                ...Array(25).fill(3),
                ...Array(25).fill(4),
                ...Array(25).fill(5),
                ...Array(25).fill(6),
                ...Array(150).fill(7),
                ...Array(150).fill(8),
                ...Array(150).fill(9),
            ];
        }
        await local.waitMs(1100); // scan cache goes stale
        await local.settleLast(2.8); // S4 WIN → the cycle completes
        await local.waitMs(600);
        expect(local.lastSnapshot?.phase).toBe('NORMAL_OVER_1');
        expect(local.purchases).toHaveLength(6); // waiting — never an unqualified purchase
        local.controller.stop(); // stopped while IDLE (no owned settlement)
        await local.waitMs(200);
        const purchasesBefore = local.purchases.length;
        expect(purchasesBefore).toBe(6);
        local.controller.start();
        // The default sample returns → the fresh Stage-1 scan qualifies B.
        for (const symbol of ['B', 'C', 'D', 'E']) delete local.seedBySymbol[symbol];
        await local.waitMs(1100);
        await local.waitForPurchases(7);
        // Exactly ONE new purchase: a fresh Stage-1 scan. §9.3 — a run's
        // FIRST purchase carries no previous-market restriction (the
        // rotation record is scoped to the run), so the scan may re-select
        // the strongest qualified market from scratch: A Over 2, series A.
        expect(local.purchases).toHaveLength(7);
        expect(local.lastSnapshot?.phase).toBe('NORMAL_OVER_1');
        expect(local.lastSnapshot?.series).toBe('A');
        expect(local.purchases[6]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });
        local.controller.stop();
    }, 45000);

    it('REC-05 (§5): Stage 3 chooses Over 2 even when Stage 1 selected Under — and Stage 4 follows the ACTUAL Stage 3 side (Under 6)', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // p0 = 12% caps Over 2 out on every market; Under 7 averages
        // 9.333% — Stage 1 selects the UNDER side of series B on A.
        const profileP = [
            ...Array(120).fill(0),
            ...Array(50).fill(1),
            ...Array(50).fill(2),
            ...Array(50).fill(3),
            ...Array(150).fill(4),
            ...Array(150).fill(5),
            ...Array(150).fill(6),
            ...Array(80).fill(7),
            ...Array(100).fill(8),
            ...Array(100).fill(9),
        ];
        for (const symbol of ['A', 'B', 'C']) local.seedBySymbol[symbol] = profileP;
        local.controller.start();
        await local.waitForPurchases(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITUNDER', barrier: 7 });
        expect(local.lastSnapshot?.series).toBe('B');

        // S1 LOSS → Stage 2 = the series' Over 3 on a different market
        // (both average 6.75; cyclic after A → B).
        await local.settleLast(-0.5);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 3 });

        // S2 LOSS → introduce C's profile (Over 2 average 5.0, the
        // strongest side; Under 7 blocked there at 15%) → Stage 3
        // evaluates BOTH sides independently of the Stage-1 direction
        // and picks the OVER side.
        local.seedBySymbol.C = [
            ...Array(50).fill(0),
            ...Array(50).fill(1),
            ...Array(50).fill(2),
            ...Array(100).fill(3),
            ...Array(100).fill(4),
            ...Array(100).fill(5),
            ...Array(100).fill(6),
            ...Array(90).fill(7),
            ...Array(180).fill(8),
            ...Array(180).fill(9),
        ];
        await local.waitMs(1100); // scan cache goes stale
        await local.settleLast(-0.7);
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'C', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.series).toBe('A'); // rebounded to the OVER side

        // S3 LOSS → Stage 4 follows the ACTUAL Stage 3 side (series A →
        // Under 6): introduce B's profile (Under 6 average 7.0).
        local.seedBySymbol.B = [
            ...Array(120).fill(0),
            ...Array(50).fill(1),
            ...Array(50).fill(2),
            ...Array(100).fill(3),
            ...Array(200).fill(4),
            ...Array(200).fill(5),
            ...Array(50).fill(6),
            ...Array(50).fill(7),
            ...Array(90).fill(8),
            ...Array(90).fill(9),
        ];
        await local.waitMs(1100); // scan cache goes stale
        await local.settleLast(-1.4);
        await local.waitForPurchases(4);
        expect(local.purchases[3]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });
        local.controller.stop();
    }, 45000);

    // ─── Test 10: next purchase only after prior final settlement ───
    it('test 10: never purchases again before the owned contract settles', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        // A second start attempt while the run is active does nothing new.
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        await local.settleLast(0.35);
        expect(local.purchases).toHaveLength(2);
    });

    // ─── Test 11: duplicate settlement → exactly one MM update + one transition ───
    it('test 11: duplicate settlement events produce one MM update and one next purchase', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        const entry = local.settlements[local.settlements.length - 1];
        entry.onSettled(0.35, { contract_id: entry.contractId, profit: 0.35, is_sold: 1 });
        entry.onSettled(0.35, { contract_id: entry.contractId, profit: 0.35, is_sold: 1 });
        await local.flush();
        expect(local.session.totalTrades).toBe(1); // one MM update
        expect(local.purchases).toHaveLength(2); // one transition → one next purchase
        expect(local.session.wins).toBe(1);
    });

    // ─── Test 12: technical buy failure → no false LOSS, no rotation, no duplicate ───
    it('test 12: a technical purchase failure pauses with backoff — never a loss, never a rotation', async () => {
        const local = buildHarness();
        local.purchaseResults.push(
            errorResult('Proposal failed: timeout'),
            errorResult('Proposal failed: timeout'),
            errorResult('Proposal failed: timeout'),
            errorResult('Proposal failed: timeout'),
            errorResult('Proposal failed: timeout')
        );
        local.controller.start();
        await local.flush();
        // The established retry burst: 5 attempts, same market, same phase.
        expect(local.deps.purchase).toHaveBeenCalledTimes(5);
        expect(local.session.totalTrades).toBe(0); // NOT a loss
        expect(local.session.losses).toBe(0);
        expect(local.lastSnapshot?.pausedReason).toMatch(/purchase error/);
        expect(local.lastSnapshot?.marketSymbol).toBe('A'); // no rotation
        // Bounded backoff → the same step is retried (no synthetic loss).
        await jest.advanceTimersByTimeAsync(5000);
        await local.flush();
        expect(local.deps.purchase).toHaveBeenCalledTimes(6);
        expect(local.lastSnapshot?.pausedReason).toBeNull();
        local.controller.stop();
    });

    it('definitive purchase errors stop the run with a clear reason and no retry', async () => {
        const local = buildHarness();
        local.purchaseResults.push(errorResult('Insufficient funds'));
        local.controller.start();
        await local.flush();
        expect(local.deps.purchase).toHaveBeenCalledTimes(1); // no retry burst
        expect(local.callbacks.requestStop).toHaveBeenCalled();
        expect(local.callbacks.reportError).toHaveBeenCalledWith(expect.stringContaining('Insufficient funds'));
        expect(local.session.totalTrades).toBe(0); // not a loss
    });

    it('an ambiguous buy response never re-buys — the run stops for reconciliation', async () => {
        expect(isAmbiguousBuyError('Buy failed: network drop')).toBe(true);
        expect(isAmbiguousBuyError('No buy response: missing contract ID')).toBe(true);
        expect(isDefinitiveSignalSeekerPurchaseError('Insufficient funds')).toBe(true);
        const local = buildHarness();
        local.purchaseResults.push(errorResult('Buy failed: network drop'));
        local.controller.start();
        await local.flush();
        expect(local.deps.purchase).toHaveBeenCalledTimes(1); // never blindly rebuy
        expect(local.callbacks.reportError).toHaveBeenCalledWith(expect.stringContaining('purchase status unknown'));
        expect(local.callbacks.requestStop).toHaveBeenCalled();
    });

    // ─── Test 13: unavailable market is skipped without a loss, phase kept ───
    it('test 13: market B unavailable → skip to C keeping the phase, no loss', async () => {
        const local = buildHarness();
        local.unavailable.push('B');
        local.controller.start();
        await local.flush();
        await local.settleLast(0.35); // A Over 1 WIN
        expect(local.purchases[1]).toMatchObject({ symbol: 'C', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.session.losses).toBe(0);
        expect(local.session.totalTrades).toBe(1);
    });

    // ─── Test 14: no distinct eligible next market → explicit pause ───
    it('test 14: single market waits running — never repeats it, resumes when another becomes eligible (§14.8)', async () => {
        const local = buildHarness({}, ['A']);
        local.controller.start();
        await local.flush();
        await local.settleLast(0.35); // A WIN — §9.2 requires a DIFFERENT market
        expect(local.purchases).toHaveLength(1); // no new purchase on A — ever
        // A temporary lack of qualifying candidates NEVER pauses the bot:
        // the run stays RUNNING, keeps monitoring, and A is never reused
        // (§14.8 — never repeats that market).
        expect(local.lastSnapshot?.pausedReason).toBeNull();
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.lastSnapshot?.qualification?.state).toBe('waiting');
        await jest.advanceTimersByTimeAsync(5000);
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        expect(local.lastSnapshot?.running).toBe(true);

        // The user selects a second market → the Stage-1 scan re-syncs
        // the rotation and the run RESUMES AUTOMATICALLY on it.
        local.markets.push({ symbol: 'B', displayName: 'Market B' });
        await jest.advanceTimersByTimeAsync(6000);
        await local.flush();
        // eslint-disable-next-line no-console
        expect(local.purchases).toHaveLength(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.pausedReason).toBeNull();
        local.controller.stop();
    });

    // ─── Test 15: end of list wraps to the first eligible market ───
    it('test 15: reaching the end of the list wraps to the first market, phase preserved', async () => {
        const local = buildHarness({}, ['A', 'B']);
        local.controller.start();
        await local.flush();
        await local.settleLast(0.35); // A WIN → B Over 2 (cyclic after A)
        expect(local.purchases[1]).toMatchObject({ symbol: 'B' });
        await local.settleLast(0.35); // B WIN → wraps to A
        expect(local.purchases[2]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });
    });

    // ─── Test 16: MM continuity across market AND contract switches ───
    it('test 16: money management continues across market changes — never resets to base', async () => {
        const local = buildHarness(
            {
                baseStake: 0.35,
                mmType: 'martingale',
                mmParam: 2,
                activationTrigger: 'loss',
                activationCount: 1,
            },
            ['A', 'B', 'C']
        );
        local.controller.start();
        await local.flush();
        expect(local.purchases[0]).toMatchObject({ stake: 0.35 });

        // A Over 2 LOSS → Stage 2 scans the other markets (never the
        // preceding one): B Under 6, with the ADVANCED stake.
        await local.settleLast(-0.35);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', stake: 0.7 });

        // B Under 6 LOSS → C Over 2 (Stage 3, both sides evaluated, Over
        // 2 qualifies) with the CONTINUED progression (the critical
        // assertion — a market switch must not reset the stake).
        await local.settleLast(-0.7);
        expect(local.purchases[2]).toMatchObject({ symbol: 'C', contractType: 'DIGITOVER', barrier: 2, stake: 1.4 });

        // C Over 2 LOSS → Stage 4 follows the ACTUAL Stage 3 side
        // (series A → Under 6): A Under 6, continued progression 2.8.
        await local.settleLast(-1.4);
        expect(local.purchases[3]).toMatchObject({ symbol: 'A', contractType: 'DIGITUNDER', stake: 2.8 });

        // A Under 6 WIN → fresh Stage 1 scan (excludes A) → B Over 2,
        // progression reset by the MM's own rules.
        await local.settleLast(5.6);
        expect(local.purchases[4]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', stake: 0.35 });
    });

    // ─── Test 17: user edits Trade Settings while running ───
    it('test 17: editing Trade Settings mid-run applies to the next purchase', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        local.config = { ...local.config, baseStake: 1.25 };
        await local.settleLast(0.35); // A WIN
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', stake: 1.25 });
    });

    // ─── Test 18: TP reached after settlement → stop, no recovery purchase ───
    it('test 18: take-profit reached after settlement stops the run — no next purchase', async () => {
        const local = buildHarness({ takeProfit: 1 });
        local.controller.start();
        await local.flush();
        await local.settleLast(2); // WIN crosses the TP boundary
        expect(local.purchases).toHaveLength(1); // no recovery purchase
        expect(local.callbacks.notify).toHaveBeenCalledWith(expect.stringContaining('Take Profit reached'));
        expect(local.callbacks.requestStop).toHaveBeenCalled();
        expect(local.session.totalTrades).toBe(1);
    });

    it('trade limit reached before a purchase blocks the run immediately', async () => {
        const local = buildHarness({ tradeLimit: 1 });
        local.controller.start();
        await local.flush();
        await local.settleLast(-0.35); // one trade done — limit reached
        expect(local.purchases).toHaveLength(1);
        expect(local.callbacks.requestStop).toHaveBeenCalled();
    });

    // ─── Test 19: manual Stop during in-flight buy / open contract ───
    it('test 19: stop during an in-flight buy accepts no further purchases and still tracks settlement', async () => {
        const local = buildHarness();
        let resolvePurchase!: (value: DigitContractPurchaseResult) => void;
        (local.deps.purchase as jest.Mock).mockImplementationOnce((params: SignalSeekerPurchaseParams) => {
            local.purchases.push(params);
            return new Promise(resolve => {
                resolvePurchase = resolve;
            });
        });
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);

        local.controller.stop();
        await local.flush();
        expect(local.tickCleanups[0]).toHaveBeenCalled(); // owned stream released

        // The buy is ACKNOWLEDGED after STOP — a real accepted contract.
        resolvePurchase(acceptedResult(0.35, 'C-late'));
        await local.flush();
        expect(local.callbacks.setPurchaseInFlight).toHaveBeenCalledWith(false); // released post-settle
        expect(local.settlements).toHaveLength(1); // still tracked
        await local.settleLast(-0.35);
        expect(local.callbacks.publishSettledContract).toHaveBeenCalled(); // real result reported
        expect(local.callbacks.journalResult).toHaveBeenCalledWith(-0.35);
        expect(local.callbacks.playSettlementSound).not.toHaveBeenCalled(); // stopped runs stay silent
        expect(local.purchases).toHaveLength(1); // NO next auto-buy
    });

    it('stop prevents every new purchase promptly (idle between trades)', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        local.controller.stop();
        await local.flush();
        const count = local.purchases.length;
        await jest.advanceTimersByTimeAsync(60000);
        await local.flush();
        expect(local.purchases.length).toBe(count);
        expect(local.lastSnapshot?.running).toBe(false);
    });

    // ─── Test 20/21: cleanup + truthful monitor status ───
    it('test 20: destroy releases owned settlement subscriptions exactly once', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        expect(local.settlements).toHaveLength(1);
        local.controller.destroy();
        await local.flush();
        expect(local.settlements).toHaveLength(0); // unsubscribed
        const count = local.purchases.length;
        await jest.advanceTimersByTimeAsync(60000);
        expect(local.purchases.length).toBe(count); // no ghost purchases
    });

    it('test 21: the snapshot tracks the REAL subscribed market and phase', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        local.confirmTick(); // subscription confirmed with a real digit
        // The live-digit snapshot update is throttled (500 ms) — advance.
        await jest.advanceTimersByTimeAsync(500);
        await local.flush();
        expect(local.lastSnapshot?.marketSymbol).toBe('A');
        expect(local.lastSnapshot?.tickStatus).toBe('subscribed');
        expect(local.lastSnapshot?.lastDigit).toBe(5);
        // The run already owns an open contract at this point — the status
        // is truthfully AWAITING SETTLEMENT (never an optimistic guess).
        expect(local.lastSnapshot?.marketStatus).toBe('active_settlement');
        expect(local.lastSnapshot?.waitingForSettlement).toBe(true);
        await local.settleLast(0.35);
        expect(local.lastSnapshot?.marketSymbol).toBe('B'); // rotation moved for real
        expect(local.lastSnapshot?.position).toBe(2);
        expect(local.lastSnapshot?.nextMarket?.symbol).toBe('C');
    });

    // ─── Test 22: settlement sounds + journal on real settlements ───
    it('test 22: settlements play the existing sound hook and journal the result', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        await local.settleLast(0.35);
        expect(local.callbacks.playSettlementSound).toHaveBeenCalledWith(0.35);
        expect(local.callbacks.journalResult).toHaveBeenCalledWith(0.35);
        expect(local.callbacks.journalPurchase).toHaveBeenCalled();
        await local.settleLast(-0.35);
        expect(local.callbacks.journalResult).toHaveBeenCalledWith(-0.35);
        local.controller.stop();
    });

    // ─── Correction spec §2.2 — real settled P/L in the execution record ───
    it('PNL-01/02/05: execution rows carry the REAL signed settled profit, per contract', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();

        // Pending purchase: no outcome, no invented amount.
        expect(local.lastSnapshot?.recent[0]).toMatchObject({ outcome: null, profit: null });

        // Win fixture: purchase 1.00, payout 1.87 → realized +0.87.
        await local.settleLast(0.87);
        // After the settlement the sequencer is already awaiting the NEXT
        // purchase (back-to-back), so the settled row sits deeper in the log.
        const settledRows = () => local.lastSnapshot?.recent.filter(row => row.outcome !== null) ?? [];
        // recent is newest-first — settledRows()[0] is the MOST RECENT settled row.
        expect(settledRows()[0]).toMatchObject({
            outcome: 'WIN',
            profit: 0.87,
            contractId: local.settlements[0].contractId,
        });
        expect(local.lastSnapshot?.lastResult).toMatchObject({ outcome: 'WIN', profit: 0.87 });

        // Loss fixture: purchase 1.00, payout 0.00 → realized −1.00.
        await local.settleLast(-1);
        expect(settledRows()[0]).toMatchObject({ outcome: 'LOSS', profit: -1 });

        // Each row maps to its own contract id — rapid rotation cannot mix results.
        const ids = settledRows().map(row => row.contractId);
        expect(new Set(ids).size).toBe(ids.length);
        local.controller.stop();
    });

    it('PNL-03: a genuine zero P/L settlement is shown as a real zero (not hidden)', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        await local.settleLast(0); // break-even settlement
        const settledRow = local.lastSnapshot?.recent.find(row => row.outcome !== null);
        expect(settledRow).toMatchObject({ outcome: 'LOSS', profit: 0 });
        local.controller.stop();
    });

    it('PNL-04: an open purchase never shows a final result or a fabricated amount', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);
        expect(local.lastSnapshot?.recent[0]).toMatchObject({ outcome: null, profit: null });
        expect(local.lastSnapshot?.waitingForSettlement).toBe(true);
        expect(local.callbacks.publishSettledContract).not.toHaveBeenCalled();
        local.controller.stop();
    });

    // ─── Correction spec §4 — drawer parity on the ACTIVE path ───
    it('DRW-01/02/03: the settled contract reaches the drawer with complete financial fields', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        const purchase = local.purchases[0];
        await local.settleLast(0.87);
        expect(local.callbacks.publishSettledContract).toHaveBeenCalledTimes(1);
        const settled = local.callbacks.publishSettledContract.mock.calls[0][0] as Record<string, unknown>;
        expect(settled).toMatchObject({
            id: local.settlements[0].contractId,
            contract_type: 'DIGITOVER',
            underlying_symbol: purchase.symbol,
            is_sold: true,
            is_completed: true,
            buy_price: purchase.stake,
            payout: purchase.stake * 2,
            profit: 0.87,
            status: 'sold',
        });
        // The Card 4 execution row and the drawer share the same settled profit.
        const settledRow = local.lastSnapshot?.recent.find(row => row.outcome !== null);
        expect(settledRow).toMatchObject({ outcome: 'WIN', profit: 0.87 });
        local.controller.stop();
    });

    it('DRW-04: broker-provided entry/exit spots survive into the drawer payload', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        const entry = local.settlements[local.settlements.length - 1];
        entry.onSettled(0.87, {
            contract_id: entry.contractId,
            profit: 0.87,
            is_sold: 1,
            status: 'sold',
            entry_tick: 1234.51,
            exit_tick: 1234.56,
            sell_time: 1700000010,
        });
        await local.flush();
        const settled = local.callbacks.publishSettledContract.mock.calls[0][0] as Record<string, unknown>;
        expect(settled).toMatchObject({ entry_tick: 1234.51, exit_tick: 1234.56, sell_time: 1700000010, profit: 0.87 });
        local.controller.stop();
    });

    it('DRW-08: duplicate settlement events emit the settled drawer payload exactly once', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        const entry = local.settlements[local.settlements.length - 1];
        entry.onSettled(0.35, { contract_id: entry.contractId, profit: 0.35, is_sold: 1, status: 'sold' });
        entry.onSettled(0.35, { contract_id: entry.contractId, profit: 0.35, is_sold: 1, status: 'sold' });
        await local.flush();
        expect(local.callbacks.publishSettledContract).toHaveBeenCalledTimes(1);
        expect(local.purchases).toHaveLength(2); // one transition → one next purchase, no extra
        local.controller.stop();
    });

    // ─── Enhancement spec §2 — prediction barrier settings ───
    it('BR-06/BR-07 + EX-01..04: the full cycle purchases the USER barriers and keeps the exact routing', async () => {
        const local = buildHarness({
            // §2.2 — Stage 1's USER contract is the
            // ENHANCED candidate: Over 3 (avg 9.5 <= 9.8 on this sample;
            // the raised cap 11 admits the 10.7 digit). Stages 2-4 keep
            // their own user barriers.
            predictionBarrierEnhancedA: 3,
            filterOffEnhancedCapA: 11,
            predictionBarriers: {
                stage_1_initial_over: 1, // standard slot unchanged (unused: the enhanced tier wins)
                stage_2_first_under: 9,
                stage_3_recovery_over: 0,
                stage_4_final_under: 7,
            },
        });
        local.controller.start();
        await local.flush();
        // eslint-disable-next-line no-console
        const bought = (index: number) => [local.purchases[index].contractType, local.purchases[index].barrier];

        // Stage 1 — the user's enhanced Over 3 (not the default Over 2).
        expect(bought(0)).toEqual(['DIGITOVER', 3]);
        expect(local.lastSnapshot?.recent[0]?.displayLabel).toBe('Over 3');

        await local.settleLast(-1); // S1 LOSS → SAME market, stage 2 (EX-01)
        expect(bought(1)).toEqual(['DIGITUNDER', 9]);

        await local.settleLast(-1); // S2 LOSS → next market, stage 3 (EX-02)
        expect(bought(2)).toEqual(['DIGITOVER', 0]);

        await local.settleLast(-1); // S3 LOSS → SAME market, stage 4 (EX-03)
        expect(bought(3)).toEqual(['DIGITUNDER', 7]);

        await local.settleLast(0.5); // S4 WIN → next market, stage 1 (EX-04 win)
        expect(bought(4)).toEqual(['DIGITOVER', 3]);

        await local.settleLast(0.5); // S1 WIN → next market, stage 1 (EX-01 win)
        expect(bought(5)).toEqual(['DIGITOVER', 3]);

        await local.settleLast(-1); // S1 LOSS → stage 2
        await local.settleLast(-1); // S2 LOSS → stage 3
        await local.settleLast(-1); // S3 LOSS → stage 4
        await local.settleLast(-1); // S4 LOSS → next market, stage 1 (EX-04 loss)
        expect(bought(9)).toEqual(['DIGITOVER', 3]);
        local.controller.stop();
    });

    it('BR-08/BR-09: an edit while a purchase is open affects only FUTURE matching-stage purchases', async () => {
        const local = buildHarness();
        local.controller.start();
        await local.flush();

        // Purchase 1 with the DEFAULT enhanced Stage-1 barrier (Over 2).
        expect(local.purchases[0]).toMatchObject({ contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.recent[0]).toMatchObject({ displayLabel: 'Over 2', outcome: null });

        // The user commits a NEW enhanced Stage-1 barrier while the
        // contract is open (§2.2 — the Filter-OFF Stage-1 slot); the
        // raised cap (committed with the barrier) admits the 10.7 digit.
        local.config.predictionBarrierEnhancedA = 3;
        local.config.filterOffEnhancedCapA = 11;

        // The open trade and its record keep the EXECUTED barrier.
        expect(local.lastSnapshot?.recent[0]).toMatchObject({ displayLabel: 'Over 2', outcome: null });

        await local.settleLast(-1); // S1 LOSS → Stage 2 scan (never the preceding market) → B Under 6 — the edit did NOT reset the stage pointer (BR-09)
        expect(local.purchases[1]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 6 });
        expect(local.lastSnapshot?.position).toBe(2); // the scan jumped the rotation to B

        await local.settleLast(0.5); // S2 WIN → fresh Stage-1 scan (excludes B) → NOW Over 3
        expect(local.purchases[2]).toMatchObject({ contractType: 'DIGITOVER', barrier: 3 });
        expect(local.lastSnapshot?.recent.find(row => row.seq === 1)?.displayLabel).toBe('Over 2'); // history intact
        expect(local.lastSnapshot?.recent.find(row => row.seq === 3)?.displayLabel).toBe('Over 3');
        local.controller.stop();
    });

    it('SIDE-01: purchases use the USER contract type AND barrier per stage — routing unchanged', async () => {
        jest.useRealTimers(); // the §8 scan's paced waits need wall-clock time
        const local = buildHarness({
            // §2.2/§14.28 — the user's Filter-OFF Stage-1 slot is the
            // ENHANCED candidate: flipped to Under 3. Its losing-digit
            // average (10.29%) qualifies through the SAVED per-series
            // thresholds (10.5 avg / 11 cap) — honored, never bypassed.
            predictionSideEnhancedA: 'under',
            predictionBarrierEnhancedA: 3,
            filterOffEnhancedAvgA: 10.5,
            filterOffEnhancedCapA: 11,
            predictionSides: {
                stage_1_initial_over: 'over', // standard slot unchanged (unused: enhanced tier wins)
                stage_2_first_under: 'over', // user flipped stage 2
                stage_3_recovery_over: 'under', // user flipped stage 3
                stage_4_final_under: 'under',
            },
            predictionBarriers: {
                stage_1_initial_over: 1,
                stage_2_first_under: 5, // Over 5 — a VALID Over digit (0–8)
                stage_3_recovery_over: 2,
                stage_4_final_under: 7,
            },
        });
        local.controller.start();
        await local.flush();
        await local.waitForPurchases(1); // the §8 scan selects, then buys
        // eslint-disable-next-line no-console
        const bought = (index: number) => [local.purchases[index].contractType, local.purchases[index].barrier];

        // Stage 1 — the user's enhanced Under 3 (NOT the default Over 2).
        expect(bought(0)).toEqual(['DIGITUNDER', 3]);
        expect(local.lastSnapshot?.recent[0]?.displayLabel).toBe('Under 3');

        await local.settleLast(-1); // S1 LOSS → a DIFFERENT market, stage 2 (§9.2)
        await local.waitForPurchases(2);
        expect(bought(1)).toEqual(['DIGITOVER', 5]); // user's Over 5

        await local.settleLast(0.5); // S2 WIN → next market, stage 1 (EX-02 unchanged)
        await local.waitForPurchases(3);
        expect(bought(2)).toEqual(['DIGITUNDER', 3]); // stage 1's own setting again

        await local.settleLast(-1); // S1 LOSS → stage 2
        await local.waitForPurchases(4);
        await local.settleLast(-1); // S2 LOSS → next market, stage 3 (EX-02)
        await local.waitForPurchases(5);
        expect(bought(4)).toEqual(['DIGITUNDER', 2]); // user's Under 2

        await local.settleLast(-1); // S3 LOSS → a DIFFERENT market, stage 4 (§9.2)
        await local.waitForPurchases(6);
        expect(bought(5)).toEqual(['DIGITOVER', 3]); // Stage 3 executed Under, so Stage 4 uses Series B.

        await local.settleLast(0.5); // S4 WIN → next market, stage 1 (EX-04 unchanged)
        await local.waitForPurchases(7);
        expect(bought(6)).toEqual(['DIGITUNDER', 3]);
        local.controller.stop();
    }, 30000);

    it('SIDE-02: a side edit while a purchase is open affects only FUTURE matching-stage purchases', async () => {
        const local = buildHarness({ filterOffEnhancedAvgA: 10.5, filterOffEnhancedCapA: 11 });
        local.controller.start();
        await local.flush();

        // Purchase 1 with the DEFAULT enhanced Stage-1 contract (Over 2).
        expect(local.purchases[0]).toMatchObject({ contractType: 'DIGITOVER', barrier: 2 });

        // The user flips the ENHANCED Stage-1 candidate to Under (digit 2
        // is valid for Under too) — its gate passes with the raised
        // per-series thresholds (avg 10.25 <= 10.5, digits <= 11).
        local.config.predictionSideEnhancedA = 'under';

        // The open trade keeps its executed contract.
        expect(local.lastSnapshot?.recent[0]).toMatchObject({ displayLabel: 'Over 2', outcome: null });

        await local.settleLast(-1); // S1 LOSS → same market, stage 2 — edit did NOT reset the stage pointer
        expect(local.purchases[1]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 6 });

        await local.settleLast(0.5); // S2 WIN → next market, stage 1 → NOW Under 2
        expect(local.purchases[2]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 2 });
        expect(local.lastSnapshot?.recent.find(row => row.seq === 1)?.displayLabel).toBe('Over 2'); // history intact
        local.controller.stop();
    });

    // ── Market Qualification Filter (master spec §2) ──
    // Window helpers: 1000-tick seeds over the analysis window.
    /** A FAIR 10%-per-digit 1000-tick window with explicit per-digit counts
     * (the remainder spreads evenly over digits without an explicit count).
     * Unlike seedFor, the untouched digits stay at ~10% — averages can be
     * reasoned about exactly. */
    const fairWith = (extras: Record<number, number>): number[] => {
        const counts = Array.from({ length: 10 }, () => 0);
        let assigned = 0;
        for (let digit = 0; digit < 10; digit += 1) {
            counts[digit] = extras[digit] ?? 0;
            assigned += counts[digit];
        }
        const free = Array.from({ length: 10 }, (_, digit) => digit).filter(digit => extras[digit] === undefined);
        const rest = 1000 - assigned;
        const each = Math.floor(rest / free.length);
        free.forEach(digit => {
            counts[digit] += each;
        });
        counts[free[0]] += rest - each * free.length;
        const seed: number[] = [];
        counts.forEach((count, digit) => {
            for (let index = 0; index < count; index += 1) seed.push(digit);
        });
        return seed;
    };

    it('UNI-01 (§8): the deterministic §8.3 scan qualifies and selects before any purchase', async () => {
        jest.useRealTimers(); // the scan's 250ms waits need wall-clock time
        const local = buildHarness();
        // A distribution where NO Stage-1 candidate qualifies:
        // p0=p1=p8=p9=15% (both standard averages 15% > 10%; both enhanced
        // averages 12.23% > 9.8% and the 15% digits break the cap).
        for (const symbol of ['A', 'B', 'C', 'D', 'E']) {
            local.seedBySymbol[symbol] = [
                ...Array(150).fill(0),
                ...Array(150).fill(1),
                ...Array(67).fill(2),
                ...Array(66).fill(3),
                ...Array(67).fill(4),
                ...Array(66).fill(5),
                ...Array(67).fill(6),
                ...Array(67).fill(7),
                ...Array(150).fill(8),
                ...Array(150).fill(9),
            ];
        }
        local.controller.start();
        await local.flush();
        await local.waitMs(1500);
        // No purchase without a qualified candidate — RUNNING and WAITING,
        // never a legacy blind buy (§14.17).
        expect(local.purchases).toHaveLength(0);
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.lastSnapshot?.qualification?.state).toBe('waiting');
        local.controller.stop();
    });

    it('UNI-02 (matrix #2/#3): the removed per-digit/pointer conditions can neither block nor delay a purchase — the tier-average gate decides', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // p0 = 10.5% — the REMOVED Filter-ON per-digit gate (<=9.8 per
        // digit) would have blocked every Over-side candidate, and the
        // removed pointer breakout would have waited for a 0/1→2..8 pair.
        // The UNIFIED §8 gates decide on AVERAGES: Over 1 standard
        // (10.5+10.3)/2 = 10.4 > 10 fails; the enhanced Over 2
        // (10.5+10.3+9.9)/3 = 10.23 > 9.8 fails; the STANDARD Under 8
        // (9.9+9.9)/2 = 9.9 <= 10.0 QUALIFIES → Under 8 executes
        // immediately, with NO pointer ticks sent at all.
        local.seedBySymbol.A = fairWith({ 0: 105 });
        for (const symbol of ['B', 'C', 'D', 'E']) local.seedBySymbol[symbol] = fairWith({ 0: 105 });
        local.controller.start();
        await local.flush();
        await local.waitMs(700);
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 8, symbol: 'A' });
        expect(local.lastSnapshot?.qualification?.state).toBe('ready');
        expect(local.lastSnapshot?.phase).toBe('NORMAL_OVER_1'); // an Under-8 Stage 1 win → fresh Stage 1
        local.controller.stop();
    });

    it('UNI-03: when NO market qualifies Stage 1, the scan searches every selected market and keeps WAITING — never a blind trade', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // EVERY market fails ALL FOUR Stage-1 candidates (p0 = 12%, the
        // other digits ~9-10%: Over 1 standard 10.7 > 10; enhanced A
        // 10.17 > 9.8; Under 8 standard 12 > 10; enhanced B 11.03 > 9.8).
        for (const symbol of ['A', 'B', 'C', 'D', 'E'])
            local.seedBySymbol[symbol] = fairWith({ 0: 120, 8: 120, 9: 120 });
        local.controller.start();
        await local.flush();
        await local.waitMs(1500); // the bounded scan visits the other selected markets
        expect(local.purchases).toHaveLength(0);
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.lastSnapshot?.qualification?.state).toBe('waiting');
        expect(local.callbacks.reportError).not.toHaveBeenCalled();
        expect(new Set(local.seedCalls).size).toBeGreaterThanOrEqual(3); // searched beyond A
        local.controller.stop();
    });

    it('UNI-04 (§8.2): inclusive tier gates — exactly-at-threshold averages qualify end-to-end with NO pointer ticks', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // p0 = 98/1000*100 = 9.8 exactly, all other digits 10.0-10.2% →
        // the ENHANCED Over 2 average (9.8+10.2+10)/3 = 10.0 > 9.8 fails;
        // the STANDARD Over 1 average (9.8+10.2)/2 = 10.0 <= 10.0
        // QUALIFIES (the inclusive boundary, on the unrounded average).
        // The purchase fires on the averages alone.
        local.seedBySymbol.A = fairWith({ 0: 98 });
        for (const symbol of ['B', 'C', 'D', 'E']) local.seedBySymbol[symbol] = fairWith({ 0: 98 });
        local.controller.start();
        await local.flush();
        await local.waitMs(700);
        expect(local.lastSnapshot?.qualification?.state).toBe('ready');
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({ contractType: 'DIGITOVER', barrier: 1, symbol: 'A' });
        local.controller.stop();
    });

    it('UNI-05 (matrix #6/#24): qualification stays PER MARKET — each market is evaluated on its OWN independently fetched sample', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // A qualifies (all required digits ~10% — the fair baseline
        // qualifies the standard gates exactly at 10.0); B does NOT
        // qualify ANY Stage-1 candidate — the SAME scan must qualify
        // differently per market, and B's blocked stats must never leak
        // into A's decision.
        local.seedBySymbol.A = fairWith({});
        for (const symbol of ['B', 'C', 'D', 'E']) local.seedBySymbol[symbol] = fairWith({ 0: 120, 8: 120, 9: 120 });
        local.controller.start();
        await local.flush();
        await local.waitMs(700);
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 1 });
        // A's OWN sample qualified it (every market's stats are fetched
        // and evaluated INDEPENDENTLY — B's blocked sample can never leak
        // into A's decision, and vice versa).
        expect(local.seedCalls).toContain('A');
        expect(local.lastSnapshot?.phase).toBe('NORMAL_OVER_1');

        // WIN → fresh Stage 1 (A excluded by rotation): B's OWN seed
        // blocks it (A's qualifying data must not leak into B's scan),
        // and NOTHING executes on an unqualified market.
        await local.settleLast(0.5);
        await local.waitMs(1200);
        expect(local.seedCalls).toContain('B'); // B got its OWN bounded scan
        expect(local.purchases).toHaveLength(1); // B stays blocked on its own stats
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.callbacks.reportError).not.toHaveBeenCalled();
        local.controller.stop();
    });

    it('UNI-06: stopping while the scan waits exits cleanly — no purchase, no error', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // Every market fails all four Stage-1 candidates → the run waits.
        for (const symbol of ['A', 'B', 'C', 'D', 'E'])
            local.seedBySymbol[symbol] = fairWith({ 0: 120, 8: 120, 9: 120 });
        local.controller.start();
        await local.flush();
        await local.waitMs(320);
        expect(local.purchases).toHaveLength(0);
        local.controller.stop();
        await local.waitMs(320);
        expect(local.purchases).toHaveLength(0);
        expect(local.callbacks.reportError).not.toHaveBeenCalled();
        expect(local.lastSnapshot?.running).toBe(false);
    });

    it('UNI-07 (matrix #4/#7/#8/#9): Stage 1 loss → Stage 2 scans the OTHER markets on their OWN stats and purchases the strongest qualified one', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        // A's seed (p0=p1=5, p2=10, others ~11.4): the ENHANCED Over 2
        // qualifies (avg (5+5+10)/3 = 6.67 <= 9.8, every digit <= 10.0
        // cap) while the STANDARD Over 1 also qualifies — the ENHANCED
        // tier is preferred whenever it qualifies (§8.3.2) → Stage 1 =
        // Over 2.
        local.seedBySymbol.A = fairWith({ 0: 50, 1: 50, 2: 100 });
        // B..E's fair baselines qualify Under 6 (6..9 all at 10.0 →
        // average exactly 10.0 <= 10.0) but their STANDARD-only Stage-1
        // pools (enhanced avg 10.0 > 9.8) lose §8.3.2 to A's ENHANCED
        // candidate — A Over 2 wins Stage 1.
        for (const symbol of ['B', 'C', 'D', 'E']) local.seedBySymbol[symbol] = fairWith({});
        local.controller.start();
        await local.flush();
        await local.waitMs(700);
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });

        // S1 LOSS (Over-side → the Under 6 recovery) → Stage 2 EXCLUDES A
        // (even though A's own stats also qualify Under 6 at 10.0) and
        // evaluates B on B's OWN sample → Under 6 purchases immediately
        // with NO pointer ticks.
        await local.settleLast(-1);
        await local.waitMs(800);
        expect(local.purchases).toHaveLength(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });
        expect(local.lastSnapshot?.phase).toBe('FIRST_UNDER_6');
        local.controller.stop();
    });

    // ─── Continuity (execution-reliability correction): the unified
    // ─── run executes back to back until an AUTHORIZED stop — never
    // ─── silently. ───

    it('CONT-01: continuous back-to-back execution through a full four-stage cycle', async () => {
        jest.useRealTimers();
        const local = buildHarness(); // TP/SL/limit disabled (0)
        local.controller.start();
        await local.flush();
        await local.waitMs(60);

        // A Over 1 WIN → Stage 1 restarts on the next market B.
        await local.settleLast(0.5);
        await local.waitMs(60);
        expect(local.purchases).toHaveLength(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 2 });

        // B Over 2 LOSS → Stage 2 fast-scans the OTHER markets (never
        // the preceding one): all average 10.0 <= 10 → cyclic-first
        // after B: C Under 6.
        await local.settleLast(-0.5);
        await local.waitMs(60);
        expect(local.purchases).toHaveLength(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'C', contractType: 'DIGITUNDER', barrier: 6 });

        // C Under 6 LOSS → Stage 3 evaluates BOTH sides (Over 2 at 9.333
        // qualifies, Under 7 at 10.0 does not) → D Over 2.
        await local.settleLast(-0.5);
        await local.waitMs(60);
        expect(local.purchases).toHaveLength(4);
        expect(local.purchases[3]).toMatchObject({ symbol: 'D', contractType: 'DIGITOVER', barrier: 2 });

        // D Over 2 LOSS → Stage 4 follows the ACTUAL Stage 3 side
        // (series A → Under 6): E Under 6, never the preceding market.
        await local.settleLast(-0.5);
        await local.waitMs(60);
        expect(local.purchases).toHaveLength(5);
        expect(local.purchases[4]).toMatchObject({ symbol: 'E', contractType: 'DIGITUNDER', barrier: 6 });

        // E Under 6 WIN → the cycle completes; the fresh Stage-1 scan
        // excludes E → the next market A.
        await local.settleLast(0.5);
        await local.waitMs(60);
        expect(local.purchases).toHaveLength(6);
        expect(local.purchases[5]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });

        // Six settled trades, six purchases — no pause, no silent stop,
        // no duplicate, no user interaction in between.
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.callbacks.reportError).not.toHaveBeenCalled();
        expect(local.callbacks.notify).not.toHaveBeenCalled();
        local.controller.stop();
    });

    it('CONT-02: disabled TP/SL/Trade Limit NEVER stop the run — deep losing streak keeps trading', async () => {
        jest.useRealTimers();
        const local = buildHarness({ takeProfit: 0, stopLoss: 0, tradeLimit: 0 });
        local.controller.start();
        await local.flush();
        for (let index = 0; index < 5; index += 1) {
            await local.settleLast(-1); // sessionPnl sinks to −5 — nothing stops it
            await local.waitMs(60);
        }
        expect(local.purchases).toHaveLength(6);
        expect(local.callbacks.requestStop).not.toHaveBeenCalled();
        expect(local.callbacks.notify).not.toHaveBeenCalled();
        expect(local.lastSnapshot?.running).toBe(true);
        local.controller.stop();
    });

    it('CONT-03: ENABLED TP, SL and Trade Limit each stop execution at their threshold', async () => {
        jest.useRealTimers();
        // Take Profit reached.
        const tp = buildHarness({ takeProfit: 0.5 });
        tp.controller.start();
        await tp.flush();
        await tp.settleLast(0.6);
        await tp.waitMs(120);
        expect(tp.purchases).toHaveLength(1);
        expect(tp.callbacks.notify).toHaveBeenCalledWith(expect.stringContaining('Take Profit reached'));
        expect(tp.callbacks.requestStop).toHaveBeenCalledWith('Take Profit reached');
        tp.controller.stop();

        // Stop Loss reached.
        const sl = buildHarness({ stopLoss: 0.5 });
        sl.controller.start();
        await sl.flush();
        await sl.settleLast(-0.6);
        await sl.waitMs(120);
        expect(sl.purchases).toHaveLength(1);
        expect(sl.callbacks.requestStop).toHaveBeenCalledWith('Stop Loss reached');
        sl.controller.stop();

        // Trade limit reached.
        const limit = buildHarness({ tradeLimit: 2 });
        limit.controller.start();
        await limit.flush();
        await limit.settleLast(0.5);
        await limit.waitMs(60);
        expect(limit.purchases).toHaveLength(2);
        await limit.settleLast(0.5);
        await limit.waitMs(120);
        expect(limit.purchases).toHaveLength(2); // no third trade
        expect(limit.callbacks.requestStop).toHaveBeenCalledWith('Trade limit reached');
        limit.controller.stop();
    });

    it('CONT-05: stop mid-settlement → the session lock is released and a restart TRADES again — never silently blocked', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);

        // Stop while the contract is open, THEN settle it.
        local.controller.stop();
        await local.settleLast(-0.5);
        await local.waitMs(120);
        expect(local.callbacks.publishSettledContract).toHaveBeenCalled(); // truthfully tracked
        expect(local.callbacks.playSettlementSound).not.toHaveBeenCalled(); // stopped runs stay silent
        expect(local.session.isWaitingForSettlement).toBe(false); // lock released

        // Restart → the bot trades again immediately (Stage 1 — the
        // stopped run performed no transition, by design).
        local.controller.start();
        await local.waitMs(300);
        expect(local.purchases).toHaveLength(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.running).toBe(true);
        local.controller.stop();
    });

    it('CONT-06: stop→restart race — the superseded run never resumes; no overlapping or duplicate purchases', async () => {
        jest.useRealTimers();
        const local = buildHarness();
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(1);

        // Restart BEFORE the open contract settles: the new run must WAIT
        // for it (no overlapping purchase), and the superseded run must
        // never resume into a second loop.
        local.controller.stop();
        local.controller.start();
        await local.waitMs(400);
        expect(local.purchases).toHaveLength(1); // held until settlement resolves

        await local.settleLast(-0.5);
        await local.waitMs(300);
        expect(local.purchases).toHaveLength(2); // exactly ONE next trade
        expect(local.purchases[1]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 2 });
        await local.waitMs(500);
        expect(local.purchases).toHaveLength(2); // the old loop stayed dead
        expect(local.callbacks.reportError).not.toHaveBeenCalled();
        local.controller.stop();
    });

    it('CONT-07: transient purchase failures pause with a bounded backoff and RESUME — never a silent stop', async () => {
        // Fake timers (default) — the pause backoff is advanced explicitly.
        const local = buildHarness();
        local.purchaseResults.push(
            errorResult('No proposal response'),
            errorResult('No proposal response'),
            errorResult('No proposal response'),
            errorResult('No proposal response'),
            errorResult('No proposal response') // the whole 5-attempt burst fails
        );
        local.controller.start();
        await local.flush();
        expect(local.purchases).toHaveLength(5); // one burst, five attempts
        expect(local.callbacks.notify).toHaveBeenCalledWith(
            expect.stringContaining('purchase error'),
            'signal_seeker_paused'
        );
        expect(local.lastSnapshot?.running).toBe(true); // still running — bounded backoff

        await jest.advanceTimersByTimeAsync(5000);
        await local.flush();
        expect(local.purchases).toHaveLength(6); // the SAME step retried and accepted
        expect(local.lastSnapshot?.pausedReason).toBeNull();
        expect(local.callbacks.reportError).not.toHaveBeenCalled();
        local.controller.stop();
    });
});
